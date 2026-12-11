import "server-only";

import { WEEKDAYS } from "../data/catalog";
import { strictArgs, type Check } from "./args";
import { costOfStops, type CostContext } from "./compute-cost";
import type { ToolContext } from "./context";
import { inForecastWindow, RAIN_LIMIT } from "./get-weather";
import { minutesOf, parseStops, type PlanStop } from "./stops";

/**
 * The validator: the five checks of brief section 3, with the rule names and
 * the reading of travel-eval/eval.mjs.
 *   1. every place and item exists  PLACE_NOT_FOUND, PLACE_NOT_CANDIDATE,
 *                                   ITEM_NOT_FOUND, NO_ITEM
 *   2. every stop within hours      CLOSED, OUTSIDE_REQUEST, EMPTY_DAY
 *   3. motorbike time fits the gap  TRAVEL_TIME
 *   4. spending                     OVER_AMOUNT, OVER_CAP, OVER_TOTAL
 *   5. rain                         RAIN (outdoor, above 60%, inside the 7-day window)
 * A member named in `for` who is not in the request is a SCHEMA error, and a
 * plan with a SCHEMA error is not checked further, as in the eval.
 * Money comes from costOfStops (compute_cost's code), never from the plan.
 */
export type Rule =
  | "SCHEMA"
  | "PLACE_NOT_FOUND"
  | "PLACE_NOT_CANDIDATE"
  | "ITEM_NOT_FOUND"
  | "NO_ITEM"
  | "OUTSIDE_REQUEST"
  | "CLOSED"
  | "TRAVEL_TIME"
  | "RAIN"
  | "OVER_AMOUNT"
  | "OVER_CAP"
  | "OVER_TOTAL"
  | "EMPTY_DAY";

export type Violation = {
  rule: Rule;
  /** The stop's number as the plan lists it, from 1; null for the whole plan. */
  stop: number | null;
  member?: string;
  detail: string;
};

export type Verdict = {
  ok: boolean;
  violations: Violation[];
  /** Worked out by code from the checked prices; null when a place or item is unknown. */
  perPersonCost: Record<string, number> | null;
  totalVnd: number | null;
};

const weekdayOf = (date: string) =>
  WEEKDAYS[new Date(`${date}T00:00:00Z`).getUTCDay()];
const dayNumber = (date: string) =>
  Date.parse(`${date}T00:00:00Z`) / 86_400_000;

export function costContext(ctx: ToolContext): CostContext {
  return {
    members: ctx.request.members,
    budget: ctx.request.budget,
    priceOf: ctx.catalog.priceOf,
  };
}

