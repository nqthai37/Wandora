import { describe, expect, it, vi } from "vitest";

// Permit server-only modules in the Node test runner, never in browser code.
vi.mock("server-only", () => ({}));

import type { ModelMessage } from "@/server/agent/loop";
import {
  createGeminiClient,
  type GenerateFn,
} from "@/server/agent/gemini-client";
import { requestPrompt, SYSTEM_PROMPT } from "@/server/agent/prompt";
import { parseTripRequest } from "@/server/tools/context";

// No network: the Gemini call is a fake that records what it was sent.
const request = parseTripRequest({
  id: "g1",
  asOf: "2026-12-14",
  dates: ["2026-12-14"],
  hours: { from: "08:00", to: "18:00" },
  startingPoint: "p014",
  budget: {
    kind: "group",
    total: 900000,
    members: [
      { id: "m1", cap: 200000, name: "Linh Tran", email: "linh@example.com" },
      { id: "m2" },
    ],
  },
  interests: { m1: ["art", "cafe"], m2: ["history"] },
});

type Sent = Parameters<GenerateFn>[0];
const fake = (...replies: object[]) => {
  const sent: Sent[] = [];
  const generate: GenerateFn = async (params) => {
    sent.push(
      structuredClone({
        ...params,
        config: { ...params.config, abortSignal: undefined },
      }),
    );
    sent[sent.length - 1].config!.abortSignal = params.config?.abortSignal;
    return replies[sent.length - 1] as Awaited<ReturnType<GenerateFn>>;
  };
  return { sent, generate };
};
const callReply = (calls: { name: string; args: object; id?: string }[]) => ({
  candidates: [
    {
      content: {
        role: "model",
        parts: calls.map((c, i) => ({
          functionCall: c,
          ...(i === 0 ? { thoughtSignature: "sig-1" } : {}),
        })),
      },
    },
  ],
  usageMetadata: {
    promptTokenCount: 1000,
    candidatesTokenCount: 50,
    thoughtsTokenCount: 20,
  },
});
const textReply = (text: string) => ({
  candidates: [{ content: { role: "model", parts: [{ text }] } }],
  usageMetadata: { promptTokenCount: 2000, candidatesTokenCount: 300 },
});
const signal = new AbortController().signal;
const start: ModelMessage[] = [
  { role: "request", content: requestPrompt(request) },
];

describe("the prompt holds places and interests, never names or emails", () => {
  it("sends member ids, interests, caps, dates and the starting point only", () => {
    const text = requestPrompt(request);
    expect(text).not.toMatch(/Linh|Tran|@|example\.com/);
    expect(text).toMatch(/m1/);
    expect(text).toMatch(/art/);
    expect(text).toMatch(/p014/);
    expect(text).toMatch(/2026-12-14/);
  });

  it("copies only the fields it needs, even if a name gets into the request", () => {
    expect(JSON.stringify(request)).not.toMatch(/Linh|example\.com/); // dropped when parsed
    const leaky = {
      ...request,
      ownerName: "Linh Tran",
      members: [{ id: "m1", cap: 200000, email: "linh@example.com" }],
    } as unknown as typeof request;
    expect(requestPrompt(leaky)).not.toMatch(/Linh|example\.com/);
  });

  it("tells the model to leave money to compute_cost and to check with validate_plan", () => {
    expect(SYSTEM_PROMPT).toMatch(/compute_cost/);
    expect(SYSTEM_PROMPT).toMatch(/validate_plan/);
    expect(SYSTEM_PROMPT).toMatch(/12/);
  });
});

describe("the prompt spends few of the 12 tool calls", () => {
  it("says the trip already holds interests and caps, and that answers are checked for free", () => {
    expect(SYSTEM_PROMPT).toMatch(/already .*interests/i);
    expect(SYSTEM_PROMPT).toMatch(/checked automatically/i);
    expect(SYSTEM_PROMPT).toMatch(/menu/i);
  });
});

