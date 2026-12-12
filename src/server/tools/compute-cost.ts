import "server-only";

import { ToolArgumentError } from "./errors";
import { parseStops, type PlanStop } from "./stops";

export { ToolArgumentError };

/**
 * compute_cost: the only place a plan's money is added up for the agent.
 * Arguments: { stops } in the plan format of travel-eval/README.md.
 * Prices come from the checked data; members, caps and the budget come from the
 * request in the session. Any price or total in the model's arguments is ignored.
 * Spending is read the way eval.mjs reads it: an individual stays within the
 * amount; in a group every member stays within the lowest cap set in the group
 * (whatever their own), and the group within its total; with no caps at all,
 * only the total binds.
 */

export type CostContext = {
  members: { id: string; cap: number | null }[];
  budget:
    { kind: "individual"; amount: number } | { kind: "group"; total: number };
  /** Checked price of an item on that place's own menu, or undefined. */
  priceOf: (place: string, item: string) => number | undefined;
  /** Entry ticket charged to everyone per stop. 0 in the product owners' data, where the ticket is a menu item. */
  ticketOf?: (place: string) => number | undefined;
};

export type CostResult = {
  currency: "VND";
  /** Same shape as a plan's perPersonCost. */
  perPersonCost: Record<string, number>;
  members: {
    member: string;
    spentVnd: number;
    /** The amount, or the lowest cap in the group; null when only the total binds. */
    limitVnd: number | null;
    overVnd: number;
  }[];
  totalVnd: number;
  budgetVnd: number;
  overTotalVnd: number;
  /** Members who choose nothing at a stop (eval rule NO_ITEM). Stops count from 1. */
  membersWithoutItem: { stop: number; member: string }[];
  withinLimits: boolean;
};

const isMoney = (v: unknown): v is number =>
  Number.isSafeInteger(v) && (v as number) >= 0;

function add(a: number, b: number, pointer: string): number {
  const sum = a + b;
  if (!Number.isSafeInteger(sum))
    throw new ToolArgumentError(pointer, "The total is too large to count.");
  return sum;
}

export function costOfStops(
  stops: PlanStop[],
  context: CostContext,
): CostResult {
  const ids = context.members.map((m) => m.id);
  if (ids.length === 0)
    throw new Error("compute_cost needs the request's members.");
  const spent = new Map(ids.map((id) => [id, 0]));
  const membersWithoutItem: CostResult["membersWithoutItem"] = [];

  for (const [s, stop] of stops.entries()) {
    const at = `/stops/${s}`;
    const ticket = context.ticketOf ? context.ticketOf(stop.place) : 0;
    if (ticket === undefined)
      throw new ToolArgumentError(`${at}/place`, "Not a checked place.");
    if (!isMoney(ticket))
      throw new ToolArgumentError(
        `${at}/place`,
        "The ticket price is not valid.",
      );
    for (const id of ids) spent.set(id, add(spent.get(id)!, ticket, at));

    const chose = new Set<string>();
    for (const [i, line] of stop.items.entries()) {
      const lineAt = `${at}/items/${i}`;
      const who = line.for ?? ids;
      for (const id of who)
        if (!spent.has(id))
          throw new ToolArgumentError(
            `${lineAt}/for`,
            "Not a member of this request.",
          );
      const price = context.priceOf(stop.place, line.item);
      if (price === undefined)
        throw new ToolArgumentError(
          `${lineAt}/item`,
          "Not on this place's checked menu.",
        );
      if (!isMoney(price))
        throw new ToolArgumentError(
          `${lineAt}/item`,
          "The checked price is not valid.",
        );
      const each = price * line.qty;
      if (!Number.isSafeInteger(each))
        throw new ToolArgumentError(
          lineAt,
          "The line total is too large to count.",
        );
      for (const id of who) {
        spent.set(id, add(spent.get(id)!, each, lineAt));
        chose.add(id);
      }
    }
    for (const id of ids)
      if (!chose.has(id)) membersWithoutItem.push({ stop: s + 1, member: id });
  }

  const caps = context.members
    .map((m) => m.cap)
    .filter((c): c is number => c !== null);
  const limit =
    context.budget.kind === "individual"
      ? context.budget.amount
      : caps.length
        ? Math.min(...caps)
        : null;
  const budgetVnd =
    context.budget.kind === "individual"
      ? context.budget.amount
      : context.budget.total;

  let totalVnd = 0;
  const members = ids.map((id) => {
    const spentVnd = spent.get(id)!;
    totalVnd = add(totalVnd, spentVnd, "/stops");
    return {
      member: id,
      spentVnd,
      limitVnd: limit,
      overVnd: limit === null ? 0 : Math.max(0, spentVnd - limit),
    };
  });
  const overTotalVnd = Math.max(0, totalVnd - budgetVnd);

  return {
    currency: "VND",
    perPersonCost: Object.fromEntries(
      members.map((m) => [m.member, m.spentVnd]),
    ),
    members,
    totalVnd,
    budgetVnd,
    overTotalVnd,
    membersWithoutItem,
    withinLimits: overTotalVnd === 0 && members.every((m) => m.overVnd === 0),
  };
}

export function computeCost(args: unknown, context: CostContext): CostResult {
  return costOfStops(parseStops(args), context);
}