export function validatePlan(stops: PlanStop[], ctx: ToolContext): Verdict {
  const { request, catalog } = ctx;
  const violations: Violation[] = [];
  const add = (v: Violation) => violations.push(v);
  const memberIds = request.members.map((m) => m.id);

  // Shape beyond the stop format: members in `for` must belong to the request.
  stops.forEach((s, i) => {
    for (const line of s.items)
      for (const who of line.for ?? [])
        if (!memberIds.includes(who))
          add({
            rule: "SCHEMA",
            stop: i + 1,
            detail: `"for" names ${who}, not a member of this request.`,
          });
  });
  if (violations.length)
    return { ok: false, violations, perPersonCost: null, totalVnd: null };

  const from = minutesOf(request.hours.from)!;
  const to = minutesOf(request.hours.to)!;
  const ordered = stops
    .map((s, i) => ({
      ...s,
      n: i + 1,
      a: minutesOf(s.start)!,
      b: minutesOf(s.end)!,
      place0: catalog.places.get(s.place),
    }))
    .sort(
      (x, y) => dayNumber(x.date) - dayNumber(y.date) || x.a - y.a || x.n - y.n,
    );

  let costComplete = true;
  const priced: PlanStop[] = [];

  for (const s of ordered) {
    const at = (rule: Rule, detail: string, member?: string) =>
      add({
        rule,
        stop: s.n,
        ...(member ? { member } : {}),
        detail: `${s.place} ${s.date} ${s.start}-${s.end}: ${detail}`,
      });

    if (!request.dates.includes(s.date))
      at("OUTSIDE_REQUEST", `${s.date} is not a requested date.`);
    else if (s.a < from || s.b > to)
      at(
        "OUTSIDE_REQUEST",
        `outside the requested hours ${request.hours.from}-${request.hours.to}.`,
      );

    const p = s.place0;
    if (!p) {
      at("PLACE_NOT_FOUND", `no checked place with id ${s.place}.`);
      costComplete = false;
      continue;
    }
    if (!p.candidate)
      at(
        "PLACE_NOT_CANDIDATE",
        "the place lacks opening hours, a ticket price or a menu.",
      );

    const periods = p.hours[weekdayOf(s.date)];
    if (!periods.some(([o, c]) => o <= s.a && s.b <= c))
      at(
        "CLOSED",
        periods.length
          ? "the stop does not fit inside one opening period."
          : `closed on ${weekdayOf(s.date)}.`,
      );

    if (p.setting === "outdoor" && inForecastWindow(request.asOf, s.date)) {
      const rain = catalog.weather(s.date)?.rain;
      const wet: string[] = [];
      if (rain)
        for (let h = Math.floor(s.a / 60); h < Math.ceil(s.b / 60); h++)
          if (rain[h] > RAIN_LIMIT) wet.push(`${h}:00 ${rain[h]}%`);
      if (wet.length)
        at("RAIN", `outdoor, chance of rain above 60%: ${wet.join(", ")}.`);
    }

    const chose = new Set<string>();
    const items: PlanStop["items"] = [];
    for (const line of s.items) {
      for (const who of line.for ?? memberIds) chose.add(who);
      const item = catalog.items.get(line.item);
      if (!item || item.place !== s.place) {
        at(
          "ITEM_NOT_FOUND",
          item
            ? `${line.item} belongs to ${item.place}, not to this place.`
            : `no checked menu item ${line.item}.`,
        );
        costComplete = false;
        continue;
      }
      items.push(line);
    }
    if (p.candidate)
      for (const who of memberIds)
        if (!chose.has(who))
          at("NO_ITEM", `member ${who} chooses nothing here.`, who);
    priced.push({ ...s, items });
  }

  // Travel: each day starts from the starting point at hours.from.
  for (const date of new Set(ordered.map((s) => s.date))) {
    let prevNode: string | null = request.startingPoint;
    let prevEnd = from;
    let first = true;
    for (const s of ordered.filter((x) => x.date === date)) {
      if (!s.place0) {
        prevNode = null;
        first = false;
        continue;
      }
      if (prevNode !== null && !(first && s.a < from)) {
        const need = catalog.travelMinutes(prevNode, s.place);
        const gap = s.a - prevEnd;
        const say = (detail: string) =>
          add({
            rule: "TRAVEL_TIME",
            stop: s.n,
            detail: `${s.place}: ${detail}`,
          });
        if (need === null) say(`no known route from ${prevNode}.`);
        else if (gap < 0)
          say(`starts ${-gap} min before the previous stop ends.`);
        else if (need > gap)
          say(
            `${need} min by motorbike from ${prevNode}, but the gap is ${gap} min.`,
          );
      }
      prevNode = s.place;
      prevEnd = s.b;
      first = false;
    }
  }

  for (const date of request.dates)
    if (!ordered.some((s) => s.date === date))
      add({ rule: "EMPTY_DAY", stop: null, detail: `no stop on ${date}.` });

  // Money: the same code as compute_cost, on the places and items that exist.
  const cost = costOfStops(priced, costContext(ctx));
  const overRule: Rule =
    request.budget.kind === "individual" ? "OVER_AMOUNT" : "OVER_CAP";
  for (const m of cost.members)
    if (m.overVnd > 0)
      add({
        rule: overRule,
        stop: null,
        member: m.member,
        detail: `member ${m.member} spends ${m.spentVnd} VND, over the limit of ${m.limitVnd} VND.`,
      });
  if (request.budget.kind === "group" && cost.overTotalVnd > 0)
    add({
      rule: "OVER_TOTAL",
      stop: null,
      detail: `the group spends ${cost.totalVnd} VND, over the total of ${cost.budgetVnd} VND.`,
    });

  return {
    ok: violations.length === 0,
    violations,
    perPersonCost: costComplete ? cost.perPersonCost : null,
    totalVnd: costComplete ? cost.totalVnd : null,
  };
}

const stopsCheck: Check = {
  test: (v) => Array.isArray(v),
  expect: "a list of stops in the plan format",
};

/** validate_plan { stops }: the tool the agent calls before it hands in a draft. */
export async function validatePlanTool(args: unknown, ctx: ToolContext) {
  strictArgs(args, { required: { stops: stopsCheck } });
  return validatePlan(parseStops(args), ctx);
}
