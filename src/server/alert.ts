import "server-only";
import { randomUUID } from "node:crypto";
import { agentPlans, linesSince, SLO } from "./metrics";
import type { AppStore } from "./plans/store";
import { errorText, logLine } from "./run-log";

/**
 * The alert on the SLO. It looks at the last hour after every agent request:
 * the host sleeps when idle, so there is no timer to rely on. It fires when
 * more than 10% of the agent plans were bad, and at least two were, so that a
 * single slow plan wakes nobody. It resolves when that is no longer true.
 */
const WINDOW_MS = 3_600_000;
const MIN_BAD = 2;

export type Alert = {
  firedAt: string;
  resolvedAt: string | null;
  bad: number;
  total: number;
};

export async function alertHistory(store: AppStore): Promise<Alert[]> {
  const rows = await store.all(
    "SELECT fired_at, resolved_at, bad, total FROM alerts ORDER BY fired_at DESC LIMIT 50",
  );
  return rows.map((row) => ({
    firedAt: String(row.fired_at),
    resolvedAt: row.resolved_at === null ? null : String(row.resolved_at),
    bad: Number(row.bad),
    total: Number(row.total),
  }));
}

/** Never throws: watching the planner must not break it. */
export async function checkAlert(store: AppStore, now = new Date()) {
  try {
    const since = new Date(now.getTime() - WINDOW_MS);
    const plans = agentPlans(await linesSince(store, since), now);
    const bad = plans.filter((p) => !p.good).length;
    const firing =
      bad >= MIN_BAD && (plans.length - bad) / plans.length < SLO.target;
    if (!firing) {
      const { changes, rowCount } = await store.run(
        "UPDATE alerts SET resolved_at=? WHERE resolved_at IS NULL",
        now.toISOString(),
      );
      if (Number(changes ?? rowCount)) logLine("alert.resolved");
      return;
    }
    // One open alert at most: the unique index refuses a second one.
    const { changes, rowCount } = await store.run(
      "INSERT INTO alerts(id, fired_at, bad, total) VALUES (?,?,?,?) ON CONFLICT DO NOTHING",
      randomUUID(),
      now.toISOString(),
      bad,
      plans.length,
    );
    if (!Number(changes ?? rowCount)) return;
    logLine("alert.fired", { level: "error", bad, total: plans.length });
    const url = process.env.ALERT_WEBHOOK_URL;
    if (!url) return;
    const text = `Wandora: ${bad} of ${plans.length} agent plans in the last hour were slow, failed or made without the model. First look: /ops, model errors.`;
    await fetch(url, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      // Discord reads `content`, Slack reads `text`.
      body: JSON.stringify({ content: text, text }),
      signal: AbortSignal.timeout(3000),
    });
  } catch (error) {
    logLine("alert.check_failed", { level: "error", error: errorText(error) });
  }
}
