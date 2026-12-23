import "server-only";

import type { Catalog } from "../data/catalog";
import { parseTripRequest, type ToolContext } from "../tools/context";
import { createToolRunner } from "../tools/dispatch";
import { createToolHandlers } from "../tools/handlers";
import type { PlanStop } from "../tools/stops";
import { validatePlan, type Rule } from "../tools/validate-plan";
import {
  runAgent,
  type AgentResult,
  type DraftCheck,
  type ModelClient,
  type Session,
} from "./loop";
import type { Usage } from "./gemini-client";
import { requestPrompt } from "./prompt";
import { loggedModelCall, ruleNames, type RunLog } from "../run-log";
import { draftCheckFor, stopsOf } from "./run-requests";

/**
 * The agent for the planner screen: one run for the signed-in user's trip.
 * It returns a draft and never saves or shares it; only the user's Save does.
 * Members reach the model as m1, m2, ... (me for one person): no user id,
 * group id or name. Their stops and costs come back keyed by user id.
 */
export type GroupTrip = {
  /** null when one person plans alone. */
  groupId: string | null;
  /** The group total, or one person's amount. */
  budgetVnd: number;
  members: { userId: string; capVnd: number | null; interests: string[] }[];
  dates: string[];
  from: string;
  to: string;
  startingPoint: string;
  /** The day the forecast is read on; today in Ho Chi Minh City by default. */
  asOf?: string;
};

export type TripDraft = {
  status: AgentResult["status"];
  limit: AgentResult["limit"];
  /** Shown in red. Null only when the draft breaks no rule. */
  warning: string | null;
  draft: { stops: PlanStop[] } | null;
  violations: {
    rule: Rule;
    stop: number | null;
    member?: string;
    detail: string;
  }[];
  /** Worked out by code from the checked prices, by user id. */
  perPersonCost: Record<string, number> | null;
  toolCalls: number;
  repairRounds: number;
  seconds: number;
  shared: false;
};

const todayInHcmc = () =>
  new Date(Date.now() + 7 * 3_600_000).toISOString().slice(0, 10);

export type Model = ModelClient & { modelId?: string; usage?(): Usage };

/** The model, with each call and each repair round as a step in the log. */
function loggedModel(model: Model, log: RunLog | undefined): ModelClient {
  let sent = 0;
  let round = 0;
  return {
    next(messages, signal) {
      for (const m of messages.slice(sent))
        if (m.role === "repair")
          log?.add("repair.round", {
            level: "warn",
            round: ++round,
            violations: ruleNames(m.violations),
          });
      sent = messages.length;
      const before = model.usage?.();
      return loggedModelCall(
        log,
        () => model.next(messages, signal),
        () => {
          const after = model.usage?.();
          return {
            model: model.modelId ?? "unknown",
            inputTokens: (after?.inputTokens ?? 0) - (before?.inputTokens ?? 0),
            outputTokens:
              (after?.outputTokens ?? 0) - (before?.outputTokens ?? 0),
          };
        },
      );
    },
  };
}

