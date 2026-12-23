import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

// Permit server-only modules in the Node test runner, never in browser code.
vi.mock("server-only", () => ({}));

import { arrangeDay } from "@/app/arrange";
import { changeGroup, setup } from "@/server/accounts";
import { byId, frozen, travel } from "@/server/catalog";
import { currentGroupOf } from "@/server/plans/runtime";
import { createSaveHandler } from "@/server/plans/save";
import { PlanStore } from "@/server/plans/store";
import type { Stop } from "@/server/plans/types";
import { countEdits, readPlans, review, type Ai } from "@/server/review";
import { linesSince, summarise } from "@/server/metrics";
import { loggedSave, readRun } from "@/server/run-log";

let store: PlanStore;
const weather = async () => frozen;
const noModel: Ai = {
  rank: async () => {
    throw new Error("the model must not be asked");
  },
  planner: () => {
    throw new Error("the model must not be asked");
  },
};
const call = (user: string, body: Record<string, unknown>) =>
  review(store, user, body, weather, noModel) as Promise<
    Record<string, never> & {
      id: string;
      candidates: unknown[];
      plan: { version: number; stops: Stop[] };
      errors: { pointer: string; code: string }[];
      cost: { totalVnd: number };
    }
  >;
const trip = {
  date: "2026-12-14",
  from: "08:00",
  to: "19:00",
  origin: "p014",
};
const stop = (placeId: string, from: string, to: string): Stop => ({
  placeId,
  startsAt: `2026-12-14T${from}:00+07:00`,
  endsAt: `2026-12-14T${to}:00+07:00`,
  selections: ["a", "b"].map((userId) => ({
    userId,
    itemId: byId.get(placeId)!.menu[0].id,
    quantity: 1,
  })),
});
const open = async (user = "a", mode = "manual") =>
  (await call(user, { action: "open", mode })).id;
const start = async () => {
  const run = await open();
  return call("a", { action: "propose", mode: "manual", run, ...trip });
};
const save = (planId: string, version: number) =>
  loggedSave(
    createSaveHandler({
      store: () => store,
      authenticate: () => ({ userId: "a", role: "member" }),
      now: () => new Date(),
      currentGroup: currentGroupOf,
    }),
    () => store,
  )(
    new Request("https://local/save", {
      method: "POST",
      headers: { "content-type": "application/json", "idempotency-key": "k1" },
      body: JSON.stringify({ confirmed: true, expectedVersion: version }),
    }),
    { params: Promise.resolve({ planId }) },
  );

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

describe("manual mode", () => {
  it("proposes no places and never asks the model", async () => {
    const p = await start();
    expect(p.candidates).toEqual([]);
    const r = await call("a", {
      action: "edit",
      id: p.id,
      version: 0,
      stops: [stop("p001", "09:00", "11:00")],
    });
    expect(r.errors).toEqual([]);
    expect(r.cost.totalVnd).toBe(2 * byId.get("p001")!.menu[0].priceVnd);
  });

  it("has the agent's validator: names the rule and the stop, and Save refuses the plan", async () => {
    const p = await start();
    const r = await call("a", {
      action: "edit",
      id: p.id,
      version: 0,
      stops: [
        stop("p001", "09:00", "11:00"),
        stop("p137", "11:00", "12:00"), // no time to ride there
      ],
    });
    expect(r.errors).toContainEqual(
      expect.objectContaining({ pointer: "/stops/1", code: "travel-time" }),
    );
    expect((await save(p.id, r.plan.version)).status).toBe(422);
    expect(await readPlans(store, "b", {}, new URL("https://x/"))).toEqual([]);
  });

  it("keeps the trip's dates and hours", async () => {
    const p = await start();
    const r = await call("a", {
      action: "edit",
      id: p.id,
      version: 0,
      stops: [stop("p001", "18:30", "19:30")],
    });
    expect(r.errors.map((e) => e.code)).toContain("outside-request");
  });

  it("is private until Save, then shared", async () => {
    const p = await start();
    const first = await call("a", {
      action: "edit",
      id: p.id,
      version: 0,
      stops: [stop("p001", "09:00", "11:00")],
    });
    const list = () => readPlans(store, "b", {}, new URL("https://x/"));
    expect(await list()).toEqual([]);
    expect((await save(p.id, first.plan.version)).status).toBe(200);
    expect(await list()).toHaveLength(1);
  });

  it("refuses an old version, someone else's trip and the agent's confirmation", async () => {
    const p = await start();
    const edit = (user: string, version: number) =>
      call(user, {
        action: "edit",
        id: p.id,
        version,
        stops: [stop("p001", "09:00", "11:00")],
      });
    await edit("a", 0);
    await expect(edit("a", 0)).rejects.toThrow(/Draft changed/);
    await expect(edit("b", 1)).rejects.toThrow(/not found/i);
    await expect(
      call("a", {
        action: "confirm",
        mode: "agent",
        confirmed: true,
        id: p.id,
        pinned: [],
        removed: [],
      }),
    ).rejects.toThrow(/by hand/);
  });
});

