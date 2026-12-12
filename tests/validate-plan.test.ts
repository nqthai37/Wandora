import { join } from "node:path";
import { describe, expect, it, vi } from "vitest";

// Permit server-only modules in the Node test runner, never in browser code.
vi.mock("server-only", () => ({}));

import { loadCatalog, type Catalog } from "@/server/data/catalog";
import { parseTripRequest, type ToolContext } from "@/server/tools/context";
import type { PlanStop } from "@/server/tools/stops";
import { validatePlan, validatePlanTool } from "@/server/tools/validate-plan";

// The validator's five checks of brief section 3, with the rule names and the
// reading of travel-eval/eval.mjs. One test (at least) per rule, on the real data.
const catalog = loadCatalog(join(import.meta.dirname, "..", "data"));

const solo = parseTripRequest({
  id: "s1",
  asOf: "2026-12-14",
  dates: ["2026-12-14"], // a Monday
  hours: { from: "08:00", to: "18:00" },
  startingPoint: "p014", // p014 -> p001: 7 min, p001 -> p137: 5 min
  budget: { kind: "individual", amount: 300000 },
  interests: { me: ["history"] },
});
const group = parseTripRequest({
  ...solo,
  id: "g1",
  budget: {
    kind: "group",
    total: 900000,
    members: [
      { id: "m1", cap: 200000 },
      { id: "m2", cap: 400000 },
      { id: "m3" },
    ],
  },
  interests: { m1: [], m2: [], m3: [] },
});
const ctx = (request = solo, data: Catalog = catalog): ToolContext => ({
  request,
  catalog: data,
});

// p001 War Remnants Museum, indoor, 07:30-17:30, ticket p001-m1 60,000.
// p137 a cafe, outdoor, 05:00-18:00, p137-m1 55,000.
const valid = (): PlanStop[] => [
  {
    date: "2026-12-14",
    place: "p001",
    start: "09:00",
    end: "11:00",
    items: [{ item: "p001-m1", qty: 1 }],
  },
  {
    date: "2026-12-14",
    place: "p137",
    start: "11:30",
    end: "12:30",
    items: [{ item: "p137-m1", qty: 1 }],
  },
];
const withStop = (i: number, change: Partial<PlanStop>) =>
  valid().map((s, n) => (n === i ? { ...s, ...change } : s));
const rules = (stops: PlanStop[], c = ctx()) =>
  validatePlan(stops, c).violations.map((v) => v.rule);
const rainy = (rain: number[]): Catalog => ({
  ...catalog,
  weather: (date) =>
    date === "2026-12-14" ? { holiday: null, rain } : catalog.weather(date),
});

describe("a valid plan", () => {
  it("passes every rule and gets its cost from code", () => {
    const r = validatePlan(valid(), ctx());
    expect(r.violations).toEqual([]);
    expect(r.ok).toBe(true);
    expect(r.perPersonCost).toEqual({ me: 115000 });
  });

  it("passes for a group within the lowest cap and the total", () => {
    const r = validatePlan(valid(), ctx(group));
    expect(r.violations).toEqual([]);
    expect(r.perPersonCost).toEqual({ m1: 115000, m2: 115000, m3: 115000 });
  });
});

describe("rule 1: every place and item exists", () => {
  it("PLACE_NOT_FOUND: an invented place", () => {
    expect(rules(withStop(1, { place: "p999", items: [] }))).toContain(
      "PLACE_NOT_FOUND",
    );
  });

  it("PLACE_NOT_CANDIDATE: a place with no hours, ticket price or menu", () => {
    const places = new Map(catalog.places);
    places.set("p137", { ...places.get("p137")!, candidate: false });
    expect(rules(valid(), ctx(solo, { ...catalog, places }))).toContain(
      "PLACE_NOT_CANDIDATE",
    );
  });

  it("ITEM_NOT_FOUND: an invented item, or an item of another place", () => {
    expect(
      rules(withStop(0, { items: [{ item: "p001-m99", qty: 1 }] })),
    ).toContain("ITEM_NOT_FOUND");
    expect(
      rules(withStop(0, { items: [{ item: "p137-m1", qty: 1 }] })),
    ).toContain("ITEM_NOT_FOUND");
  });

  it("NO_ITEM: a member who chooses nothing at a stop", () => {
    const stops = withStop(1, {
      items: [{ item: "p137-m1", qty: 1, for: ["m1", "m2"] }],
    });
    const v = validatePlan(stops, ctx(group)).violations;
    expect(v).toContainEqual(
      expect.objectContaining({ rule: "NO_ITEM", stop: 2, member: "m3" }),
    );
  });
});

