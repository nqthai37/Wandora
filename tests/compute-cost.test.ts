import { describe, expect, it, vi } from "vitest";

// Permit server-only modules in the Node test runner, never in browser code.
vi.mock("server-only", () => ({}));

import {
  computeCost,
  ToolArgumentError,
  type CostContext,
} from "@/server/tools/compute-cost";

// Synthetic prices and caps only. The real ones come from the checked data and
// the session's group, never from the model.
const prices: Record<string, Record<string, number>> = {
  museum: { ticket: 50_000 },
  cafe: { "iced-coffee": 35_000, "banh-mi": 25_000 },
};
const context = (overrides: Partial<CostContext> = {}): CostContext => ({
  members: [
    { userId: "m1", capVnd: 300_000 },
    { userId: "m2", capVnd: 150_000 },
    { userId: "m3", capVnd: 400_000 },
  ],
  groupBudgetVnd: 600_000,
  priceOf: (placeId, itemId) => prices[placeId]?.[itemId],
  ...overrides,
});

const line = (member: string, itemId: string, quantity = 1) => ({
  member,
  itemId,
  quantity,
});

describe("compute_cost adds up money in code", () => {
  it("prices each line from checked data and totals each member and the group", () => {
    const result = computeCost(
      {
        stops: [
          {
            placeId: "museum",
            selections: [line("m1", "ticket"), line("m2", "ticket")],
          },
          {
            placeId: "cafe",
            selections: [line("m1", "iced-coffee", 2), line("m3", "banh-mi")],
          },
        ],
      },
      context(),
    );

    expect(result.currency).toBe("VND");
    expect(result.members).toEqual([
      { member: "m1", spentVnd: 120_000, capVnd: 300_000, overVnd: 0 },
      { member: "m2", spentVnd: 50_000, capVnd: 150_000, overVnd: 0 },
      { member: "m3", spentVnd: 25_000, capVnd: 400_000, overVnd: 0 },
    ]);
    expect(result.lowestCapVnd).toBe(150_000);
    expect(result.totalVnd).toBe(195_000);
    expect(result.groupBudgetVnd).toBe(600_000);
    expect(result.groupOverVnd).toBe(0);
    expect(result.withinLimits).toBe(true);
  });

  it("ignores any price or total the model puts in its arguments", () => {
    const result = computeCost(
      {
        totalVnd: 1,
        stops: [
          {
            placeId: "museum",
            priceVnd: 1,
            selections: [{ ...line("m1", "ticket", 3), priceVnd: 1 }],
          },
        ],
      },
      context(),
    );

    expect(result.members[0].spentVnd).toBe(150_000);
    expect(result.totalVnd).toBe(150_000);
  });

  it("gives a member with no selections zero", () => {
    const result = computeCost({ stops: [] }, context());

    expect(result.members.map((m) => m.spentVnd)).toEqual([0, 0, 0]);
    expect(result.totalVnd).toBe(0);
    expect(result.withinLimits).toBe(true);
  });
});

describe("compute_cost reads spending the way eval.mjs does", () => {
  it("holds every member to the lowest cap in the group, not only their own", () => {
    // m1's own cap is 300,000, but m2's 150,000 is the lowest in the group.
    const result = computeCost(
      {
        stops: [
          { placeId: "cafe", selections: [line("m1", "iced-coffee", 5)] },
        ],
      },
      context(),
    );

    expect(result.members[0]).toEqual({
      member: "m1",
      spentVnd: 175_000,
      capVnd: 300_000,
      overVnd: 25_000,
    });
    expect(result.withinLimits).toBe(false);
  });

  it("reports how far the group is over its total", () => {
    const result = computeCost(
      {
        stops: [
          {
            placeId: "museum",
            selections: [
              line("m1", "ticket", 3),
              line("m2", "ticket", 3),
              line("m3", "ticket", 3),
            ],
          },
        ],
      },
      context({ groupBudgetVnd: 400_000 }),
    );

    expect(result.totalVnd).toBe(450_000);
    expect(result.groupOverVnd).toBe(50_000);
    expect(result.withinLimits).toBe(false);
  });

  it("treats an individual budget as a group of one", () => {
    const result = computeCost(
      { stops: [{ placeId: "museum", selections: [line("m1", "ticket")] }] },
      context({
        members: [{ userId: "m1", capVnd: 40_000 }],
        groupBudgetVnd: 40_000,
      }),
    );

    expect(result.members[0].overVnd).toBe(10_000);
    expect(result.groupOverVnd).toBe(10_000);
  });
});

describe("compute_cost refuses what it cannot price", () => {
  const refuses = (args: unknown, ctx = context()) =>
    expect(() => computeCost(args, ctx)).toThrow(ToolArgumentError);

  it("refuses a member who is not in the session's group", () => {
    refuses({
      stops: [{ placeId: "museum", selections: [line("intruder", "ticket")] }],
    });
  });

  it("refuses a place or an item that is not in the checked data", () => {
    refuses({
      stops: [{ placeId: "invented", selections: [line("m1", "ticket")] }],
    });
    refuses({
      stops: [{ placeId: "museum", selections: [line("m1", "invented")] }],
    });
    // An item from another place's menu is not on this place's menu.
    refuses({
      stops: [{ placeId: "museum", selections: [line("m1", "banh-mi")] }],
    });
  });

  it("refuses arguments that are not the documented shape", () => {
    refuses(null);
    refuses("stops");
    refuses({});
    refuses({ stops: "museum" });
    refuses({ stops: [{ placeId: "museum" }] });
    refuses({ stops: [{ placeId: 7, selections: [] }] });
  });

  it("refuses quantities that are not whole numbers from 1 to 20", () => {
    for (const quantity of [0, -1, 1.5, 21, Number.NaN, "2"]) {
      refuses({
        stops: [
          {
            placeId: "museum",
            selections: [{ member: "m1", itemId: "ticket", quantity }],
          },
        ],
      });
    }
  });

  it("refuses more than 20 stops or 40 lines in one stop", () => {
    refuses({
      stops: Array.from({ length: 21 }, () => ({
        placeId: "museum",
        selections: [],
      })),
    });
    refuses({
      stops: [
        {
          placeId: "museum",
          selections: Array.from({ length: 41 }, () => line("m1", "ticket")),
        },
      ],
    });
  });

  it("refuses checked prices that are not safe whole VND", () => {
    for (const price of [-1, 0.5, Number.MAX_SAFE_INTEGER + 1]) {
      refuses(
        { stops: [{ placeId: "museum", selections: [line("m1", "ticket")] }] },
        context({ priceOf: () => price }),
      );
    }
  });

  it("names the field it refused, so the model can repair the call", () => {
    try {
      computeCost(
        {
          stops: [{ placeId: "museum", selections: [line("m1", "ticket", 0)] }],
        },
        context(),
      );
      expect.unreachable();
    } catch (error) {
      expect(error).toBeInstanceOf(ToolArgumentError);
      expect((error as ToolArgumentError).pointer).toBe(
        "/stops/0/selections/0/quantity",
      );
    }
  });
});
