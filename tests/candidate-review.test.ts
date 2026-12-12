import { expect, it, vi } from "vitest";
vi.mock("server-only", () => ({}));
import { proposeWithAgent } from "@/server/candidate-review";
import { setup, changeGroup } from "@/server/accounts";
import { PlanStore } from "@/server/plans/store";

it("stores only complete individual scores and keeps member identities out of the prompt", async () => {
  const store = new PlanStore(":memory:");
  await setup(store);
  for (const id of ["alice", "bob"])
    store.database
      .prepare("INSERT INTO users(id,handle) VALUES (?,?)")
      .run(id, id);
  const group = (
    await changeGroup(store, "alice", {
      action: "create",
      name: "Trip",
      amount: 1000000,
    })
  ).group!;
  await changeGroup(store, "bob", { action: "join", invite: group.invite });
  const trip = {
    date: "2026-12-14",
    from: "08:00",
    to: "19:00",
    origin: "p001",
  };
  const propose = (score: number) =>
    proposeWithAgent(store, "alice", trip, async (prompt) => {
      expect(prompt).not.toMatch(/alice|bob/);
      const { places } = JSON.parse(prompt) as { places: { id: string }[] };
      return {
        frame: "Morning museum, afternoon café.",
        places: places.map(({ id }) => ({
          id,
          ratings: ["m1", "m2"].map((member) => ({
            member,
            score,
            reason: "Fits the requested interests.",
          })),
        })),
      };
    });
  await expect(propose(11)).rejects.toThrow("incomplete");
  expect(
    store.database.prepare("SELECT count(*) AS n FROM proposals").get()?.n,
  ).toBe(0);
  const p = await propose(8);
  expect(p.candidates).toHaveLength(10);
  expect(
    p.memberScores?.[p.candidates[0].id].map((m) => m.userId).sort(),
  ).toEqual(["alice", "bob"]);
  expect(p.usage?.toolCalls).toBe(3);
});
