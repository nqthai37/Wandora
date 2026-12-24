import "server-only";
import {
  downloadForecast,
  readForecast,
  type Forecast,
} from "../shared/forecast";
import { holidayOn } from "../shared/holidays";
import { byId, travel } from "./catalog";
import type { Catalog } from "./data/catalog";
import type { DraftCheck } from "./agent/loop";
import type { AppStore } from "./plans/store";
import type { CheckedData, Plan } from "./plans/types";
import { validPlan, validatePlan } from "./plans/validate";
import { errorText, type RunLog } from "./run-log";
export type Weather = CheckedData["weather"];
export function checkedData(plan: Plan, weather: Weather): CheckedData {
  const data: CheckedData = {
    source: "published",
    weather,
    places: {},
    travelMinutes: {},
  };
  let from = plan.startPlaceId;
  let lastDate = "";
  for (const { placeId, startsAt } of plan.stops) {
    const date = startsAt.slice(0, 10);
    if (date !== lastDate) from = plan.startPlaceId;
    lastDate = date;
    const place = byId.get(placeId);
    if (place)
      data.places[placeId] = {
        indoors: place.indoors,
        hours: place.hours,
        menu: place.menu,
      };
    const duration = travel(from, placeId);
    if (duration !== undefined)
      data.travelMinutes[from + ":" + placeId] = duration;
    from = placeId;
  }
  return data;
}
/** The web planner's data: public holidays too, which weather.json lacks. */
export const withHolidays = (catalog: Catalog): Catalog => ({
  ...catalog,
  weather(date) {
    const day = catalog.weather(date);
    const holiday = holidayOn(date);
    return holiday ? { rain: day?.rain ?? [], holiday } : day;
  },
});
export function checkDraft(base: Plan, weather: Weather): DraftCheck {
  return async (draft, session) => {
    if (
      !validPlan(draft) ||
      session.userId !== base.creatorId ||
      session.groupId !== base.groupId
    )
      return {
        ok: false,
        violations: [
          { rule: "schema", detail: "Expected a plan for this session." },
        ],
      };
    const plan = { ...base, stops: draft.stops };
    const { errors } = validatePlan(plan, checkedData(plan, weather));
    return {
      ok: !errors.length,
      violations: errors.map((e) => ({ rule: e.code, detail: e.detail })),
    };
  };
}
/** The same forecast, written by .github/workflows/forecast.yml. */
const PUBLISHED = [
  "https://raw.githubusercontent.com/nqthai37/Wandora/forecast-data/forecast.json",
  "https://cdn.jsdelivr.net/gh/nqthai37/Wandora@forecast-data/forecast.json",
];
const FRESH_MS = 30 * 60_000;
const USABLE_MS = 24 * 3_600_000;

async function published(): Promise<Forecast | undefined> {
  for (const url of PUBLISHED) {
    const file = await fetch(url, {
      cache: "no-store",
      signal: AbortSignal.timeout(5000),
    })
      .then((response) => (response.ok ? response.json() : null))
      .catch(() => null);
    const copy = readForecast(file);
    if (copy) return copy;
  }
}

/**
 * The live forecast. The host shares its internet address with other sites, so
 * the service can refuse it (HTTP 429). Then the newest copy of the last 24
 * hours is used: the published file, or the last good one from the database.
 * Without one, missing hours block outdoor stops.
 */
export async function forecast(store: AppStore, log: RunLog): Promise<Weather> {
  const now = Date.now();
  const forecastStart = new Date(now + 7 * 3_600_000)
    .toISOString()
    .slice(0, 10);
  const row = await store.get(
    "SELECT at, hours FROM forecasts WHERE id='hcmc'",
  );
  const stored = row && {
    at: String(row.at),
    hours: JSON.parse(String(row.hours)) as Weather["hours"],
  };
  const age = (copy: Forecast) => now - Date.parse(copy.at);
  if (stored && age(stored) < FRESH_MS)
    return { forecastStart, hours: stored.hours };
  const keep = (copy: Forecast) =>
    store
      .run(
        `INSERT INTO forecasts(id, at, hours) VALUES ('hcmc',?,?)
ON CONFLICT (id) DO UPDATE SET at=excluded.at, hours=excluded.hours`,
        copy.at,
        JSON.stringify(copy.hours),
      )
      .catch((error) =>
        log.add("forecast.failed", {
          level: "warn",
          error: "Not stored: " + errorText(error),
        }),
      );
  try {
    const hours = await downloadForecast().catch((error) => {
      // Asking again at once cannot help against a request limit.
      if (errorText(error).startsWith("HTTP 429")) throw error;
      return downloadForecast();
    });
    await keep({ at: new Date(now).toISOString(), hours });
    return { forecastStart, hours };
  } catch (error) {
    const file = await published();
    const [copy] = [file, stored]
      .filter((c) => c !== undefined)
      .filter((c) => age(c) >= 0 && age(c) < USABLE_MS)
      .sort((a, b) => age(a) - age(b));
    if (copy && copy === file) await keep(copy);
    log.add("forecast.failed", {
      level: copy ? "warn" : "error",
      error: errorText(error),
      ...(copy ? { copyFrom: copy.at } : {}),
    });
    return { forecastStart, hours: copy?.hours ?? {} };
  }
}
