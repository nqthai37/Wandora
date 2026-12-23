import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

// Permit server-only modules in the Node test runner, never in browser code.
vi.mock("server-only", () => ({}));

import { changeGroup, setup } from "@/server/accounts";
import { checkAlert, alertHistory } from "@/server/alert";
import { frozen } from "@/server/catalog";
import { SPEND_CAP_USD, summarise } from "@/server/metrics";
import { opsMetrics } from "@/server/ops";
import { PlanStore } from "@/server/plans/store";
import { review, type Ai } from "@/server/review";
import type { RunLine } from "@/server/run-log";

const now = new Date("2026-12-23T10:30:00.000Z");
const at = (minutesAgo: number) =>
  new Date(now.getTime() - minutesAgo * 60_000).toISOString();
const line = (
  runId: string,
  minutesAgo: number,
  event: string,
  fields: Record<string, unknown> = {},
): RunLine => ({
  time: at(minutesAgo),
  level: "info",
  service: "wandora",
  version: "dev",
  runId,
  event,
  ...fields,
});
/** One agent plan: the propose request, then the confirm request. */
const plan = (
  runId: string,
  minutesAgo: number,
  seconds: number,
  extra: RunLine[] = [],
  end: Record<string, unknown> = {},
) => [
  line(runId, minutesAgo, "phase.started", { phase: "propose", mode: "agent" }),
  line(runId, minutesAgo, "phase.finished", { phase: "propose", ms: 5000 }),
  line(runId, minutesAgo, "phase.started", { phase: "confirm", mode: "agent" }),
  ...extra,
  line(runId, minutesAgo, "phase.finished", {
    phase: "confirm",
    ms: seconds * 1000 - 5000,
    ...end,
  }),
];

let store: PlanStore;
const save = async (lines: RunLine[]) => {
  let n = 0;
  for (const l of lines)
    await store.run(
      "INSERT INTO run_logs(id,run_id,at,n,line) VALUES (?,?,?,?,?)",
      `${l.runId}-${l.time}-${n}`,
      l.runId,
      l.time,
      n++,
      JSON.stringify(l),
    );
};
beforeEach(() => {
  store = new PlanStore(":memory:");
});
afterEach(() => {
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
  store.close();
});

describe("the dashboard's numbers", () => {
  it("times a plan as the user waited: both requests, not the time spent choosing", () => {
    const lines = Array.from({ length: 10 }, (_, i) =>
      plan("r" + i, 5, 10 * (i + 1)),
    ).flat();
    const m = summarise(lines, now, 24);
    expect(m.plans).toBe(10);
    expect(m.p50Ms).toBe(50_000);
    expect(m.p90Ms).toBe(90_000);
  });

  it("counts plans per hour, with empty hours as zero", () => {
    const m = summarise([...plan("a", 5, 20), ...plan("b", 65, 20)], now, 24);
    expect(m.perHour).toHaveLength(24);
    expect(m.perHour.slice(-3)).toEqual([
      { hour: "2026-12-23T08:00:00.000Z", plans: 0 },
      { hour: "2026-12-23T09:00:00.000Z", plans: 1 },
      { hour: "2026-12-23T10:00:00.000Z", plans: 1 },
    ]);
  });

  it("adds up tool structure, repairs, blocked violations, limits, model errors and spend", () => {
    const m = summarise(
      plan("a", 5, 20, [
        line("a", 5, "tool.call", { structureOk: true }),
        line("a", 5, "tool.call", { structureOk: true }),
        line("a", 5, "tool.call", { structureOk: true }),
        line("a", 5, "tool.call", { structureOk: false }),
        line("a", 5, "repair.round", { round: 1, violations: ["RAIN"] }),
        line("a", 5, "validator.check", { ok: false, violations: ["RAIN"] }),
        line("a", 5, "validator.final", {
          ok: false,
          violations: ["RAIN", "OVER_CAP"],
        }),
        line("a", 5, "agent.finished", { limit: "tool-calls" }),
        line("a", 5, "model.call", { ok: true, costUsd: 0.01 }),
        line("a", 5, "model.call", { ok: false, status: 429, error: "quota" }),
        line("a", 5, "model.call", {
          ok: false,
          error: "This operation was aborted",
        }),
      ]),
      now,
      24,
    );
    expect(m).toMatchObject({
      toolCalls: 4,
      structureShare: 0.75,
      repairRounds: 1,
      blocked: { RAIN: 2, OVER_CAP: 1 },
      limits: { "tool-calls": 1, "repair-rounds": 0, time: 0 },
      modelCalls: 3,
      modelErrors: 1,
      modelTimeouts: 1,
      spendUsd: 0.01,
      capUsd: SPEND_CAP_USD,
    });
  });

  it("has no percentile or share when nothing ran", () => {
    expect(summarise([], now, 24)).toMatchObject({
      plans: 0,
      p50Ms: null,
      p90Ms: null,
      structureShare: null,
      slo: { good: 0, total: 0, share: null },
    });
  });
});