describe("the Gemini client", () => {
  it("sends the model id, the system prompt, the seven tools and the abort signal", async () => {
    const { sent, generate } = fake(textReply('{"stops":[]}'));
    await createGeminiClient({ model: "gemini-test", generate }).next(
      start,
      signal,
    );

    expect(sent[0].model).toBe("gemini-test");
    expect(sent[0].config?.systemInstruction).toBe(SYSTEM_PROMPT);
    const tools = sent[0].config?.tools as {
      functionDeclarations: { name: string }[];
    }[];
    expect(tools[0].functionDeclarations.map((d) => d.name)).toHaveLength(7);
    expect(sent[0].config?.abortSignal).toBe(signal);
    // Low thinking: each turn must be quick, the whole run has 90 seconds.
    expect(sent[0].config?.thinkingConfig).toEqual({ thinkingLevel: "LOW" });
    expect(JSON.stringify(sent[0].contents)).not.toMatch(/Linh|example\.com/);
  });

  it("turns function calls into tool calls, arguments as the model made them", async () => {
    const { generate } = fake(
      callReply([
        { name: "search_places", args: { type: "museum" } },
        { name: "get_menu", args: { place: "p001", extra: 1 } },
      ]),
    );
    const turn = await createGeminiClient({ model: "m", generate }).next(
      start,
      signal,
    );
    expect(turn).toEqual({
      kind: "tools",
      calls: [
        { name: "search_places", args: { type: "museum" } },
        { name: "get_menu", args: { place: "p001", extra: 1 } },
      ],
    });
  });

  it("turns a JSON answer into a draft, and a non-JSON answer into a draft the check refuses", async () => {
    const client = (reply: object) =>
      createGeminiClient({ model: "m", generate: fake(reply).generate });
    await expect(
      client(textReply('```json\n{"stops":[{"place":"p001"}]}\n```')).next(
        start,
        signal,
      ),
    ).resolves.toEqual({
      kind: "draft",
      draft: { stops: [{ place: "p001" }] },
    });
    await expect(
      client(textReply("Here is your plan!")).next(start, signal),
    ).resolves.toEqual({
      kind: "draft",
      draft: "Here is your plan!",
    });
  });

  it("replays the model's own turn and answers each call by name and id", async () => {
    const { sent, generate } = fake(
      callReply([{ name: "get_menu", args: { place: "p001" }, id: "c1" }]),
      textReply('{"stops":[]}'),
    );
    const client = createGeminiClient({ model: "m", generate });
    const messages: ModelMessage[] = [...start];
    const turn = await client.next(messages, signal);
    messages.push({ role: "model", turn });
    messages.push({
      role: "tool",
      name: "get_menu",
      ok: false,
      content: { error: "x", pointer: "/place" },
    });
    await client.next(messages, signal);

    const contents = sent[1].contents as {
      role: string;
      parts: Record<string, unknown>[];
    }[];
    expect(contents).toHaveLength(3);
    // The thought signature goes back exactly as Gemini sent it.
    expect(contents[1]).toEqual(
      callReply([{ name: "get_menu", args: { place: "p001" }, id: "c1" }])
        .candidates[0].content,
    );
    expect(contents[2]).toEqual({
      role: "user",
      parts: [
        {
          functionResponse: {
            id: "c1",
            name: "get_menu",
            response: { error: { error: "x", pointer: "/place" } },
          },
        },
      ],
    });
  });

  it("sends repair rounds as the rules each stop breaks", async () => {
    const { sent, generate } = fake(textReply('{"stops":[]}'));
    const messages: ModelMessage[] = [
      ...start,
      { role: "model", turn: { kind: "draft", draft: { stops: [] } } },
      {
        role: "repair",
        violations: [{ rule: "CLOSED", detail: "stop 1: closed on mon." }],
      },
    ];
    await createGeminiClient({ model: "m", generate }).next(messages, signal);
    const last = (
      sent[0].contents as { role: string; parts: { text?: string }[] }[]
    ).at(-1)!;
    expect(last.role).toBe("user");
    expect(last.parts[0].text).toMatch(/CLOSED/);
    expect(last.parts[0].text).toMatch(/closed on mon/);
  });

  it("sends the loop's notice as text in the turn with the tool answers", async () => {
    const { sent, generate } = fake(textReply('{"stops":[]}'));
    const messages: ModelMessage[] = [
      ...start,
      {
        role: "model",
        turn: {
          kind: "tools",
          calls: [{ name: "get_weather", args: { date: "2026-12-14" } }],
        },
      },
      { role: "tool", name: "get_weather", ok: true, content: { rain: [] } },
      {
        role: "notice",
        text: "You have 2 tool calls left. Hand in your draft now.",
      },
    ];
    await createGeminiClient({ model: "m", generate }).next(messages, signal);
    const last = (
      sent[0].contents as {
        role: string;
        parts: { text?: string; functionResponse?: unknown }[];
      }[]
    ).at(-1)!;
    expect(last.role).toBe("user");
    expect(last.parts[0].functionResponse).toBeDefined();
    expect(last.parts.at(-1)!.text).toMatch(/2 tool calls left/);
  });

  it("adds up the tokens of every call, for the cost per plan", async () => {
    const { generate } = fake(
      callReply([{ name: "get_menu", args: { place: "p001" } }]),
      textReply("{}"),
    );
    const client = createGeminiClient({ model: "m", generate });
    const turn = await client.next(start, signal);
    await client.next(
      [
        ...start,
        { role: "model", turn },
        { role: "tool", name: "get_menu", ok: true, content: {} },
      ],
      signal,
    );
    expect(client.usage()).toEqual({
      calls: 2,
      inputTokens: 3000,
      outputTokens: 370,
    });
  });

  it("treats an empty answer as a model error, not as a plan", async () => {
    const { generate } = fake({ candidates: [] });
    await expect(
      createGeminiClient({ model: "m", generate }).next(start, signal),
    ).rejects.toThrow(/no answer/i);
  });
});
