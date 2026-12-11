import { join } from "node:path";
import { describe, expect, it, vi } from "vitest";

// Permit server-only modules in the Node test runner, never in browser code.
vi.mock("server-only", () => ({}));

import { loadCatalog } from "@/server/data/catalog";
import { parseTripRequest, type ToolContext } from "@/server/tools/context";
import { getTravelTime } from "@/server/tools/get-travel-time";

const ctx: ToolContext = {
  catalog: loadCatalog(join(import.meta.dirname, "..", "data")),
  request: parseTripRequest({
    id: "t1",
    asOf: "2026-12-14",
    dates: ["2026-12-14"],
    hours: { from: "08:00", to: "18:00" },
    startingPoint: "p014",
    budget: { kind: "individual", amount: 300000 },
    interests: { me: [] },
  }),
};

describe("get_travel_time", () => {
  it("returns motorbike minutes from the precomputed matrix", async () => {
    expect(await getTravelTime({ from: "p014", to: "p001" }, ctx)).toEqual({
      from: "p014",
      to: "p001",
      minutes: 7,
      mode: "motorbike",
    });
    expect(
      (await getTravelTime({ from: "p001", to: "p001" }, ctx)).minutes,
    ).toBe(0);
  });

  it("keeps the direction: the two ways can differ (one-way streets)", async () => {
    // The pair with the largest difference in the published matrix.
    expect(
      (await getTravelTime({ from: "p049", to: "p099" }, ctx)).minutes,
    ).toBe(36);
    expect(
      (await getTravelTime({ from: "p099", to: "p049" }, ctx)).minutes,
    ).toBe(29);
  });

  it("refuses a place that is not in the matrix, naming which end", async () => {
    await expect(
      getTravelTime({ from: "nowhere", to: "p001" }, ctx),
    ).rejects.toMatchObject({ pointer: "/from" });
    await expect(
      getTravelTime({ from: "p001", to: "p999" }, ctx),
    ).rejects.toMatchObject({ pointer: "/to" });
  });

  it("refuses missing or extra arguments", async () => {
    await expect(getTravelTime({ from: "p001" }, ctx)).rejects.toMatchObject({
      pointer: "/to",
    });
    await expect(
      getTravelTime({ from: "p001", to: "p002", mode: "car" }, ctx),
    ).rejects.toMatchObject({ pointer: "/mode" });
  });
});
