import { describe, expect, it, vi } from "vitest";

// Permit server-only modules in the Node test runner, never in browser code.
vi.mock("server-only", () => ({}));

import {
  runAgent,
  type ModelClient,
  type ModelTurn,
  type Session,
} from "@/server/agent/loop";
import {
  createToolRunner,
  TOOL_NAMES,
  ToolRefusal,
  type ToolHandlers,
  type ToolLogEntry,
} from "@/server/tools/dispatch";
import { ToolArgumentError } from "@/server/tools/errors";

const session: Session = { userId: "session-user", groupId: "session-group" };
const signal = () => new AbortController().signal;

function handlers(overrides: Partial<ToolHandlers> = {}): ToolHandlers {
  const ok = async () => ({ ok: true });
  return {
    get_profile: ok,
    search_places: ok,
    get_menu: ok,
    get_travel_time: ok,
    get_weather: ok,
    compute_cost: ok,
    validate_plan: ok,
    ...overrides,
  };
}

function setup(overrides: Partial<ToolHandlers> = {}) {
  const log: ToolLogEntry[] = [];
  const run = createToolRunner({
    tools: handlers(overrides),
    log: (entry) => log.push(entry),
  });
  return { log, run };
}

describe("the seven tools", () => {
  it("are exactly the seven tools of the brief", () => {
    expect([...TOOL_NAMES].sort()).toEqual(
      [
        "compute_cost",
        "get_menu",
        "get_profile",
        "get_travel_time",
        "get_weather",
        "search_places",
        "validate_plan",
      ].sort(),
    );
  });

  it("runs the named tool with the session and returns its result", async () => {
    const searchPlaces = vi.fn(async () => ({ places: ["p1"] }));
    const { run, log } = setup({ search_places: searchPlaces });

    const result = await run(
      { name: "search_places", args: { type: "cafe" } },
      session,
      signal(),
    );

    expect(result).toEqual({ places: ["p1"] });
    expect(searchPlaces).toHaveBeenCalledWith(
      { type: "cafe" },
      session,
      expect.any(AbortSignal),
    );
    expect(log).toHaveLength(1);
    expect(log[0]).toMatchObject({
      seq: 1,
      tool: "search_places",
      args: { type: "cafe" },
      ok: true,
      result: { places: ["p1"] },
    });
    expect(log[0].ms).toBeGreaterThanOrEqual(0);
  });
});

describe("the user and the group come from the session only", () => {
  it("removes identity fields from the model's arguments before the tool sees them", async () => {
    const getProfile = vi.fn(async () => ({}));
    const { run, log } = setup({ get_profile: getProfile });
    const args = {
      userId: "someone-else",
      groupId: "other-group",
      UserID: "x",
      group_id: "y",
      interests: true,
    };

    await run({ name: "get_profile", args }, session, signal());

    expect(getProfile).toHaveBeenCalledWith(
      { interests: true },
      session,
      expect.any(AbortSignal),
    );
    // The log keeps the call as the model made it.
    expect(log[0].args).toEqual(args);
    expect(log[0].ignoredArgs).toEqual([
      "userId",
      "groupId",
      "UserID",
      "group_id",
    ]);
  });

  it("refuses to run without a signed-in user", async () => {
    const getProfile = vi.fn(async () => ({}));
    const { run } = setup({ get_profile: getProfile });

    await expect(
      run(
        { name: "get_profile", args: {} },
        { userId: "", groupId: null },
        signal(),
      ),
    ).rejects.toThrow();
    expect(getProfile).not.toHaveBeenCalled();
  });
});

describe("refused calls", () => {
  it("refuses an unknown tool without running anything, and logs it", async () => {
    const { run, log } = setup();

    await expect(
      run({ name: "read_database", args: {} }, session, signal()),
    ).rejects.toBeInstanceOf(ToolRefusal);
    expect(log[0]).toMatchObject({
      tool: "read_database",
      ok: false,
      error: { code: "unknown-tool" },
    });
  });

  it("refuses arguments that are not a JSON object", async () => {
    const searchPlaces = vi.fn(async () => ({}));
    const { run } = setup({ search_places: searchPlaces });

    for (const args of [null, [], "cafe", 3, undefined]) {
      await expect(
        run({ name: "search_places", args }, session, signal()),
      ).rejects.toBeInstanceOf(ToolRefusal);
    }
    expect(searchPlaces).not.toHaveBeenCalled();
  });

  it("refuses arguments larger than 8 KB", async () => {
    const searchPlaces = vi.fn(async () => ({}));
    const { run } = setup({ search_places: searchPlaces });

    await expect(
      run(
        { name: "search_places", args: { q: "x".repeat(9000) } },
        session,
        signal(),
      ),
    ).rejects.toBeInstanceOf(ToolRefusal);
    expect(searchPlaces).not.toHaveBeenCalled();
  });

  it("passes on a tool's argument error with the field it names", async () => {
    const { run, log } = setup({
      compute_cost: async () => {
        throw new ToolArgumentError("/stops/0/quantity", "quantity 1 to 20");
      },
    });

    const error = await run(
      { name: "compute_cost", args: { stops: [] } },
      session,
      signal(),
    ).catch((e: unknown) => e);

    expect(error).toBeInstanceOf(ToolRefusal);
    expect((error as ToolRefusal).pointer).toBe("/stops/0/quantity");
    expect(log[0]).toMatchObject({
      ok: false,
      error: {
        code: "bad-arguments",
        pointer: "/stops/0/quantity",
        message: "quantity 1 to 20",
      },
    });
  });

  it("hides an internal error's message from the model and the log", async () => {
    const { run, log } = setup({
      get_menu: async () => {
        throw new Error("SQLITE_CANTOPEN at C:\\secret\\path");
      },
    });

    const error = await run(
      { name: "get_menu", args: { placeId: "p1" } },
      session,
      signal(),
    ).catch((e: unknown) => e);

    expect(error).toBeInstanceOf(ToolRefusal);
    expect(String((error as Error).message)).not.toMatch(/SQLITE|secret/);
    expect(JSON.stringify(log)).not.toMatch(/SQLITE|secret/);
    expect(log[0].error?.code).toBe("internal");
  });

  it("does not start a tool after the run was stopped", async () => {
    const getMenu = vi.fn(async () => ({}));
    const { run } = setup({ get_menu: getMenu });
    const controller = new AbortController();
    controller.abort();

    await expect(
      run({ name: "get_menu", args: {} }, session, controller.signal),
    ).rejects.toBeInstanceOf(ToolRefusal);
    expect(getMenu).not.toHaveBeenCalled();
  });
});

describe("the tool log matches the run", () => {
  it("numbers every call, refused or not", async () => {
    const { run, log } = setup();

    await run({ name: "get_menu", args: {} }, session, signal());
    await run({ name: "nope", args: {} }, session, signal()).catch(() => {});
    await run({ name: "get_weather", args: {} }, session, signal());

    expect(log.map((e) => e.seq)).toEqual([1, 2, 3]);
  });

  it("has one line per tool call the agent counted, and none for the refused 13th", async () => {
    const { run, log } = setup();
    const turn: ModelTurn = {
      kind: "tools",
      calls: [{ name: "search_places", args: { type: "cafe" } }],
    };
    const model: ModelClient = { next: async () => turn };

    const result = await runAgent({
      model,
      runTool: run,
      checkDraft: async () => ({ ok: true, violations: [] }),
      session,
      request: {},
    });

    expect(result.toolCalls).toBe(12);
    expect(log).toHaveLength(result.toolCalls);
  });
});