export async function planTrip(input: {
  session: Session;
  trip: GroupTrip;
  catalog: Catalog;
  model: Model;
  log?: RunLog;
  priorUsage?: { elapsedMs: number; toolCalls: number };
  selection?: { allowed: string[]; pinned: string[]; frame?: string };
}): Promise<TripDraft> {
  const { session, trip } = input;
  if (!session.userId) throw new Error("Planning needs a signed-in user.");
  if (trip.groupId !== session.groupId)
    throw new Error("The trip's group is not the signed-in user's group.");
  if (!trip.members.some((m) => m.userId === session.userId))
    throw new Error("The signed-in user is not a member of this trip.");
  if (trip.groupId === null && trip.members.length !== 1)
    throw new Error("A trip without a group has one member.");

  // Neutral ids for the model, and the way back to user ids.
  const solo = trip.groupId === null;
  const alias = new Map<string, string>(); // user id -> m1
  const userOf = new Map<string, string>(); // m1 -> user id
  trip.members.forEach((m, i) => {
    const id = solo ? "me" : `m${i + 1}`;
    alias.set(m.userId, id);
    userOf.set(id, m.userId);
  });
  const back = (id: string) => userOf.get(id) ?? id;

  const request = parseTripRequest({
    id: "trip",
    asOf: trip.asOf ?? todayInHcmc(),
    dates: trip.dates,
    hours: { from: trip.from, to: trip.to },
    startingPoint: trip.startingPoint,
    budget: solo
      ? { kind: "individual", amount: trip.budgetVnd }
      : {
          kind: "group",
          total: trip.budgetVnd,
          members: trip.members.map((m) => ({
            id: alias.get(m.userId),
            cap: m.capVnd,
          })),
        },
    interests: Object.fromEntries(
      trip.members.map((m) => [alias.get(m.userId), m.interests]),
    ),
  });
  const ctx: ToolContext = { request, catalog: input.catalog };

  const { log } = input;
  const checkDraft: DraftCheck = async (draft, session) => {
    const checked = await draftCheckFor(ctx)(draft, session);
    if (!input.selection) return checked;
    const places = stopsOf(draft).map((s) => s.place);
    if (
      places.every((id) => input.selection!.allowed.includes(id)) &&
      input.selection.pinned.every((id) => places.includes(id))
    )
      return checked;
    return {
      ok: false,
      violations: [
        ...checked.violations,
        {
          rule: "candidates",
          detail: "Only use confirmed places and include every pinned place.",
        },
      ],
    };
  };

  const result = await runAgent({
    model: loggedModel(input.model, log),
    priorUsage: input.priorUsage,
    runTool: createToolRunner({
      tools: createToolHandlers(ctx),
      log: (e) =>
        log?.add("tool.call", {
          level: e.ok ? "info" : "warn",
          seq: (input.priorUsage?.toolCalls ?? 0) + e.seq,
          tool: e.tool,
          ok: e.ok,
          structureOk:
            e.error?.code !== "bad-arguments" &&
            e.error?.code !== "unknown-tool",
          ms: e.ms,
          args: JSON.stringify(e.args)?.slice(0, 1000),
          ...(e.error ? { error: e.error.message } : {}),
        }),
    }),
    checkDraft: async (draft, session) => {
      const started = performance.now();
      let checked;
      try {
        checked = await checkDraft(draft, session);
      } catch (error) {
        log?.add("validator.check", {
          level: "warn",
          ok: false,
          ms: Math.round(performance.now() - started),
          violations: ["schema"],
        });
        throw error;
      }
      log?.add("validator.check", {
        level: checked.ok ? "info" : "warn",
        ok: checked.ok,
        ms: Math.round(performance.now() - started),
        violations: ruleNames(checked.violations),
      });
      return checked;
    },
    session,
    request:
      requestPrompt(request) +
      (input.selection
        ? "\nUse only these allowed place IDs and include all pins: " +
          JSON.stringify(input.selection)
        : ""),
  });

  log?.add("agent.finished", {
    level: result.limit ? "warn" : "info",
    status: result.status,
    limit: result.limit,
    toolCalls: result.toolCalls,
    repairRounds: result.repairRounds,
    totalMs: result.elapsedMs,
  });

  const stops = result.draft === null ? [] : stopsOf(result.draft);
  const verdict = validatePlan(stops, ctx);
  const names = /\b(?:m\d+|me)\b/g;
  return {
    status: result.status,
    limit: result.limit,
    warning: result.warning,
    draft:
      result.draft === null
        ? null
        : {
            stops: stops.map((s) => ({
              ...s,
              items: s.items.map((line) =>
                line.for ? { ...line, for: line.for.map(back) } : line,
              ),
            })),
          },
    violations: verdict.violations.map((v) => ({
      rule: v.rule,
      stop: v.stop,
      ...(v.member ? { member: back(v.member) } : {}),
      detail: v.detail.replace(names, (id) => back(id)),
    })),
    perPersonCost: verdict.perPersonCost
      ? Object.fromEntries(
          Object.entries(verdict.perPersonCost).map(([id, vnd]) => [
            back(id),
            vnd,
          ]),
        )
      : null,
    toolCalls: result.toolCalls,
    repairRounds: result.repairRounds,
    seconds: result.elapsedMs / 1000,
    shared: false,
  };
}
