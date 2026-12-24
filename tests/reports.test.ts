import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

// Permit server-only modules in the Node test runner, never in browser code.
vi.mock("server-only", () => ({}));

import { changeGroup, setup } from "@/server/accounts";
import { byId, frozen } from "@/server/catalog";
import { opsReports } from "@/server/ops";
import { currentGroupOf } from "@/server/plans/runtime";
import { createSaveHandler } from "@/server/plans/save";
import { PlanStore } from "@/server/plans/store";
import { listReports, reportStop } from "@/server/reports";
import { review } from "@/server/review";
import { readRun } from "@/server/run-log";

let store: PlanStore;
let planId: string;
const TOKEN = "test-token-of-at-least-24-chars";
const startsAt = "2026-12-14T09:00:00+07:00";
const report = (user: string, extra: Record<string, unknown> = {}) =>
  reportStop(store, user, {
    planId,
    placeId: "p001",
    startsAt,
    reason: "closed",
    note: "Gate was locked",
    ...extra,
  });
const save = () =>
  createSaveHandler({
    store: () => store,
    authenticate: () => ({ userId: "a", role: "member" }),
    now: () => new Date(),
    currentGroup: currentGroupOf,
  })(
    new Request("https://local/save", {
      method: "POST",
      headers: { "content-type": "application/json", "idempotency-key": "k1" },
      body: JSON.stringify({ confirmed: true, expectedVersion: 1 }),
    }),
    { params: Promise.resolve({ planId }) },
  );

beforeEach(async () => {
  store = new PlanStore(":memory:");
  await setup(store);
  for (const user of ["a", "b", "stranger"])
    store.database
      .prepare("INSERT INTO users(id,handle) VALUES (?,?)")
      .run(user, user + "-handle");
  const { group } = await changeGroup(store, "a", {
    action: "create",
    name: "Trip",
    amount: 10000000,
  });
  await changeGroup(store, "b", { action: "join", invite: group!.invite });
  await changeGroup(store, "stranger", {
    action: "create",
    name: "Other",
    amount: 10000000,
  });
  const act = (body: Record<string, unknown>) =>
    review(store, "a", body, async () => frozen) as Promise<{ id: string }>;
  planId = (
    await act({
      action: "propose",
      mode: "manual",
      date: "2026-12-14",
      from: "08:00",
      to: "19:00",
      origin: "p014",
    })
  ).id;
  await act({
    action: "edit",
    id: planId,
    version: 0,
    stops: [
      {
        placeId: "p001",
        startsAt,
        endsAt: "2026-12-14T11:00:00+07:00",
        selections: ["a", "b"].map((userId) => ({
          userId,
          itemId: byId.get("p001")!.menu[0].id,
          quantity: 1,
        })),
      },
    ],
  });
});
afterEach(() => {
  store.close();
  vi.unstubAllEnvs();
});

describe("reporting a problem on a stop", () => {
  it("puts it in the group's list and in the log of the plan's run", async () => {
    expect((await save()).status).toBe(200);
    await report("b");
    expect(await listReports(store, "a")).toEqual([
      expect.objectContaining({
        runId: planId,
        placeId: "p001",
        startsAt,
        reason: "closed",
        note: "Gate was locked",
        by: "b-handle",
      }),
    ]);
    const line = (await readRun(store, planId)).at(-1)!;
    expect(line).toMatchObject({
      event: "stop.reported",
      level: "warn",
      runId: planId,
      user: "b",
      place: "p001",
      startsAt,
      reason: "closed",
    });
    // What a person wrote stays out of the logs, as names do.
    expect(JSON.stringify(line)).not.toMatch(/Gate|handle/);
  });

  it.each(["closed", "wrong-price", "too-far", "not-a-fit"])(
    "accepts the reason %s",
    async (reason) => {
      expect(await report("a", { reason })).toMatchObject({ reason });
    },
  );

  it("refuses other reasons, unknown stops and notes that are too long", async () => {
    await expect(report("a", { reason: "ugly" })).rejects.toThrow(/reason/i);
    await expect(report("a", { placeId: "p002" })).rejects.toThrow(/stop/i);
    await expect(
      report("a", { startsAt: "2026-12-14T10:00:00+07:00" }),
    ).rejects.toThrow(/stop/i);
    await expect(report("a", { note: "x".repeat(501) })).rejects.toThrow(/500/);
  });

  it("does not reveal a draft to the group, or a plan to a stranger", async () => {
    await expect(report("b")).rejects.toMatchObject({ status: 404 });
    await report("a"); // the owner can report their own draft
    // The draft is still private, so its report is too.
    expect(await listReports(store, "b")).toEqual([]);
    expect(await listReports(store, "a")).toHaveLength(1);
    await save();
    expect(await listReports(store, "b")).toHaveLength(1);
    await expect(report("stranger")).rejects.toMatchObject({ status: 404 });
    expect(await listReports(store, "stranger")).toEqual([]);
  });

  it("keeps one report when the same person sends it twice", async () => {
    await report("a");
    await report("a");
    expect(await listReports(store, "a")).toHaveLength(1);
    const lines = await readRun(store, planId);
    expect(lines.filter((l) => l.event === "stop.reported")).toHaveLength(1);
  });

  it("is listed on the operations page only with the token, without names", async () => {
    vi.stubEnv("OPS_READ_TOKEN", TOKEN);
    await report("a");
    const ask = (token: string) =>
      opsReports(
        new Request("https://local/api/ops/reports", {
          headers: { authorization: "Bearer " + token },
        }),
        () => store,
      );
    expect((await ask("wrong")).status).toBe(401);
    const { reports } = await (await ask(TOKEN)).json();
    expect(reports).toEqual([
      expect.objectContaining({ runId: planId, reason: "closed" }),
    ]);
    expect(JSON.stringify(reports)).not.toContain("handle");
  });
});

describe("shared revisions", () => {
  const revise = async (user: string, end = "11:15") => {
    const plan = (await store.getPlan(planId))!.plan;
    return review(
      store,
      user,
      {
        action: "revise",
        confirmed: true,
        id: planId,
        version: 2,
        stops: plan.stops.map((s) => ({
          ...s,
          endsAt: "2026-12-14T" + end + ":00+07:00",
        })),
      },
      async () => frozen,
    );
  };
  it("limits changes to saved trips and their group", async () => {
    await expect(revise("b")).rejects.toMatchObject({ status: 404 });
    await save();
    await expect(revise("stranger")).rejects.toMatchObject({ status: 404 });
    await expect(revise("b", "08:30")).rejects.toMatchObject({ status: 422 });
    await expect(revise("b")).resolves.toMatchObject({
      plan: { version: 3, creatorId: "a", state: "saved" },
    });
  });
  it("accepts only one writer per version", async () => {
    await save();
    const results = await Promise.allSettled([
      revise("a"),
      revise("b", "11:30"),
    ]);
    expect(results.filter((r) => r.status === "fulfilled")).toHaveLength(1);
    expect(results.find((r) => r.status === "rejected")).toMatchObject({
      reason: { status: 409 },
    });
  });
});
