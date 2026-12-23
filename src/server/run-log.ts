import "server-only";
import { randomUUID } from "node:crypto";
import { RequestError } from "./accounts";
import type { Violation } from "./agent/loop";
import type { SaveContext } from "./plans/save";
import type { AppStore } from "./plans/store";

/**
 * Structured logs (PA#5 criterion 3). A run's id is its proposal's id, which
 * is also the plan's id, so one id joins the request, the agent, the edits
 * and Save. Each line is one JSON object: printed, and stored in run_logs so
 * it outlives the host's own log. A line with `ms` is a step that ended at
 * `time`. Lines hold user ids only: no handle, prompt, key or password.
 */
export type Level = "info" | "warn" | "error";
export type RunLine = {
  time: string;
  level: Level;
  service: "wandora";
  version: string;
  runId?: string;
  event: string;
  ms?: number;
  [field: string]: unknown;
};
type Fields = Record<string, unknown> & { level?: Level };

export type RunLog = {
  add(event: string, fields?: Fields): void;
  /** Stores the lines so far. Never throws: a log must not fail a plan. */
  flush(): Promise<void>;
  /** Logs the start, then the end or the failure, of one request's work. */
  phase<T>(name: string, fields: Fields, work: () => Promise<T>): Promise<T>;
};

/** The deployed commit. Render sets RENDER_GIT_COMMIT. */
export const version = () =>
  process.env.RENDER_GIT_COMMIT?.slice(0, 7) || "dev";

