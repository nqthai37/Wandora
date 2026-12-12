import { join } from "node:path";
import { describe, expect, it, vi } from "vitest";

// Permit server-only modules in the Node test runner, never in browser code.
vi.mock("server-only", () => ({}));

import { buildCatalog, loadCatalog } from "@/server/data/catalog";
import { parseTripRequest, type ToolContext } from "@/server/tools/context";
import { getWeather } from "@/server/tools/get-weather";

const request = parseTripRequest({
  id: "t1",
  asOf: "2026-12-14",
  dates: ["2026-12-14"],
  hours: { from: "08:00", to: "18:00" },
  startingPoint: "p014",
  budget: { kind: "individual", amount: 300000 },
  interests: { me: [] },
});
// data/weather.json: the dev set's frozen forecast, never the live one.
const ctx: ToolContext = {
  catalog: loadCatalog(join(import.meta.dirname, "..", "data")),
  request,
};

describe("get_weather reads the frozen forecast in the data folder", () => {
  it("gives the 24 hourly chances of rain and the holiday for a date", async () => {
    const r = await getWeather({ date: "2026-12-14" }, ctx);
    expect(r).toMatchObject({
      date: "2026-12-14",
      inForecast: true,
      holiday: null,
    });
    expect(r.rain).toHaveLength(24);
    expect((r.rain as number[])[16]).toBe(59);
  });

  it("gives one hour when asked", async () => {
    expect(await getWeather({ date: "2026-12-14", hour: 16 }, ctx)).toEqual({
      date: "2026-12-14",
      inForecast: true,
      holiday: null,
      hour: 16,
      rain: 59,
      rainRuleApplies: true,
    });
  });

  it("says the rain rule does not apply past the 7-day window (asOf + 6)", async () => {
    // asOf 2026-12-14: the window is 14 to 20 December. weather.json has the
    // 21st too, but nobody has a forecast for it on the 14th.
    const r = await getWeather({ date: "2026-12-21" }, ctx);
    expect(r).toMatchObject({ inForecast: false, rainRuleApplies: false });
    expect(r.rain).toBeNull();
  });

  it("lists the hours above 60%, and not an hour at exactly 60%", async () => {
    const rain = Array.from({ length: 24 }, () => 10);
    rain[13] = 60;
    rain[14] = 61;
    rain[15] = 90;
    const catalog = buildCatalog({
      places: [],
      menu: [],
      matrix: { place_ids: [], minutes: [] },
      weather: { days: { "2026-12-14": { holiday: null, rain } } },
    });
    const r = await getWeather({ date: "2026-12-14" }, { catalog, request });
    expect((r as { hoursAbove60: number[] }).hoursAbove60).toEqual([14, 15]);
  });

  it("refuses bad or extra arguments by name", async () => {
    for (const [args, pointer] of [
      [{}, "/date"],
      [{ date: "14/12/2026" }, "/date"],
      [{ date: "2026-12-14", hour: 24 }, "/hour"],
      [{ date: "2026-12-14", city: "HCMC" }, "/city"],
    ] as const)
      await expect(getWeather(args, ctx)).rejects.toMatchObject({ pointer });
  });
});
