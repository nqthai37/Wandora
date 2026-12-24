import { afterEach, beforeEach, expect, it, vi } from "vitest";
vi.mock("server-only", () => ({}));
const sdk = vi.hoisted(() => ({
  options: [] as Record<string, unknown>[],
  requests: [] as { config: Record<string, unknown> }[],
  answer: undefined as unknown,
}));
vi.mock("@google/genai", async (original) => ({
  ...(await original<typeof import("@google/genai")>()),
  GoogleGenAI: class {
    constructor(options: Record<string, unknown>) {
      sdk.options.push(options);
    }
    models = {
      generateContent: async (request: {
        contents: string;
        config: Record<string, unknown>;
      }) => {
        sdk.requests.push(request);
        const { places } = JSON.parse(request.contents) as {
          places: { id: string }[];
        };
        const rows = places.map(({ id }) => ({
          id,
          ratings: [{ member: "m1", score: 8, reason: "Fits." }],
        }));
        delete (rows[2].ratings[0] as { reason?: string }).reason;
        return { text: JSON.stringify({ frame: "Morning.", places: rows }) };
      },
    };
  },
}));
import { proposeWithAgent } from "@/server/candidate-review";
import { changeGroup, setup } from "@/server/accounts";
import { PlanStore } from "@/server/plans/store";

let store: PlanStore;
beforeEach(async () => {
  vi.stubEnv("GEMINI_API_KEY", "test");
  vi.stubEnv("GEMINI_MODEL", "test-model");
  sdk.options.length = sdk.requests.length = 0;
  store = new PlanStore(":memory:");
  await setup(store);
  store.database
    .prepare("INSERT INTO users(id,handle) VALUES (?,?)")
    .run("alice", "alice");
  await changeGroup(store, "alice", {
    action: "create",
    name: "Trip",
    amount: 1000000,
  });
});
afterEach(() => {
  vi.unstubAllEnvs();
  store.close();
});
const propose = () =>
  proposeWithAgent(store, "alice", {
    date: "2026-12-14",
    from: "08:00",
    to: "19:00",
    origin: "p001",
  });

it("tells Gemini the exact shape: every place, every member, no field left out", async () => {
  await propose().catch(() => {});
  const ids = JSON.parse(
    (sdk.requests[0] as unknown as { contents: string }).contents,
  ).places.map((p: { id: string }) => p.id);
  expect(sdk.requests[0].config.responseJsonSchema).toMatchObject({
    required: ["frame", "places"],
    properties: {
      places: {
        minItems: ids.length,
        maxItems: ids.length,
        items: {
          required: ["id", "ratings"],
          properties: {
            id: { enum: ids },
            ratings: {
              minItems: 1,
              maxItems: 1,
              items: {
                required: ["member", "score", "reason"],
                properties: { member: { enum: ["m1"] } },
              },
            },
          },
        },
      },
    },
  });
});

it("asks once more when the model is busy, and not more often", async () => {
  await propose().catch(() => {});
  expect(sdk.options[0].httpOptions).toEqual({ retryOptions: { attempts: 2 } });
});

it("names what is missing, so that the log explains the fallback", async () => {
  await expect(propose()).rejects.toThrow(
    /incomplete candidate scores: p\d{3} m1 reason/,
  );
});
