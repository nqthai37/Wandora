import "server-only";

/**
 * compute_cost: the only place a plan's money is added up for the agent.
 * Prices come from the checked data and members and caps from the session's
 * group. The model sends only places, items, members and quantities; any
 * price or total in its arguments is ignored.
 */

/** A refused tool call. `pointer` names the field, so the model can repair it. */
export class ToolArgumentError extends Error {
  constructor(
    readonly pointer: string,
    message: string,
  ) {
    super(message);
    this.name = "ToolArgumentError";
  }
}

export type CostContext = {
  /** The session's group, loaded by code. A trip alone is a group of one. */
  members: { userId: string; capVnd: number }[];
  groupBudgetVnd: number;
  /** Checked price of an item on a place's own menu, or undefined. */
  priceOf: (placeId: string, itemId: string) => number | undefined;
};

export type CostResult = {
  currency: "VND";
  members: {
    member: string;
    spentVnd: number;
    capVnd: number;
    /** How far over the lowest cap in the group (or their own, if lower). */
    overVnd: number;
  }[];
  lowestCapVnd: number;
  totalVnd: number;
  groupBudgetVnd: number;
  groupOverVnd: number;
  withinLimits: boolean;
};

const MAX_STOPS = 20;
const MAX_LINES = 40;
const MAX_QUANTITY = 20;

const isObject = (v: unknown): v is Record<string, unknown> =>
  !!v && typeof v === "object" && !Array.isArray(v);
const isId = (v: unknown): v is string =>
  typeof v === "string" && /^[A-Za-z0-9_-]{1,64}$/.test(v);
const isMoney = (v: unknown): v is number =>
  Number.isSafeInteger(v) && (v as number) >= 0;

function add(a: number, b: number, pointer: string): number {
  const sum = a + b;
  if (!Number.isSafeInteger(sum))
    throw new ToolArgumentError(pointer, "The total is too large to count.");
  return sum;
}

export function computeCost(args: unknown, context: CostContext): CostResult {
  const refuse = (pointer: string, message: string): never => {
    throw new ToolArgumentError(pointer, message);
  };
  if (context.members.length === 0)
    throw new Error("compute_cost needs the session's group members.");
  if (!isObject(args)) refuse("", "Arguments must be an object with stops.");
  const stops = (args as Record<string, unknown>).stops;
  if (!Array.isArray(stops)) refuse("/stops", "stops must be an array.");
  if ((stops as unknown[]).length > MAX_STOPS)
    refuse("/stops", `At most ${MAX_STOPS} stops.`);

  const spent = new Map(context.members.map((m) => [m.userId, 0]));

  for (const [s, stop] of (stops as unknown[]).entries()) {
    const at = `/stops/${s}`;
    if (!isObject(stop)) refuse(at, "Each stop must be an object.");
    const { placeId, selections } = stop as Record<string, unknown>;
    if (!isId(placeId)) refuse(`${at}/placeId`, "placeId must be an id.");
    if (!Array.isArray(selections))
      refuse(`${at}/selections`, "selections must be an array.");
    if ((selections as unknown[]).length > MAX_LINES)
      refuse(`${at}/selections`, `At most ${MAX_LINES} lines per stop.`);

    for (const [l, line] of (selections as unknown[]).entries()) {
      const lineAt = `${at}/selections/${l}`;
      if (!isObject(line)) refuse(lineAt, "Each line must be an object.");
      const { member, itemId, quantity } = line as Record<string, unknown>;
      if (!isId(member) || !spent.has(member))
        refuse(`${lineAt}/member`, "Not a member of this group.");
      if (!isId(itemId)) refuse(`${lineAt}/itemId`, "itemId must be an id.");
      if (
        !Number.isInteger(quantity) ||
        (quantity as number) < 1 ||
        (quantity as number) > MAX_QUANTITY
      )
        refuse(
          `${lineAt}/quantity`,
          `quantity must be a whole number from 1 to ${MAX_QUANTITY}.`,
        );
      const price = context.priceOf(placeId as string, itemId as string);
      if (price === undefined)
        refuse(`${lineAt}/itemId`, "Not on this place's checked menu.");
      if (!isMoney(price))
        refuse(`${lineAt}/itemId`, "The checked price is not valid.");
      const cost = (price as number) * (quantity as number);
      if (!Number.isSafeInteger(cost))
        refuse(lineAt, "The line total is too large to count.");
      const who = member as string;
      spent.set(who, add(spent.get(who)!, cost, lineAt));
    }
  }

  const lowestCapVnd = Math.min(...context.members.map((m) => m.capVnd));
  let totalVnd = 0;
  const members = context.members.map(({ userId, capVnd }) => {
    const spentVnd = spent.get(userId)!;
    totalVnd = add(totalVnd, spentVnd, "/stops");
    const limit = Math.min(capVnd, lowestCapVnd);
    return {
      member: userId,
      spentVnd,
      capVnd,
      overVnd: Math.max(0, spentVnd - limit),
    };
  });
  const groupOverVnd = Math.max(0, totalVnd - context.groupBudgetVnd);

  return {
    currency: "VND",
    members,
    lowestCapVnd,
    totalVnd,
    groupBudgetVnd: context.groupBudgetVnd,
    groupOverVnd,
    withinLimits: groupOverVnd === 0 && members.every((m) => m.overVnd === 0),
  };
}
