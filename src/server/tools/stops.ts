import "server-only";

import { ToolArgumentError } from "./errors";

/**
 * The plan's stop format (travel-eval/README.md, "Plans"), shared by
 * compute_cost and validate_plan. Parsing refuses with the field it names.
 */
export type PlanStop = {
  date: string;
  place: string;
  start: string;
  end: string;
  items: { item: string; qty: number; for?: string[] }[];
};

export const MAX_STOPS = 20;
export const MAX_ITEMS = 40;
export const MAX_QTY = 20;

const isObject = (v: unknown): v is Record<string, unknown> =>
  !!v && typeof v === "object" && !Array.isArray(v);
const isId = (v: unknown): v is string =>
  typeof v === "string" && /^[A-Za-z0-9_-]{1,64}$/.test(v);

export function isDate(v: unknown): v is string {
  if (typeof v !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(v)) return false;
  const t = Date.parse(`${v}T00:00:00Z`);
  return Number.isFinite(t) && new Date(t).toISOString().slice(0, 10) === v;
}

/** "HH:MM" from 00:00 to 23:59, as minutes after midnight; null otherwise. */
export function minutesOf(v: unknown): number | null {
  const m =
    typeof v === "string" ? /^([01]\d|2[0-3]):([0-5]\d)$/.exec(v) : null;
  return m ? Number(m[1]) * 60 + Number(m[2]) : null;
}

export function parseStops(args: unknown): PlanStop[] {
  const refuse = (pointer: string, message: string): never => {
    throw new ToolArgumentError(pointer, message);
  };
  if (!isObject(args)) refuse("", "Arguments must be an object with stops.");
  const stops = (args as Record<string, unknown>).stops;
  if (!Array.isArray(stops)) refuse("/stops", "stops must be a list.");
  if ((stops as unknown[]).length > MAX_STOPS)
    refuse("/stops", `At most ${MAX_STOPS} stops.`);

  return (stops as unknown[]).map((raw, s) => {
    const at = `/stops/${s}`;
    if (!isObject(raw)) refuse(at, "Each stop must be an object.");
    const stop = raw as Record<string, unknown>;
    if (!isDate(stop.date)) refuse(`${at}/date`, "date must be YYYY-MM-DD.");
    if (!isId(stop.place)) refuse(`${at}/place`, "place must be a place id.");
    const a = minutesOf(stop.start);
    const b = minutesOf(stop.end);
    if (a === null) refuse(`${at}/start`, "start must be HH:MM.");
    if (b === null) refuse(`${at}/end`, "end must be HH:MM.");
    if ((a as number) >= (b as number))
      refuse(`${at}/end`, "end must be after start, on the same day.");
    if (!Array.isArray(stop.items))
      refuse(
        `${at}/items`,
        "items must be a list ([] when nothing is chosen).",
      );
    const raws = stop.items as unknown[];
    if (raws.length > MAX_ITEMS)
      refuse(`${at}/items`, `At most ${MAX_ITEMS} items per stop.`);

    const items = raws.map((line, i) => {
      const lineAt = `${at}/items/${i}`;
      if (!isObject(line)) refuse(lineAt, "Each item must be an object.");
      const { item, qty, for: who } = line as Record<string, unknown>;
      if (!isId(item)) refuse(`${lineAt}/item`, "item must be a menu item id.");
      const n = qty === undefined ? 1 : qty;
      if (!Number.isInteger(n) || (n as number) < 1 || (n as number) > MAX_QTY)
        refuse(
          `${lineAt}/qty`,
          `qty must be a whole number from 1 to ${MAX_QTY}.`,
        );
      if (who !== undefined) {
        if (!Array.isArray(who) || who.length === 0 || !who.every(isId))
          refuse(
            `${lineAt}/for`,
            "for must be a non-empty list of member ids.",
          );
        if (new Set(who as string[]).size !== (who as string[]).length)
          refuse(`${lineAt}/for`, "for lists a member twice.");
      }
      return {
        item: item as string,
        qty: n as number,
        ...(who === undefined ? {} : { for: [...(who as string[])] }),
      };
    });

    return {
      date: stop.date as string,
      place: stop.place as string,
      start: stop.start as string,
      end: stop.end as string,
      items,
    };
  });
}
