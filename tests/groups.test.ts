import { expect, it, vi } from "vitest";
vi.mock("server-only", () => ({}));
import { PlanStore } from "@/server/plans/store";
import { changeGroup, setup, profile } from "@/server/accounts";
it("joins by invitation and only the signed-in member changes their own cap", () => {
  const store = new PlanStore(":memory:");
  setup(store);
  for (const name of ["a", "b"])
    store.database
      .prepare("INSERT INTO users(id,handle) VALUES (?,?)")
      .run(name, name);
  const group = changeGroup(store, "a", {
    action: "create",
    name: "Trip",
    amount: 500000,
  }).group!;
  changeGroup(store, "b", { action: "join", invite: group.invite });
  changeGroup(store, "b", { action: "cap", userId: "b", amount: 50000 });
  expect(() =>
    changeGroup(store, "a", { action: "cap", userId: "b", amount: 900000 }),
  ).toThrow(/own cap/);
  expect(profile(store, "a").members.map((m) => m.capVnd)).toEqual([
    null,
    50000,
  ]);
  store.close();
});
