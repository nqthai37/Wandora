import "server-only";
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
const FORECAST_URL =
  "https://api.open-meteo.com/v1/forecast?latitude=10.7769&longitude=106.7009&hourly=precipitation_probability&timezone=Asia%2FHo_Chi_Minh&forecast_days=7";
const FRESH_MS = 30 * 60_000;
const USABLE_MS = 24 * 3_600_000;

async function download(): Promise<Weather["hours"]> {
  const response = await fetch(FORECAST_URL, {
    cache: "no-store",
    signal: AbortSignal.timeout(5000),
  });
  if (!response.ok) throw new Error(`HTTP ${response.status}`);
  const { hourly } = await response.json();
  return Object.fromEntries(
    hourly.time.map((time: string, i: number) => [
      time + ":00+07:00",
      hourly.precipitation_probability[i],
    ]),
  );
}

/**
 * The live forecast. The last good one is kept in the database, because the
 * host sleeps and forgets its memory. When the service fails twice, a copy of
 * the last 24 hours is used; without one, missing hours block outdoor stops.
 */
export async function forecast(store: AppStore, log: RunLog): Promise<Weather> {
  const now = Date.now();
  const forecastStart = new Date(now + 7 * 3_600_000)
    .toISOString()
    .slice(0, 10);
  const row = await store.get(
    "SELECT at, hours FROM forecasts WHERE id='hcmc'",
  );
  const at = String(row?.at);
  const age = row ? now - Date.parse(at) : Infinity;
  const copy = () => JSON.parse(String(row?.hours)) as Weather["hours"];
  if (age < FRESH_MS) return { forecastStart, hours: copy() };
  try {
    const hours = await download().catch(download);
    await store.run(
      `INSERT INTO forecasts(id, at, hours) VALUES ('hcmc',?,?)
ON CONFLICT (id) DO UPDATE SET at=excluded.at, hours=excluded.hours`,
      new Date(now).toISOString(),
      JSON.stringify(hours),
    );
    return { forecastStart, hours };
  } catch (error) {
    const usable = age < USABLE_MS;
    log.add("forecast.failed", {
      level: usable ? "warn" : "error",
      error: errorText(error),
      ...(usable ? { copyFrom: at } : {}),
    });
    return { forecastStart, hours: usable ? copy() : {} };
  }
}
