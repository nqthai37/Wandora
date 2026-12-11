import { join } from "node:path";
import { describe, expect, it, vi } from "vitest";

// Permit server-only modules in the Node test runner, never in browser code.
vi.mock("server-only", () => ({}));

import { buildCatalog, loadCatalog } from "@/server/data/catalog";

// The real, published data in data/ (byte for byte, see published-data.test.ts).
const catalog = loadCatalog(join(import.meta.dirname, "..", "data"));
const h = (s: string) => Number(s.slice(0, 2)) * 60 + Number(s.slice(3));

describe("the published data loads", () => {
  it("has 150 places, 602 menu items and all 150 can be candidates", () => {
    expect(catalog.places.size).toBe(150);
    expect(catalog.items.size).toBe(602);
    expect([...catalog.places.values()].every((p) => p.candidate)).toBe(true);
  });

  it("keeps a place's fields under the eval's names", () => {
    const p = catalog.places.get("p002")!;
    expect(p).toMatchObject({
      id: "p002",
      type: "museum",
      district: "Quận 1",
      setting: "indoor",
      priceLevel: expect.any(Number),
    });
  });

  it("keeps every opening period of a day, and an empty day as closed", () => {
    const p = catalog.places.get("p002")!;
    expect(p.hours.mon).toEqual([]);
    expect(p.hours.tue).toEqual([
      [h("08:00"), h("11:30")],
      [h("13:00"), h("17:00")],
    ]);
  });

  it("splits a closing time past midnight the way eval.mjs does", () => {
    // p098 opens 14:00-26:00 every day: 14:00-24:00 that day, 00:00-02:00 the next.
    const p = catalog.places.get("p098")!;
    expect(p.hours.fri).toContainEqual([h("14:00"), 1440]);
    expect(p.hours.sat).toContainEqual([0, h("02:00")]);
    expect(p.hours.sat).toContainEqual([h("14:00"), 1440]);
    // p145 closes at 25:30.
    expect(catalog.places.get("p145")!.hours.sat).toContainEqual([0, 90]);
  });

  it("lists each place's menu from menu_items.json", () => {
    expect(catalog.menuOf("p001")).toContainEqual({
      id: "p001-m1",
      place: "p001",
      name: expect.any(String),
      kind: "ticket",
      price: 60_000,
    });
    expect(catalog.menuOf("p999")).toEqual([]);
    expect(catalog.priceOf("p001", "p001-m1")).toBe(60_000);
    expect(catalog.priceOf("p002", "p001-m1")).toBeUndefined();
  });

  it("looks travel times up by place id, in each direction", () => {
    expect(catalog.travelMinutes("p014", "p001")).toBe(7);
    expect(catalog.travelMinutes("p001", "p001")).toBe(0);
    expect(catalog.travelMinutes("p001", "nowhere")).toBeNull();
  });

  it("reads the frozen weather from the data folder, never the live forecast", () => {
    expect(catalog.weather("2026-12-14")?.rain[16]).toBe(59);
    expect(catalog.weather("2026-12-14")?.holiday).toBeNull();
    expect(catalog.weather("2030-01-01")).toBeUndefined();
  });
});

describe("a place that cannot be a candidate", () => {
  const raw = (overrides: Record<string, unknown>) => ({
    id: "x1",
    name: "Test",
    category: "cafe",
    district: "Quận 1",
    indoor_outdoor: "indoor",
    price_level: 1,
    ticket_price_vnd: 0,
    opening_hours: {
      mon: [["08:00", "17:00"]],
      tue: [],
      wed: [],
      thu: [],
      fri: [],
      sat: [],
      sun: [],
    },
    ...overrides,
  });
  const build = (place: Record<string, unknown>, withMenu = true) =>
    buildCatalog({
      places: [place],
      menu: withMenu
        ? [{ item_id: "x1-m1", place_id: "x1", name: "Tea", price_vnd: 0 }]
        : [],
      matrix: { place_ids: ["x1"], minutes: [[0]] },
      weather: { days: {} },
    });

  it("has opening hours and at least one menu item", () => {
    expect(build(raw({})).places.get("x1")!.candidate).toBe(true);
  });

  it("is not a candidate without opening hours", () => {
    expect(
      build(raw({ opening_hours: null })).places.get("x1")!.candidate,
    ).toBe(false);
  });

  it("is not a candidate without a known ticket price (PA#3 rubric, criterion 1)", () => {
    expect(
      build(raw({ ticket_price_vnd: null })).places.get("x1")!.candidate,
    ).toBe(false);
  });

  it("is not a candidate without a menu item", () => {
    expect(build(raw({}), false).places.get("x1")!.candidate).toBe(false);
  });

  it("refuses data with a bad opening period", () => {
    const bad = raw({});
    (bad.opening_hours as Record<string, unknown>).mon = [["17:00", "08:00"]];
    expect(() => build(bad)).toThrow(/x1/);
  });
});
