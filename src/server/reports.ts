import "server-only";
import { randomUUID } from "node:crypto";
import { profile, RequestError } from "./accounts";
import type { AppStore } from "./plans/store";
import type { Plan } from "./plans/types";
import { createRunLog } from "./run-log";

/**
 * Problem reports: a member says a stop was closed, wrongly priced, too far or
 * not a good fit. A report carries the plan's run id, so it opens the log of
 * the run that made the stop, and it is a line of that log.
 */
export const REASONS = ["closed", "wrong-price", "too-far", "not-a-fit"];

export type Report = {
  id: string;
  runId: string;
  placeId: string;
  startsAt: string;
  reason: string;
  note: string;
  createdAt: string;
  /** The reporter's handle, for the group only. */
  by?: string;
};
const COLUMNS =
  "r.id, r.run_id, r.place_id, r.starts_at, r.reason, r.note, r.created_at";
const toReport = (row: Record<string, unknown>): Report => ({
  id: String(row.id),
  runId: String(row.run_id),
  placeId: String(row.place_id),
  startsAt: String(row.starts_at),
  reason: String(row.reason),
  note: String(row.note),
  createdAt: String(row.created_at),
  ...(row.handle ? { by: String(row.handle) } : {}),
});

export async function reportStop(
  store: AppStore,
  user: string,
  body: Record<string, unknown>,
): Promise<Report> {
  const reason = String(body.reason);
  const note = String(body.note ?? "").trim();
  if (!REASONS.includes(reason)) throw new RequestError("Choose a reason.");
  if (note.length > 500)
    throw new RequestError("Keep the note within 500 characters.");
  const { group } = await profile(store, user);
  // The same plans the user can read: the group's saved ones, their own drafts.
  const row = await store.get(
    "SELECT payload FROM plans WHERE id=? AND group_id=? AND (state='saved' OR creator_id=?)",
    String(body.planId),
    group?.id ?? "",
    user,
  );
  if (!row) throw new RequestError("Plan not found.", 404);
  const { plan } = JSON.parse(String(row.payload)) as { plan: Plan };
  const stop = plan.stops.find(
    (s) => s.placeId === body.placeId && s.startsAt === body.startsAt,
  );
  if (!stop) throw new RequestError("This stop is not in the plan.", 404);
  const report: Report = {
    id: randomUUID(),
    runId: plan.id,
    placeId: stop.placeId,
    startsAt: stop.startsAt,
    reason,
    note,
    createdAt: new Date().toISOString(),
  };
  const added = await store.all(
    `INSERT INTO reports(id, run_id, place_id, starts_at, reason, note, reporter, created_at)
VALUES (?,?,?,?,?,?,?,?) ON CONFLICT DO NOTHING RETURNING id`,
    report.id,
    report.runId,
    report.placeId,
    report.startsAt,
    reason,
    note,
    user,
    report.createdAt,
  );
  if (added.length) {
    const log = createRunLog(store, plan.id);
    log.add("stop.reported", {
      level: "warn",
      user,
      place: stop.placeId,
      startsAt: stop.startsAt,
      reason,
    });
    await log.flush();
  }
  return report;
}

/** Reports on the plans this user can read. */
export async function listReports(
  store: AppStore,
  user: string,
): Promise<Report[]> {
  const { group } = await profile(store, user);
  if (!group) return [];
  const rows = await store.all(
    `SELECT ${COLUMNS}, u.handle FROM reports r
JOIN plans p ON p.id = r.run_id JOIN users u ON u.id = r.reporter
WHERE p.group_id=? AND (p.state='saved' OR p.creator_id=?)
ORDER BY r.created_at DESC`,
    group.id,
    user,
  );
  return rows.map(toReport);
}

/** The newest reports of all groups, for the operations page. No names. */
export async function recentReports(store: AppStore): Promise<Report[]> {
  const rows = await store.all(
    `SELECT ${COLUMNS} FROM reports r ORDER BY r.created_at DESC LIMIT 100`,
  );
  return rows.map(toReport);
}
