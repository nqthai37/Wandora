import { RequestError } from "./accounts";
import { byId } from "./catalog";
import type { AppStore } from "./plans/store";

export async function journal(store: AppStore, user: string) {
  const entries = await store.all<{
    place: string;
    wish: number;
    visited: string | null;
    stars: number | null;
    note: string | null;
  }>(
    "SELECT place,wish,visited,stars,note FROM personal_places WHERE uid=? AND (wish=1 OR visited IS NOT NULL) ORDER BY visited DESC",
    user,
  );
  const reviews = await store.all<{
    place: string;
    handle: string;
    stars: number;
    note: string;
  }>(
    "SELECT place,handle,stars,note FROM personal_places JOIN users ON uid=id WHERE stars IS NOT NULL ORDER BY visited DESC",
  );
  return { entries, reviews };
}
export type Journal = Awaited<ReturnType<typeof journal>>;
export async function markPlace(
  store: AppStore,
  user: string,
  body: Record<string, unknown>,
) {
  const { action, place, stars, note } = body;
  if (typeof place !== "string" || !byId.has(place))
    throw new RequestError("Unknown place.");
  if (action === "visit") {
    await store.run(
      "INSERT INTO personal_places(uid,place,visited) VALUES(?,?,?) ON CONFLICT(uid,place) DO UPDATE SET visited=COALESCE(personal_places.visited,excluded.visited)",
      user,
      place,
      new Date().toISOString(),
    );
  } else if (action === "wish" && typeof body.value === "boolean") {
    await store.run(
      "INSERT INTO personal_places(uid,place,wish) VALUES(?,?,?) ON CONFLICT(uid,place) DO UPDATE SET wish=excluded.wish",
      user,
      place,
      Number(body.value),
    );
  } else if (action === "review") {
    if (
      typeof stars !== "number" ||
      !Number.isInteger(stars) ||
      stars < 1 ||
      stars > 5 ||
      typeof note !== "string" ||
      !note.trim() ||
      note.length > 500
    )
      throw new RequestError("Choose 1–5 stars and write 1–500 characters.");
    if (
      !(await store.get(
        "UPDATE personal_places SET stars=?,note=? WHERE uid=? AND place=? AND visited IS NOT NULL RETURNING place",
        stars,
        note.trim(),
        user,
        place,
      ))
    )
      throw new RequestError("Check in here before reviewing.", 403);
  } else throw new RequestError("Invalid place action.");
  return journal(store, user);
}
