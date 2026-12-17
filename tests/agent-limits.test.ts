import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

// Permit server-only modules in the Node test runner, never in browser code.
vi.mock("server-only", () => ({}));

import {
  AGENT_LIMITS,
  runAgent,
  type DraftCheck,
  type ModelMessage,
  type ModelClient,
  type ModelTurn,
  type Session,
  type ToolRunner,
} from "@/server/agent/loop";

// A fake model: no network, no key. Each test scripts the turns it returns.
function scripted(turns: (ModelTurn | (() => ModelTurn))[]): ModelClient & {
  calls: number;
} {
  const model = {
    calls: 0,
    async next(): Promise<ModelTurn> {
      const turn = turns[Math.min(model.calls, turns.length - 1)];
      model.calls += 1;
      return typeof turn === "function" ? turn() : turn;
    },
  };
  return model;
}

const session: Session = { userId: "session-user", groupId: "session-group" };
const toolTurn = (n = 1): ModelTurn => ({
  kind: "tools",
  calls: Array.from({ length: n }, () => ({
    name: "search_places",
    args: { type: "cafe" },
  })),
});
const draftTurn = (id: string): ModelTurn => ({
  kind: "draft",
  draft: { id },
});
const passAll: DraftCheck = async () => ({ ok: true, violations: [] });
const okTool: ToolRunner = async () => ({ places: [] });

function input(
  model: ModelClient,
  overrides: Partial<Parameters<typeof runAgent>[0]> = {},
) {
  return {
    model,
    runTool: okTool,
    checkDraft: passAll,
    session,
    request: { interests: ["coffee"] },
    ...overrides,
  };
}

describe("agent limits are fixed in code", () => {
  it("uses the limits of the brief: 2 repair rounds, 12 tool calls, 90 seconds", () => {
    expect(AGENT_LIMITS).toEqual({
      maxRepairRounds: 2,
      maxToolCalls: 12,
      timeoutMs: 90_000,
    });
    expect(Object.isFrozen(AGENT_LIMITS)).toBe(true);
  });

  it("returns the draft when it passes within the limits", async () => {
    const model = scripted([toolTurn(3), draftTurn("good")]);
    const result = await runAgent(input(model));

    expect(result.status).toBe("done");
    expect(result.limit).toBeNull();
    expect(result.warning).toBeNull();
    expect(result.draft).toEqual({ id: "good" });
    expect(result.toolCalls).toBe(3);
    expect(result.shared).toBe(false);
  });
});

describe("tool-call limit", () => {
  it("runs at most 12 tool calls, then stops with a warning", async () => {
    const runTool = vi.fn(okTool);
    const model = scripted([toolTurn(1)]); // asks for a tool forever
    const result = await runAgent(input(model, { runTool }));

    expect(runTool).toHaveBeenCalledTimes(12);
    expect(result.toolCalls).toBe(12);
    expect(result.status).toBe("limit");
    expect(result.limit).toBe("tool-calls");
    expect(result.warning).toMatch(/12 tool calls/);
    expect(result.shared).toBe(false);
  });

  // CI run on c6bcf31: on own request o11 the model spent all 12 calls
  // searching and never handed in a draft, so the plan was empty.
  it("tells the model once, with 2 calls left, to hand in its draft now", async () => {
    const seen: ModelMessage[][] = [];
    const model: ModelClient = {
      async next(messages) {
        seen.push(messages);
        return toolTurn(1);
      },
    };
    await runAgent(input(model));

    const notices = (ms: ModelMessage[]) =>
      ms.filter((m) => m.role === "notice");
    // Calls 1-10 are done when the model is next asked: 2 are left.
    expect(notices(seen[9])).toEqual([]);
    expect(notices(seen[10])).toEqual([
      {
        role: "notice",
        text: expect.stringMatching(/2 tool calls left[^]*draft[^]*now/i),
      },
    ]);
    // Said once, not on every turn after.
    expect(notices(seen.at(-1)!)).toHaveLength(1);
  });

  it("warns at once when a run starts with few calls left", async () => {
    const seen: ModelMessage[][] = [];
    const model: ModelClient = {
      async next(messages) {
        seen.push(messages);
        return toolTurn(1);
      },
    };
    await runAgent(
      input(model, { priorUsage: { elapsedMs: 0, toolCalls: 11 } }),
    );
    expect(seen[0].filter((m) => m.role === "notice")).toHaveLength(1);
  });

  it("does not run the 13th call even when one turn asks for 20", async () => {
    const runTool = vi.fn(okTool);
    const model = scripted([toolTurn(20), draftTurn("late")]);
    const result = await runAgent(input(model, { runTool }));

    expect(runTool).toHaveBeenCalledTimes(12);
    expect(result.limit).toBe("tool-calls");
  });

  it("counts a refused call (unknown tool or bad arguments) toward the limit", async () => {
    const runTool = vi.fn(async () => {
      throw new Error("bad arguments");
    });
    const model = scripted([toolTurn(1)]);
    const result = await runAgent(input(model, { runTool }));

    expect(runTool).toHaveBeenCalledTimes(12);
    expect(result.limit).toBe("tool-calls");
  });

  it("returns the best draft seen before the limit", async () => {
    const checkDraft: DraftCheck = async () => ({
      ok: false,
      violations: [{ rule: "closed", detail: "closed at 08:00" }],
    });
    const model = scripted([draftTurn("first"), toolTurn(1)]);
    const result = await runAgent(input(model, { checkDraft }));

    expect(result.limit).toBe("tool-calls");
    expect(result.draft).toEqual({ id: "first" });
    expect(result.violations).toHaveLength(1);
  });
});

