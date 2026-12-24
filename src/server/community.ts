import { randomUUID } from "node:crypto";
import type { AppStore } from "./plans/store";
import { RequestError } from "./accounts";
import { byId } from "./catalog";

function role(user: string) {
  const includes = (values?: string) =>
    values?.split(",").some((id) => id.trim() === user && user !== "");
  if (includes(process.env.WANDORA_ADMIN_IDS)) return "admin";
  if (includes(process.env.WANDORA_BUSINESS_IDS)) return "business";
  return "member";
}

export function message(value: unknown) {
  if (typeof value !== "string" || !value.trim() || value.length > 500)
    throw new RequestError("Write 1–500 characters.");
  return value.trim();
}

export async function community(db: AppStore, user: string) {
  const access = role(user);
  const posts = await db.all<{
    id: string;
    handle: string;
    place: string;
    message: string;
    kind: string;
    status: string;
    likes: number;
    liked: number;
    created: string;
  }>(
    `SELECT p.id,u.handle,p.place,p.message,p.kind,p.status,p.created,
 CAST((SELECT COUNT(*) FROM hearts WHERE post=p.id) AS INTEGER) AS likes,
 CASE WHEN EXISTS (SELECT 1 FROM hearts WHERE post=p.id AND uid=?) THEN 1 ELSE 0 END AS liked
 FROM posts p JOIN users u ON p.author=u.id
 WHERE p.status='published' OR p.author=? OR (?=1 AND p.status='pending')
 ORDER BY p.created DESC`,
    user,
    user,
    Number(access === "admin"),
  );
  const comments = await db.all<{
    id: string;
    post: string;
    message: string;
    handle: string;
  }>(
    `SELECT c.id,c.post,c.message,u.handle FROM comments c JOIN users u ON c.author=u.id JOIN posts p ON c.post=p.id WHERE p.status='published' ORDER BY c.created`,
  );
  const reports =
    access === "admin"
      ? await db.all<{
          id: string;
          handle: string;
          message: string;
          created: string;
        }>(
          "SELECT r.id,u.handle,r.message,r.created FROM safety_reports r JOIN users u ON r.target=u.id ORDER BY created DESC",
        )
      : [];
  return { access, posts, comments, reports };
}
export type Board = Awaited<ReturnType<typeof community>>;
export async function interact(
  db: AppStore,
  user: string,
  body: Record<string, unknown>,
) {
  const { action, place, post } = body;
  const now = new Date().toISOString();
  const access = role(user);
  if (action === "moment" || action === "promo") {
    if (action === "promo" && access !== "business")
      throw new RequestError("Business account required.", 403);
    if (typeof place !== "string" || !byId.has(place))
      throw new RequestError("Choose a place.");
    await db.run(
      "INSERT INTO posts VALUES(?,?,?,?,?,?,?)",
      randomUUID(),
      user,
      place,
      message(body.message),
      action,
      action === "promo" ? "pending" : "published",
      now,
    );
  } else if (typeof post !== "string") throw new RequestError("Choose a post.");
  else if (action === "approve" || action === "reject") {
    if (access !== "admin")
      throw new RequestError("Admin account required.", 403);
    if (
      !(await db.get(
        "UPDATE posts SET status=? WHERE id=? AND author<>? AND kind='promo' AND status='pending' RETURNING id",
        action === "approve" ? "published" : "rejected",
        post,
        user,
      ))
    )
      throw new RequestError("No pending promotion to moderate.", 409);
  } else {
    if (
      !(await db.get(
        "SELECT id FROM posts WHERE id=? AND status='published'",
        post,
      ))
    )
      throw new RequestError("Post unavailable.", 404);
    if (action === "like")
      await db.run(
        "INSERT INTO hearts VALUES(?,?) ON CONFLICT DO NOTHING",
        post,
        user,
      );
    else if (action === "unlike")
      await db.run("DELETE FROM hearts WHERE post=? AND uid=?", post, user);
    else if (action === "comment")
      await db.run(
        "INSERT INTO comments VALUES(?,?,?,?,?)",
        randomUUID(),
        post,
        user,
        message(body.message),
        now,
      );
    else throw new RequestError("Invalid action.");
  }
  return community(db, user);
}
