import "server-only";
import {
  randomUUID,
  randomBytes,
  scryptSync,
  timingSafeEqual,
} from "node:crypto";
import type { AppStore } from "./plans/store";
import { authenticateSession, signSession } from "./plans/session";

export class RequestError extends Error {
  constructor(
    message: string,
    readonly status = 400,
  ) {
    super(message);
  }
}
export async function setup(store: AppStore) {
  await store.exec(`
CREATE TABLE IF NOT EXISTS users(id TEXT PRIMARY KEY, handle TEXT NOT NULL, salt TEXT, digest TEXT, interests TEXT NOT NULL DEFAULT '[]', active TEXT);
CREATE UNIQUE INDEX IF NOT EXISTS users_handle_lower ON users (lower(handle));
CREATE TABLE IF NOT EXISTS trips(id TEXT PRIMARY KEY, name TEXT NOT NULL, invite TEXT UNIQUE NOT NULL, budget BIGINT NOT NULL, owner TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS participants(trip TEXT NOT NULL, "user" TEXT NOT NULL, cap BIGINT, PRIMARY KEY(trip,"user"));
CREATE TABLE IF NOT EXISTS proposals(id TEXT PRIMARY KEY, owner TEXT NOT NULL, trip TEXT NOT NULL, payload TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS personal_places (
 uid TEXT NOT NULL, place TEXT NOT NULL, wish INTEGER NOT NULL DEFAULT 0,
 visited TEXT, stars INTEGER CHECK (stars BETWEEN 1 AND 5), note TEXT,
 PRIMARY KEY(uid,place), CHECK(stars IS NULL OR visited IS NOT NULL)
);
CREATE TABLE IF NOT EXISTS posts(id TEXT PRIMARY KEY, author TEXT NOT NULL, place TEXT NOT NULL, message TEXT NOT NULL, kind TEXT NOT NULL, status TEXT NOT NULL, created TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS hearts(post TEXT NOT NULL, uid TEXT NOT NULL, PRIMARY KEY(post,uid));
CREATE TABLE IF NOT EXISTS comments(id TEXT PRIMARY KEY, post TEXT NOT NULL, author TEXT NOT NULL, message TEXT NOT NULL, created TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS companions(uid TEXT PRIMARY KEY);
CREATE TABLE IF NOT EXISTS blocks(uid TEXT NOT NULL, target TEXT NOT NULL, PRIMARY KEY(uid,target));
CREATE TABLE IF NOT EXISTS safety_reports(id TEXT PRIMARY KEY, reporter TEXT NOT NULL, target TEXT NOT NULL, message TEXT NOT NULL, created TEXT NOT NULL);
`);
}
export function secret() {
  const value = process.env.AUTH_SESSION_SECRET;
  if (!value || Buffer.byteLength(value) < 32)
    throw new RequestError("Configure AUTH_SESSION_SECRET (32+ bytes).", 503);
  return value;
}
export function actor(request: Request) {
  const user = authenticateSession(request, secret(), new Date());
  if (!user) throw new RequestError("Please sign in.", 401);
  return user.userId;
}
export async function login(
  store: AppStore,
  handle: string,
  password: string,
  register: boolean,
) {
  const key = secret();
  if (
    typeof handle !== "string" ||
    !/^[a-zA-Z0-9_-]{3,32}$/.test(handle) ||
    typeof password !== "string" ||
    password.length < 8 ||
    password.length > 128
  )
    throw new RequestError(
      "Use a 3–32 character username and an 8–128 character password.",
    );
  if (register) {
    const salt = randomBytes(16).toString("hex");
    const record = await store.run(
      "INSERT INTO users(id,handle,salt,digest) VALUES (?,?,?,?) ON CONFLICT DO NOTHING",
      randomUUID(),
      handle,
      salt,
      scryptSync(password, salt, 64).toString("hex"),
    );
    if (!("changes" in record ? record.changes : record.rowCount))
      throw new RequestError("Username taken.", 409);
  }
  const row = await store.get(
    "SELECT id,salt,digest FROM users WHERE lower(handle)=lower(?)",
    handle,
  );
  if (
    !row ||
    !timingSafeEqual(
      scryptSync(password, String(row.salt), 64),
      Buffer.from(String(row.digest), "hex"),
    )
  )
    throw new RequestError("Invalid login.", 401);
  return signSession(
    {
      userId: String(row.id),
      role: "member",
      exp: Math.floor(Date.now() / 1000) + 86400,
    },
    key,
  );
}
export async function profile(store: AppStore, user: string) {
  const row = await store.get(
    "SELECT handle,active,interests FROM users WHERE id=?",
    user,
  );
  if (!row) throw new RequestError("Please sign in.", 401);
  const groups = (await store.all(
    'SELECT id,name,invite,budget,owner FROM trips JOIN participants ON trip=id WHERE "user"=?',
    user,
  )) as {
    id: string;
    name: string;
    invite: string;
    budget: number;
    owner: string;
  }[];
  const group = groups.find((g) => g.id === row.active);
  // Plain column names, renamed here: PostgreSQL folds an unquoted alias to
  // lowercase, so `cap AS capVnd` reached the page as `capvnd` and the Group
  // page crashed on the missing cap.
  const members = group
    ? (
        await store.all(
          'SELECT "user",handle,cap,interests FROM participants JOIN users ON "user"=id WHERE trip=? ORDER BY "user"',
          group.id,
        )
      ).map((r) => ({
        userId: String(r.user),
        handle: String(r.handle),
        capVnd: r.cap === null || r.cap === undefined ? null : Number(r.cap),
        interests: String(r.interests),
      }))
    : [];
  return {
    user,
    handle: String(row.handle),
    interests: JSON.parse(String(row.interests)) as string[],
    groups,
    group,
    members,
  };
}
export type Profile = Awaited<ReturnType<typeof profile>>;
export async function changeGroup(
  store: AppStore,
  user: string,
  body: Record<string, unknown>,
) {
  return store.transaction(async (tx) => {
    const { group, groups } = await profile(tx, user);
    const amount = body.amount;
    const money = Number.isSafeInteger(amount) && Number(amount) >= 0;
    let id;
    switch (body.action) {
      case "create": {
        if (
          typeof body.name !== "string" ||
          !body.name.trim() ||
          body.name.length > 60 ||
          !money
        )
          throw new RequestError("Enter a group name and budget in whole VND.");
        id = randomUUID();
        await tx.run(
          "INSERT INTO trips VALUES (?,?,?,?,?)",
          id,
          body.name.trim(),
          randomBytes(18).toString("hex"),
          Number(amount),
          user,
        );
        break;
      }
      case "join": {
        const trip = await tx.get(
          "SELECT id FROM trips WHERE invite=?",
          String(body.invite),
        );
        if (!trip) throw new RequestError("Invalid invitation.", 404);
        id = String(trip.id);
        break;
      }
      case "switch": {
        id = groups.find((g) => g.id === body.id)?.id;
        if (!id) throw new RequestError("Join this group first.", 403);
        break;
      }
      case "cap":
        if (!group || body.userId !== user)
          throw new RequestError("You can only change your own cap.", 403);
        if (amount !== null && !money)
          throw new RequestError("Enter a cap in whole VND.");
        await tx.run(
          'UPDATE participants SET cap=? WHERE trip=? AND "user"=?',
          amount === null ? null : Number(amount),
          group.id,
          user,
        );
        break;
      case "budget":
        if (!group || group.owner !== user)
          throw new RequestError(
            "Only the group owner can set the budget.",
            403,
          );
        if (!money) throw new RequestError("Enter a budget in whole VND.");
        await tx.run(
          "UPDATE trips SET budget=? WHERE id=?",
          Number(amount),
          group.id,
        );
        break;
      case "interests":
        if (
          !Array.isArray(body.values) ||
          body.values.some(
            (v) => typeof v !== "string" || !/^[a-z_]{1,32}$/.test(v),
          ) ||
          body.values.length > 20
        )
          throw new RequestError("Invalid interests.");
        await tx.run(
          "UPDATE users SET interests=? WHERE id=?",
          JSON.stringify(body.values),
          user,
        );
        break;
      default:
        throw new RequestError("Unknown group action.");
    }
    if (id) {
      await tx.run(
        'INSERT INTO participants(trip,"user") VALUES (?,?) ON CONFLICT DO NOTHING',
        id,
        user,
      );
      await tx.run("UPDATE users SET active=? WHERE id=?", id, user);
    }
    return profile(tx, user);
  });
}
