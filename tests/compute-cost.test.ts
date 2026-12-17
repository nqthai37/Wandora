import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it, vi } from "vitest";

// Permit server-only modules in the Node test runner, never in browser code.
vi.mock("server-only", () => ({}));

import {
  computeCost,
  ToolArgumentError,
  type CostContext,
} from "@/server/tools/compute-cost";

// Contract (PA#3, from travel-eval/README.md): compute_cost takes { stops } in the
// plan format: { date, place, start, end, items: [{ item, qty?, for? }] }.
// Members, caps and the budget come from the request in the session, prices from
// the checked data; nothing about money is read from the model's arguments.

const prices: Record<string, Record<string, number>> = {
  p001: { "p001-m1": 60_000 },
  p050: { "p050-m1": 35_000, "p050-m2": 25_000 },
  p090: { "p090-m1": 0 },
};
const priceOf = (place: string, item: string) => prices[place]?.[item];

const group = (overrides: Partial<CostContext> = {}): CostContext => ({
  members: [
    { id: "m1", cap: 300_000 },
    { id: "m2", cap: 150_000 },
    { id: "m3", cap: null },
  ],
  budget: { kind: "group", total: 900_000 },
  priceOf,
  ...overrides,
});
const solo = (amount: number): CostContext => ({
  members: [{ id: "me", cap: null }],
  budget: { kind: "individual", amount },
  priceOf,
});

const stop = (
  place: string,
  items: { item: string; qty?: number; for?: string[] }[],
  start = "09:00",
  end = "10:00",
) => ({ date: "2026-12-14", place, start, end, items });

describe("compute_cost adds up money in code", () => {
  it("charges each item to everyone, or to the members in `for`, times qty", () => {
    const result = computeCost(
      {
        stops: [
          stop("p001", [{ item: "p001-m1" }]),
          stop(
            "p050",
            [
              { item: "p050-m1", qty: 2, for: ["m1"] },
              { item: "p050-m2", for: ["m2", "m3"] },
            ],
            "10:30",
            "11:30",
          ),
        ],
      },
      group(),
    );

    expect(result.currency).toBe("VND");
    expect(result.perPersonCost).toEqual({
      m1: 130_000,
      m2: 85_000,
      m3: 85_000,
    });
    expect(result.totalVnd).toBe(300_000);
    expect(result.withinLimits).toBe(true);
  });

  it("ignores any price or total the model puts in its arguments", () => {
    const result = computeCost(
      {
        totalVnd: 1,
        perPersonCost: { me: 1 },
        stops: [
          {
            ...stop("p001", [{ item: "p001-m1", qty: 2, price: 1 } as never]),
            cost: 1,
          },
        ],
      },
      solo(500_000),
    );

    expect(result.perPersonCost).toEqual({ me: 120_000 });
    // The group total too: a check on perPersonCost alone passed while the
    // code took the model's totalVnd (mutation run, PA#4).
    expect(result.totalVnd).toBe(120_000);
    expect(result.members[0].spentVnd).toBe(120_000);
  });

  it("gives the same figure as eval.mjs on the eval's own example", () => {
    const dir = join(import.meta.dirname, "..", "travel-eval", "fixtures");
    const menu: { id: string; place: string; price: number }[] = JSON.parse(
      readFileSync(join(dir, "menu.json"), "utf8"),
    );
    const places: { id: string; ticketPrice: number }[] = JSON.parse(
      readFileSync(join(dir, "places.json"), "utf8"),
    );
    const plan = JSON.parse(
      readFileSync(join(dir, "example", "plan.jsonl"), "utf8"),
    );

    const result = computeCost(
      { stops: plan.stops },
      {
        members: [{ id: "me", cap: null }],
        budget: { kind: "individual", amount: 300_000 },
        priceOf: (place, item) =>
          menu.find((m) => m.id === item && m.place === place)?.price,
        ticketOf: (place) => places.find((p) => p.id === place)?.ticketPrice,
      },
    );

    // plan.jsonl's perPersonCost, which eval.mjs checks and accepts (PASS).
    expect(result.perPersonCost).toEqual(plan.perPersonCost);
  });
});

