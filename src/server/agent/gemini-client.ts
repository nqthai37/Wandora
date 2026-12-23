import "server-only";

import {
  GoogleGenAI,
  ThinkingLevel,
  type Content,
  type GenerateContentParameters,
  type GenerateContentResponse,
  type Part,
} from "@google/genai";

import { TOOL_DECLARATIONS } from "../tools/declarations";
import type { ModelClient, ModelMessage, ModelTurn } from "./loop";
import { SYSTEM_PROMPT } from "./prompt";

/**
 * The loop's model, on Google Gemini. Server code only: the key is read here
 * and never reaches the browser. The model gets the seven tools' declarations;
 * calling them is the loop's job, through the dispatcher.
 */
export type GenerateFn = (
  params: GenerateContentParameters,
) => Promise<GenerateContentResponse>;

export type Usage = {
  calls: number;
  inputTokens: number;
  outputTokens: number;
};

export type GeminiClient = ModelClient & { modelId: string; usage(): Usage };

const asObject = (v: unknown): Record<string, unknown> =>
  v && typeof v === "object" && !Array.isArray(v)
    ? (v as Record<string, unknown>)
    : { value: v };

/** The model's own turn, replayed as Gemini sent it (thought signatures too). */
const rawTurns = new WeakMap<ModelTurn, Content>();

function modelContent(turn: ModelTurn): Content {
  const raw = rawTurns.get(turn);
  if (raw) return raw;
  return turn.kind === "tools"
    ? {
        role: "model",
        parts: turn.calls.map((c) => ({
          functionCall: { name: c.name, args: asObject(c.args) },
        })),
      }
    : { role: "model", parts: [{ text: JSON.stringify(turn.draft) }] };
}

export function toContents(messages: ModelMessage[]): Content[] {
  const contents: Content[] = [];
  let lastCalls: Part[] = [];
  let answered = 0;
  for (const m of messages) {
    if (m.role === "request") {
      const text =
        typeof m.content === "string" ? m.content : JSON.stringify(m.content);
      contents.push({ role: "user", parts: [{ text }] });
    } else if (m.role === "model") {
      const content = modelContent(m.turn);
      contents.push(content);
      lastCalls = (content.parts ?? []).filter((p) => p.functionCall);
      answered = 0;
    } else if (m.role === "tool") {
      const id = lastCalls[answered]?.functionCall?.id;
      answered += 1;
      const part: Part = {
        functionResponse: {
          ...(id ? { id } : {}),
          name: m.name,
          response: m.ok ? { result: m.content } : { error: m.content },
        },
      };
      const prev = contents.at(-1);
      if (prev?.role === "user" && prev.parts?.[0]?.functionResponse)
        prev.parts.push(part);
      else contents.push({ role: "user", parts: [part] });
    } else if (m.role === "notice") {
      // In the same turn as the tool answers it follows, when there is one.
      const prev = contents.at(-1);
      if (prev?.role === "user") (prev.parts ??= []).push({ text: m.text });
      else contents.push({ role: "user", parts: [{ text: m.text }] });
    } else {
      const lines = m.violations.map((v) => `- ${v.rule}: ${v.detail}`);
      contents.push({
        role: "user",
        parts: [
          {
            text: `The plan breaks these rules. Fix them and answer with the whole plan as JSON again.\n${lines.join("\n")}`,
          },
        ],
      });
    }
  }
  return contents;
}

function parseDraft(text: string): unknown {
  const trimmed = text
    .trim()
    .replace(/^```(?:json)?\s*/i, "")
    .replace(/\s*```$/, "");
  try {
    return JSON.parse(trimmed);
  } catch {
    return text; // not a plan: the schema check refuses it and the loop repairs
  }
}

export function createGeminiClient(options: {
  model: string;
  generate: GenerateFn;
}): GeminiClient {
  const usage: Usage = { calls: 0, inputTokens: 0, outputTokens: 0 };
  return {
    modelId: options.model,
    usage: () => ({ ...usage }),
    async next(messages, signal) {
      const response = await options.generate({
        model: options.model,
        contents: toContents(messages),
        config: {
          systemInstruction: SYSTEM_PROMPT,
          tools: [
            {
              functionDeclarations: TOOL_DECLARATIONS.map((d) => ({ ...d })),
            },
          ],
          automaticFunctionCalling: { disable: true },
          // Each turn must be quick: the whole run has 90 seconds.
          thinkingConfig: { thinkingLevel: ThinkingLevel.LOW },
          abortSignal: signal,
        },
      });
      usage.calls += 1;
      const u = response.usageMetadata;
      usage.inputTokens += u?.promptTokenCount ?? 0;
      usage.outputTokens +=
        (u?.candidatesTokenCount ?? 0) + (u?.thoughtsTokenCount ?? 0);

      const content = response.candidates?.[0]?.content;
      const parts = content?.parts ?? [];
      if (!content || parts.length === 0) {
        const reason = response.candidates?.[0]?.finishReason ?? "none";
        throw new Error(`Gemini gave no answer (finish reason: ${reason}).`);
      }
      const calls = parts.filter((p) => p.functionCall);
      const turn: ModelTurn = calls.length
        ? {
            kind: "tools",
            calls: calls.map((p) => ({
              name: p.functionCall!.name ?? "",
              args: p.functionCall!.args ?? {},
            })),
          }
        : {
            kind: "draft",
            draft: parseDraft(
              parts
                .filter((p) => p.text && !p.thought)
                .map((p) => p.text)
                .join(""),
            ),
          };
      rawTurns.set(turn, content);
      return turn;
    },
  };
}

/** The real client, from GEMINI_API_KEY and GEMINI_MODEL in the server's environment. */
export function geminiFromEnv(env = process.env): GeminiClient {
  const apiKey = env.GEMINI_API_KEY;
  const model = env.GEMINI_MODEL;
  if (!apiKey) throw new Error("GEMINI_API_KEY is not set.");
  if (!model) throw new Error("GEMINI_MODEL is not set.");
  // One retry at most: the SDK's default of 5 can spend the whole 90 seconds
  // waiting on a busy model.
  const ai = new GoogleGenAI({
    apiKey,
    httpOptions: { retryOptions: { attempts: 2 } },
  });
  return createGeminiClient({
    model,
    generate: (params) => ai.models.generateContent(params),
  });
}