describe("rule 2: every stop is within opening hours", () => {
  it("CLOSED: a museum on its closing day (p002 is closed on Mondays)", () => {
    expect(
      rules(
        withStop(0, { place: "p002", items: [{ item: "p002-m1", qty: 1 }] }),
      ),
    ).toContain("CLOSED");
  });

  it("CLOSED: a stop across the midday break (p002 08:00-11:30, 13:00-17:00)", () => {
    const tuesday = parseTripRequest({ ...solo, dates: ["2026-12-15"] });
    const stops: PlanStop[] = [
      {
        date: "2026-12-15",
        place: "p002",
        start: "11:00",
        end: "13:30",
        items: [{ item: "p002-m1", qty: 1 }],
      },
    ];
    expect(rules(stops, ctx(tuesday))).toContain("CLOSED");
  });

  it("allows a stop that ends exactly at closing time", () => {
    const stops = withStop(1, { start: "17:00", end: "18:00" });
    expect(rules(stops)).not.toContain("CLOSED");
  });

  it("OUTSIDE_REQUEST: a date not requested, or outside the requested hours", () => {
    expect(rules(withStop(1, { date: "2026-12-15" }))).toContain(
      "OUTSIDE_REQUEST",
    );
    expect(rules(withStop(1, { start: "17:30", end: "18:30" }))).toContain(
      "OUTSIDE_REQUEST",
    );
  });

  it("EMPTY_DAY: a requested date with no stop", () => {
    const twoDays = parseTripRequest({
      ...solo,
      dates: ["2026-12-14", "2026-12-15"],
    });
    expect(rules(valid(), ctx(twoDays))).toContain("EMPTY_DAY");
  });
});

describe("rule 3: the motorbike time fits each gap", () => {
  it("TRAVEL_TIME: a gap shorter than the ride (p001 -> p137 is 5 min)", () => {
    expect(rules(withStop(1, { start: "11:03" }))).toContain("TRAVEL_TIME");
    expect(rules(withStop(1, { start: "11:05" }))).not.toContain("TRAVEL_TIME"); // a gap equal to the ride is enough
  });

  it("TRAVEL_TIME: two stops that overlap", () => {
    expect(rules(withStop(1, { start: "10:30" }))).toContain("TRAVEL_TIME");
  });

  it("TRAVEL_TIME: the first stop of the day, from the starting point at hours.from", () => {
    // p014 -> p001 is 7 min and the day starts at 08:00.
    expect(rules(withStop(0, { start: "08:05" }))).toContain("TRAVEL_TIME");
    expect(rules(withStop(0, { start: "08:07" }))).not.toContain("TRAVEL_TIME");
  });
});

