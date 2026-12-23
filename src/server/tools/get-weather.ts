import "server-only";

import { intBetween, strictArgs, type Check } from "./args";
import type { ToolContext } from "./context";
import { isDate } from "./stops";

/**
 * get_weather { date, hour? }: chance of rain by hour and the public holiday,
 * from weather.json in the data folder (frozen; never the live forecast). The
 * forecast window is 7 days counting asOf as day 1; past it the rain rule does
 * not apply, so no figure is given.
 */
export const RAIN_LIMIT = 60;

const DAY = 86_400_000;
const dayNumber = (date: string) => Date.parse(`${date}T00:00:00Z`) / DAY;

export function inForecastWindow(asOf: string, date: string): boolean {
  const offset = dayNumber(date) - dayNumber(asOf);
  return offset >= 0 && offset <= 6;
}

const dateCheck: Check = { test: isDate, expect: "a date YYYY-MM-DD" };

export async function getWeather(args: unknown, ctx: ToolContext) {
  const { date, hour } = strictArgs(args, {
    required: { date: dateCheck },
    optional: { hour: intBetween(0, 23) },
  }) as { date: string; hour?: number };

  const inForecast = inForecastWindow(ctx.request.asOf, date);
  const day = ctx.catalog.weather(date);
  if (inForecast && !day?.rain.length)
    throw new Error(`weather.json has no forecast for ${date}`);
  const rain = inForecast && day ? day.rain : null;
  const base = {
    date,
    inForecast,
    holiday: day?.holiday ?? null,
  };

  if (hour !== undefined)
    return {
      ...base,
      hour,
      rain: rain ? rain[hour] : null,
      rainRuleApplies: inForecast,
    };
  return {
    ...base,
    rain,
    hoursAbove60: rain
      ? rain.flatMap((chance, h) => (chance > RAIN_LIMIT ? [h] : []))
      : [],
    rainRuleApplies: inForecast,
  };
}
