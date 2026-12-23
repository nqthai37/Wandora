import { it, expect, vi } from "vitest";
vi.mock("server-only", () => ({}));
import { setup } from "@/server/accounts";
import { journal, markPlace } from "@/server/journal";
import { PlanStore } from "@/server/plans/store";

it("keeps wishlist and check-ins private, publishes only a visitor's review", async () => {
  const db = new PlanStore(":memory:");
  try {
    await setup(db);
    await db.run("INSERT INTO users(id,handle) VALUES('a','An'),('b','Bao')");
    const place = "p001";
    const review = { action: "review", place, stars: 4, note: "Quiet" };
    await markPlace(db, "a", { action: "wish", value: true, place });
    await expect(markPlace(db, "a", review)).rejects.toMatchObject({
      status: 403,
    });
    await markPlace(db, "a", { action: "visit", place });
    await expect(markPlace(db, "b", review)).rejects.toMatchObject({
      status: 403,
    });
    await expect(
      markPlace(db, "a", { ...review, place: "p002" }),
    ).rejects.toMatchObject({ status: 403 });
    await expect(
      markPlace(db, "a", { ...review, stars: 6 }),
    ).rejects.toMatchObject({ status: 400 });
    await markPlace(db, "a", review);
    expect(await journal(db, "b")).toEqual({
      entries: [],
      reviews: [{ place, handle: "An", stars: 4, note: "Quiet" }],
    });
    expect(
      (await markPlace(db, "a", { action: "wish", value: false, place }))
        .entries[0],
    ).toMatchObject({ wish: 0, stars: 4 });
  } finally {
    db.database.close();
  }
});
