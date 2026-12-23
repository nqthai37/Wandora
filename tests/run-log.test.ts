import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

// Permit server-only modules in the Node test runner, never in browser code.
vi.mock("server-only", () => ({}));

import { changeGroup, RequestError, setup } from "@/server/accounts";
import type { ModelClient, ModelTurn } from "@/server/agent/loop";
import { planTrip, type GroupTrip } from "@/server/agent/plan-trip";
import { proposeWithAgent } from "@/server/candidate-review";
import { frozen } from "@/server/catalog";
import { loadCatalog } from "@/server/data/catalog";
import { opsRuns } from "@/server/ops";
import { currentGroupOf } from "@/server/plans/runtime";
import { createSaveHandler } from "@/server/plans/save";
import { PlanStore } from "@/server/plans/store";
import { review } from "@/server/review";
import {
  createRunLog,
  loggedSave,
  readRun,
  type RunLine,
} from "@/server/run-log";

// PA#5 criterion 3: every line of a run by one id, and a trace with each tool
// call, model call, repair round and validator run as its own step.
let store: PlanStore;
let printed: string[];
const weather = async () => frozen;
const events = (lines: RunLine[]) => lines.map((l) => l.event);

beforeEach(async () => {
  printed = [];
  vi.spyOn(console, "log").mockImplementation((line) => {
    printed.push(String(line));
  });
  store = new PlanStore(":memory:");
  await setup(store);
  for (const user of ["user-a", "user-b"])
    store.database
      .prepare("INSERT INTO users(id,handle) VALUES (?,?)")
      .run(user, "handle-of-" + user);
  const { group } = await changeGroup(store, "user-a", {
    action: "create",
    name: "Trip",
    amount: 10000000,
  });
  await changeGroup(store, "user-b", {
    action: "join",
    invite: group!.invite,
  });
});
afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllEnvs();
  store.close();
});

describe("a run's log lines", () => {
  it("are JSON with level, time, service, version and run id, printed and stored", async () => {
    const log = createRunLog(store, "run-1");
    log.add("tool.call", { tool: "get_menu", ms: 12 });
    await log.flush();

    const expected = {
      level: "info",
      service: "wandora",
      version: expect.any(String),
      runId: "run-1",
      event: "tool.call",
      tool: "get_menu",
      ms: 12,
      time: expect.stringMatching(/^\d{4}-\d\d-\d\dT.*Z$/),
    };
    expect(JSON.parse(printed[0])).toEqual(expected);
    expect(await readRun(store, "run-1")).toEqual([expected]);
    expect(await readRun(store, "run-2")).toEqual([]);
  });

  it("come back in the order they happened, also within one millisecond", async () => {
    const log = createRunLog(store, "run-1");
    for (let i = 0; i < 20; i++) log.add("e" + i);
    await log.flush();
    expect(events(await readRun(store, "run-1"))).toEqual(
      Array.from({ length: 20 }, (_, i) => "e" + i),
    );
  });

  it("never hold a key, a database address or an email", async () => {
    vi.stubEnv("GEMINI_API_KEY", "unusual-key-value-123");
    const log = createRunLog(store, "run-1");
    log.add("model.call", {
      error:
        "bad key unusual-key-value-123 or AIzaSyA1234567890abcdefghijk for linh@example.com at postgresql://u:pw@host/db",
    });
    await log.flush();
    const all = printed.join() + JSON.stringify(await readRun(store, "run-1"));
    expect(all).not.toMatch(/unusual-key|AIzaSy|linh@|u:pw/);
    expect(all).toMatch(/redacted/);
  });

  it("that cannot be stored are still printed, and do not fail the plan", async () => {
    vi.spyOn(store, "run").mockRejectedValue(new Error("database down"));
    const log = createRunLog(store, "run-1");
    await expect(log.phase("confirm", {}, async () => "plan")).resolves.toBe(
      "plan",
    );
    expect(printed.join()).toMatch(/phase\.finished/);
    expect(printed.join()).toMatch(/database down/);
  });

  it("show the start before the work ends, and why it failed", async () => {
    const log = createRunLog(store, "run-1");
    await expect(
      log.phase("confirm", {}, async () => {
        expect(events(await readRun(store, "run-1"))).toEqual([
          "phase.started",
        ]);
        throw new RequestError("No draft returned.", 422);
      }),
    ).rejects.toThrow("No draft returned.");
    expect((await readRun(store, "run-1"))[1]).toMatchObject({
      event: "phase.failed",
      level: "warn",
      phase: "confirm",
      status: 422,
      error: "No draft returned.",
    });
  });
});

