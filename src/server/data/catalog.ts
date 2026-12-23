import "server-only";

import { readFileSync } from "node:fs";
import { join, resolve } from "node:path";

/**
 * The checked place data, read once from a data folder in the product owners'
 * format (data/README.md) plus weather.json in the eval's format. Fields are
 * renamed to the eval's names (type, setting, ...). Opening hours become
 * minutes after midnight per weekday, and a closing time past 24:00 is split the
 * way eval.mjs splits it: until 24:00 that day, then 00:00 to the rest the next.
 */

export const WEEKDAYS = ["sun", "mon", "tue", "wed", "thu", "fri", "sat"] as const;
export type Weekday = (typeof WEEKDAYS)[number];
const DAY_ORDER: Weekday[] = ["mon", "tue", "wed", "thu", "fri", "sat", "sun"];

export type Period = [open: number, close: number];

export type Place = {
  id: string;
  name: string;
  nameEn: string | null;
  type: string;
  district: string;
  setting: "indoor" | "outdoor";
  priceLevel: number | null;
  durationMin: number | null;
  interests: string[];
  description: string | null;
  address: string | null;
  lat: number | null;
  lon: number | null;
  hours: Record<Weekday, Period[]>;
  hoursNote: string | null;
  /** Entry ticket for display; the cost comes from menu items only. Null = unknown. */
  ticketPrice: number | null;
  /** Has opening hours, a known ticket price and at least one menu item. */
  candidate: boolean;
  /** The raw record, for the detail page (photos, sources). */
  raw: Record<string, unknown>;
};

export type MenuItem = {
  id: string;
  place: string;
  name: string;
  kind: string;
  price: number;
};

export type WeatherDay = {
  holiday: string | null;
  /** 24 hourly values, or empty when only the holiday is known. */
  rain: number[];
};

export type Catalog = {
  places: Map<string, Place>;
  items: Map<string, MenuItem>;
  menuOf: (place: string) => MenuItem[];
  priceOf: (place: string, item: string) => number | undefined;
  travelMinutes: (from: string, to: string) => number | null;
  weather: (date: string) => WeatherDay | undefined;
};

type RawData = {
  places: unknown;
  menu: unknown;
  matrix: unknown;
  weather: unknown;
};

const isObject = (v: unknown): v is Record<string, unknown> =>
  !!v && typeof v === "object" && !Array.isArray(v);
const str = (v: unknown) => (typeof v === "string" ? v : null);
const num = (v: unknown) => (typeof v === "number" && Number.isFinite(v) ? v : null);

function clock(v: unknown): number | null {
  const m = typeof v === "string" ? /^(\d\d):([0-5]\d)$/.exec(v) : null;
  const n = m ? Number(m[1]) * 60 + Number(m[2]) : null;
  return n !== null && n <= 2880 ? n : null;
}

function emptyWeek(): Record<Weekday, Period[]> {
  return { sun: [], mon: [], tue: [], wed: [], thu: [], fri: [], sat: [] };
}

function readHours(value: unknown, where: string): Record<Weekday, Period[]> | null {
  if (value === null || value === undefined) return null;
  if (!isObject(value)) throw new Error(`${where}: opening_hours must be an object`);
  const out = emptyWeek();
  DAY_ORDER.forEach((day, i) => {
    const periods = value[day];
    if (!Array.isArray(periods)) throw new Error(`${where}: opening_hours.${day} must be a list`);
    for (const period of periods) {
      const o = Array.isArray(period) ? clock(period[0]) : null;
      const c = Array.isArray(period) ? clock(period[1]) : null;
      if (o === null || c === null || o >= c || o >= 1440)
        throw new Error(`${where}: bad opening period ${JSON.stringify(period)} on ${day}`);
      out[day].push([o, Math.min(c, 1440)]);
      if (c > 1440) out[DAY_ORDER[(i + 1) % 7]].push([0, c - 1440]);
    }
  });
  for (const day of WEEKDAYS) out[day].sort((a, b) => a[0] - b[0]);
  return out;
}

