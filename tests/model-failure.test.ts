import { afterEach, beforeEach, expect, it, vi } from "vitest";

// Permit server-only modules in the Node test runner, never in browser code.
vi.mock("server-only", () => ({}));

import { changeGroup, setup } from "@/server/accounts";
import { frozen } from "@/server/catalog";
import { PlanStore } from "@/server/plans/store";
import { readPlans, review, type Ai } from "@/server/review";
import { readRun } from "@/server/run-log";

// On 17 December Gemini answered 429 in CI (docs/postmortem). The command-line
// agent fell back to a plan made by code; the web planner had no fallback, so
// the same error would have ended there in "Request failed."
let store: PlanStore;
const weather = async () => frozen;
const trip = {
  mode: "agent",
  date: "2026-12-14",
  from: "08:00",
  to: "19:00",
  origin: "p001",
};
const quota = () => {
  throw Object.assign(new Error("quota exceeded"), { status: 429 });
};
const down: Ai = {
  rank: async () => quota(),
  planner: () => ({ next: async () => quota() }),
};

beforeEach(async () => {
  store = new PlanStore(":memory:");
  await setup(store);
  for (const user of ["a", "b"])
    store.database
      .prepare("INSERT INTO users(id,handle) VALUES (?,?)")
      .run(user, user);
  const { group } = await changeGroup(store, "a", {
    action: "create",
    name: "Trip",
    amount: 10000000,
  });
  await changeGroup(store, "b", { action: "join", invite: group!.invite });
});
afterEach(() => store.close());

const propose = async (ai: Ai) => {
  const p = await review(
    store,
    "a",
    { action: "propose", ...trip },
    weather,
    ai,
  );
  if (!("candidates" in p)) throw new Error("no proposal");
  return p;
};
const confirm = async (id: string, ai: Ai, removed: string[] = []) => {
  const r = await review(
    store,
    "a",
    {
      action: "confirm",
      mode: "agent",
      confirmed: true,
      id,
      pinned: [],
      removed,
    },
    weather,
    ai,
  );
  if (!("plan" in r)) throw new Error("no plan");
  return r;
};

it("still proposes places, says code chose them, and keeps the calls already used", async () => {
  const p = await propose(down);
  expect(p.candidates.length).toBeGreaterThanOrEqual(8);
  expect(p.notice).toMatch(/Gemini did not answer/);
  expect(p.usage?.toolCalls).toBe(3);
});

it("still gives a valid draft from the confirmed places only, marked in red and not shared", async () => {
  const p = await propose(down);
  const removed = [p.candidates[0].id];
  const r = await confirm(p.id, down, removed);
  expect(r.plan.stops.length).toBeGreaterThan(0);
  expect(r.errors).toEqual([]);
  expect(r.plan.stops.map((s) => s.placeId)).not.toContain(removed[0]);
  expect(r.warning).toMatch(/Gemini did not answer.*not been shared/);
  expect(r.plan.state).toBe("draft");
  expect(await readPlans(store, "b", {}, new URL("https://x/"))).toEqual([]);
});

it("logs the model error and that code planned instead", async () => {
  const p = await propose(down);
  await confirm(p.id, down);
  const lines = await readRun(store, p.id);
  expect(lines.filter((l) => l.event === "model.call")).toMatchObject([
    { level: "error", status: 429 },
    { level: "error", status: 429 },
  ]);
  expect(lines.filter((l) => l.event === "fallback.used")).toMatchObject([
    { level: "warn", phase: "propose", error: "quota exceeded" },
    { level: "warn", phase: "confirm", error: "quota exceeded" },
  ]);
});

it("gives a draft too when the agent stops at a limit with none", async () => {
  const p = await propose(down);
  const searching: Ai = {
    ...down,
    planner: () => ({
      next: async () => ({
        kind: "tools",
        calls: [{ name: "get_menu", args: { place: "p001" } }],
      }),
    }),
  };
  const r = await confirm(p.id, searching);
  expect(r.plan.stops.length).toBeGreaterThan(0);
  expect(r.warning).toMatch(/stopped after 12 tool calls/);
});

it("does not hide the user's own mistakes behind a fallback", async () => {
  await expect(
    review(
      store,
      "a",
      { action: "propose", ...trip, from: "19:00", to: "08:00" },
      weather,
      down,
    ),
  ).rejects.toThrow(/valid hours/);
});
