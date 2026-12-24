import { it, expect, vi, beforeEach, afterEach } from "vitest";
vi.mock("server-only", () => ({}));
import { setup } from "@/server/accounts";
import { community, interact } from "@/server/community";
import { connect } from "@/server/companions";
import { PlanStore } from "@/server/plans/store";

let db: PlanStore;
beforeEach(async () => {
  db = new PlanStore(":memory:");
  await setup(db);
  for (const id of ["alice", "bob", "shop", "moderator"])
    await db.run(
      "INSERT INTO users(id,handle,interests) VALUES(?,?,?)",
      id,
      id + "123",
      '["food","art"]',
    );
  vi.stubEnv("WANDORA_ADMIN_IDS", "moderator");
  vi.stubEnv("WANDORA_BUSINESS_IDS", "shop");
});
afterEach(() => {
  vi.unstubAllEnvs();
  db.database.close();
});
const promo = { action: "promo", place: "p001", message: "Lunch deal" };
it("restricts publishing promotions and hides pending content from members", async () => {
  await expect(
    interact(db, "alice", { ...promo, role: "business" }),
  ).rejects.toMatchObject({ status: 403 });
  const post = (await interact(db, "shop", promo)).posts[0].id;
  expect((await community(db, "alice")).posts).toEqual([]);
  await expect(
    interact(db, "alice", { action: "like", post }),
  ).rejects.toMatchObject({ status: 404 });
  await expect(
    interact(db, "shop", { action: "approve", post }),
  ).rejects.toMatchObject({ status: 403 });
  expect((await community(db, "moderator")).posts[0].status).toBe("pending");
  await interact(db, "moderator", { action: "approve", post });
  expect((await community(db, "bob")).posts[0].status).toBe("published");
  await expect(
    interact(db, "moderator", { action: "reject", post }),
  ).rejects.toMatchObject({ status: 409 });
});
it("shows moments, one like per member and comments", async () => {
  const post = (await interact(db, "alice", { ...promo, action: "moment" }))
    .posts[0].id;
  for (let i = 0; i < 2; i++)
    await interact(db, "bob", { action: "like", post });
  const board = await interact(db, "bob", {
    action: "comment",
    post,
    message: "Nice!",
  });
  expect(board.posts[0].likes).toBe(1);
  expect(board.comments[0].message).toBe("Nice!");
  expect(
    (await interact(db, "bob", { action: "unlike", post })).posts[0].likes,
  ).toBe(0);
});
const join = (user: string) => connect(db, user, { action: "join" });
const rank = vi.fn(async (prompt: string) => {
  expect(prompt).not.toMatch(/alice|bob|moderator|shop/);
  return { scores: [90] };
});
it("requires mutual consent, persists reports and excludes blocks in both directions", async () => {
  await expect(
    connect(db, "alice", { action: "match" }, rank),
  ).rejects.toMatchObject({ status: 403 });
  await join("alice");
  expect(
    (await connect(db, "alice", { action: "match" }, rank)).matches,
  ).toEqual([]);
  await join("bob");
  expect(
    (await connect(db, "alice", { action: "match" }, rank)).matches,
  ).toMatchObject([{ handle: "bob123", score: 90 }]);
  await connect(db, "alice", {
    action: "report",
    target: "bob",
    message: "Spam",
  });
  expect((await community(db, "moderator")).reports[0].message).toBe("Spam");
  expect((await community(db, "bob")).reports).toEqual([]);
  await connect(db, "alice", { action: "block", target: "bob" });
  for (const user of ["bob", "alice"])
    expect(
      (await connect(db, user, { action: "match" }, rank)).matches,
    ).toEqual([]);
});
it("discards malformed scores and rechecks consent after inference", async () => {
  await join("alice");
  await join("bob");
  await expect(
    connect(db, "alice", { action: "match" }, async () => ({ scores: [101] })),
  ).rejects.toMatchObject({ status: 502 });
  const result = await connect(db, "alice", { action: "match" }, async () => {
    await connect(db, "bob", { action: "leave" });
    return { scores: [99] };
  });
  expect(result.matches).toEqual([]);
});
it("says so when Gemini does not answer a match", async () => {
  await join("alice");
  await join("bob");
  await expect(
    connect(db, "alice", { action: "match" }, async () => {
      throw new Error("429 RESOURCE_EXHAUSTED");
    }),
  ).rejects.toMatchObject({
    status: 502,
    message: "Gemini did not answer. Try again later.",
  });
});
