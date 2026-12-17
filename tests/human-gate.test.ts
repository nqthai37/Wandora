import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

// Permit server-only modules in the Node test runner, never in browser code.
vi.mock("server-only", () => ({}));

import { changeGroup, setup } from "@/server/accounts";
import { frozen } from "@/server/catalog";
import { propose } from "@/server/proposals";
import { readPlans, review } from "@/server/review";
import { currentGroupOf } from "@/server/plans/runtime";
import { createSaveHandler } from "@/server/plans/save";
import { PlanStore } from "@/server/plans/store";
import type { Actor } from "@/server/plans/types";
import { TOOL_NAMES } from "@/server/tools/dispatch";

// PA#4 criterion 4, the human gate, by direct requests rather than screens:
// the same functions the /api/planner route and the Save route call, with the
// user taken from the session. a and b share a group; c is in another one.
const weather = async () => frozen;
let store: PlanStore;
let proposalId: string;

const save = (actor: Actor | null, planId: string, version = 1) =>
  createSaveHandler({
    store: () => store,
    authenticate: () => actor,
    now: () => new Date("2026-12-14T09:00:00Z"),
    currentGroup: currentGroupOf, // as deployed
  })(
    new Request("https://local/save", {
      method: "POST",
      headers: {
        "content-type": "application/json",
        "idempotency-key": `k-${Math.random().toString(36).slice(2)}`,
      },
      body: JSON.stringify({ confirmed: true, expectedVersion: version }),
    }),
    { params: Promise.resolve({ planId }) },
  );
const member = (userId: string): Actor => ({ userId, role: "member" });
const url = (id?: string) =>
  new URL("https://local/api/planner" + (id ? `?id=${id}` : ""));
const confirm = (extra: Record<string, unknown> = {}) =>
  review(
    store,
    "a",
    {
      action: "confirm",
      confirmed: true,
      id: proposalId,
      pinned: [],
      removed: [],
      ...extra,
    },
    weather,
  );

beforeEach(async () => {
  store = new PlanStore(":memory:");
  await setup(store);
  for (const user of ["a", "b", "c"])
    store.database
      .prepare("INSERT INTO users(id,handle) VALUES (?,?)")
      .run(user, user);
  const group = (
    await changeGroup(store, "a", {
      action: "create",
      name: "Trip",
      amount: 10000000,
    })
  ).group!;
  await changeGroup(store, "b", { action: "join", invite: group.invite });
  await changeGroup(store, "c", {
    action: "create",
    name: "Other",
    amount: 10000000,
  });
  proposalId = (
    await propose(store, "a", {
      date: "2026-12-14",
      from: "08:00",
      to: "19:00",
      origin: "p001",
    })
  ).id;
});
afterEach(() => store.close());

describe("first confirmation: no schedule before the user confirms the places", () => {
  it("a confirm request without confirmed: true builds nothing", async () => {
    await expect(confirm({ confirmed: undefined })).rejects.toThrow(
      /Confirm the candidates/,
    );
    await expect(confirm({ confirmed: "yes" })).rejects.toThrow(
      /Confirm the candidates/,
    );
    expect(await readPlans(store, "a", {}, url())).toEqual([]);
  });

  it("an edit before the confirmation has no draft to change", async () => {
    await expect(
      review(
        store,
        "a",
        { action: "edit", id: proposalId, version: 1, stops: [] },
        weather,
      ),
    ).rejects.toThrow(/Draft changed/);
    expect(await readPlans(store, "a", {}, url())).toEqual([]);
  });

  it("another member cannot confirm someone else's places", async () => {
    await expect(
      review(
        store,
        "b",
        {
          action: "confirm",
          confirmed: true,
          id: proposalId,
          pinned: [],
          removed: [],
        },
        weather,
      ),
    ).rejects.toThrow(/not found/i);
  });

  it("the places are confirmed once; a second confirm is refused", async () => {
    await confirm();
    await expect(confirm()).rejects.toThrow(/Confirm the candidates once/);
  });
});