describe("rule 4: spending within the amount, the lowest cap and the total", () => {
  it("OVER_AMOUNT: one person over their amount", () => {
    const stops = withStop(0, { items: [{ item: "p001-m1", qty: 5 }] });
    expect(rules(stops)).toContain("OVER_AMOUNT");
  });

  it("allows spending exactly the amount, and refuses 1 VND more", () => {
    // The valid plan costs 115,000 VND per person.
    const exact = parseTripRequest({
      ...solo,
      budget: { kind: "individual", amount: 115000 },
    });
    const short = parseTripRequest({
      ...solo,
      budget: { kind: "individual", amount: 114999 },
    });
    expect(rules(valid(), ctx(exact))).not.toContain("OVER_AMOUNT");
    expect(rules(valid(), ctx(short))).toContain("OVER_AMOUNT");
  });

  it("refuses a member 1 VND over the lowest cap, and a group 1 VND over its total", () => {
    const tight = (cap: number, total: number) =>
      parseTripRequest({
        ...group,
        budget: {
          kind: "group",
          total,
          members: [{ id: "m1", cap }, { id: "m2" }, { id: "m3" }],
        },
      });
    expect(rules(valid(), ctx(tight(115000, 345000)))).toEqual([]);
    expect(rules(valid(), ctx(tight(114999, 345000)))).toContain("OVER_CAP");
    expect(rules(valid(), ctx(tight(115000, 344999)))).toContain("OVER_TOTAL");
  });

  it("OVER_CAP: a member over the lowest cap in the group, whatever their own", () => {
    // m2's own cap is 400,000, but m1's 200,000 is the lowest.
    const stops = withStop(0, {
      items: [
        { item: "p001-m1", qty: 1, for: ["m1", "m3"] },
        { item: "p001-m1", qty: 4, for: ["m2"] },
      ],
    });
    const v = validatePlan(stops, ctx(group)).violations;
    expect(v).toContainEqual(
      expect.objectContaining({ rule: "OVER_CAP", member: "m2" }),
    );
    expect(v.filter((x) => x.rule === "OVER_CAP")).toHaveLength(1);
  });

  it("OVER_TOTAL: the group over its total", () => {
    const tight = parseTripRequest({
      ...group,
      budget: {
        kind: "group",
        total: 300000,
        members: [{ id: "m1" }, { id: "m2" }, { id: "m3" }],
      },
    });
    expect(rules(valid(), ctx(tight))).toContain("OVER_TOTAL");
  });
});

describe("rule 5: no outdoor stop above 60% rain within the 7-day forecast", () => {
  const rain = (hour: number, chance: number) => {
    const r = Array.from({ length: 24 }, () => 0);
    r[hour] = chance;
    return r;
  };

  it("RAIN: the outdoor stop (p137, 11:30-12:30) touches an hour above 60%", () => {
    expect(rules(valid(), ctx(solo, rainy(rain(12, 61))))).toContain("RAIN");
    expect(rules(valid(), ctx(solo, rainy(rain(11, 90))))).toContain("RAIN");
  });

  it("allows exactly 60%, and an indoor stop in the rain", () => {
    expect(rules(valid(), ctx(solo, rainy(rain(12, 60))))).not.toContain(
      "RAIN",
    );
    expect(rules(valid(), ctx(solo, rainy(rain(10, 99))))).not.toContain(
      "RAIN",
    ); // p001 is indoor
  });

  it("does not count the hour a stop ends at (12:30-13:00 vs 13:00)", () => {
    const stops = withStop(1, { start: "12:00", end: "13:00" });
    expect(rules(stops, ctx(solo, rainy(rain(13, 95))))).not.toContain("RAIN");
  });

  it("does not apply past the forecast window", () => {
    const later = parseTripRequest({ ...solo, asOf: "2026-12-01" });
    expect(rules(valid(), ctx(later, rainy(rain(12, 95))))).not.toContain(
      "RAIN",
    );
  });
});

describe("each violation names its rule, its stop and the reason", () => {
  it("numbers stops as the plan lists them, from 1", () => {
    const v = validatePlan(
      withStop(1, { place: "p999", items: [] }),
      ctx(),
    ).violations;
    expect(v[0]).toMatchObject({ rule: "PLACE_NOT_FOUND", stop: 2 });
    expect(v[0].detail).toMatch(/p999/);
  });

  it("refuses a member in `for` who is not in the request", () => {
    const stops = withStop(0, {
      items: [{ item: "p001-m1", qty: 1, for: ["intruder"] }],
    });
    expect(rules(stops)).toContain("SCHEMA");
  });
});

describe("the validate_plan tool", () => {
  it("takes { stops } in the plan format and returns the verdict", async () => {
    const r = await validatePlanTool({ stops: valid() }, ctx());
    expect(r).toMatchObject({ ok: true, violations: [] });
  });

  it("refuses arguments that are not stops in the plan format", async () => {
    await expect(
      validatePlanTool({ stops: [{ place: "p001" }] }, ctx()),
    ).rejects.toMatchObject({ pointer: "/stops/0/date" });
    await expect(
      validatePlanTool({ stops: valid(), total: 1 }, ctx()),
    ).rejects.toMatchObject({ pointer: "/total" });
  });
});
