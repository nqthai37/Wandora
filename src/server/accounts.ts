import "server-only";
import {
  randomUUID,
  randomBytes,
  scryptSync,
  timingSafeEqual,
} from "node:crypto";
import type { PlanStore } from "./plans/store";
import { authenticateSession, signSession } from "./plans/session";

export class RequestError extends Error {
  constructor(
    message: string,
    readonly status = 400,
  ) {
    super(message);
  }
}
export function setup(store: PlanStore) {
  store.database.exec(`
CREATE TABLE IF NOT EXISTS users(id TEXT PRIMARY KEY, handle TEXT UNIQUE COLLATE NOCASE, salt TEXT, digest TEXT, interests TEXT DEFAULT '[]', active TEXT);
CREATE TABLE IF NOT EXISTS trips(id TEXT PRIMARY KEY, name TEXT, invite TEXT UNIQUE, budget INTEGER, owner TEXT);
CREATE TABLE IF NOT EXISTS participants(trip TEXT, user TEXT, cap INTEGER, PRIMARY KEY(trip,user));
CREATE TABLE IF NOT EXISTS proposals(id TEXT PRIMARY KEY, owner TEXT, trip TEXT, payload TEXT);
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
export function login(
  store: PlanStore,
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
  const db = store.database;
  if (register) {
    const salt = randomBytes(16).toString("hex");
    const record = db
      .prepare(
        "INSERT OR IGNORE INTO users(id,handle,salt,digest) VALUES (?,?,?,?)",
      )
      .run(
        randomUUID(),
        handle,
        salt,
        scryptSync(password, salt, 64).toString("hex"),
      );
    if (!record.changes) throw new RequestError("Username taken.", 409);
  }
  const row = db
    .prepare("SELECT id,salt,digest FROM users WHERE handle=?")
    .get(handle);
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
export function profile(store: PlanStore, user: string) {
  const db = store.database;
  const row = db
    .prepare("SELECT handle,active,interests FROM users WHERE id=?")
    .get(user);
  if (!row) throw new RequestError("Please sign in.", 401);
  const groups = db
    .prepare(
      "SELECT id,name,invite,budget,owner FROM trips JOIN participants ON trip=id WHERE user=?",
    )
    .all(user) as {
    id: string;
    name: string;
    invite: string;
    budget: number;
    owner: string;
  }[];
  const group = groups.find((g) => g.id === row.active);
  // Plain column names, renamed here: the live server returned the alias
  // `capVnd` as `capvnd`, and the Group page crashed on the missing cap.
  const members = group
    ? db
        .prepare(
          "SELECT user,handle,cap,interests FROM participants JOIN users ON user=id WHERE trip=? ORDER BY user",
        )
        .all(group.id)
        .map((r) => ({
          userId: String(r.user),
          handle: String(r.handle),
          capVnd: r.cap === null ? null : Number(r.cap),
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
export type Profile = ReturnType<typeof profile>;
export function changeGroup(
  store: PlanStore,
  user: string,
  body: Record<string, unknown>,
) {
  const db = store.database;
  return store.transaction(() => {
    const { group, groups } = profile(store, user);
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
        db.prepare("INSERT INTO trips VALUES (?,?,?,?,?)").run(
          id,
          body.name.trim(),
          randomBytes(18).toString("hex"),
          Number(amount),
          user,
        );
        break;
      }
      case "join": {
        const trip = db
          .prepare("SELECT id FROM trips WHERE invite=?")
          .get(String(body.invite));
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
        db.prepare("UPDATE participants SET cap=? WHERE trip=? AND user=?").run(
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
        db.prepare("UPDATE trips SET budget=? WHERE id=?").run(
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
        db.prepare("UPDATE users SET interests=? WHERE id=?").run(
          JSON.stringify(body.values),
          user,
        );
        break;
      default:
        throw new RequestError("Unknown group action.");
    }
    if (id) {
      db.prepare(
        "INSERT OR IGNORE INTO participants(trip,user) VALUES (?,?)",
      ).run(id, user);
      db.prepare("UPDATE users SET active=? WHERE id=?").run(id, user);
    }
    return profile(store, user);
  });
}