describe("compute_cost reads spending the way eval.mjs does", () => {
  it("holds every member to the lowest cap set in the group, whatever their own", () => {
    const result = computeCost(
      {
        stops: [stop("p050", [{ item: "p050-m1", qty: 5, for: ["m1"] }])],
      },
      group(),
    );

    expect(result.members[0]).toEqual({
      member: "m1",
      spentVnd: 175_000,
      limitVnd: 150_000,
      overVnd: 25_000,
    });
    expect(result.withinLimits).toBe(false);
  });

  it("holds a member with no cap to the lowest cap too", () => {
    const result = computeCost(
      {
        stops: [stop("p050", [{ item: "p050-m1", qty: 5, for: ["m3"] }])],
      },
      group(),
    );

    expect(result.members[2]).toMatchObject({
      member: "m3",
      limitVnd: 150_000,
      overVnd: 25_000,
    });
  });

  it("binds only the group total when nobody has a cap", () => {
    const result = computeCost(
      {
        stops: [stop("p050", [{ item: "p050-m1", qty: 10, for: ["m1"] }])],
      },
      group({
        members: [
          { id: "m1", cap: null },
          { id: "m2", cap: null },
        ],
        budget: { kind: "group", total: 300_000 },
      }),
    );

    expect(result.members[0]).toMatchObject({ limitVnd: null, overVnd: 0 });
    expect(result.totalVnd).toBe(350_000);
    expect(result.overTotalVnd).toBe(50_000);
    expect(result.withinLimits).toBe(false);
  });

  it("holds one person to the individual amount", () => {
    const result = computeCost(
      { stops: [stop("p001", [{ item: "p001-m1" }])] },
      solo(50_000),
    );

    expect(result.members[0]).toMatchObject({
      member: "me",
      limitVnd: 50_000,
      overVnd: 10_000,
    });
    expect(result.withinLimits).toBe(false);
  });

  it("lists every member who chooses nothing at a stop (eval rule NO_ITEM)", () => {
    const result = computeCost(
      {
        stops: [
          stop("p090", [{ item: "p090-m1", for: ["m1"] }]),
          stop("p001", [{ item: "p001-m1" }], "11:00", "12:00"),
        ],
      },
      group(),
    );

    expect(result.membersWithoutItem).toEqual([
      { stop: 1, member: "m2" },
      { stop: 1, member: "m3" },
    ]);
  });
});

describe("compute_cost refuses what it cannot price", () => {
  const refuses = (args: unknown, ctx = group()) =>
    expect(() => computeCost(args, ctx)).toThrow(ToolArgumentError);

  it("refuses a member who is not in the request", () => {
    refuses({
      stops: [stop("p001", [{ item: "p001-m1", for: ["intruder"] }])],
    });
  });

  it("refuses a place or an item that is not in the checked data", () => {
    refuses({ stops: [stop("p999", [{ item: "p001-m1" }])] });
    refuses({ stops: [stop("p001", [{ item: "p001-m9" }])] });
    // An item from another place's menu is not on this place's menu.
    refuses({ stops: [stop("p001", [{ item: "p050-m1" }])] });
  });

  it("refuses stops that are not in the plan format", () => {
    refuses(null);
    refuses({});
    refuses({ stops: "p001" });
    refuses({ stops: [{ place: "p001", items: [] }] });
    refuses({ stops: [{ ...stop("p001", []), date: "14/12/2026" }] });
    refuses({ stops: [{ ...stop("p001", []), start: "9am" }] });
    refuses({ stops: [stop("p001", [], "10:00", "09:00")] });
    refuses({ stops: [{ ...stop("p001", []), items: "p001-m1" }] });
  });

  it("refuses qty that is not a whole number from 1 to 20, and a bad `for`", () => {
    for (const qty of [0, -1, 1.5, 21, "2"]) {
      refuses({ stops: [stop("p001", [{ item: "p001-m1", qty } as never])] });
    }
    refuses({ stops: [stop("p001", [{ item: "p001-m1", for: [] }])] });
    refuses({
      stops: [stop("p001", [{ item: "p001-m1", for: ["m1", "m1"] }])],
    });
  });

  it("refuses more than 20 stops or 40 items in one stop", () => {
    refuses({ stops: Array.from({ length: 21 }, () => stop("p001", [])) });
    refuses({
      stops: [
        stop(
          "p001",
          Array.from({ length: 41 }, () => ({ item: "p001-m1" })),
        ),
      ],
    });
  });

  it("refuses checked prices that are not safe whole VND", () => {
    for (const price of [-1, 0.5, Number.MAX_SAFE_INTEGER + 1]) {
      refuses(
        { stops: [stop("p001", [{ item: "p001-m1" }])] },
        group({ priceOf: () => price }),
      );
    }
  });

  it("names the field it refused, so the model can repair the call", () => {
    const error = (() => {
      try {
        computeCost(
          { stops: [stop("p001", [{ item: "p001-m1", qty: 0 }])] },
          group(),
        );
      } catch (e) {
        return e;
      }
    })();

    expect(error).toBeInstanceOf(ToolArgumentError);
    expect((error as ToolArgumentError).pointer).toBe("/stops/0/items/0/qty");
  });
});
