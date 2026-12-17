import "server-only";

/**
 * The agent loop and its three limits (brief, section 3). The limits are
 * constants, not options: no caller, request or model output can raise them.
 * The loop never saves or shares anything; only the user's Save does that.
 */
export const AGENT_LIMITS = Object.freeze({
  maxRepairRounds: 2,
  maxToolCalls: 12,
  timeoutMs: 90_000,
});

/** Who is asking. Taken from the signed session, never from the model. */
export type Session = { userId: string; groupId: string | null };

export type ToolCall = { name: string; args: unknown };

export type ModelTurn =
  { kind: "tools"; calls: ToolCall[] } | { kind: "draft"; draft: unknown };

export type ModelMessage =
  | { role: "request"; content: unknown }
  | { role: "model"; turn: ModelTurn }
  | { role: "tool"; name: string; ok: boolean; content: unknown }
  | { role: "repair"; violations: Violation[] }
  /** From the loop, not a tool: e.g. that few tool calls are left. */
  | { role: "notice"; text: string };

export interface ModelClient {
  next(messages: ModelMessage[], signal: AbortSignal): Promise<ModelTurn>;
}

/** Runs one tool with the session's user and group. Throws to refuse a call. */
export type ToolRunner = (
  call: ToolCall,
  session: Session,
  signal: AbortSignal,
) => Promise<unknown>;

export type Violation = { rule: string; detail: string };

/** Schema check, then the validator. Runs in code, not as a model tool call. */
export type DraftCheck = (
  draft: unknown,
  session: Session,
) => Promise<{ ok: boolean; violations: Violation[] }>;

export type LimitName = "tool-calls" | "repair-rounds" | "time";

export type AgentResult = {
  status: "done" | "limit";
  limit: LimitName | null;
  /** Shown in red by the screen. Null only when the draft passed. */
  warning: string | null;
  draft: unknown | null;
  violations: Violation[];
  toolCalls: number;
  repairRounds: number;
  elapsedMs: number;
  /** Always false: the agent never shares. Save is a separate request. */
  shared: false;
};

const warnings: Record<LimitName, string> = {
  "tool-calls": `The agent stopped after ${AGENT_LIMITS.maxToolCalls} tool calls.`,
  "repair-rounds": `The agent stopped after ${AGENT_LIMITS.maxRepairRounds} repair rounds and the plan still breaks a rule.`,
  time: `The agent stopped after ${AGENT_LIMITS.timeoutMs / 1000} seconds.`,
};
const notShared =
  " This is the best draft so far. It has not been shared: review it, fix it, and press Save.";

class TimeUp extends Error {}

export async function runAgent(input: {
  model: ModelClient;
  runTool: ToolRunner;
  checkDraft: DraftCheck;
  session: Session;
  request: unknown;
  priorUsage?: { elapsedMs: number; toolCalls: number };
}): Promise<AgentResult> {
  const { model, runTool, checkDraft, session } = input;
  const started = Date.now() - Math.max(0, input.priorUsage?.elapsedMs ?? 0);
  const controller = new AbortController();
  let rejectOnTimeout: (error: TimeUp) => void = () => {};
  const timeUp = new Promise<never>((_, reject) => {
    rejectOnTimeout = reject;
  });
  timeUp.catch(() => {}); // handled by each race below
  const timer = setTimeout(
    () => {
      // Settle the deadline before abort listeners can reject the pending work.
      rejectOnTimeout(new TimeUp());
      controller.abort();
    },
    Math.max(0, AGENT_LIMITS.timeoutMs - (Date.now() - started)),
  );
  const race = <T>(work: Promise<T>) => Promise.race([work, timeUp]);

  const messages: ModelMessage[] = [
    { role: "request", content: input.request },
  ];
  let toolCalls = Math.max(0, input.priorUsage?.toolCalls ?? 0);
  let drafts = 0;
  let best: { draft: unknown; violations: Violation[] } | null = null;
  let warned = false;

  const finish = (
    limit: LimitName | null,
    passed?: { draft: unknown },
  ): AgentResult => {
    clearTimeout(timer);
    return {
      status: limit ? "limit" : "done",
      limit,
      warning: limit ? warnings[limit] + notShared : null,
      draft: passed ? passed.draft : (best?.draft ?? null),
      violations: passed ? [] : (best?.violations ?? []),
      toolCalls,
      repairRounds: Math.max(0, drafts - 1),
      elapsedMs: Date.now() - started,
      shared: false,
    };
  };

  try {
    for (;;) {
      if (Date.now() - started >= AGENT_LIMITS.timeoutMs) return finish("time");
      // A model that only searches reaches call 12 with no draft at all
      // (own request o11). Say so once, while it can still answer.
      const left = AGENT_LIMITS.maxToolCalls - toolCalls;
      if (!warned && left <= 2) {
        warned = true;
        messages.push({
          role: "notice",
          text:
            `You have ${left} tool call${left === 1 ? "" : "s"} left of ${AGENT_LIMITS.maxToolCalls}. ` +
            "Hand in your draft now: answer with the whole plan as JSON, with the places you already know. " +
            "Code works out the money and checks the plan.",
        });
      }
      const turn = await race(model.next([...messages], controller.signal));
      messages.push({ role: "model", turn });

      if (turn.kind === "tools") {
        for (const call of turn.calls) {
          if (toolCalls >= AGENT_LIMITS.maxToolCalls)
            return finish("tool-calls");
          toolCalls += 1;
          try {
            const content = await race(
              runTool(call, session, controller.signal),
            );
            messages.push({ role: "tool", name: call.name, ok: true, content });
          } catch (error) {
            if (error instanceof TimeUp) throw error;
            messages.push({
              role: "tool",
              name: call.name,
              ok: false,
              // A refusal that names a field (the dispatcher's, safe to show)
              // tells the model what to fix; anything else stays generic.
              content:
                error instanceof Error &&
                typeof (error as { pointer?: unknown }).pointer === "string"
                  ? {
                      error: error.message,
                      pointer: (error as unknown as { pointer: string })
                        .pointer,
                    }
                  : "The backend refused this call.",
            });
          }
        }
        // After call 12 the model may still hand in a draft; a 13th call stops it.
        continue;
      }

      drafts += 1;
      let checked: { ok: boolean; violations: Violation[] };
      try {
        checked = await race(checkDraft(turn.draft, session));
      } catch (error) {
        if (error instanceof TimeUp) throw error;
        checked = {
          ok: false,
          violations: [
            { rule: "schema", detail: "The draft is not a valid plan." },
          ],
        };
      }
      if (checked.ok) return finish(null, { draft: turn.draft });
      if (!best || checked.violations.length < best.violations.length) {
        best = { draft: turn.draft, violations: checked.violations };
      }
      if (drafts > AGENT_LIMITS.maxRepairRounds) return finish("repair-rounds");
      messages.push({ role: "repair", violations: checked.violations });
    }
  } catch (error) {
    if (error instanceof TimeUp) return finish("time");
    clearTimeout(timer);
    throw error;
  }
}
