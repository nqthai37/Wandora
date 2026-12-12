import { it, expect, vi } from "vitest";
vi.mock("server-only", () => ({}));
import { PlanStore } from "@/server/plans/store";
import { setup, changeGroup } from "@/server/accounts";
import { propose } from "@/server/proposals";
import { review, readPlans } from "@/server/review";
import { createSaveHandler } from "@/server/plans/save";
import { frozen } from "@/server/catalog";
it("honors pins and removals, refuses invalid edits, and exposes one saved plan to a second account", async () => {
  const store = new PlanStore(":memory:");
  await setup(store);
  for (const user of ["a", "b"])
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
  const p = await propose(store, "a", {
    date: "2026-12-14",
    from: "08:00",
    to: "19:00",
    origin: "p001",
  });
  const url = new URL("https://local/api/planner?id=" + p.id);
  expect(await readPlans(store, "b", {}, url)).toEqual([]);
  const weather = async () => frozen;
  const removed = p.candidates[1].id;
  const result = await review(
    store,
    "a",
    {
      action: "confirm",
      confirmed: true,
      id: p.id,
      pinned: ["p001"],
      removed: [removed],
    },
    weather,
  );
  if (!("plan" in result)) throw new Error("Missing draft");
  expect(result.plan.stops.map((s) => s.placeId)).toContain("p001");
  expect(result.plan.stops.map((s) => s.placeId)).not.toContain(removed);
  expect(await readPlans(store, "b", {}, url)).toEqual([]);
  const stops = structuredClone(result.plan.stops);
  stops[0].selections[0].itemId = "invented";
  await expect(
    review(
      store,
      "a",
      { action: "edit", id: p.id, version: 1, stops },
      weather,
    ),
  ).rejects.toThrow(/unknown-item/);
  const handler = createSaveHandler({
    store: () => store,
    authenticate: () => ({ userId: "a", role: "member" }),
    now: () => new Date(),
  });
  for (let i = 0; i < 2; i++) {
    const response = await handler(
      new Request("https://local/save", {
        method: "POST",
        headers: {
          "content-type": "application/json",
          "idempotency-key": "save-test",
        },
        body: JSON.stringify({ confirmed: true, expectedVersion: 1 }),
      }),
      { params: Promise.resolve({ planId: p.id }) },
    );
    expect(response.status).toBe(200);
  }
  expect(await readPlans(store, "b", {}, url)).toHaveLength(1);
  store.close();
});