describe("the agent's trace", () => {
  const catalog = loadCatalog(join(import.meta.dirname, "..", "data"));
  const trip: GroupTrip = {
    groupId: "g-42",
    budgetVnd: 900000,
    members: [{ userId: "user-a", capVnd: 200000, interests: ["history"] }],
    dates: ["2026-12-14"],
    from: "08:00",
    to: "18:00",
    startingPoint: "p014",
    asOf: "2026-12-14",
  };
  const session = { userId: "user-a", groupId: "g-42" };
  const draft = (item: string): ModelTurn => ({
    kind: "draft",
    draft: {
      stops: [
        {
          date: "2026-12-14",
          place: "p001",
          start: "09:00",
          end: "11:00",
          items: [{ item, qty: 1 }],
        },
      ],
    },
  });
  const plan = async (turns: (ModelTurn | Error)[]) => {
    let calls = 0;
    const model: ModelClient & {
      modelId: string;
      usage(): { calls: number; inputTokens: number; outputTokens: number };
    } = {
      modelId: "gemini-3.5-flash-lite",
      usage: () => ({
        calls,
        inputTokens: calls * 1_000_000,
        outputTokens: calls * 1_000_000,
      }),
      next: async () => {
        const turn = turns[calls];
        if (turn instanceof Error) throw turn;
        calls += 1;
        return turn;
      },
    };
    const log = createRunLog(store, "run-1");
    try {
      await planTrip({ session, trip, catalog, model, log });
    } finally {
      await log.flush();
    }
  };

  it("has each tool call, model call, repair round and validator run as its own step", async () => {
    await plan([
      {
        kind: "tools",
        calls: [
          { name: "get_menu", args: { place: "p001" } },
          { name: "get_menu", args: {} },
        ],
      },
      draft("invented"),
      draft("p001-m1"),
    ]);
    const lines = await readRun(store, "run-1");
    expect(events(lines)).toEqual([
      "model.call",
      "tool.call",
      "tool.call",
      "model.call",
      "validator.check",
      "repair.round",
      "model.call",
      "validator.check",
      "agent.finished",
    ]);
    expect(lines[0]).toMatchObject({
      model: "gemini-3.5-flash-lite",
      inputTokens: 1_000_000,
      outputTokens: 1_000_000,
      costUsd: 2.8,
      ms: expect.any(Number),
    });
    expect(lines[1]).toMatchObject({
      tool: "get_menu",
      ok: true,
      structureOk: true,
      ms: expect.any(Number),
    });
    expect(lines[2]).toMatchObject({ ok: false, structureOk: false });
    expect(lines[4]).toMatchObject({
      ok: false,
      violations: ["ITEM_NOT_FOUND"],
    });
    expect(lines[5]).toMatchObject({
      round: 1,
      violations: ["ITEM_NOT_FOUND"],
    });
    expect(lines[7]).toMatchObject({ ok: true, violations: [] });
    expect(lines[8]).toMatchObject({
      status: "done",
      limit: null,
      toolCalls: 2,
      repairRounds: 1,
    });
  });

  it("shows a model error as a step with its status", async () => {
    const quota = Object.assign(new Error("quota exceeded"), { status: 429 });
    await expect(plan([quota])).rejects.toThrow("quota");
    expect(await readRun(store, "run-1")).toMatchObject([
      {
        event: "model.call",
        level: "error",
        status: 429,
        error: "quota exceeded",
      },
    ]);
  });
});

