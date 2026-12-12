import { expect, it, vi } from "vitest";
vi.mock("server-only", () => ({}));
import { PlanStore } from "@/server/plans/store";
import { changeGroup, setup, profile } from "@/server/accounts";
it("joins by invitation and only the signed-in member changes their own cap", async () => {
  const store = new PlanStore(":memory:");
  await setup(store);
  for (const name of ["a", "b"])
    store.database
      .prepare("INSERT INTO users(id,handle) VALUES (?,?)")
      .run(name, name);
  const group = (
    await changeGroup(store, "a", {
      action: "create",
      name: "Trip",
      amount: 500000,
    })
  ).group!;
  await changeGroup(store, "b", { action: "join", invite: group.invite });
  await changeGroup(store, "b", { action: "cap", userId: "b", amount: 50000 });
  await expect(
    changeGroup(store, "a", { action: "cap", userId: "b", amount: 900000 }),
  ).rejects.toThrow(/own cap/);
  expect((await profile(store, "a")).members.map((m) => m.capVnd)).toEqual([
    null,
    50000,
  ]);
  store.close();
});
