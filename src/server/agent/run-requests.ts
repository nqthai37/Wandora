import "server-only";

import type { Catalog } from "../data/catalog";
import { parseTripRequest, type ToolContext } from "../tools/context";
import { createToolRunner, type ToolLogEntry } from "../tools/dispatch";
import { createToolHandlers } from "../tools/handlers";
import { parseStops, type PlanStop } from "../tools/stops";
import { validatePlan } from "../tools/validate-plan";
import { planEmptyDays, trimToRules } from "./trim";
import type { Usage } from "./gemini-client";
import { requestPrompt } from "./prompt";
import {
  runAgent,
  type AgentResult,
  type DraftCheck,
  type ModelClient,
  type Violation,
} from "./loop";

/**
 * The command-line agent: one agent run per request, in the files eval.mjs
 * reads (travel-eval/README.md). Plans carry the cost worked out by code and
 * the number of calls the loop counted, which is the number of log lines.
 */
export type PlanLine = {
  requestId: string;
  stops: PlanStop[];
  perPersonCost: Record<string, number>;
  toolCalls: number;
  seconds: number;
};

export type ToolLogLine = {
  requestId: string;
  seq: number;
  tool: string;
  args: unknown;
};

/** What each run did, for the README's cost per plan. Not read by the eval. */
export type RunLine = {
  requestId: string;
  status: AgentResult["status"] | "error";
  limit: AgentResult["limit"];
  warning: string | null;
  violations: number;
  repairRounds: number;
  /** True when the model gave no stops and code planned the day(s) instead. */
  fallback: boolean;
  toolCalls: number;
  seconds: number;
  modelCalls: number;
  inputTokens: number;
  outputTokens: number;
  error?: string;
};

/** What the model was sent, so a reader can check it holds no names. */
export type PromptLine =
  | { requestId: string; kind: "request"; text: string }
  | { requestId: string; kind: "repair"; violations: Violation[] };

type Model = ModelClient & { usage?(): Usage };

/** The command line has no signed-in user; the trip comes from the requests file. */
const CLI_SESSION = { userId: "cli", groupId: null };

/** The loop's draft check: the plan format, then every validator rule. */
export function draftCheckFor(ctx: ToolContext): DraftCheck {
  return async (draft) => {
    const verdict = validatePlan(parseStops(draft), ctx);
    return {
      ok: verdict.ok,
      violations: verdict.violations.map((v) => ({
        rule: v.rule,
        detail: v.stop ? `stop ${v.stop}: ${v.detail}` : v.detail,
      })),
    };
  };
}

/** The stops of a draft, or none when the draft is not in the plan format. */
export function stopsOf(draft: unknown): PlanStop[] {
  try {
    return parseStops(draft);
  } catch {
    return [];
  }
}

export async function runRequests(options: {
  catalog: Catalog;
  requests: unknown[];
  makeModel: () => Model;
  onRun?: (run: RunLine) => void;
  /** Wait between requests (not timed in any plan), for a model's calls-per-minute limit. */
  pauseMs?: number;
}): Promise<{
  plans: PlanLine[];
  toolLog: ToolLogLine[];
  runs: RunLine[];
  prompts: PromptLine[];
}> {
  const plans: PlanLine[] = [];
  const toolLog: ToolLogLine[] = [];
  const runs: RunLine[] = [];
  const prompts: PromptLine[] = [];

  for (const [index, raw] of options.requests.entries()) {
    if (index > 0 && options.pauseMs)
      await new Promise((r) => setTimeout(r, options.pauseMs));
    const request = parseTripRequest(raw);
    const ctx: ToolContext = { request, catalog: options.catalog };
    const log: ToolLogEntry[] = [];
    const runTool = createToolRunner({
      tools: createToolHandlers(ctx),
      log: (e) => log.push(e),
    });
    const checkDraft = draftCheckFor(ctx);
    const model = options.makeModel();
    // Record each prompt and repair round as the model is first sent it.
    let sent = 0;
    const logged: ModelClient = {
      next: (messages, signal) => {
        for (const m of messages.slice(sent)) {
          if (m.role === "request")
            prompts.push({
              requestId: request.id,
              kind: "request",
              text: String(m.content),
            });
          if (m.role === "repair")
            prompts.push({
              requestId: request.id,
              kind: "repair",
              violations: m.violations,
            });
        }
        sent = messages.length;
        return model.next(messages, signal);
      },
    };
    const started = Date.now();

    let result: AgentResult | null = null;
    let error: string | undefined;
    try {
      result = await runAgent({
        model: logged,
        runTool,
        checkDraft,
        session: CLI_SESSION,
        request: requestPrompt(request),
      });
    } catch (e) {
      error = e instanceof Error ? e.message : String(e);
    }

    // After a limit the best draft may still break a rule: code trims it.
    const trimmed = trimToRules(result ? stopsOf(result.draft) : [], ctx);
    // No stops from the model at all: code plans, and the run line says so.
    const fallback = trimmed.length === 0;
    const stops = fallback ? planEmptyDays([], ctx) : trimmed;
    const verdict = validatePlan(stops, ctx);
    const seconds = (result?.elapsedMs ?? Date.now() - started) / 1000;
    plans.push({
      requestId: request.id,
      stops,
      perPersonCost: verdict.perPersonCost ?? {},
      toolCalls: log.length,
      seconds,
    });
    for (const e of log)
      toolLog.push({
        requestId: request.id,
        seq: e.seq,
        tool: e.tool,
        args: e.args,
      });

    const usage = model.usage?.() ?? {
      calls: 0,
      inputTokens: 0,
      outputTokens: 0,
    };
    const run: RunLine = {
      requestId: request.id,
      status: result ? result.status : "error",
      limit: result?.limit ?? null,
      warning: result?.warning ?? null,
      violations: verdict.violations.length,
      repairRounds: result?.repairRounds ?? 0,
      fallback,
      toolCalls: log.length,
      seconds,
      modelCalls: usage.calls,
      inputTokens: usage.inputTokens,
      outputTokens: usage.outputTokens,
      ...(error ? { error } : {}),
    };
    runs.push(run);
    options.onRun?.(run);
  }
  return { plans, toolLog, runs, prompts };
}
