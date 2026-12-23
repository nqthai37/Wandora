import "server-only";
import { randomUUID } from "node:crypto";
import { profile, RequestError, type Profile } from "./accounts";
import { generateRanking, proposeWithAgent } from "./candidate-review";
import { byId } from "./catalog";
import { geminiFromEnv } from "./agent/gemini-client";
import { planTrip, type Model } from "./agent/plan-trip";
import { loadCatalog } from "./data/catalog";
import {
  dates,
  selection,
  timestamp,
  confirm,
  groupFields,
  loadProposal,
  propose,
  type Proposal,
} from "./proposals";
import { checkedData, forecast, type Weather } from "./product-validator";
import { validPlan, validatePlan } from "./plans/validate";
import { computeCost } from "./tools/compute-cost";
import { checkAlert } from "./alert";
import { SPEND_CAP_USD, spentLastDay } from "./metrics";
import { createRunLog, errorText, type RunLog } from "./run-log";
import type { AppStore } from "./plans/store";
import type { Plan } from "./plans/types";

export async function readPlans(
  store: AppStore,
  user: string,
  _body: unknown,
  url: URL,
) {
  const { group } = await profile(store, user);
  if (!group) return [];
  const id = url.searchParams.get("id");
  // The id filter is added only when asked for: PostgreSQL cannot type a
  // parameter that is only compared with IS NULL, so the Saved page failed.
  const rows = await store.all(
    `SELECT payload FROM plans
WHERE group_id=? AND
(state='saved' OR creator_id=?)${id === null ? "" : " AND id=?"} ORDER BY created_at DESC`,
    group.id,
    user,
    ...(id === null ? [] : [id]),
  );
  return rows.map(
    (row) => (JSON.parse(String(row.payload)) as { plan: Plan }).plan,
  );
}
/** The two places the web planner asks a model. Tests pass a fake. */
export type Ai = {
  rank: (...args: Parameters<typeof generateRanking>) => Promise<unknown>;
  planner: () => Model;
};
const gemini: Ai = {
  rank: generateRanking,
  planner() {
    if (!process.env.GEMINI_API_KEY || !process.env.GEMINI_MODEL)
      throw new RequestError(
        "AI planning needs a model configured on the server.",
        503,
      );
    return geminiFromEnv();
  },
};
const NO_BUDGET = "Today's model budget is used up.";
/** Before each model use: our own cap, below what the key could spend. */
async function checkBudget(store: AppStore) {
  if ((await spentLastDay(store)) >= SPEND_CAP_USD)
    throw new RequestError(NO_BUDGET, 502);
}
/** Why code took over, in words for the user. */
const reason = (error: unknown) =>
  errorText(error) === NO_BUDGET ? NO_BUDGET : "Gemini did not answer.";

/** The model or its answer failed. A mistake in the request is not one. */
const modelFailed = (error: unknown) =>
  !(error instanceof RequestError) || [502, 504].includes(error.status);

