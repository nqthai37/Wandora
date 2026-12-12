import { join } from "node:path";
import { describe, expect, it, vi } from "vitest";

// Permit server-only modules in the Node test runner, never in browser code.
vi.mock("server-only", () => ({}));

import { buildCatalog, loadCatalog } from "@/server/data/catalog";
import { parseTripRequest, type ToolContext } from "@/server/tools/context";
import { searchPlaces } from "@/server/tools/search-places";

const request = parseTripRequest({
  id: "t1",
  asOf: "2026-12-14",
  dates: ["2026-12-15"],
  hours: { from: "08:00", to: "22:00" },
  startingPoint: "p014",
  budget: { kind: "individual", amount: 300000 },
  interests: { me: [] },
});
const ctx: ToolContext = {
  catalog: loadCatalog(join(import.meta.dirname, "..", "data")),
  request,
};
const ids = async (args: Record<string, unknown>) =>
  (await searchPlaces(args, ctx)).places.map((p) => p.id);
const search = (args: Record<string, unknown>) => searchPlaces(args, ctx);

describe("search_places filters the checked places", () => {
  it("by type, district, setting and price level", async () => {
    const museums = await search({ type: "museum" });
    expect(museums.count).toBe(12);
    expect(museums.places.every((p) => p.type === "museum")).toBe(true);

    const q4 = await search({ district: "Quận 4" });
    expect(q4.places.map((p) => p.id)).toEqual(
      expect.arrayContaining(["p098", "p099"]),
    );
    expect(q4.places.every((p) => p.district === "Quận 4")).toBe(true);

    const outdoor = await search({ setting: "outdoor", priceLevel: 1 });
    expect(outdoor.count).toBeGreaterThan(0);
    expect(
      outdoor.places.every(
        (p) => p.setting === "outdoor" && p.priceLevel === 1,
      ),
    ).toBe(true);
  });

  it("returns at most 30 places and says how many matched", async () => {
    const all = await search({});
    expect(all.count).toBe(150);
    expect(all.places).toHaveLength(30);
  });
});

describe("open at a date and time, by weekday, with every opening period", () => {
  it("leaves out a museum on its closing day (p002 is closed on Mondays)", async () => {
    expect(await ids({ type: "museum", date: "2026-12-14" })).not.toContain(
      "p002",
    );
    expect(await ids({ type: "museum", date: "2026-12-15" })).toContain("p002");
  });

  it("respects a midday break (p002: 08:00-11:30 and 13:00-17:00)", async () => {
    const at = (time: string) =>
      ids({ type: "museum", date: "2026-12-15", time });
    expect(await at("11:00")).toContain("p002");
    expect(await at("12:00")).not.toContain("p002");
    expect(await at("13:00")).toContain("p002"); // opening time counts
    expect(await at("17:00")).not.toContain("p002"); // closing time does not
  });

  it("finds a place open past midnight on the next morning (p098 14:00-26:00)", async () => {
    // Saturday 01:00 falls in Friday's 14:00-26:00.
    expect(await ids({ date: "2026-12-19", time: "01:00" })).toContain("p098");
    expect(await ids({ date: "2026-12-19", time: "03:00" })).not.toContain(
      "p098",
    );
  });

  it("uses the first requested date when only a time is given", async () => {
    // The request's date is Tuesday 2026-12-15.
    expect(await ids({ type: "museum", time: "12:00" })).not.toContain("p002");
  });

  it("gives each place's opening periods on that date", async () => {
    const r = await search({ type: "museum", date: "2026-12-15" });
    expect(r.places.find((p) => p.id === "p002")!.openOnDate).toEqual([
      ["08:00", "11:30"],
      ["13:00", "17:00"],
    ]);
  });
});

describe("only candidates are ever offered to the agent", () => {
  it("never returns a place with no hours, no ticket price or no menu", async () => {
    const week = {
      mon: [["08:00", "20:00"]],
      tue: [["08:00", "20:00"]],
      wed: [["08:00", "20:00"]],
      thu: [["08:00", "20:00"]],
      fri: [["08:00", "20:00"]],
      sat: [["08:00", "20:00"]],
      sun: [["08:00", "20:00"]],
    };
    const place = (id: string, extra: Record<string, unknown> = {}) => ({
      id,
      name: id,
      category: "cafe",
      district: "Quận 1",
      indoor_outdoor: "indoor",
      price_level: 1,
      ticket_price_vnd: 0,
      opening_hours: week,
      ...extra,
    });
    const catalog = buildCatalog({
      places: [
        place("ok"),
        place("no-hours", { opening_hours: null }),
        place("no-ticket", { ticket_price_vnd: null }),
        place("no-menu"),
      ],
      menu: ["ok", "no-hours", "no-ticket"].map((p) => ({
        item_id: `${p}-m1`,
        place_id: p,
        name: "x",
        price_vnd: 0,
      })),
      matrix: { place_ids: [], minutes: [] },
      weather: { days: {} },
    });

    const result = await searchPlaces({}, { catalog, request });
    expect(result.places.map((p) => p.id)).toEqual(["ok"]);
  });
});

describe("search_places refuses bad arguments by name", () => {
  it.each([
    [{ type: "zoo" }, "/type"],
    [{ district: "District 99" }, "/district"],
    [{ setting: "inside" }, "/setting"],
    [{ priceLevel: 5 }, "/priceLevel"],
    [{ date: "15/12/2026" }, "/date"],
    [{ time: "9am" }, "/time"],
    [{ near: "p001" }, "/near"],
  ])("%j", async (args, pointer) => {
    await expect(search(args)).rejects.toMatchObject({ pointer });
  });
});

describe("one search gives the agent enough to plan", () => {
  const forTrip = (interests: Record<string, string[]>, members?: object) =>
    ({
      ...ctx,
      request: parseTripRequest({
        ...request,
        ...(members ? { budget: members } : {}),
        interests,
      }),
    }) as ToolContext;

  it("lists the places matching most of the trip's interests first", async () => {
    const trip = forTrip({ me: ["history", "culture"] });
    const { places } = await searchPlaces({}, trip);
    const score = (p: { interests: string[] }) =>
      p.interests.filter((i) => ["history", "culture"].includes(i)).length;
    const scores = places.map(score);
    expect(scores).toEqual([...scores].sort((a, b) => b - a));
    expect(scores[0]).toBe(2);
  });

  it("counts every member's interests in a group", async () => {
    const group = {
      kind: "group",
      total: 900000,
      members: [{ id: "m1" }, { id: "m2" }],
    };
    const { places } = await searchPlaces(
      {},
      forTrip({ m1: ["food"], m2: ["nightlife"] }, group),
    );
    expect(places[0].interests).toEqual(
      expect.arrayContaining(["food", "nightlife"]),
    );
  });

  it("includes each place's menu, the same items get_menu gives", async () => {
    const { places } = await search({ type: "museum" });
    const p001 = places.find((p) => p.id === "p001")!;
    expect(p001.menu).toEqual([
      { item: "p001-m1", kind: expect.any(String), price: 60000 },
      { item: "p001-m2", kind: expect.any(String), price: 30000 },
      { item: "p001-m3", kind: expect.any(String), price: 0 },
    ]);
  });
});
