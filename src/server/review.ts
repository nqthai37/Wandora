import "server-only";
import { profile, RequestError } from "./accounts";
import { proposeWithAgent } from "./candidate-review";
import { byId } from "./catalog";
import { geminiFromEnv } from "./agent/gemini-client";
import { planTrip } from "./agent/plan-trip";
import { loadCatalog } from "./data/catalog";
import {
  dates,
  selection,
  timestamp,
  confirm,
  groupFields,
  loadProposal,
  propose,
} from "./proposals";
import { checkedData, forecast, type Weather } from "./product-validator";
import { validPlan, validatePlan } from "./plans/validate";
import { computeCost } from "./tools/compute-cost";
import type { PlanStore } from "./plans/store";
import type { Plan } from "./plans/types";

export function readPlans(
  store: PlanStore,
  user: string,
  _body: unknown,
  url: URL,
) {
  const { group } = profile(store, user);
  if (!group) return [];
  const id = url.searchParams.get("id");
  const rows = store.database
    .prepare(
      `SELECT json_extract(payload,'$.plan') AS plan FROM plans
WHERE json_extract(payload,'$.plan.groupId')=? AND
(json_extract(payload,'$.plan.state')='saved' OR json_extract(payload,'$.plan.creatorId')=?)
AND (? IS NULL OR id=?) ORDER BY rowid DESC`,
    )
    .all(group.id, user, id, id);
  return rows.map((row) => JSON.parse(String(row.plan)) as Plan);
}
export async function review(
  store: PlanStore,
  user: string,
  body: Record<string, unknown>,
  getWeather: () => Promise<Weather> = forecast,
) {
  if (body.action === "propose")
    return body.mode === "agent"
      ? proposeWithAgent(store, user, body)
      : propose(store, user, body);
  if (body.action !== "edit" && body.action !== "confirm")
    throw new RequestError("Invalid action.");
  const id = String(body.id);
  const before = profile(store, user);
  const candidate = loadProposal(store, before, id);
  const resumed = Date.now();
  const weather = await getWeather();
  let generated: Plan["stops"] | undefined;
  let warning: string | null = null;
  if (body.action === "confirm" && (candidate.usage || body.mode === "agent")) {
    const { pinned, removed } = selection(candidate, body);
    if (!process.env.GEMINI_API_KEY || !process.env.GEMINI_MODEL)
      throw new RequestError(
        "AI planning needs a model configured on the server.",
        503,
      );
    const catalog = { ...loadCatalog() };
    catalog.weather = (date) => {
      const rain = Array.from(
        { length: 24 },
        (_, h) =>
          weather.hours[timestamp(date, String(h).padStart(2, "0") + ":00")],
      );
      return rain.every(Number.isFinite) ? { rain, holiday: null } : undefined;
    };
    const result = await planTrip({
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
      model: geminiFromEnv(),
      selection: {
        frame: candidate.frame,
        allowed: candidate.candidates
          .map((c) => c.id)
          .filter((id) => !removed.includes(id)),
        pinned,
      },
    });
    if (!result.draft)
      throw new RequestError(result.warning ?? "No draft returned.", 422);
    warning = result.warning;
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
  return store.transaction(() => {
    const account = profile(store, user);
    const proposal = loadProposal(store, account, id);
    let plan: Plan;
    if (body.action === "confirm") {
      plan = confirm(store, account, proposal, body, weather, generated);
    } else {
      const current = store.getPlan(id)?.plan;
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
    store.putPlan({ plan, data });
    return { plan, cost, errors, warning };
  });
}
