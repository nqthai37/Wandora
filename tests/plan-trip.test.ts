import { join } from "node:path";
import { describe, expect, it, vi } from "vitest";

// Permit server-only modules in the Node test runner, never in browser code.
vi.mock("server-only", () => ({}));

import type { ModelClient, ModelMessage, ModelTurn } from "@/server/agent/loop";
import { planTrip, type GroupTrip } from "@/server/agent/plan-trip";
import { loadCatalog } from "@/server/data/catalog";

// The agent for a signed-in user, as the planner screen calls it. Fake model, no network.
const catalog = loadCatalog(join(import.meta.dirname, "..", "data"));

const trip: GroupTrip = {
  groupId: "g-42",
  budgetVnd: 900000,
  members: [
    { userId: "u-alice-123", capVnd: 200000, interests: ["history"] },
    { userId: "u-binh-456", capVnd: null, interests: ["food"] },
  ],
  dates: ["2026-12-14"],
  from: "08:00",
  to: "18:00",
  startingPoint: "p014",
  asOf: "2026-12-14",
};
const session = { userId: "u-alice-123", groupId: "g-42" };

const stops = (forSecond: string[]) => [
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
    items: [
      { item: "p137-m1", qty: 1, for: ["m1"] },
      { item: "p137-m2", qty: 1, for: forSecond },
    ],
  },
];
const recording = (...turns: ModelTurn[]) => {
  const seen: ModelMessage[][] = [];
  let i = 0;
  const model: ModelClient = {
    next: async (messages) => {
      seen.push(messages);
      return turns[Math.min(i++, turns.length - 1)];
    },
  };
  return { model, seen };
};

describe("planTrip runs the agent for the signed-in user's group", () => {
  it("gives the model member numbers only, and maps them back to user ids", async () => {
    const { model, seen } = recording({
      kind: "draft",
      draft: { stops: stops(["m2"]), perPersonCost: { m1: 1, m2: 1 } },
    });
    const r = await planTrip({ session, trip, catalog, model });

    const sent = JSON.stringify(seen);
    expect(sent).not.toMatch(/u-alice|u-binh|g-42/);
    expect(r.status).toBe("done");
    expect(r.draft!.stops[1].items).toEqual([
      { item: "p137-m1", qty: 1, for: ["u-alice-123"] },
      { item: "p137-m2", qty: 1, for: ["u-binh-456"] },
    ]);
    // The cost comes from code, by user id, never from the model's draft.
    expect(r.perPersonCost).toEqual({
      "u-alice-123": 115000,
      "u-binh-456": 113000,
    });
    expect(r.violations).toEqual([]);
  });

  it("never shares: a limit gives the best draft and a red warning, still not shared", async () => {
    const looping = recording({
      kind: "tools",
      calls: [{ name: "get_menu", args: { place: "p001" } }],
    });
    const r = await planTrip({ session, trip, catalog, model: looping.model });
    expect(r).toMatchObject({
      status: "limit",
      limit: "tool-calls",
      shared: false,
    });
    expect(r.warning).toMatch(/not been shared/);
    expect(r.toolCalls).toBe(12);
  });

  it("reports what a draft still breaks, by rule and stop", async () => {
    // m2 chooses nothing at stop 2 (both items are for m1), every repair round.
    const { model } = recording({
      kind: "draft",
      draft: { stops: stops(["m1"]) },
    });
    const r = await planTrip({ session, trip, catalog, model });
    expect(r.status).toBe("limit");
    expect(r.limit).toBe("repair-rounds");
    expect(r.violations).toContainEqual(
      expect.objectContaining({
        rule: "NO_ITEM",
        stop: 2,
        member: "u-binh-456",
      }),
    );
    expect(r.shared).toBe(false);
  });

  it("takes the user and group from the session, never from the trip", async () => {
    const { model } = recording({ kind: "draft", draft: { stops: [] } });
    await expect(
      planTrip({
        session: { userId: "u-alice-123", groupId: "g-other" },
        trip,
        catalog,
        model,
      }),
    ).rejects.toThrow(/group/i);
    await expect(
      planTrip({
        session: { userId: "u-stranger", groupId: "g-42" },
        trip,
        catalog,
        model,
      }),
    ).rejects.toThrow(/member/i);
  });

  it("plans for one person with no group, on their own amount", async () => {
    const solo: GroupTrip = {
      ...trip,
      groupId: null,
      budgetVnd: 300000,
      members: [
        { userId: "u-alice-123", capVnd: null, interests: ["history"] },
      ],
    };
    const { model, seen } = recording({
      kind: "draft",
      draft: {
        stops: stops(["m1"]).map((s) => ({
          ...s,
          items: [{ item: s.items[0].item, qty: 1 }],
        })),
      },
    });
    const r = await planTrip({
      session: { userId: "u-alice-123", groupId: null },
      trip: solo,
      catalog,
      model,
    });
    // The prompt is one text: the trip as JSON, with an individual budget.
    expect(seen[0][0]).toMatchObject({
      content: expect.stringMatching(/"kind":"individual","amount":300000/),
    });
    expect(r.perPersonCost).toEqual({ "u-alice-123": 115000 });
  });
});
