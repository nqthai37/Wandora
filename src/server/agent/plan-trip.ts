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
  type ModelClient,
  type Session,
} from "./loop";
import { requestPrompt } from "./prompt";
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

export async function planTrip(input: {
  session: Session;
  trip: GroupTrip;
  catalog: Catalog;
  model: ModelClient;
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

  const result = await runAgent({
    model: input.model,
    priorUsage: input.priorUsage,
    runTool: createToolRunner({
      tools: createToolHandlers(ctx),
      log: () => {},
    }),
    checkDraft: async (draft, session) => {
      const checked = await draftCheckFor(ctx)(draft, session);
      if (input.selection) {
        const places = stopsOf(draft).map((s) => s.place);
        if (
          places.some((id) => !input.selection!.allowed.includes(id)) ||
          input.selection.pinned.some((id) => !places.includes(id))
        )
          return {
            ok: false,
            violations: [
              ...checked.violations,
              {
                rule: "candidates",
                detail:
                  "Only use confirmed places and include every pinned place.",
              },
            ],
          };
      }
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
