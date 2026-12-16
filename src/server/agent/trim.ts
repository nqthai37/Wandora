import "server-only";

import { costOfStops } from "../tools/compute-cost";
import type { ToolContext } from "../tools/context";
import { minutesOf, type PlanStop } from "../tools/stops";
import { costContext, validatePlan } from "../tools/validate-plan";

const MONEY = new Set(["OVER_AMOUNT", "OVER_CAP", "OVER_TOTAL"]);

/**
 * Brings a draft back inside the validator's rules, in code, after the agent
 * stops at a limit with a draft that still breaks one, on the command line,
 * where no person reviews the draft before it is the plan (brief, section 3: the
 * validator runs last; no plan over a cap or the total). The model is not
 * asked again: this only removes or cheapens, never adds.
 *
 * 1. A stop the validator names (closed, rain, travel time, an unknown item...)
 *    is dropped.
 * 2. While money is over, the costliest stop takes its place's cheapest item
 *    for everyone; if it already has, it is dropped.
 *
 * 3. If the model's draft had stops, a requested day left with none gets one,
 *    chosen by code: a place that fits the interests first, then the
 *    cheapest, each try checked by the validator. A model that gave no stops
 *    at all still gives an empty plan: code does not plan in its place.
 *
 * The result never breaks a cap, the amount or the group total. A draft that
 * passes is returned as is.
 */
export function trimToRules(stops: PlanStop[], ctx: ToolContext): PlanStop[] {
  let current = stops;
  // Each round drops a stop or cheapens one for good, so this always ends.
  for (let round = 0; round <= 2 * stops.length + 1; round++) {
    const verdict = validatePlan(current, ctx);
    if (verdict.ok) return current;

    const named = new Set(
      verdict.violations
        .filter((v) => v.stop !== null && !MONEY.has(v.rule))
        .map((v) => v.stop as number),
    );
    if (named.size) {
      current = current.filter((_, i) => !named.has(i + 1));
      continue;
    }
    if (!verdict.violations.some((v) => MONEY.has(v.rule)))
      return fillEmptyDays(current, ctx, stops.length > 0);

    const costOf = (s: PlanStop) => costOfStops([s], costContext(ctx)).totalVnd;
    let dearest = 0;
    current.forEach((s, i) => {
      if (costOf(s) > costOf(current[dearest])) dearest = i;
    });
    const stop = current[dearest];
    const cheapest = [...ctx.catalog.menuOf(stop.place)].sort(
      (a, b) => a.price - b.price,
    )[0];
    const cheap: PlanStop = {
      ...stop,
      items: cheapest ? [{ item: cheapest.id, qty: 1 }] : [],
    };
    current =
      cheapest && costOf(cheap) < costOf(stop)
        ? current.map((s, i) => (i === dearest ? cheap : s))
        : current.filter((_, i) => i !== dearest);
  }
  // Unreachable in practice; never hand back money that is over.
  return fillEmptyDays(
    validatePlan(current, ctx).violations.some((v) => MONEY.has(v.rule))
      ? []
      : current,
    ctx,
    stops.length > 0,
  );
}

/**
 * The command line's last resort when the model gave no stops at all (it
 * used every tool call, or failed): one valid stop a day, chosen by code as in
 * step 3 above. The run line marks such a plan as a fallback.
 */
export function planEmptyDays(stops: PlanStop[], ctx: ToolContext): PlanStop[] {
  return fillEmptyDays(stops, ctx, true);
}

const STOP_MINUTES = 60;
const hhmm = (n: number) =>
  `${String(Math.floor(n / 60)).padStart(2, "0")}:${String(n % 60).padStart(2, "0")}`;

/** One stop on each requested day that has none, kept only if every rule holds. */
function fillEmptyDays(
  stops: PlanStop[],
  ctx: ToolContext,
  drafted: boolean,
): PlanStop[] {
  if (!drafted) return stops;
  const { request, catalog } = ctx;
  const from = minutesOf(request.hours.from)!;
  const to = minutesOf(request.hours.to)!;
  const wanted = new Set(Object.values(request.interests).flat());
  const ranked = [...catalog.places.values()]
    .filter((p) => p.candidate)
    .map((p) => ({
      id: p.id,
      fit: p.interests.filter((i) => wanted.has(i)).length,
      item: [...catalog.menuOf(p.id)].sort((a, b) => a.price - b.price)[0],
    }))
    .filter((p) => p.item)
    .sort(
      (a, b) =>
        b.fit - a.fit ||
        a.item.price - b.item.price ||
        a.id.localeCompare(b.id),
    );
  const onlyEmptyDays = (plan: PlanStop[]) =>
    validatePlan(plan, ctx).violations.every((v) => v.rule === "EMPTY_DAY");

  let plan = stops;
  for (const date of request.dates) {
    if (plan.some((s) => s.date === date)) continue;
    search: for (const p of ranked) {
      const travel = catalog.travelMinutes(request.startingPoint, p.id);
      if (travel === null) continue;
      for (let at = from + travel; at + STOP_MINUTES <= to; at += 30) {
        const next = [
          ...plan,
          {
            date,
            place: p.id,
            start: hhmm(at),
            end: hhmm(at + STOP_MINUTES),
            items: [{ item: p.item.id, qty: 1 }],
          },
        ];
        if (onlyEmptyDays(next)) {
          plan = next;
          break search;
        }
      }
    }
  }
  return plan;
}