// The last defence: nothing should put these in a line to begin with.
function redact(json: string): string {
  for (const name of [
    "GEMINI_API_KEY",
    "AUTH_SESSION_SECRET",
    "OPS_READ_TOKEN",
    "DATABASE_URL",
    "ALERT_WEBHOOK_URL",
  ]) {
    const value = process.env[name];
    if (value) json = json.replaceAll(value, "[redacted]");
  }
  return json
    .replace(/AIza[\w-]{16,}/g, "[redacted key]")
    .replace(/postgres(?:ql)?:\/\/[^\s"\\]+/g, "[redacted database]")
    .replace(/[\w.+-]+@[\w-]+\.[\w.-]+/g, "[redacted email]");
}

/** Prints one line and returns it as printed. */
export function logLine(event: string, fields: Fields = {}): RunLine {
  const { level = "info", ...rest } = fields;
  const json = redact(
    JSON.stringify({
      time: new Date().toISOString(),
      level,
      service: "wandora",
      version: version(),
      ...rest,
      event,
    }),
  );
  console.log(json);
  return JSON.parse(json) as RunLine;
}

export const errorText = (error: unknown) =>
  (error instanceof Error ? error.message : String(error)).slice(0, 500);

/** Orders lines of one millisecond, also across two requests of one run. */
let sequence = 0;

export function createRunLog(store: AppStore, runId: string): RunLog {
  let waiting: RunLine[] = [];
  const log: RunLog = {
    add(event, fields = {}) {
      waiting.push(logLine(event, { ...fields, runId }));
    },
    async flush() {
      const lines = waiting;
      waiting = [];
      if (!lines.length) return;
      try {
        await store.run(
          "INSERT INTO run_logs(id, run_id, at, n, line) VALUES " +
            lines.map(() => "(?,?,?,?,?)").join(","),
          ...lines.flatMap((line) => [
            randomUUID(),
            runId,
            line.time,
            sequence++,
            JSON.stringify(line),
          ]),
        );
      } catch (error) {
        logLine("log.not_stored", {
          level: "error",
          runId,
          lines: lines.length,
          error: errorText(error),
        });
      }
    },
    async phase(name, fields, work) {
      const started = Date.now();
      log.add("phase.started", { phase: name, ...fields });
      // Stored now: a start with no end shows a run that never came back.
      await log.flush();
      try {
        const result = await work();
        log.add("phase.finished", { phase: name, ms: Date.now() - started });
        return result;
      } catch (error) {
        const status = error instanceof RequestError ? error.status : 500;
        log.add("phase.failed", {
          level: status >= 500 ? "error" : "warn",
          phase: name,
          ms: Date.now() - started,
          status,
          error: errorText(error),
        });
        throw error;
      } finally {
        await log.flush();
      }
    },
  };
  return log;
}

export async function readRun(
  store: AppStore,
  runId: string,
): Promise<RunLine[]> {
  const rows = await store.all(
    "SELECT line FROM run_logs WHERE run_id=? ORDER BY at, n",
    runId,
  );
  return rows.map((row) => JSON.parse(String(row.line)) as RunLine);
}

export async function recentRuns(store: AppStore, limit = 50) {
  const rows = await store.all(
    `SELECT run_id, MIN(at) AS first_at, MAX(at) AS last_at, COUNT(*) AS n
FROM run_logs GROUP BY run_id ORDER BY MIN(at) DESC LIMIT ${Math.trunc(limit)}`,
  );
  return rows.map((row) => ({
    runId: String(row.run_id),
    startedAt: String(row.first_at),
    lastAt: String(row.last_at),
    lines: Number(row.n),
  }));
}

/** Paid prices in USD per 1M tokens, thinking counted as output (README). */
const PRICES: Record<string, { input: number; output: number }> = {
  "gemini-3.5-flash-lite": { input: 0.3, output: 2.5 },
};
export type ModelUsage = {
  model: string;
  inputTokens: number;
  outputTokens: number;
};

/** Runs one model call as a step, with its tokens and cost, or its error. */
export async function loggedModelCall<T>(
  log: RunLog | undefined,
  work: () => Promise<T>,
  usage: () => ModelUsage | undefined,
): Promise<T> {
  const started = Date.now();
  const step = () => {
    const used = usage();
    const price = used && PRICES[used.model];
    return {
      ms: Date.now() - started,
      ...used,
      costUsd: price
        ? Number(
            (
              (used.inputTokens * price.input +
                used.outputTokens * price.output) /
              1_000_000
            ).toFixed(6),
          )
        : null,
    };
  };
  try {
    const result = await work();
    log?.add("model.call", { ok: true, ...step() });
    return result;
  } catch (error) {
    const status = (error as { status?: unknown } | null)?.status;
    log?.add("model.call", {
      level: "error",
      ok: false,
      ...step(),
      ...(typeof status === "number" ? { status } : {}),
      error: errorText(error),
    });
    throw error;
  }
}

export const ruleNames = (violations: Pick<Violation, "rule">[]) =>
  violations.map((v) => v.rule);

type Save = (request: Request, context: SaveContext) => Promise<Response>;

/** The Save handler, with its answer as the last step of the plan's run. */
export function loggedSave(
  save: Save,
  store: () => AppStore | Promise<AppStore>,
): Save {
  return async (request, context) => {
    const started = Date.now();
    const response = await save(request, context);
    const { planId } = await context.params;
    const { status } = response;
    const answer =
      status === 200
        ? {}
        : ((await response
            .clone()
            .json()
            .catch(() => ({}))) as {
            title?: string;
            errors?: { code: string }[];
          });
    const fields = {
      level: (status >= 500
        ? "error"
        : status >= 400
          ? "warn"
          : "info") as Level,
      status,
      ms: Date.now() - started,
      ...(answer.title ? { error: answer.title } : {}),
      ...(answer.errors
        ? { violations: answer.errors.map((e) => e.code) }
        : {}),
    };
    // Strangers and unknown ids are printed only, so they cannot fill the table.
    if ([401, 403, 404].includes(status) || status >= 500) {
      logLine("plan.save", { ...fields, runId: planId.slice(0, 64) });
    } else {
      const log = createRunLog(await store(), planId);
      log.add("plan.save", fields);
      await log.flush();
    }
    return response;
  };
}