describe("repair-round limit", () => {
  it("allows the first draft plus 2 repairs, then stops with the best draft", async () => {
    const violationsByDraft: Record<string, number> = { a: 3, b: 1, c: 2 };
    const checkDraft = vi.fn<DraftCheck>(async (draft) => {
      const count = violationsByDraft[(draft as { id: string }).id];
      return {
        ok: false,
        violations: Array.from({ length: count }, () => ({
          rule: "personal-cap",
          detail: "over the lowest cap",
        })),
      };
    });
    const model = scripted([
      draftTurn("a"),
      draftTurn("b"),
      draftTurn("c"),
      draftTurn("never-asked"),
    ]);
    const result = await runAgent(input(model, { checkDraft }));

    expect(model.calls).toBe(3);
    expect(checkDraft).toHaveBeenCalledTimes(3);
    expect(result.repairRounds).toBe(2);
    expect(result.status).toBe("limit");
    expect(result.limit).toBe("repair-rounds");
    expect(result.draft).toEqual({ id: "b" }); // fewest violations
    expect(result.violations).toHaveLength(1);
    expect(result.warning).toMatch(/2 repair rounds/);
    expect(result.shared).toBe(false);
  });

  it("finishes when a repair passes", async () => {
    let round = 0;
    const checkDraft: DraftCheck = async () =>
      round++ === 0
        ? { ok: false, violations: [{ rule: "travel-time", detail: "gap" }] }
        : { ok: true, violations: [] };
    const model = scripted([draftTurn("bad"), draftTurn("fixed")]);
    const result = await runAgent(input(model, { checkDraft }));

    expect(result.status).toBe("done");
    expect(result.repairRounds).toBe(1);
    expect(result.draft).toEqual({ id: "fixed" });
  });

  it("treats a draft that throws in the check as a failed draft, not a crash", async () => {
    const checkDraft: DraftCheck = async () => {
      throw new Error("schema");
    };
    const model = scripted([draftTurn("x")]);
    const result = await runAgent(input(model, { checkDraft }));

    expect(result.limit).toBe("repair-rounds");
    expect(result.shared).toBe(false);
  });
});

