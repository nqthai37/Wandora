import "server-only";

import { openFirst, openOnHoliday } from "../../shared/holidays";
import { WEEKDAYS, type Period, type Place } from "../data/catalog";
import { intBetween, oneOf, strictArgs, text, type Check } from "./args";
import type { ToolContext } from "./context";
import { ToolArgumentError } from "./errors";
import { isDate, minutesOf } from "./stops";

/**
 * search_places { type?, district?, setting?, date?, time?, priceLevel? }:
 * the checked places that match, candidates only (hours, ticket price and a
 * menu item known). With a date, a place must be open some time that weekday;
 * with a time too, open at that minute in one of its periods (a midday break
 * counts, and a period past midnight belongs to the next morning). A time with
 * no date uses the first requested date. Places matching most of the trip's
 * interests come first, each with its menu, so the agent needs few calls. On a
 * public holiday, places known to open that day come before the others.
 */
export const MAX_RESULTS = 30;

const dateCheck: Check = { test: isDate, expect: "a date YYYY-MM-DD" };
const timeCheck: Check = {
  test: (v) => minutesOf(v) !== null,
  expect: "a time HH:MM",
};

const hhmm = (n: number) =>
  `${String(Math.floor(n / 60)).padStart(2, "0")}:${String(n % 60).padStart(2, "0")}`;
const weekdayOf = (date: string) =>
  WEEKDAYS[new Date(`${date}T00:00:00Z`).getUTCDay()];

export async function searchPlaces(args: unknown, ctx: ToolContext) {
  const a = strictArgs(args, {
    optional: {
      type: text,
      district: text,
      setting: oneOf("indoor", "outdoor"),
      date: dateCheck,
      time: timeCheck,
      priceLevel: intBetween(1, 4),
    },
  }) as {
    type?: string;
    district?: string;
    setting?: "indoor" | "outdoor";
    date?: string;
    time?: string;
    priceLevel?: number;
  };

  const candidates = [...ctx.catalog.places.values()].filter(
    (p) => p.candidate,
  );
  const types = [...new Set(candidates.map((p) => p.type))].sort();
  const districts = [...new Set(candidates.map((p) => p.district))].sort();
  if (a.type !== undefined && !types.includes(a.type))
    throw new ToolArgumentError(
      "/type",
      `type must be one of ${types.join(", ")}.`,
    );
  if (a.district !== undefined && !districts.includes(a.district))
    throw new ToolArgumentError(
      "/district",
      `district must be one of ${districts.join(", ")}.`,
    );

  const date =
    a.date ?? (a.time !== undefined ? ctx.request.dates[0] : undefined);
  const day = date ? weekdayOf(date) : undefined;
  const at = a.time !== undefined ? minutesOf(a.time)! : undefined;
  const openThen = (p: Place) => {
    if (!day) return true;
    const periods: Period[] = p.hours[day];
    return at === undefined
      ? periods.length > 0
      : periods.some(([open, close]) => open <= at && at < close);
  };

  // Most of the trip's interests first (every member's), so one search is enough.
  const wanted = new Set(Object.values(ctx.request.interests).flat());
  const score = (p: Place) => p.interests.filter((i) => wanted.has(i)).length;
  const matches = candidates.filter(
    (p) =>
      (a.type === undefined || p.type === a.type) &&
      (a.district === undefined || p.district === a.district) &&
      (a.setting === undefined || p.setting === a.setting) &&
      (a.priceLevel === undefined || p.priceLevel === a.priceLevel) &&
      openThen(p),
  );
  matches.sort((x, y) => score(y) - score(x)); // stable: ties keep id order

  const holidays = (date ? [date] : ctx.request.dates).filter(
    (d) => ctx.catalog.weather(d)?.holiday,
  );
  const listed = openFirst(matches, holidays);

  return {
    count: matches.length,
    ...(holidays.length
      ? {
          holiday: ctx.catalog.weather(holidays[0])!.holiday,
          holidayNote:
            "Public holiday: prefer places with openOnHoliday true. Holiday hours of the others are not confirmed.",
        }
      : {}),
    ...(matches.length > MAX_RESULTS
      ? {
          note: `Showing ${MAX_RESULTS} of ${matches.length}. Narrow the search.`,
        }
      : {}),
    places: listed.slice(0, MAX_RESULTS).map((p) => ({
      id: p.id,
      name: p.nameEn ?? p.name,
      type: p.type,
      district: p.district,
      setting: p.setting,
      priceLevel: p.priceLevel,
      durationMin: p.durationMin,
      interests: p.interests,
      ...(holidays.length
        ? { openOnHoliday: holidays.every((d) => openOnHoliday(p.id, d)) }
        : {}),
      ...(day
        ? { openOnDate: p.hours[day].map(([o, c]) => [hhmm(o), hhmm(c)]) }
        : {}),
      menu: ctx.catalog
        .menuOf(p.id)
        .map((m) => ({ item: m.id, kind: m.kind, price: m.price })),
    })),
  };
}
