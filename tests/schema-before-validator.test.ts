import { join } from "node:path";
import { describe, expect, it, vi } from "vitest";

// Permit server-only modules in the Node test runner, never in browser code.
vi.mock("server-only", () => ({}));

import {
  runAgent,
  type ModelClient,
  type ModelMessage,
} from "@/server/agent/loop";
import { draftCheckFor } from "@/server/agent/run-requests";
import { loadCatalog } from "@/server/data/catalog";
import { parseTripRequest, type ToolContext } from "@/server/tools/context";

// Brief, section 3, line 2: the model's output is checked against a schema
// before the validator sees it. A fake model hands in broken JSON (what the
// Gemini client passes on as the raw text) and a JSON object of the wrong
// shape. The repair it is sent must name the schema, not a validator rule:
// the validator would have said EMPTY_DAY for a plan with no stops.
const ctx: ToolContext = {
  catalog: loadCatalog(join(import.meta.dirname, "..", "data")),
  request: parseTripRequest({
    id: "t1",
    asOf: "2026-12-14",
    dates: ["2026-12-15"],
    hours: { from: "08:00", to: "18:00" },
    startingPoint: "p014",
    budget: { kind: "individual", amount: 300000 },
    interests: { me: ["history"] },
  }),
};
const session = { userId: "cli", groupId: null };

async function repairsFor(draft: unknown) {
  const seen: ModelMessage[][] = [];
  const model: ModelClient = {
    async next(messages) {
      seen.push(messages);
      return { kind: "draft", draft };
    },
  };
  const result = await runAgent({
    model,
    runTool: async () => ({}),
    checkDraft: draftCheckFor(ctx),
    session,
    request: "plan",
  });
  const repairs = seen
    .at(-1)!
    .filter(
      (m): m is Extract<ModelMessage, { role: "repair" }> =>
        m.role === "repair",
    );
  return { result, repairs };
}

describe("a broken answer is stopped by the schema, before the validator", () => {
  it.each([
    ["broken JSON", '{"stops": [{"date": "2026-12-15", "place": "p001"'],
    ["prose", "Here is your plan!"],
    ["stops that are not a list", { stops: "p001 then p002" }],
    [
      "a stop with a time like 9am",
      {
        stops: [
          {
            date: "2026-12-15",
            place: "p001",
            start: "9am",
            end: "11am",
            items: [],
          },
        ],
      },
    ],
  ])("%s", async (_, draft) => {
    const { result, repairs } = await repairsFor(draft);
    expect(repairs).toHaveLength(2);
    for (const r of repairs) {
      expect(r.violations.map((v) => v.rule)).toEqual(["schema"]);
      expect(JSON.stringify(r.violations)).not.toMatch(/EMPTY_DAY|CLOSED/);
    }
    expect(result).toMatchObject({
      status: "limit",
      limit: "repair-rounds",
      shared: false,
    });
  });

  it("a draft in the right shape does reach the validator", async () => {
    const { repairs } = await repairsFor({ stops: [] });
    expect(repairs[0].violations.map((v) => v.rule)).toEqual(["EMPTY_DAY"]);
  });
});
