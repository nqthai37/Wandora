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
          ratings: ["m1", "m2"].map((member) => ({
            member,
            score: 8,
            reason: "Fits.",
          })),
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
  for (const id of ["alice", "bob"])
    store.database
      .prepare("INSERT INTO users(id,handle) VALUES (?,?)")
      .run(id, id);
  const group = (
    await changeGroup(store, "alice", {
      action: "create",
      name: "Trip",
      amount: 1000000,
    })
  ).group!;
  await changeGroup(store, "bob", { action: "join", invite: group.invite });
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
  const schema = sdk.requests[0].config.responseJsonSchema as {
    required: string[];
    $defs: { ratings: object };
    properties: { places: { prefixItems: object[] } };
  };
  expect(schema.required).toEqual(["frame", "places"]);
  // One entry per place, in order, so that none can be named twice.
  expect(schema.properties.places).toMatchObject({
    minItems: ids.length,
    maxItems: ids.length,
    prefixItems: ids.map((id: string) => ({
      required: ["id", "ratings"],
      properties: { id: { enum: [id] }, ratings: { $ref: "#/$defs/ratings" } },
    })),
  });
  expect(schema.$defs.ratings).toMatchObject({
    minItems: 2,
    maxItems: 2,
    prefixItems: ["m1", "m2"].map((member) => ({
      required: ["member", "score", "reason"],
      properties: { member: { enum: [member] } },
    })),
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
