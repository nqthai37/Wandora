import "server-only";
import { holidayOn } from "../shared/holidays";
import { byId, travel } from "./catalog";
import type { Catalog } from "./data/catalog";
import type { DraftCheck } from "./agent/loop";
import type { CheckedData, Plan } from "./plans/types";
import { validPlan, validatePlan } from "./plans/validate";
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
export async function forecast(): Promise<Weather> {
  const date = new Date(Date.now() + 7 * 3600000).toISOString().slice(0, 10);
  const weather: Weather = { forecastStart: date, hours: {} };
  try {
    const response = await fetch(
      "https://api.open-meteo.com/v1/forecast?latitude=10.7769&longitude=106.7009&hourly=precipitation_probability&timezone=Asia%2FHo_Chi_Minh&forecast_days=7",
      { next: { revalidate: 1800 }, signal: AbortSignal.timeout(5000) },
    );
    if (response.ok) {
      const { hourly } = await response.json();
      hourly.time.forEach((time: string, i: number) => {
        weather.hours[time + ":00+07:00"] = hourly.precipitation_probability[i];
      });
    }
  } catch {
    // Missing hourly observations block outdoor stops inside the forecast window.
  }
  return weather;
}