export function buildCatalog(raw: RawData): Catalog {
  if (!Array.isArray(raw.menu)) throw new Error("menu_items.json must be a list");
  const items = new Map<string, MenuItem>();
  const byPlace = new Map<string, MenuItem[]>();
  for (const [i, m] of raw.menu.entries()) {
    const id = isObject(m) ? str(m.item_id) : null;
    const place = isObject(m) ? str(m.place_id) : null;
    const price = isObject(m) ? m.price_vnd : null;
    if (!id || !place || !Number.isSafeInteger(price) || (price as number) < 0)
      throw new Error(`menu_items.json[${i}] is not a valid item`);
    const item: MenuItem = {
      id,
      place,
      name: str((m as Record<string, unknown>).name) ?? id,
      kind: str((m as Record<string, unknown>).kind) ?? "other",
      price: price as number,
    };
    items.set(id, item);
    byPlace.set(place, [...(byPlace.get(place) ?? []), item]);
  }

  if (!Array.isArray(raw.places)) throw new Error("places.json must be a list");
  const places = new Map<string, Place>();
  for (const [i, p] of raw.places.entries()) {
    if (!isObject(p) || !str(p.id)) throw new Error(`places.json[${i}] has no id`);
    const id = p.id as string;
    const where = `places.json (${id})`;
    const hours = readHours(p.opening_hours, where);
    const setting = p.indoor_outdoor === "outdoor" ? "outdoor" : "indoor";
    places.set(id, {
      id,
      name: str(p.name) ?? id,
      nameEn: str(p.name_en),
      type: str(p.category) ?? "other",
      district: str(p.district) ?? "",
      setting,
      priceLevel: num(p.price_level),
      durationMin: num(p.typical_duration_min),
      interests: Array.isArray(p.interests) ? p.interests.filter((x) => typeof x === "string") : [],
      description: str(p.description),
      address: str(p.address),
      lat: num(p.lat),
      lon: num(p.lon),
      hours: hours ?? emptyWeek(),
      hoursNote: str(p.opening_hours_note),
      ticketPrice: Number.isSafeInteger(p.ticket_price_vnd)
        ? (p.ticket_price_vnd as number)
        : null,
      candidate:
        hours !== null &&
        Number.isSafeInteger(p.ticket_price_vnd) &&
        (byPlace.get(id)?.length ?? 0) > 0,
      raw: p,
    });
  }

  const matrix = raw.matrix;
  if (!isObject(matrix) || !Array.isArray(matrix.place_ids) || !Array.isArray(matrix.minutes))
    throw new Error("travel_time_matrix.json must have place_ids and minutes");
  const index = new Map((matrix.place_ids as unknown[]).map((id, i) => [String(id), i]));
  const minutes = matrix.minutes as unknown[][];

  const days = isObject(raw.weather) && isObject(raw.weather.days) ? raw.weather.days : {};
  const weather = new Map<string, WeatherDay>();
  for (const [date, day] of Object.entries(days)) {
    if (!isObject(day) || !Array.isArray(day.rain) || day.rain.length !== 24)
      throw new Error(`weather.json: ${date} needs 24 hourly values`);
    weather.set(date, {
      holiday: str(day.holiday),
      rain: day.rain.map((r) => Number(r)),
    });
  }

  return {
    places,
    items,
    menuOf: (place) => [...(byPlace.get(place) ?? [])],
    priceOf: (place, item) => {
      const found = items.get(item);
      return found && found.place === place ? found.price : undefined;
    },
    travelMinutes: (from, to) => {
      const a = index.get(from);
      const b = index.get(to);
      if (a === undefined || b === undefined) return null;
      const m = minutes[a]?.[b];
      return typeof m === "number" && Number.isFinite(m) ? m : null;
    },
    weather: (date) => weather.get(date),
  };
}

const cache = new Map<string, Catalog>();

/** Reads a data folder once per process. Default: ./data. */
export function loadCatalog(dir = join(process.cwd(), "data")): Catalog {
  const key = resolve(dir);
  const cached = cache.get(key);
  if (cached) return cached;
  // CLI fixtures may live anywhere. Web routes only need the packaged data folder.
  const read = (file: string) => JSON.parse(readFileSync(/* turbopackIgnore: true */ join(key, file), "utf8"));
  const catalog = buildCatalog({
    places: read("places.json"),
    menu: read("menu_items.json"),
    matrix: read("travel_time_matrix.json"),
    weather: read("weather.json"),
  });
  cache.set(key, catalog);
  return catalog;
}
