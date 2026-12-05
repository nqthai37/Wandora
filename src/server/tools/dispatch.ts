import "server-only";

import type { Session, ToolCall, ToolRunner } from "../agent/loop";
import { ToolArgumentError } from "./errors";

/**
 * The one door between the model and the data. Every tool call goes through
 * here: the name must be one of the seven, the arguments must be a small JSON
 * object, identity fields are removed (the user and group come from the
 * session), and each call becomes one line in the tool log, as the model made it.
 */
export const TOOL_NAMES = Object.freeze([
  "get_profile",
  "search_places",
  "get_menu",
  "get_travel_time",
  "get_weather",
  "compute_cost",
  "validate_plan",
] as const);

export type ToolName = (typeof TOOL_NAMES)[number];

export type ToolHandler = (
  args: Record<string, unknown>,
  session: Session,
  signal: AbortSignal,
) => Promise<unknown>;

export type ToolHandlers = Record<ToolName, ToolHandler>;

export type ToolLogEntry = {
  seq: number;
  tool: string;
  /** The arguments exactly as the model sent them. */
  args: unknown;
  /** Identity fields removed before the tool ran. */
  ignoredArgs?: string[];
  ok: boolean;
  result?: unknown;
  error?: {
    code: "unknown-tool" | "bad-arguments" | "stopped" | "internal";
    pointer?: string;
    message: string;
  };
  ms: number;
};

/** What the agent loop sees when a call is refused. Safe to show the model. */
export class ToolRefusal extends Error {
  constructor(
    readonly code: NonNullable<ToolLogEntry["error"]>["code"],
    message: string,
    readonly pointer?: string,
  ) {
    super(message);
    this.name = "ToolRefusal";
  }
}

const MAX_ARGS_BYTES = 8 * 1024;
const IDENTITY_KEY = /^(user|group|member|owner|creator)_?id$/i;

const isPlainObject = (v: unknown): v is Record<string, unknown> =>
  !!v && typeof v === "object" && !Array.isArray(v);

function snapshot(value: unknown): unknown {
  try {
    return value === undefined ? undefined : structuredClone(value);
  } catch {
    return String(value);
  }
}

export function createToolRunner(options: {
  tools: ToolHandlers;
  log: (entry: ToolLogEntry) => void;
}): ToolRunner {
  let seq = 0;

  return async (call: ToolCall, session: Session, signal: AbortSignal) => {
    seq += 1;
    const started = performance.now();
    const entry: ToolLogEntry = {
      seq,
      tool: call.name,
      args: snapshot(call.args),
      ok: false,
      ms: 0,
    };
    const refuse = (
      code: NonNullable<ToolLogEntry["error"]>["code"],
      message: string,
      pointer?: string,
    ): never => {
      entry.error = { code, message, ...(pointer ? { pointer } : {}) };
      throw new ToolRefusal(code, message, pointer);
    };

    try {
      if (!session.userId)
        throw new Error("A tool call needs a signed-in session.");
      if (!(TOOL_NAMES as readonly string[]).includes(call.name))
        refuse("unknown-tool", `There is no tool named ${call.name}.`);
      if (signal.aborted) refuse("stopped", "The run has been stopped.");
      if (!isPlainObject(call.args))
        refuse("bad-arguments", "Arguments must be a JSON object.", "");
      let size = Infinity;
      try {
        size = Buffer.byteLength(JSON.stringify(call.args), "utf8");
      } catch {
        // not serialisable: refused below
      }
      if (size > MAX_ARGS_BYTES)
        refuse("bad-arguments", "Arguments are too large.", "");

      const args: Record<string, unknown> = {};
      const ignored: string[] = [];
      for (const [key, value] of Object.entries(
        call.args as Record<string, unknown>,
      )) {
        if (IDENTITY_KEY.test(key)) ignored.push(key);
        else args[key] = value;
      }
      if (ignored.length) entry.ignoredArgs = ignored;

      const handler = options.tools[call.name as ToolName];
      let result: unknown;
      try {
        result = await handler(args, session, signal);
      } catch (error) {
        if (error instanceof ToolArgumentError)
          refuse("bad-arguments", error.message, error.pointer);
        refuse("internal", "The tool failed. Try another call.");
      }
      entry.ok = true;
      entry.result = snapshot(result);
      return result;
    } finally {
      entry.ms = Math.round(performance.now() - started);
      options.log(entry);
    }
  };
}
