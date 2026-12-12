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
it("lists members even when the database lowercases column aliases", () => {
  // The live server answered with `capvnd` instead of `capVnd`, and the Group
  // page crashed on the missing cap. Simulate a driver that lowercases names.
  const store = new PlanStore(":memory:");
  setup(store);
  const db = store.database;
  const prepare = db.prepare.bind(db);
  const lower = (row: unknown) =>
    row &&
    Object.fromEntries(
      Object.entries(row).map(([k, v]) => [k.toLowerCase(), v]),
    );
  db.prepare = ((sql: string) => {
    const statement = prepare(sql);
    return new Proxy(statement, {
      get(target, key) {
        if (key === "get")
          return (...args: never[]) => lower(target.get(...args));
        if (key === "all")
          return (...args: never[]) => target.all(...args).map(lower);
        const value = Reflect.get(target, key);
        return typeof value === "function" ? value.bind(target) : value;
      },
    });
  }) as typeof db.prepare;
  db.prepare("INSERT INTO users(id,handle) VALUES (?,?)").run("a", "a");
  changeGroup(store, "a", { action: "create", name: "Trip", amount: 500000 });
  changeGroup(store, "a", { action: "cap", userId: "a", amount: 70000 });
  expect(profile(store, "a").members).toEqual([
    { userId: "a", handle: "a", capVnd: 70000, interests: "[]" },
  ]);
  store.close();
});
