import "server-only";
import { randomUUID } from "node:crypto";
import { holidaysIn } from "../shared/holidays";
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
  proposeByHand,
  type Proposal,
} from "./proposals";
import {
  checkedData,
  forecast,
  withHolidays,
  type Weather,
} from "./product-validator";
import { validPlan, validatePlan } from "./plans/validate";
import { computeCost } from "./tools/compute-cost";
import { checkAlert } from "./alert";
import { SPEND_CAP_USD, spentLastDay } from "./metrics";
import { createRunLog, errorText, readRun, type RunLog } from "./run-log";
import type { AppStore } from "./plans/store";
import type { Plan, Stop } from "./plans/types";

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

/**
 * The run a request was opened with, so its log starts when the user opened
 * it. Only that user can use it, once. Without one, a new run starts here.
 */
async function runOf(store: AppStore, user: string, run: unknown) {
  if (run === undefined) return randomUUID();
  const [first] = await readRun(store, String(run));
  if (
    first?.event !== "request.opened" ||
    first.user !== user ||
    (await store.get("SELECT id FROM proposals WHERE id=?", String(run)))
  )
    throw new RequestError("Start the request again.", 409);
  return String(run);
}

/** What the user changed: stops added or removed, times and item lines. */
export function countEdits(before: Stop[], after: Stop[]): number {
  const left = [...before];
  let edits = 0;
  for (const stop of after) {
    const i = left.findIndex((s) => s.placeId === stop.placeId);
    if (i < 0) {
      edits++;
      continue;
    }
    const [was] = left.splice(i, 1);
    if (was.startsAt !== stop.startsAt) edits++;
    if (was.endsAt !== stop.endsAt) edits++;
    const lines = Math.max(was.selections.length, stop.selections.length);
    for (let j = 0; j < lines; j++) {
      const a = was.selections[j];
      const b = stop.selections[j];
      if (
        a?.userId !== b?.userId ||
        a?.itemId !== b?.itemId ||
        a?.quantity !== b?.quantity
      )
        edits++;
    }
  }
  return edits + left.length;
}

export async function review(
  store: AppStore,
  user: string,
  body: Record<string, unknown>,
  getWeather: () => Promise<Weather> = forecast,
  ai: Ai = gemini,
) {
  // "timetable" is the plan code makes without a model.
  const mode =
    body.mode === "agent" || body.mode === "manual" ? body.mode : "timetable";
  if (body.action === "open") {
    const id = randomUUID();
    const log = createRunLog(store, id);
    log.add("request.opened", { user, mode });
    await log.flush();
    return { id };
  }
  if (body.action === "propose") {
    const id = await runOf(store, user, body.run);
    const log = createRunLog(store, id);
    const suggest = async () => {
      if (mode === "manual") return proposeByHand(store, user, body, id);
      if (mode === "timetable") return propose(store, user, body, id);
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
    };
    const work = log.phase("propose", { user, mode }, async () => {
      const proposal = await suggest();
      const holidays = holidaysIn(dates(proposal.date, proposal.until));
      if (Object.keys(holidays).length) log.add("holiday.found", { holidays });
      return proposal;
    });
    // A plan is counted at its confirm request; here only a failure is new.
    return work.catch(async (error) => {
      if (mode === "agent") await checkAlert(store);
      throw error;
    });
  }
  if (body.action === "revise") {
    const id = String(body.id);
    const before = await profile(store, user);
    const current = (await store.getPlan(id))?.plan;
    if (
      !current ||
      current.state !== "saved" ||
      current.groupId !== before.group?.id
    )
      throw new RequestError("Shared trip not found.", 404);
    if (body.confirmed !== true)
      throw new RequestError("Confirm your changes.");
    const candidate = await loadProposal(
      store,
      { ...before, user: current.creatorId },
      id,
    );
    const log = createRunLog(store, id);
    return log.phase("revise", { user }, () =>
      buildPlan(store, user, body, getWeather, before, candidate, log, ai),
    );
  }
  if (body.action !== "edit" && body.action !== "confirm")
    throw new RequestError("Invalid action.");
  const id = String(body.id);
  const before = await profile(store, user);
  // Logged from here on: the id is known to be this user's own.
  const candidate = await loadProposal(store, before, id);
  if (candidate.manual && body.action === "confirm")
    throw new RequestError("This trip is planned by hand.", 409);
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
    const catalog = withHolidays({
      ...loadCatalog(),
      weather(date) {
        const rain = Array.from(
          { length: 24 },
          (_, h) =>
            weather.hours[timestamp(date, String(h).padStart(2, "0") + ":00")],
        );
        return rain.every(Number.isFinite)
          ? { rain, holiday: null }
          : undefined;
      },
    });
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
    const shared = body.action === "revise";
    const stored = (await tx.getPlan(id))?.plan;
    if (
      shared &&
      (!stored ||
        stored.groupId !== account.group?.id ||
        stored.state !== "saved")
    )
      throw new RequestError("Shared trip not found.", 404);
    const proposal = await loadProposal(
      tx,
      shared && stored ? { ...account, user: stored.creatorId } : account,
      id,
    );
    let plan: Plan;
    let edits: number | null = null;
    if (body.action === "confirm") {
      plan = await confirm(tx, account, proposal, body, weather, generated);
    } else {
      // A trip planned by hand has no schedule before its first check.
      const current: Plan | undefined =
        stored ??
        (proposal.manual
          ? {
              ...groupFields(account),
              id,
              state: "draft",
              version: 0,
              candidateConfirmed: true,
              startPlaceId: proposal.origin,
              startsAt: timestamp(proposal.date, proposal.from),
              stops: [],
            }
          : undefined);
      if (
        !current ||
        (!shared &&
          (current.creatorId !== user || current.state !== "draft")) ||
        current.version !== body.version
      )
        throw new RequestError(
          shared
            ? "Someone saved a newer version. Your edits are still here. Compare before reloading."
            : "Draft changed. Reopen it.",
          409,
        );
      const next = {
        ...current,
        ...groupFields(account),
        creatorId: current.creatorId,
        version: current.version + 1,
        stops: body.stops,
      };
      if (!validPlan(next))
        throw new RequestError(
          "schema: Check the order, times, members and quantities.",
          422,
        );
      plan = next;
      if (!proposal.manual) edits = countEdits(current.stops, plan.stops);
    }
    const checking = performance.now();
    const data = checkedData(plan, weather);
    const { errors } = validatePlan(plan, data);
    if (
      !proposal.manual &&
      (proposal.pinned?.some(
        (id) => !plan.stops.some((stop) => stop.placeId === id),
      ) ||
        plan.stops.some(
          (stop) =>
            proposal.removed?.includes(stop.placeId) ||
            !proposal.candidates.some((c) => c.id === stop.placeId),
        ))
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
    // By hand, the draft is kept with its errors shown at each stop, as after
    // the agent. Save validates again and refuses it.
    if (
      errors.length &&
      (shared || (body.action === "edit" && !proposal.manual))
    )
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
    if (edits !== null) log.add("plan.edited", { edits });
    await tx.putPlan({ plan, data });
    if (shared)
      await tx.run(
        "INSERT INTO snapshots VALUES (?,?,?)",
        plan.id,
        plan.version,
        JSON.stringify({ plan, editedBy: user }),
      );
    return { plan, cost, errors, warning };
  });
}