export async function review(
  store: AppStore,
  user: string,
  body: Record<string, unknown>,
  getWeather: () => Promise<Weather> = forecast,
  ai: Ai = gemini,
) {
  const mode = body.mode === "agent" ? "agent" : "manual";
  if (body.action === "propose") {
    const id = randomUUID();
    const log = createRunLog(store, id);
    const work = log.phase("propose", { user, mode }, async () => {
      if (mode === "manual") return propose(store, user, body, id);
      const started = Date.now();
      try {
        await checkBudget(store);
        return await proposeWithAgent(store, user, body, ai.rank, log, id);
      } catch (error) {
        if (!modelFailed(error)) throw error;
        log.add("fallback.used", {
          level: "warn",
          phase: "propose",
          error: errorText(error),
        });
        return propose(store, user, body, id, {
          // What the failed attempt used still counts towards the limits.
          usage: { toolCalls: 3, elapsedMs: Date.now() - started },
          notice:
            reason(error) +
            " These places are scored by code from your group's interests and travel time.",
        });
      }
    });
    // A plan is counted at its confirm request; here only a failure is new.
    return work.catch(async (error) => {
      if (mode === "agent") await checkAlert(store);
      throw error;
    });
  }
  if (body.action !== "edit" && body.action !== "confirm")
    throw new RequestError("Invalid action.");
  const id = String(body.id);
  const before = await profile(store, user);
  // Logged from here on: the id is known to be this user's own.
  const candidate = await loadProposal(store, before, id);
  const log = createRunLog(store, id);
  // A trip proposed by the agent is planned by it too.
  const planner = candidate.usage ? "agent" : mode;
  const agent = body.action === "confirm" && planner === "agent";
  const work = log.phase(
    body.action,
    { user, ...(body.action === "confirm" ? { mode: planner } : {}) },
    () => buildPlan(store, user, body, getWeather, before, candidate, log, ai),
  );
  if (!agent) return work;
  try {
    return await work;
  } finally {
    await checkAlert(store);
  }
}
async function buildPlan(
  store: AppStore,
  user: string,
  body: Record<string, unknown>,
  getWeather: () => Promise<Weather>,
  before: Profile,
  candidate: Proposal,
  log: RunLog,
  ai: Ai,
) {
  const { id } = candidate;
  const resumed = Date.now();
  const weather = await getWeather();
  let generated: Plan["stops"] | undefined;
  let warning: string | null = null;
  if (body.action === "confirm" && (candidate.usage || body.mode === "agent")) {
    const { pinned, removed } = selection(candidate, body);
    const catalog = { ...loadCatalog() };
    catalog.weather = (date) => {
      const rain = Array.from(
        { length: 24 },
        (_, h) =>
          weather.hours[timestamp(date, String(h).padStart(2, "0") + ":00")],
      );
      return rain.every(Number.isFinite) ? { rain, holiday: null } : undefined;
    };
    const allowed = candidate.candidates
      .map((c) => c.id)
      .filter((id) => !removed.includes(id));
    const run = async () => {
      await checkBudget(store);
      return planTrip({
        session: { userId: user, groupId: before.group!.id },
        trip: {
          groupId: before.group!.id,
          budgetVnd: before.group!.budget,
          members: before.members.map((m) => ({
            userId: m.userId,
            capVnd: m.capVnd,
            interests: JSON.parse(m.interests),
          })),
          dates: dates(candidate.date, candidate.until),
          from: candidate.from,
          to: candidate.to,
          startingPoint: candidate.origin,
        },
        priorUsage: {
          toolCalls: candidate.usage?.toolCalls ?? 0,
          elapsedMs: (candidate.usage?.elapsedMs ?? 0) + Date.now() - resumed,
        },
        catalog,
        model: ai.planner(),
        log,
        selection: { frame: candidate.frame, allowed, pinned },
      });
    };
    // With no usable draft, `generated` stays empty and code builds the
    // timetable below, from the confirmed places only.
    const fallBack = (why: string, error: string) => {
      log.add("fallback.used", { level: "warn", phase: "confirm", error });
      warning = `${why} Code built this timetable from your confirmed places instead. It has not been shared: review it, and press Save.`;
    };
    let result: Awaited<ReturnType<typeof run>> | undefined;
    try {
      result = await run();
    } catch (error) {
      if (!modelFailed(error)) throw error;
      fallBack(reason(error), errorText(error));
    }
    const places = result?.draft?.stops.map((s) => s.place) ?? [];
    const usable =
      places.length > 0 &&
      places.every((id) => allowed.includes(id)) &&
      pinned.every((id) => places.includes(id));
    if (result && !usable) {
      const why = result.limit
        ? {
            "tool-calls": "The agent stopped after 12 tool calls.",
            "repair-rounds": "The agent stopped after 2 repair rounds.",
            time: "The agent stopped after 90 seconds.",
          }[result.limit]
        : "The agent gave no usable plan.";
      fallBack(why, why);
    }
    if (result && usable) warning = result.warning;
    if (result?.draft && usable)
      generated = result.draft.stops.map((s) => ({
        placeId: s.place,
        startsAt: timestamp(s.date, s.start),
        endsAt: timestamp(s.date, s.end),
        selections: s.items.flatMap((item) =>
          (item.for ?? before.members.map((m) => m.userId)).map((userId) => ({
            userId,
            itemId: item.item,
            quantity: item.qty,
          })),
        ),
      }));
  }
  return store.transaction(async (tx) => {
    const account = await profile(tx, user);
    const proposal = await loadProposal(tx, account, id);
    let plan: Plan;
    if (body.action === "confirm") {
      plan = await confirm(tx, account, proposal, body, weather, generated);
    } else {
      const current = (await tx.getPlan(id))?.plan;
      if (
        !current ||
        current.creatorId !== user ||
        current.state !== "draft" ||
        current.version !== body.version
      )
        throw new RequestError("Draft changed. Reopen it.", 409);
      const next = {
        ...current,
        ...groupFields(account),
        version: current.version + 1,
        stops: body.stops,
      };
      if (!validPlan(next))
        throw new RequestError(
          "schema: Check the order, times, members and quantities.",
          422,
        );
      plan = next;
    }
    const checking = performance.now();
    const data = checkedData(plan, weather);
    const { errors } = validatePlan(plan, data);
    if (
      proposal.pinned?.some(
        (id) => !plan.stops.some((stop) => stop.placeId === id),
      ) ||
      plan.stops.some(
        (stop) =>
          proposal.removed?.includes(stop.placeId) ||
          !proposal.candidates.some((c) => c.id === stop.placeId),
      )
    )
      errors.push({
        pointer: "/stops",
        code: "candidates",
        detail: "Keep pinned places and exclude removed places.",
      });
    if (
      plan.stops.some(
        (stop) =>
          stop.startsAt.slice(0, 10) < proposal.date ||
          stop.endsAt.slice(0, 10) > proposal.until ||
          stop.startsAt.slice(11, 16) < proposal.from ||
          stop.endsAt.slice(11, 16) > proposal.to,
      )
    )
      errors.push({
        pointer: "/stops",
        code: "outside-request",
        detail: "Stay within the selected dates and hours.",
      });
    log.add("validator.final", {
      level: errors.length ? "warn" : "info",
      ok: !errors.length,
      ms: Math.round(performance.now() - checking),
      violations: errors.map((e) => e.code),
      stops: plan.stops.length,
    });
    if (errors.length && body.action === "edit")
      throw new RequestError(
        errors.map((e) => e.code + ": " + e.detail).join(" "),
        422,
      );
    const cost = computeCost(
      {
        stops: plan.stops.map((s) => ({
          place: s.placeId,
          date: s.startsAt.slice(0, 10),
          start: s.startsAt.slice(11, 16),
          end: s.endsAt.slice(11, 16),
          items: s.selections.map((l) => ({
            for: [l.userId],
            item: l.itemId,
            qty: l.quantity,
          })),
        })),
      },
      {
        budget: { kind: "group", total: plan.groupBudgetVnd },
        members: account.members.map((m) => ({ id: m.userId, cap: m.capVnd })),
        priceOf: (id, item) =>
          byId.get(id)?.menu.find((m) => m.id === item)?.priceVnd,
      },
    );
    await tx.putPlan({ plan, data });
    return { plan, cost, errors, warning };
  });
}
