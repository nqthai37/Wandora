import { join } from "node:path";
import { describe, expect, it, vi } from "vitest";

// Permit server-only modules in the Node test runner, never in browser code.
vi.mock("server-only", () => ({}));

import { loadCatalog } from "@/server/data/catalog";
import { parseTripRequest, type ToolContext } from "@/server/tools/context";
import { ToolArgumentError } from "@/server/tools/errors";
import { getMenu } from "@/server/tools/get-menu";

const catalog = loadCatalog(join(import.meta.dirname, "..", "data"));
const ctx: ToolContext = {
  catalog,
  request: parseTripRequest({
    id: "t1",
    asOf: "2026-12-14",
    dates: ["2026-12-14"],
    hours: { from: "08:00", to: "18:00" },
    startingPoint: "p014",
    budget: { kind: "individual", amount: 300000 },
    interests: { me: ["history"] },
  }),
};

describe("get_menu", () => {
  it("returns the checked items and prices of one place", async () => {
    const result = await getMenu({ place: "p001" }, ctx);
    expect(result.place).toBe("p001");
    expect(result.items).toContainEqual({
      item: "p001-m1",
      name: expect.any(String),
      kind: "ticket",
      price: 60_000,
    });
    expect(result.items).toHaveLength(catalog.menuOf("p001").length);
  });

  it("refuses an unknown place, a missing place and any other argument", async () => {
    for (const args of [{ place: "p999" }, {}, { place: 1 }]) {
      await expect(getMenu(args, ctx)).rejects.toMatchObject({
        pointer: "/place",
      });
    }
    await expect(getMenu({ place: "p001", all: true }, ctx)).rejects.toThrow(
      ToolArgumentError,
    );
  });
});

describe("the trip request comes from code, never from the model", () => {
  it("reads the eval's request format, with an individual as member `me`", () => {
    expect(ctx.request.members).toEqual([{ id: "me", cap: null }]);
    expect(ctx.request.budget).toEqual({ kind: "individual", amount: 300000 });
  });

  it("reads group members, with a missing or null cap as no cap", () => {
    const r = parseTripRequest({
      id: "g1",
      asOf: "2026-12-14",
      dates: ["2026-12-15"],
      hours: { from: "09:00", to: "20:00" },
      startingPoint: "p017",
      budget: {
        kind: "group",
        total: 900000,
        members: [
          { id: "m1", cap: 200000 },
          { id: "m2", cap: null },
          { id: "m3" },
        ],
      },
      interests: { m1: ["art"], m2: [], m3: [] },
    });
    expect(r.members).toEqual([
      { id: "m1", cap: 200000 },
      { id: "m2", cap: null },
      { id: "m3", cap: null },
    ]);
  });

  it("refuses a request that is not in the eval's format", () => {
    expect(() => parseTripRequest({ id: "x" })).toThrow();
    expect(() =>
      parseTripRequest({
        ...ctx.request,
        hours: { from: "18:00", to: "08:00" },
      }),
    ).toThrow();
  });
});