describe("the time from opening a request to Save", () => {
  it("comes from the logs, with the violations blocked on the way", async () => {
    const p = await start();
    const bad = await call("a", {
      action: "edit",
      id: p.id,
      version: 0,
      stops: [stop("p001", "18:30", "19:30")],
    });
    const good = await call("a", {
      action: "edit",
      id: p.id,
      version: bad.plan.version,
      stops: [stop("p001", "09:00", "11:00")],
    });
    await save(p.id, good.plan.version);

    const lines = await readRun(store, p.id);
    expect(lines[0]).toMatchObject({
      event: "request.opened",
      mode: "manual",
      user: "a",
    });
    const { requests } = summarise(
      await linesSince(store, new Date(0)),
      new Date(),
      24,
    );
    const saved = lines.find((l) => l.event === "plan.save")!;
    expect(requests).toEqual([
      {
        runId: p.id,
        mode: "manual",
        openedAt: lines[0].time,
        savedAt: saved.time,
        seconds:
          (Date.parse(saved.time) - Date.parse(String(lines[0].time))) / 1000,
        blocked: bad.errors.length,
        edits: 0,
      },
    ]);
  });

  it("counts what the user changed in the agent's schedule", async () => {
    const run = await open("a", "agent");
    // The model fails here, so code builds the schedule; the edits count the same.
    const p = await call("a", {
      action: "propose",
      mode: "agent",
      run,
      ...trip,
    });
    const r = await call("a", {
      action: "confirm",
      mode: "agent",
      confirmed: true,
      id: p.id,
      pinned: [],
      removed: [],
    });
    expect(p.id).toBe(run);
    const stops = r.plan.stops.slice(0, -1);
    const edited = await call("a", {
      action: "edit",
      id: p.id,
      version: 1,
      stops,
    });
    await save(p.id, edited.plan.version);
    const lines = await linesSince(store, new Date(0));
    expect(summarise(lines, new Date(), 24).requests).toMatchObject([
      { mode: "agent", edits: 1 },
    ]);
  });

  it("counts each stop, time and item line that differs as one edit", () => {
    const before = [
      stop("p001", "09:00", "10:00"),
      stop("p137", "11:00", "12:00"),
      stop("p014", "13:00", "14:00"),
    ];
    const after = structuredClone(before).slice(0, 2); // a stop removed
    after[0].endsAt = "2026-12-14T10:30:00+07:00"; // a time
    after[1].selections[0].quantity = 2; // an item line
    after.push(stop("p003", "15:00", "16:00")); // a stop added
    expect(countEdits(before, after)).toBe(4);
    expect(countEdits(before, before)).toBe(0);
  });

  it("uses an opened id once, and only for the user who opened it", async () => {
    const run = await open();
    const go = (user: string, id: string) =>
      call(user, { action: "propose", mode: "manual", run: id, ...trip });
    await expect(go("b", run)).rejects.toThrow(/Start the request again/);
    await expect(go("a", "made-up")).rejects.toThrow(/Start the request again/);
    await go("a", run);
    await expect(go("a", run)).rejects.toThrow(/Start the request again/);
  });
});

describe("arranging a day after a drop", () => {
  const day = {
    date: "2026-12-14",
    from: "08:00",
    origin: "p014",
    travel: (a: string, b: string) => travel(a, b) ?? 0,
    openings: (id: string) => byId.get(id)!.hours[1],
  };
  const time = (s: Stop) => [s.startsAt.slice(11, 16), s.endsAt.slice(11, 16)];

  it("puts each stop after the ride from the one before, and keeps how long it lasts", () => {
    const [first, second] = arrangeDay(
      [stop("p001", "15:00", "16:30"), stop("p137", "08:00", "09:00")],
      day,
    );
    const minutes = (t: string) =>
      Number(t.slice(0, 2)) * 60 + Number(t.slice(3));
    const [a1, a2] = time(first).map(minutes);
    const [b1, b2] = time(second).map(minutes);
    const opens = byId.get("p001")!.hours[1][0][0];
    expect(a1).toBe(Math.max(opens, 480 + travel("p014", "p001")!));
    expect(a2 - a1).toBe(90);
    expect(b1).toBeGreaterThanOrEqual(a2 + travel("p001", "p137")!);
    expect(b2 - b1).toBe(60);
  });

  it("never passes midnight, so a full day is refused by the validator and not lost", () => {
    const long = Array.from({ length: 12 }, () =>
      stop("p001", "08:00", "11:00"),
    );
    for (const s of arrangeDay(long, day)) {
      expect(s.startsAt < s.endsAt).toBe(true);
      expect(s.endsAt.slice(0, 10)).toBe("2026-12-14");
    }
  });
});
