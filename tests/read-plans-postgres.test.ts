import { expect, it, vi } from "vitest";
vi.mock("server-only", () => ({}));
import { PlanStore } from "@/server/plans/store";
import { setup, changeGroup } from "@/server/accounts";
import { readPlans } from "@/server/review";

// The live Saved page failed with "Request failed." on PostgreSQL. PostgreSQL
// refuses a parameter whose type it cannot infer, such as one only compared
// with IS NULL; SQLite accepts it. This store refuses it the same way.
function strictStore() {
  const store = new PlanStore(":memory:");
  const all = store.all.bind(store);
  store.all = ((sql: string, ...args: unknown[]) => {
    if (/\?\s+IS\s+NULL/i.test(sql))
      throw new Error("could not determine data type of parameter");
    return all(sql, ...args);
  }) as typeof store.all;
  return store;
}

it("lists the group's plans without a parameter PostgreSQL cannot type", async () => {
  const store = strictStore();
  await setup(store);
  store.database
    .prepare("INSERT INTO users(id,handle) VALUES (?,?)")
    .run("a", "a");
  await changeGroup(store, "a", { action: "create", name: "T", amount: 1 });
  const list = new URL("https://local/api/planner");
  const one = new URL("https://local/api/planner?id=nothing");
  expect(await readPlans(store, "a", {}, list)).toEqual([]);
  expect(await readPlans(store, "a", {}, one)).toEqual([]);
  store.close();
});
