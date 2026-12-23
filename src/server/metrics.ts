import "server-only";
import type { AppStore } from "./plans/store";
import type { RunLine } from "./run-log";

/** The numbers on the dashboard, worked out from the stored log lines. */

/** SLO: 90% of agent plans come from the model within 60 seconds. */
export const SLO = Object.freeze({ target: 0.9, withinMs: 60_000 });
/** Our own cap on paid-price model spend in any 24 hours; see review.ts. */
export const SPEND_CAP_USD = 1;
/** The loop stops at 90 s, so a run with no end after this was lost. */
const LOST_AFTER_MS = 3 * 60_000;
const HOUR = 3_600_000;

type Attempt = { at: number; waitMs: number; good: boolean };

export async function linesSince(
  store: AppStore,
  since: Date,
): Promise<RunLine[]> {
  const rows = await store.all(
    "SELECT line FROM run_logs WHERE at>=? ORDER BY at, n",
    since.toISOString(),
  );
  return rows.map((row) => JSON.parse(String(row.line)) as RunLine);
}

/**
 * Agent plans that ended, or were lost. The time is what the user waited: the
 * two requests, without the time spent choosing places. A request refused for
 * the user's own input (4xx) is not a plan.
 */
export function agentPlans(lines: RunLine[], now: Date): Attempt[] {
  const attempts: Attempt[] = [];
  const runs = Map.groupBy(lines, (l) => l.runId ?? "");
  for (const run of runs.values()) {
    let open: { at: number; phase: unknown } | null = null;
    let before = 0;
    let fallback = false;
    for (const l of run) {
      const at = Date.parse(l.time);
      if (l.event === "phase.started")
        open = l.mode === "agent" ? { at, phase: l.phase } : null;
      else if (l.event === "fallback.used") fallback = true;
      else if (open && l.event === "phase.finished") {
        const waitMs = before + (l.ms ?? 0);
        if (open.phase === "confirm")
          attempts.push({
            at,
            waitMs,
            good: !fallback && waitMs <= SLO.withinMs,
          });
        before = open.phase === "propose" ? waitMs : 0;
        open = null;
      } else if (open && l.event === "phase.failed") {
        if (Number(l.status) >= 500)
          attempts.push({ at, waitMs: before + (l.ms ?? 0), good: false });
        open = null;
      }
    }
    if (open && now.getTime() - open.at > LOST_AFTER_MS)
      attempts.push({ at: open.at, waitMs: LOST_AFTER_MS, good: false });
  }
  return attempts;
}

/** Nearest rank, from the raw durations. */
function percentile(values: number[], share: number): number | null {
  const sorted = [...values].sort((a, b) => a - b);
  return sorted[Math.ceil(sorted.length * share) - 1] ?? null;
}

export const spendOf = (lines: RunLine[]) =>
  lines.reduce(
    (sum, l) => sum + (l.event === "model.call" ? Number(l.costUsd ?? 0) : 0),
    0,
  );

export const spentLastDay = async (store: AppStore, now = new Date()) =>
  spendOf(await linesSince(store, new Date(now.getTime() - 24 * HOUR)));

/** Saved requests, timed from the log: opened by the user, to Save. */
export function savedRequests(lines: RunLine[]) {
  return [...Map.groupBy(lines, (l) => l.runId ?? "")]
    .flatMap(([runId, run]) => {
      const opened = run.find((l) => l.event === "request.opened");
      const saved = run.find(
        (l) => l.event === "plan.save" && l.status === 200,
      );
      if (!opened || !saved) return [];
      const way = run.slice(0, run.indexOf(saved));
      return [
        {
          runId,
          mode: String(opened.mode),
          openedAt: opened.time,
          savedAt: saved.time,
          seconds: (Date.parse(saved.time) - Date.parse(opened.time)) / 1000,
          blocked: way
            .filter((l) => l.event !== "repair.round")
            .reduce((n, l) => n + ((l.violations as string[]) ?? []).length, 0),
          edits: way.reduce((n, l) => n + Number(l.edits ?? 0), 0),
        },
      ];
    })
    .sort((a, b) => b.openedAt.localeCompare(a.openedAt));
}

export function summarise(lines: RunLine[], now: Date, hours: number) {
  const plans = agentPlans(lines, now);
  const of = (event: string) => lines.filter((l) => l.event === event);
  const tools = of("tool.call");
  const models = of("model.call");
  const failed = models.filter((l) => l.ok === false);
  const timeouts = failed.filter((l) =>
    /abort|time.?out|deadline/i.test(String(l.error)),
  ).length;
  const blocked: Record<string, number> = {};
  for (const l of lines)
    if (
      l.event.startsWith("validator.") ||
      (l.event === "plan.save" && l.level !== "info")
    )
      for (const rule of (l.violations as string[] | undefined) ?? [])
        blocked[rule] = (blocked[rule] ?? 0) + 1;
  const limit = (name: string) =>
    of("agent.finished").filter((l) => l.limit === name).length;
  const waits = plans.map((p) => p.waitMs);
  const good = plans.filter((p) => p.good).length;
  const lastHour = Math.floor(now.getTime() / HOUR);
  return {
    hours,
    plans: plans.length,
    requests: savedRequests(lines),
    perHour: Array.from({ length: hours }, (_, i) => {
      const hour = lastHour - hours + 1 + i;
      return {
        hour: new Date(hour * HOUR).toISOString(),
        plans: plans.filter((p) => Math.floor(p.at / HOUR) === hour).length,
      };
    }),
    p50Ms: percentile(waits, 0.5),
    p90Ms: percentile(waits, 0.9),
    toolCalls: tools.length,
    structureShare: tools.length
      ? tools.filter((l) => l.structureOk === true).length / tools.length
      : null,
    repairRounds: of("repair.round").length,
    blocked,
    limits: {
      "tool-calls": limit("tool-calls"),
      "repair-rounds": limit("repair-rounds"),
      time: limit("time"),
    },
    fallbacks: of("fallback.used").length,
    modelCalls: models.length,
    modelErrors: failed.length - timeouts,
    modelTimeouts: timeouts,
    spendUsd: spendOf(lines),
    capUsd: SPEND_CAP_USD,
    slo: {
      good,
      total: plans.length,
      share: plans.length ? good / plans.length : null,
      target: SLO.target,
      withinMs: SLO.withinMs,
    },
  };
}
export type Metrics = ReturnType<typeof summarise>;