describe("time limit", () => {
  beforeEach(() => vi.useFakeTimers());
  afterEach(() => vi.useRealTimers());

  it("stops a model that never answers at 90 seconds", async () => {
    let signalSeen: AbortSignal | undefined;
    const model: ModelClient = {
      next: (_messages, signal) => {
        signalSeen = signal;
        return new Promise(() => {}); // hangs
      },
    };
    const pending = runAgent(input(model));
    await vi.advanceTimersByTimeAsync(89_999);
    let settled = false;
    void pending.then(() => (settled = true));
    await vi.advanceTimersByTimeAsync(0);
    expect(settled).toBe(false);

    await vi.advanceTimersByTimeAsync(1);
    const result = await pending;

    expect(result.status).toBe("limit");
    expect(result.limit).toBe("time");
    expect(result.warning).toMatch(/90 seconds/);
    expect(signalSeen?.aborted).toBe(true);
    expect(result.shared).toBe(false);
  });

  it("returns the best draft when the model rejects on abort during repair", async () => {
    const model: ModelClient = {
      next: (messages, signal) => {
        if (messages.at(-1)?.role === "request")
          return Promise.resolve(draftTurn("first"));
        return new Promise((_, reject) => {
          signal.addEventListener("abort", () => reject(signal.reason));
        });
      },
    };
    const checkDraft: DraftCheck = async () => ({
      ok: false,
      violations: [{ rule: "closed", detail: "closed at 08:00" }],
    });
    const pending = runAgent(input(model, { checkDraft }));
    const assertion = expect(pending).resolves.toMatchObject({
      status: "limit",
      limit: "time",
      draft: { id: "first" },
      warning: expect.stringMatching(/90 seconds/),
      shared: false,
    });
    await Promise.all([assertion, vi.advanceTimersByTimeAsync(90_000)]);
  });

  it("stops a slow tool and keeps the best draft so far", async () => {
    const checkDraft: DraftCheck = async () => ({
      ok: false,
      violations: [{ rule: "rain", detail: "outdoor at 15:00" }],
    });
    const runTool: ToolRunner = () => new Promise(() => {});
    const model = scripted([draftTurn("early"), toolTurn(1)]);
    const pending = runAgent(input(model, { checkDraft, runTool }));
    await vi.advanceTimersByTimeAsync(90_000);
    const result = await pending;

    expect(result.limit).toBe("time");
    expect(result.draft).toEqual({ id: "early" });
  });
});

describe("a refused tool call", () => {
  it("tells the model why, and which field, so it can repair the call", async () => {
    let seen: ModelMessage[] = [];
    const model: ModelClient = {
      next: async (messages) => {
        seen = messages;
        return messages.length === 1 ? toolTurn(1) : draftTurn("ok");
      },
    };
    const runTool: ToolRunner = async () => {
      throw Object.assign(new Error('"type" must be one of cafe, museum.'), {
        pointer: "/type",
      });
    };
    await runAgent(input(model, { runTool }));

    expect(seen.find((m) => m.role === "tool")).toEqual({
      role: "tool",
      name: "search_places",
      ok: false,
      content: {
        error: '"type" must be one of cafe, museum.',
        pointer: "/type",
      },
    });
  });
});

describe("session, not the model, names the user and group", () => {
  it("passes the session to every tool, whatever the model's arguments say", async () => {
    const seen: Session[] = [];
    const runTool: ToolRunner = async (_call, s) => {
      seen.push(s);
      return {};
    };
    const model = scripted([
      {
        kind: "tools",
        calls: [
          {
            name: "get_profile",
            args: { userId: "someone-else", groupId: "other-group" },
          },
        ],
      },
      draftTurn("ok"),
    ]);
    await runAgent(input(model, { runTool }));

    expect(seen).toEqual([session]);
  });
});

it("deducts time and tool calls spent on the candidate screen", async () => {
  const model = scripted([toolTurn(10)]);
  const runTool = vi.fn(okTool);
  const result = await runAgent(
    input(model, { runTool, priorUsage: { toolCalls: 3, elapsedMs: 1000 } }),
  );
  expect(result.limit).toBe("tool-calls");
  expect(runTool).toHaveBeenCalledTimes(9);
  const expired = scripted([draftTurn("late")]);
  expect(
    (
      await runAgent(
        input(expired, { priorUsage: { toolCalls: 3, elapsedMs: 90000 } }),
      )
    ).limit,
  ).toBe("time");
  expect(expired.calls).toBe(0);
});
