import "server-only";
import { createHash, timingSafeEqual } from "node:crypto";
import type { AppStore } from "./plans/store";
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

export async function opsRuns(
  request: Request,
  store: () => AppStore | Promise<AppStore>,
): Promise<Response> {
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
  const id = new URL(request.url).searchParams.get("id");
  const headers = { "Cache-Control": "no-store" };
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
