import { join } from "node:path";
import { describe, expect, it, vi } from "vitest";

// Permit server-only modules in the Node test runner, never in browser code.
vi.mock("server-only", () => ({}));

import { loadCatalog } from "@/server/data/catalog";
import { parseTripRequest, type ToolContext } from "@/server/tools/context";
import { TOOL_DECLARATIONS } from "@/server/tools/declarations";
import {
  createToolRunner,
  TOOL_NAMES,
  ToolRefusal,
  type ToolLogEntry,
} from "@/server/tools/dispatch";
import { createToolHandlers } from "@/server/tools/handlers";

const ctx: ToolContext = {
  catalog: loadCatalog(join(import.meta.dirname, "..", "data")),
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
const session = { userId: "u1", groupId: null };
const signal = new AbortController().signal;

// The eval's tool table (travel-eval/README.md, "Tool-call log").
const EVAL_TABLE: Record<string, { required: string[]; optional: string[] }> = {
  get_profile: { required: ["member"], optional: [] },
  search_places: {
    required: [],
    optional: ["type", "district", "setting", "date", "time", "priceLevel"],
  },
  get_menu: { required: ["place"], optional: [] },
  get_travel_time: { required: ["from", "to"], optional: [] },
  get_weather: { required: ["date"], optional: ["hour"] },
  compute_cost: { required: ["stops"], optional: [] },
  validate_plan: { required: ["stops"], optional: [] },
};

describe("what the model is told about the tools", () => {
  it("declares exactly the seven tools, with the eval's arguments", () => {
    expect(TOOL_DECLARATIONS.map((d) => d.name).sort()).toEqual(
      [...TOOL_NAMES].sort(),
    );
    for (const d of TOOL_DECLARATIONS) {
      const schema = d.parametersJsonSchema as {
        properties: Record<string, unknown>;
        required?: string[];
        additionalProperties: boolean;
      };
      const row = EVAL_TABLE[d.name];
      expect(Object.keys(schema.properties).sort(), d.name).toEqual(
        [...row.required, ...row.optional].sort(),
      );
      expect((schema.required ?? []).sort(), d.name).toEqual(
        [...row.required].sort(),
      );
      expect(schema.additionalProperties, d.name).toBe(false);
    }
  });

  it("never asks the model for a user, a group, a price or a total", () => {
    const text = JSON.stringify(TOOL_DECLARATIONS);
    expect(text).not.toMatch(/userId|groupId|"price"|"total"|perPersonCost/);
  });
});

describe("the seven tools run through the dispatcher", () => {
  const setup = () => {
    const log: ToolLogEntry[] = [];
    const run = createToolRunner({
      tools: createToolHandlers(ctx),
      log: (e) => log.push(e),
    });
    return { run, log };
  };

  it("answers each tool and logs each call", async () => {
    const { run, log } = setup();
    const stops = [
      {
        date: "2026-12-14",
        place: "p001",
        start: "09:00",
        end: "11:00",
        items: [{ item: "p001-m1" }],
      },
    ];
    const calls = [
      { name: "get_profile", args: { member: "me" } },
      { name: "search_places", args: { type: "museum", date: "2026-12-14" } },
      { name: "get_menu", args: { place: "p001" } },
      { name: "get_travel_time", args: { from: "p014", to: "p001" } },
      { name: "get_weather", args: { date: "2026-12-14" } },
      { name: "compute_cost", args: { stops } },
      { name: "validate_plan", args: { stops } },
    ];
    const results = [];
    for (const call of calls) results.push(await run(call, session, signal));

    expect(log).toHaveLength(7);
    expect(log.every((e) => e.ok)).toBe(true);
    expect(results[5]).toMatchObject({ perPersonCost: { me: 60000 } });
    expect(results[6]).toMatchObject({ ok: true });
  });

  it("refuses a bad call with the field, and logs it as the model made it", async () => {
    const { run, log } = setup();
    const error = await run(
      { name: "get_menu", args: { place: "p001", extra: 1 } },
      session,
      signal,
    ).catch((e: unknown) => e);
    expect(error).toBeInstanceOf(ToolRefusal);
    expect((error as ToolRefusal).pointer).toBe("/extra");
    expect(log[0]).toMatchObject({
      tool: "get_menu",
      args: { place: "p001", extra: 1 },
      ok: false,
    });
  });
});
