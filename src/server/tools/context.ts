import "server-only";

import type { Catalog } from "../data/catalog";
import { isDate, minutesOf } from "./stops";

/**
 * What every tool knows without the model telling it: the trip request (dates,
 * hours, starting point, members, caps, interests) and the checked data. On the
 * web it is built from the signed-in user's group; on the command line from one
 * line of the requests file. Format: travel-eval/README.md, "Requests".
 */
export type Member = { id: string; cap: number | null };

export type TripRequest = {
  id: string;
  asOf: string;
  dates: string[];
  hours: { from: string; to: string };
  startingPoint: string;
  budget:
    { kind: "individual"; amount: number } | { kind: "group"; total: number };
  /** An individual budget has one member, `me`. Ids only, never names. */
  members: Member[];
  interests: Record<string, string[]>;
};

export type ToolContext = { request: TripRequest; catalog: Catalog };

const isObject = (v: unknown): v is Record<string, unknown> =>
  !!v && typeof v === "object" && !Array.isArray(v);
const isMoney = (v: unknown): v is number =>
  Number.isSafeInteger(v) && (v as number) >= 0;
const isId = (v: unknown): v is string =>
  typeof v === "string" && /^[A-Za-z0-9_-]{1,64}$/.test(v);

export function parseTripRequest(raw: unknown): TripRequest {
  const fail = (what: string): never => {
    throw new Error(`Invalid request: ${what}`);
  };
  if (!isObject(raw)) return fail("not an object");
  const r = raw;
  if (!isId(r.id)) fail("id");
  if (!isDate(r.asOf)) fail("asOf");
  if (!Array.isArray(r.dates) || !r.dates.length || !r.dates.every(isDate))
    fail("dates");
  const hours = r.hours as Record<string, unknown>;
  const from = isObject(hours) ? minutesOf(hours.from) : null;
  const to = isObject(hours) ? minutesOf(hours.to) : null;
  if (from === null || to === null || from >= to) fail("hours");
  if (!isId(r.startingPoint)) fail("startingPoint");

  const b = r.budget as Record<string, unknown>;
  let budget: TripRequest["budget"];
  let members: Member[];
  if (isObject(b) && b.kind === "individual" && isMoney(b.amount)) {
    budget = { kind: "individual", amount: b.amount };
    members = [{ id: "me", cap: null }];
  } else if (
    isObject(b) &&
    b.kind === "group" &&
    isMoney(b.total) &&
    Array.isArray(b.members) &&
    b.members.length > 0
  ) {
    budget = { kind: "group", total: b.total };
    members = b.members.map((m) => {
      if (!isObject(m) || !isId(m.id)) return fail("budget.members");
      const cap = m.cap ?? null;
      if (cap !== null && !isMoney(cap)) return fail("budget.members cap");
      return { id: m.id, cap: cap as number | null };
    });
    if (new Set(members.map((m) => m.id)).size !== members.length)
      fail("budget.members ids repeat");
  } else return fail("budget");

  const interests: Record<string, string[]> = {};
  const rawInterests = isObject(r.interests) ? r.interests : {};
  for (const m of members) {
    const list = rawInterests[m.id];
    interests[m.id] = Array.isArray(list)
      ? list.filter((x): x is string => typeof x === "string")
      : [];
  }

  return {
    id: r.id as string,
    asOf: r.asOf as string,
    dates: [...(r.dates as string[])],
    hours: {
      from: (hours as { from: string }).from,
      to: (hours as { to: string }).to,
    },
    startingPoint: r.startingPoint as string,
    budget,
    members,
    interests,
  };
}
