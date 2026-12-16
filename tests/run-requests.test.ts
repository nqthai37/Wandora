import { spawnSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, describe, expect, it, vi } from "vitest";

// Permit server-only modules in the Node test runner, never in browser code.
vi.mock("server-only", () => ({}));

import type { ModelClient, ModelTurn } from "@/server/agent/loop";
import { runRequests } from "@/server/agent/run-requests";
import { loadCatalog } from "@/server/data/catalog";

// The command-line agent on a fake model: no network, no key.
const root = join(import.meta.dirname, "..");
const catalog = loadCatalog(join(root, "data"));
const dir = mkdtempSync(join(tmpdir(), "wandora-run-"));
afterAll(() => rmSync(dir, { recursive: true, force: true }));

const request = (id: string) => ({
  id,
  asOf: "2026-12-14",
  dates: ["2026-12-14"],
  hours: { from: "08:00", to: "18:00" },
  startingPoint: "p014",
  budget: { kind: "individual", amount: 300000 },
  interests: { me: ["history"] },
});
const stops = [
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

/** A model that plays the given turns in order, then keeps repeating the last. */
const script = (...turns: ModelTurn[]): ModelClient => {
  let i = 0;
  return { next: async () => turns[Math.min(i++, turns.length - 1)] };
};
const planner = () =>
  script(
    {
      kind: "tools",
      calls: [
        { name: "search_places", args: { type: "museum", date: "2026-12-14" } },
        { name: "get_menu", args: { place: "p001" } },
      ],
    },
    { kind: "tools", calls: [{ name: "validate_plan", args: { stops } }] },
    // The model states a cost; the plan must carry the code's figure instead.
    { kind: "draft", draft: { stops, perPersonCost: { me: 1 } } },
  );

describe("runRequests", () => {
  it("writes the eval's plan line, with the cost from code and the calls counted", async () => {
    const out = await runRequests({
      catalog,
      requests: [request("r1")],
      makeModel: planner,
    });
    expect(out.plans).toHaveLength(1);
    expect(out.plans[0]).toMatchObject({
      requestId: "r1",
      stops,
      perPersonCost: { me: 115000 },
      toolCalls: 3,
    });
    expect(out.plans[0].seconds).toBeGreaterThanOrEqual(0);
    expect(out.toolLog).toEqual([
      {
        requestId: "r1",
        seq: 1,
        tool: "search_places",
        args: { type: "museum", date: "2026-12-14" },
      },
      { requestId: "r1", seq: 2, tool: "get_menu", args: { place: "p001" } },
      { requestId: "r1", seq: 3, tool: "validate_plan", args: { stops } },
    ]);
    expect(out.runs[0]).toMatchObject({
      requestId: "r1",
      status: "done",
      violations: 0,
    });
  });

  it("logs calls as the model made them, refused ones too, and numbers each request from 1", async () => {
    const bad = () =>
      script(
        {
          kind: "tools",
          calls: [{ name: "get_menu", args: { place: "p001", member: "me" } }],
        },
        { kind: "draft", draft: { stops } },
      );
    const out = await runRequests({
      catalog,
      requests: [request("a"), request("b")],
      makeModel: bad,
    });
    expect(out.toolLog.map((l) => [l.requestId, l.seq])).toEqual([
      ["a", 1],
      ["b", 1],
    ]);
    // get_menu refuses the extra argument; the log keeps the call as made.
    expect(out.toolLog[0].args).toEqual({ place: "p001", member: "me" });
    expect(out.plans.map((p) => p.toolCalls)).toEqual([1, 1]);
  });

  it("stops at 12 calls, and the plan's count matches its log", async () => {
    const looping = () =>
      script({
        kind: "tools",
        calls: [{ name: "get_menu", args: { place: "p001" } }],
      });
    const out = await runRequests({
      catalog,
      requests: [request("r1")],
      makeModel: looping,
    });
    expect(out.plans[0].toolCalls).toBe(12);
    expect(out.toolLog).toHaveLength(12);
    expect(out.runs[0]).toMatchObject({ status: "limit", limit: "tool-calls" });
    // Contract changed for PA#4 (CI run on c6bcf31, own request o11): the
    // model gave no draft, so code plans one valid stop a day, and the run
    // line says so. It used to leave the plan empty (EMPTY_DAY).
    expect(out.runs[0]).toMatchObject({ fallback: true, violations: 0 });
    expect(out.plans[0].stops).toHaveLength(1);
    expect(out.plans[0].stops[0].date).toBe("2026-12-14");
  });

  it("keeps going when the model fails on one request", async () => {
    let n = 0;
    const flaky = (): ModelClient =>
      n++ === 0
        ? { next: async () => Promise.reject(new Error("429 quota")) }
        : planner();
    const out = await runRequests({
      catalog,
      requests: [request("r1"), request("r2")],
      makeModel: flaky,
    });
    expect(out.plans.map((p) => p.requestId)).toEqual(["r1", "r2"]);
    // Contract changed for PA#4: a failed model still yields a valid plan,
    // built by code and marked as a fallback; it used to be empty.
    expect(out.plans[0]).toMatchObject({ toolCalls: 0 });
    expect(out.plans[0].stops).toHaveLength(1);
    expect(out.runs[0]).toMatchObject({ fallback: true, violations: 0 });
    expect(out.runs[0].error).toMatch(/429/);
    expect(out.plans[1].stops).toEqual(stops);
    expect(out.runs[1].fallback).toBe(false);
  });

  it("adds up the model's tokens per request", async () => {
    const withUsage = () =>
      Object.assign(planner(), {
        usage: () => ({ calls: 3, inputTokens: 9000, outputTokens: 800 }),
      });
    const out = await runRequests({
      catalog,
      requests: [request("r1")],
      makeModel: withUsage,
    });
    expect(out.runs[0]).toMatchObject({
      modelCalls: 3,
      inputTokens: 9000,
      outputTokens: 800,
    });
  });
});

describe("the prompt log, so a reader can see what the model was sent", () => {
  it("logs each request's prompt and each repair round, with no names", async () => {
    const named = {
      ...request("r1"),
      budget: {
        kind: "group",
        total: 900000,
        members: [{ id: "m1", name: "Linh Tran", email: "linh@example.com" }],
      },
      interests: { m1: ["history"] },
    };
    // First draft: m1 chooses nothing at stop 2; then a valid draft.
    const noItem = stops.map((s, i) => (i === 1 ? { ...s, items: [] } : s));
    const out = await runRequests({
      catalog,
      requests: [named],
      makeModel: () =>
        script(
          { kind: "draft", draft: { stops: noItem } },
          { kind: "draft", draft: { stops } },
        ),
    });
    expect(out.prompts).toEqual([
      {
        requestId: "r1",
        kind: "request",
        text: expect.stringContaining('"interests":{"m1":["history"]}'),
      },
      {
        requestId: "r1",
        kind: "repair",
        violations: [expect.objectContaining({ rule: "NO_ITEM" })],
      },
    ]);
    expect(JSON.stringify(out.prompts)).not.toMatch(/Linh|example\.com/);
  });
});

describe("pausing between requests, for the free tier's calls per minute", () => {
  it("waits between requests, and the wait is not counted in any plan's seconds", async () => {
    const started = Date.now();
    const out = await runRequests({
      catalog,
      requests: [request("r1"), request("r2")],
      makeModel: planner,
      pauseMs: 300,
    });
    expect(Date.now() - started).toBeGreaterThanOrEqual(300);
    for (const p of out.plans) expect(p.seconds).toBeLessThan(0.3);
  });
});

describe("the files it writes pass eval.mjs", () => {
  it("passes the published eval with its tool log", async () => {
    const out = await runRequests({
      catalog,
      requests: [request("r1")],
      makeModel: planner,
    });
    const file = (name: string, lines: unknown[]) => {
      const path = join(dir, name);
      writeFileSync(
        path,
        lines.map((l) => JSON.stringify(l)).join("\n") + "\n",
      );
      return path;
    };
    const summary = join(dir, "summary.json");
    const run = spawnSync(
      process.execPath,
      [
        join(root, "travel-eval", "eval.mjs"),
        "--data",
        join(root, "data"),
        "--requests",
        file("requests.jsonl", [request("r1")]),
        "--plans",
        file("plans.jsonl", out.plans),
        "--tools",
        file("tool-log.jsonl", out.toolLog),
        "--json",
        summary,
      ],
      { encoding: "utf8" },
    );
    const result = JSON.parse(readFileSync(summary, "utf8"));
    expect(result.violations, run.stdout).toEqual([]);
    expect(result.metrics.toolStructure).toMatchObject({
      correct: 3,
      total: 3,
    });
    expect(result.pass, run.stdout).toBe(true);
  });
});