describe("the SLO: 90% of agent plans come from the model within 60 seconds", () => {
  const slo = (lines: RunLine[]) => summarise(lines, now, 24).slo;
  it("counts a fast plan as good; a slow, failed, lost or code-made one as bad", () => {
    expect(slo(plan("a", 5, 60))).toMatchObject({ good: 1, total: 1 });
    expect(slo(plan("a", 5, 61))).toMatchObject({ good: 0, total: 1 });
    expect(
      slo(plan("a", 5, 20, [line("a", 5, "fallback.used")])),
    ).toMatchObject({ good: 0, total: 1 });
    const started = plan("a", 5, 20).slice(0, 3);
    expect(slo(started)).toMatchObject({ good: 0, total: 1 });
    expect(
      slo([
        ...started,
        line("a", 5, "phase.failed", { phase: "confirm", status: 500 }),
      ]),
    ).toMatchObject({ good: 0, total: 1 });
  });
  it("does not count a refused request, a plan still running or manual mode", () => {
    const started = plan("a", 5, 20).slice(0, 3);
    expect(
      slo([
        ...started,
        line("a", 5, "phase.failed", { phase: "confirm", status: 422 }),
      ]),
    ).toMatchObject({ total: 0 });
    expect(slo(plan("a", 1, 20).slice(0, 3))).toMatchObject({ total: 0 });
    expect(
      slo([
        line("a", 5, "phase.started", { phase: "confirm", mode: "manual" }),
        line("a", 5, "phase.finished", { phase: "confirm", ms: 5 }),
      ]),
    ).toMatchObject({ total: 0 });
  });
});

describe("the alert on the SLO", () => {
  const slow = (id: string, minutesAgo: number) => plan(id, minutesAgo, 80);

  it("ignores one bad plan, fires once on the second, and resolves when plans are good", async () => {
    await save(slow("a", 30));
    await checkAlert(store, now);
    expect(await alertHistory(store)).toEqual([]);

    await save(slow("b", 20));
    await checkAlert(store, now);
    await checkAlert(store, now);
    expect(await alertHistory(store)).toMatchObject([
      { firedAt: now.toISOString(), resolvedAt: null, bad: 2, total: 2 },
    ]);

    const later = new Date(now.getTime() + 61 * 60_000);
    await checkAlert(store, later);
    expect(await alertHistory(store)).toMatchObject([
      { firedAt: now.toISOString(), resolvedAt: later.toISOString() },
    ]);
  });

  it("does not fire while at least 90% of plans are good", async () => {
    await save([...slow("a", 9), ...slow("b", 9)]);
    await save(
      Array.from({ length: 18 }, (_, i) => plan("ok" + i, 8, 20)).flat(),
    );
    await checkAlert(store, now);
    expect(await alertHistory(store)).toEqual([]);
  });

  it("notifies the webhook once, and a broken webhook changes nothing", async () => {
    vi.stubEnv("ALERT_WEBHOOK_URL", "https://hooks.example/x");
    const send = vi.fn().mockRejectedValue(new Error("no network"));
    vi.stubGlobal("fetch", send);
    await save([...slow("a", 9), ...slow("b", 9)]);
    await checkAlert(store, now);
    await checkAlert(store, now);
    expect(send).toHaveBeenCalledTimes(1);
    expect(send.mock.calls[0][1].body).toMatch(/2 of 2 agent plans/);
    expect(await alertHistory(store)).toHaveLength(1);
  });
});

describe("in the planner", () => {
  const down: Ai = {
    rank: async () => {
      throw new Error("quota exceeded");
    },
    planner: () => ({
      next: async () => {
        throw new Error("quota exceeded");
      },
    }),
  };
  const run = async (ai: Ai) => {
    const p = await review(
      store,
      "a",
      {
        action: "propose",
        mode: "agent",
        date: "2026-12-14",
        from: "08:00",
        to: "19:00",
        origin: "p001",
      },
      async () => frozen,
      ai,
    );
    if (!("candidates" in p)) throw new Error("no proposal");
    await review(
      store,
      "a",
      {
        action: "confirm",
        mode: "agent",
        confirmed: true,
        id: p.id,
        pinned: [],
        removed: [],
      },
      async () => frozen,
      ai,
    );
    return p;
  };
  beforeEach(async () => {
    await setup(store);
    store.database
      .prepare("INSERT INTO users(id,handle) VALUES (?,?)")
      .run("a", "a");
    await changeGroup(store, "a", {
      action: "create",
      name: "Trip",
      amount: 10000000,
    });
  });

  it("two plans without Gemini fire the alert", async () => {
    await run(down);
    expect(await alertHistory(store)).toEqual([]);
    await run(down);
    expect(await alertHistory(store)).toMatchObject([{ bad: 2, total: 2 }]);
  });

  it("the model is not called once the day's spend reaches the cap", async () => {
    const recent = new Date().toISOString();
    await save([
      {
        ...line("x", 0, "model.call", { ok: true, costUsd: SPEND_CAP_USD }),
        time: recent,
      },
    ]);
    const rank = vi.fn(down.rank);
    const planner = vi.fn(down.planner);
    const p = await run({ rank, planner });
    expect(rank).not.toHaveBeenCalled();
    expect(planner).not.toHaveBeenCalled();
    expect(p.notice).toMatch(/model budget/);
  });
});

it("needs the read-only token, and gives the numbers and the alert history", async () => {
  vi.stubEnv("OPS_READ_TOKEN", "a-read-only-token-of-32-characters");
  const get = (token: string) =>
    opsMetrics(
      new Request("https://local/api/ops/metrics?hours=168", {
        headers: { authorization: "Bearer " + token },
      }),
      () => store,
    );
  expect((await get("wrong")).status).toBe(401);
  const body = await (await get("a-read-only-token-of-32-characters")).json();
  expect(body.metrics).toMatchObject({ hours: 168, plans: 0 });
  expect(body.alerts).toEqual([]);
});