describe("one id from the request to Save", () => {
  const trip = {
    date: "2026-12-14",
    from: "08:00",
    to: "19:00",
    origin: "p001",
  };
  const propose = async () => {
    const p = await review(store, "user-a", {
      action: "propose",
      mode: "timetable",
      ...trip,
    });
    if (!("candidates" in p)) throw new Error("no proposal");
    return p.id;
  };
  const confirm = (id: string) =>
    review(
      store,
      "user-a",
      { action: "confirm", confirmed: true, id, pinned: [], removed: [] },
      weather,
    );

  it("joins the proposal, the plan's final validator run and Save", async () => {
    const id = await propose();
    await confirm(id);
    const save = loggedSave(
      createSaveHandler({
        store: () => store,
        authenticate: () => ({ userId: "user-a", role: "member" }),
        now: () => new Date(),
        currentGroup: currentGroupOf,
      }),
      () => store,
    );
    const request = (key: string) =>
      new Request("https://local/save", {
        method: "POST",
        headers: { "content-type": "application/json", "idempotency-key": key },
        body: JSON.stringify({ confirmed: true, expectedVersion: 1 }),
      });
    const context = { params: Promise.resolve({ planId: id }) };
    expect((await save(request("k1"), context)).status).toBe(200);
    expect((await save(request("k2"), context)).status).toBe(409);

    const lines = await readRun(store, id);
    expect(events(lines)).toEqual([
      "phase.started",
      "phase.finished",
      "phase.started",
      "validator.final",
      "phase.finished",
      "plan.save",
      "plan.save",
    ]);
    expect(lines[3]).toMatchObject({ ok: true, violations: [] });
    expect(lines[5]).toMatchObject({ status: 200, level: "info" });
    expect(lines[6]).toMatchObject({ status: 409, level: "warn" });
    expect(JSON.stringify(lines)).not.toMatch(/handle-of/);
  });

  it("stores nothing for an id that is not the user's plan", async () => {
    await expect(confirm("someone-elses")).rejects.toThrow(/not found/i);
    const save = loggedSave(
      async () => new Response("{}", { status: 404 }),
      () => store,
    );
    await save(new Request("https://local/save"), {
      params: Promise.resolve({ planId: "someone-elses" }),
    });
    expect(await readRun(store, "someone-elses")).toEqual([]);
  });

  it("holds the tools and the model call that ranked the places", async () => {
    const log = createRunLog(store, "run-1");
    await proposeWithAgent(
      store,
      "user-a",
      trip,
      async (prompt, _signal, onUsage) => {
        onUsage?.({
          model: "gemini-3.5-flash-lite",
          inputTokens: 1000,
          outputTokens: 100,
        });
        const { places } = JSON.parse(prompt) as { places: { id: string }[] };
        return {
          frame: "Morning museum.",
          places: places.map(({ id }) => ({
            id,
            ratings: ["m1", "m2"].map((member) => ({
              member,
              score: 5,
              reason: "Fits.",
            })),
          })),
        };
      },
      log,
    );
    await log.flush();
    const lines = await readRun(store, "run-1");
    expect(lines.map((l) => l.tool ?? l.event)).toEqual([
      "get_profile",
      "search_places",
      "get_menu",
      "model.call",
    ]);
    expect(lines[3]).toMatchObject({ inputTokens: 1000, costUsd: 0.00055 });
  });
});

describe("read-only access to the logs", () => {
  const get = (token?: string, query = "") =>
    opsRuns(
      new Request("https://local/api/ops/runs" + query, {
        headers: token ? { authorization: "Bearer " + token } : {},
      }),
      () => store,
    );
  const token = "a-read-only-token-of-32-characters";

  it("needs the token, and is closed when none is configured", async () => {
    vi.stubEnv("OPS_READ_TOKEN", "");
    expect((await get("")).status).toBe(503);
    vi.stubEnv("OPS_READ_TOKEN", token);
    expect((await get()).status).toBe(401);
    expect((await get("wrong")).status).toBe(401);
  });

  it("lists recent runs and gives every line of one run", async () => {
    vi.stubEnv("OPS_READ_TOKEN", token);
    const log = createRunLog(store, "run-1");
    log.add("phase.started");
    log.add("phase.finished");
    await log.flush();
    const list = await (await get(token)).json();
    expect(list.runs).toMatchObject([{ runId: "run-1", lines: 2 }]);
    const one = await (await get(token, "?id=run-1")).json();
    expect(events(one.lines)).toEqual(["phase.started", "phase.finished"]);
    expect((await get(token, "?id=missing")).status).toBe(404);
  });
});
