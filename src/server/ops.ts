import "server-only";
import { createHash, timingSafeEqual } from "node:crypto";
import type { AppStore } from "./plans/store";
import { alertHistory, checkAlert } from "./alert";
import { linesSince, summarise } from "./metrics";
import { recentReports } from "./reports";
import { readRun, recentRuns } from "./run-log";

/**
 * Read-only access to the run logs, for the team and the graders. It has its
 * own token (OPS_READ_TOKEN), which opens no account and changes nothing.
 */
const digest = (value: string) => createHash("sha256").update(value).digest();

const refuse = (status: number, title: string, detail: string) =>
  Response.json(
    { type: "about:blank", title, status, detail },
    { status, headers: { "Content-Type": "application/problem+json" } },
  );

type Store = () => AppStore | Promise<AppStore>;
const headers = { "Cache-Control": "no-store" };

/** The refusal, or null when the request carries the token. */
function closed(request: Request): Response | null {
  const token = process.env.OPS_READ_TOKEN;
  if (!token || token.length < 24)
    return refuse(
      503,
      "Logs are not open",
      "Set OPS_READ_TOKEN (24+ characters) on the server.",
    );
  const sent = /^Bearer (.+)$/.exec(
    request.headers.get("authorization") ?? "",
  )?.[1];
  if (!sent || !timingSafeEqual(digest(sent), digest(token)))
    return refuse(401, "Wrong token", "Enter the read-only log token.");
  return null;
}

export async function opsMetrics(
  request: Request,
  store: Store,
): Promise<Response> {
  const refusal = closed(request);
  if (refusal) return refusal;
  const week = new URL(request.url).searchParams.get("hours") === "168";
  const hours = week ? 168 : 24;
  const now = new Date();
  const db = await store();
  // An alert with no plan after it would stay open; looking also checks it.
  await checkAlert(db, now);
  // From the start of the first hour drawn.
  const first = (Math.floor(now.getTime() / 3_600_000) - hours + 1) * 3_600_000;
  const lines = await linesSince(db, new Date(first));
  return Response.json(
    { metrics: summarise(lines, now, hours), alerts: await alertHistory(db) },
    { headers },
  );
}

export async function opsReports(
  request: Request,
  store: Store,
): Promise<Response> {
  return (
    closed(request) ??
    Response.json({ reports: await recentReports(await store()) }, { headers })
  );
}

export async function opsRuns(
  request: Request,
  store: Store,
): Promise<Response> {
  const refusal = closed(request);
  if (refusal) return refusal;
  const id = new URL(request.url).searchParams.get("id");
  if (id === null)
    return Response.json(
      { runs: await recentRuns(await store()) },
      { headers },
    );
  const lines = await readRun(await store(), id);
  return lines.length
    ? Response.json({ runId: id, lines }, { headers })
    : refuse(404, "No such run", "No log line has this run id.");
}