describe("before Save, nobody else can read the schedule by any request", () => {
  it("b and c see no draft in the list or by its id, and cannot save it", async () => {
    const draft = await confirm();
    if (!("plan" in draft)) throw new Error("no draft");
    const id = draft.plan.id;
    for (const other of ["b", "c"]) {
      expect(await readPlans(store, other, {}, url())).toEqual([]);
      expect(await readPlans(store, other, {}, url(id))).toEqual([]);
      expect((await save(member(other), id)).status).toBe(403);
    }
    expect(await readPlans(store, "a", {}, url(id))).toHaveLength(1);
  });
});

describe("second confirmation: Save", () => {
  it("is refused with no session", async () => {
    const draft = await confirm();
    if (!("plan" in draft)) throw new Error("no draft");
    expect((await save(null, draft.plan.id)).status).toBe(401);
    expect(await readPlans(store, "b", {}, url())).toEqual([]);
  });

  it("is refused for a plan the validator rejects: a schedule sent straight to Save over the lowest cap", async () => {
    const draft = await confirm();
    if (!("plan" in draft)) throw new Error("no draft");
    // The draft as stored, changed without the edit request's checks.
    const record = store.getPlan(draft.plan.id)!;
    const stop = record.plan.stops[0];
    stop.selections = stop.selections.map((s) => ({ ...s, quantity: 20 }));
    await changeGroup(store, "b", { action: "cap", userId: "b", amount: 1000 });
    store.putPlan({
      ...record,
      plan: {
        ...record.plan,
        members: (await currentGroupOf(record.plan, store))!.members,
      },
    });

    const response = await save(member("a"), draft.plan.id);
    expect(response.status).toBe(422);
    expect(await response.text()).toMatch(/personal-cap|cap/);
    expect(await readPlans(store, "b", {}, url())).toEqual([]);
  });

  it("is refused when a member lowered their cap after the draft was made", async () => {
    const draft = await confirm();
    if (!("plan" in draft)) throw new Error("no draft");
    await changeGroup(store, "b", { action: "cap", userId: "b", amount: 1000 });

    const response = await save(member("a"), draft.plan.id);
    expect(response.status).toBe(409);
    expect(await response.text()).toMatch(/Review the draft again/);
    expect(await readPlans(store, "b", {}, url())).toEqual([]);
  });

  it("validates again a schedule the user changed after the agent", async () => {
    const draft = await confirm();
    if (!("plan" in draft)) throw new Error("no draft");
    const stops = structuredClone(draft.plan.stops);
    stops[0].selections[0].itemId = "invented";
    // The edit request refuses it...
    await expect(
      review(
        store,
        "a",
        { action: "edit", id: proposalId, version: 1, stops },
        weather,
      ),
    ).rejects.toThrow(/unknown-item/);
    // ...and a change that skips the edit request is refused at Save.
    const record = store.getPlan(draft.plan.id)!;
    store.putPlan({ ...record, plan: { ...record.plan, stops } });
    expect((await save(member("a"), draft.plan.id)).status).toBe(422);
    expect(await readPlans(store, "b", {}, url())).toEqual([]);
  });

  it("shares a valid draft with the group only when its creator saves it", async () => {
    const draft = await confirm();
    if (!("plan" in draft)) throw new Error("no draft");
    expect(await readPlans(store, "b", {}, url())).toEqual([]);
    expect((await save(member("a"), draft.plan.id)).status).toBe(200);
    expect(await readPlans(store, "b", {}, url())).toHaveLength(1);
    expect(await readPlans(store, "c", {}, url())).toEqual([]);
  });
});

it("the agent has no tool that writes, shares or pays", () => {
  expect([...TOOL_NAMES].sort()).toEqual([
    "compute_cost",
    "get_menu",
    "get_profile",
    "get_travel_time",
    "get_weather",
    "search_places",
    "validate_plan",
  ]);
});
