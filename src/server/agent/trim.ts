import "server-only";

import { costOfStops } from "../tools/compute-cost";
import type { ToolContext } from "../tools/context";
import type { PlanStop } from "../tools/stops";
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
 * The result may have fewer stops, or none (EMPTY_DAY), but never breaks a
 * cap, the amount or the group total. A draft that passes is returned as is.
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
    if (!verdict.violations.some((v) => MONEY.has(v.rule))) return current;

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
  return validatePlan(current, ctx).violations.some((v) => MONEY.has(v.rule))
    ? []
    : current;
}
