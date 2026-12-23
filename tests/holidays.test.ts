import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

// Permit server-only modules in the Node test runner, never in browser code.
vi.mock("server-only", () => ({}));

import { changeGroup, setup } from "@/server/accounts";
import { byId } from "@/server/catalog";
import { loadCatalog } from "@/server/data/catalog";
import { PlanStore } from "@/server/plans/store";
import { withHolidays } from "@/server/product-validator";
import { review, type Ai } from "@/server/review";
import { readRun } from "@/server/run-log";
import { parseTripRequest } from "@/server/tools/context";
import { getWeather } from "@/server/tools/get-weather";
import { searchPlaces } from "@/server/tools/search-places";
import { holidayNotice, holidayOn, openOnHoliday } from "@/shared/holidays";

const NEW_YEAR = "2027-01-01";
const context = (dates: string[]) => ({
  catalog: withHolidays(loadCatalog()),
  request: parseTripRequest({
    id: "trip",
    asOf: "2026-12-14",
    dates,
    hours: { from: "08:00", to: "19:00" },
    startingPoint: "p014",
    budget: { kind: "individual", amount: 1000000 },
    interests: { me: ["coffee"] },
  }),
});

describe("public holidays", () => {
  it("knows the 2027 holidays, and no holiday on an ordinary day", () => {
    expect(holidayOn(NEW_YEAR)).toMatch(/Tết Dương lịch/);
    for (const date of [
      "2027-02-04",
      "2027-02-10",
      "2027-04-16",
      "2027-04-30",
      "2027-05-01",
      "2027-07-27",
      "2027-09-02",
      "2027-11-24",
    ])
      expect(holidayOn(date), date).toBeTruthy();
    for (const date of ["2026-12-31", "2027-01-02", "2027-02-11"])
      expect(holidayOn(date), date).toBeNull();
  });

  it("names only checked places as open, and is stricter at Tết", () => {
    expect(openOnHoliday("p013", NEW_YEAR)).toBe(true);
    expect(openOnHoliday("p013", "2027-02-06")).toBe(true);
    // Its source covers public holidays but says Tết hours may change.
    expect(openOnHoliday("p014", NEW_YEAR)).toBe(true);
    expect(openOnHoliday("p014", "2027-02-06")).toBe(false);
    expect(holidayNotice("p001", NEW_YEAR)).toMatch(/not confirmed/);
    expect(holidayNotice("p013", NEW_YEAR)).toBeNull();
    expect(holidayNotice("p001", "2027-01-02")).toBeNull();
  });

  it("reaches the model through get_weather, also past the forecast", async () => {
    const ctx = context([NEW_YEAR]);
    expect(await getWeather({ date: NEW_YEAR }, ctx)).toMatchObject({
      holiday: holidayOn(NEW_YEAR),
      inForecast: false,
      rain: null,
    });
  });

  it("reaches the model through search_places, checked places first", async () => {
    const found = await searchPlaces({ date: NEW_YEAR }, context([NEW_YEAR]));
    expect(found.holiday).toBe(holidayOn(NEW_YEAR));
    const flags = found.places.map((p) => p.openOnHoliday);
    expect(flags[0]).toBe(true);
    expect(flags.lastIndexOf(true)).toBeLessThan(flags.indexOf(false));
  });

  it("leaves search_places unchanged on an ordinary day", async () => {
    const plain = {
      ...context(["2026-12-14"]),
      catalog: loadCatalog(),
    };
    expect(await searchPlaces({}, context(["2026-12-14"]))).toEqual(
      await searchPlaces({}, plain),
    );
  });
});

describe("a trip on a public holiday", () => {
  let store: PlanStore;
  const weather = async () => ({ forecastStart: "2026-12-23", hours: {} });
  const seen: string[] = [];
  const ai: Ai = {
    rank: async (prompt) => {
      seen.push(prompt);
      const { places, people } = JSON.parse(prompt);
      return {
        frame: "Morning and afternoon",
        places: places.map((p: { id: string }) => ({
          id: p.id,
          ratings: people.map((m: { id: string }) => ({
            member: m.id,
            score: 5,
            reason: "fits",
          })),
        })),
      };
    },
    planner: () => {
      throw new Error("not used");
    },
  };
  beforeEach(async () => {
    seen.length = 0;
    store = new PlanStore(":memory:");
    await setup(store);
    store.database
      .prepare("INSERT INTO users(id,handle) VALUES (?,?)")
      .run("a", "a");
    await changeGroup(store, "a", {
      action: "create",
      name: "Trip",
      amount: 10000000,
    });
  });
  afterEach(() => store.close());
  const propose = (mode: string, date = NEW_YEAR) =>
    review(
      store,
      "a",
      {
        action: "propose",
        mode,
        date,
        from: "08:00",
        to: "19:00",
        origin: "p014",
      },
      weather,
      ai,
    ) as Promise<{ id: string; candidates: { id: string }[] }>;

  it.each(["agent", "timetable"])(
    "suggests places known to open that day first (%s)",
    async (mode) => {
      const { id, candidates } = await propose(mode);
      expect(candidates.length).toBeGreaterThanOrEqual(8);
      for (const c of candidates)
        expect(openOnHoliday(c.id, NEW_YEAR), byId.get(c.id)!.name).toBe(true);
      expect(await readRun(store, id)).toContainEqual(
        expect.objectContaining({
          event: "holiday.found",
          holidays: { [NEW_YEAR]: holidayOn(NEW_YEAR) },
        }),
      );
      if (mode === "agent") expect(seen[0]).toContain("openOnHoliday");
    },
  );

  it("says nothing about holidays on an ordinary day", async () => {
    const { id } = await propose("agent", "2027-01-05");
    const lines = await readRun(store, id);
    expect(lines.some((l) => l.event === "holiday.found")).toBe(false);
    expect(seen[0]).not.toContain("openOnHoliday");
  });
});
