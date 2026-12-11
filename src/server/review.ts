import "server-only";
import { profile, RequestError } from "./accounts";
import { byId } from "./catalog";
import { confirm, groupFields, loadProposal, propose } from "./proposals";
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
  if (body.action === "propose") return propose(store, user, body);
  if (body.action !== "edit" && body.action !== "confirm")
    throw new RequestError("Invalid action.");
  const id = String(body.id);
  loadProposal(store, profile(store, user), id);
  const weather = await getWeather();
  return store.transaction(() => {
    const account = profile(store, user);
    const proposal = loadProposal(store, account, id);
    let plan: Plan;
    if (body.action === "confirm") {
      plan = confirm(store, account, proposal, body, weather);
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
          placeId: s.placeId,
          selections: s.selections.map((l) => ({
            member: l.userId,
            itemId: l.itemId,
            quantity: l.quantity,
          })),
        })),
      },
      {
        ...groupFields(account),
        priceOf: (id, item) =>
          byId.get(id)?.menu.find((m) => m.id === item)?.priceVnd,
      },
    );
    store.putPlan({ plan, data });
    return { plan, cost, errors };
  });
}
