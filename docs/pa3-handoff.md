# PA#3 handoff — Person A (agent) to Person B (product)

Team: **23127078, 23127116**. Written 5 December 2026.

## Dates

- **PA#3 is due Sun 13 December 2026, 22:00**, as in the updated project brief (section 7).
  The PA#3 rubric still says Thu 10 December; we follow the brief.
- The lecturer publishes the **dev set on Mon 7 December**. The exact request format comes with it.
- PA#4 is due Thu 17 December, and its red team attacks the deployment we hand in for PA#3.

## Who does what

| Person                | Rubric criteria | Parts                                                                                                                                                                                                                                                                                                                                         |
| --------------------- | --------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| A (23127078, agent)   | 2, 5            | Data loader for `travel-eval/`, the seven tools, the Gemini client (backend only), the agent loop with its three limits, the command-line agent command, the first eval run, model cost in README and AI-LOG                                                                                                                                  |
| B (23127116, product) | 1, 3, 4         | Search (type, district, open at a time with every opening period, price level) and the detail page with menu; accounts and groups (invite by link, group total, each member sets only their own cap); the validator on the real data and the schema check; the two confirmation screens; a test that a second member sees nothing before Save |
| Together              | 6, 7            | Deployment, screen recording, `PA3.md`, `SELF_ASSESSMENT_REPORT.md`, the `pa3` tag, the zip. Each person writes their own AI-LOG entries as they work                                                                                                                                                                                         |

## The agent loop's interface

Code: `src/server/agent/loop.ts` (branch `feat/agent-limits`). Tests: `tests/agent-limits.test.ts`.

```ts
runAgent({ model, runTool, checkDraft, session, request }): Promise<AgentResult>

type AgentResult = {
  status: "done" | "limit";
  limit: "tool-calls" | "repair-rounds" | "time" | null;
  warning: string | null; // show in red when not null
  draft: unknown | null; // best draft so far
  violations: { rule: string; detail: string }[];
  toolCalls: number;
  repairRounds: number;
  elapsedMs: number;
  shared: false; // always: the agent never shares
};
```

What B's side relies on:

- **The limits are fixed in code:** 12 tool calls, 2 repair rounds, 90 seconds (`AGENT_LIMITS`,
  frozen). When one is reached, the result has `status: "limit"`, the best draft and a warning.
- **The loop never saves.** The draft goes to B's second confirmation screen. The user reviews
  it, may edit it, and presses Save. Only the Save endpoint (`POST /api/v1/plans/{planId}/save`)
  shares a plan. A draft with a warning is still not shared.
- **`checkDraft(draft, session)` is B's code:** the schema check, then the validator. It returns
  `{ ok, violations: [{ rule, detail }] }`. The validator's codes (`unknown-place`, `unknown-item`,
  `closed`, `travel-time`, `personal-cap`, `group-budget`, `rain`, ...) become `rule`. Throwing
  counts as a failed draft (`rule: "schema"`), not a crash.
- **`session` is `{ userId, groupId }` from the signed session.** Every tool gets it from the loop.
  The model's arguments never name the user or the group. If sign-in replaces the PA#2 session
  adapter, keep this shape.

## To agree on together

1. **The `travel-eval/` link.** Not found yet. Whoever finds it shares it at once. `eval.mjs` and
   the data stay byte for byte as published.
2. **One plan shape.** The agent outputs B's `Plan` (`src/server/plans/types.ts`): stops, times,
   chosen items, members with caps. When the shared data format is known, change it once, together.
3. **The candidate list for the first confirmation.** The agent proposes 8–12 places. Proposed
   fields: `{ placeId, score (0-10), reason (one sentence from real data), pinned }`. A pinned place
   must be in the schedule; a removed one must not.
4. **Spending:** follow `eval.mjs`'s reading (each member within the lowest cap in the group, the
   group within its total; see Spending in `travel-eval/README.md`).

## Rules for both of us

- Tests for the validator rules and the three limits land before or with their code. One part per
  commit: search, groups, a tool, the agent loop, a confirmation, the validator.
- Never loosen a test in the commit that turns it green. Never rebase or rebuild pushed history.
- No real model call and no network in unit tests: use a fake model.
- No API key in browser code, no `NEXT_PUBLIC_` key variable. Only places and interests go to the
  model, never names or email addresses.
- Money only from `compute_cost`, never from the model's output.
- Work on a branch and open a PR. `main` needs one approval and the five checks.

## Calling the agent from the planner screen (12 December)

`planTrip` in `src/server/agent/plan-trip.ts` runs the agent for the signed-in user and returns a
draft. It saves nothing and shares nothing (`shared: false`); the user's Save stays the only way
to publish.

```ts
const result = await planTrip({
  session, // from the signed session: { userId, groupId }
  trip: {
    groupId, // must equal session.groupId (null for one person)
    budgetVnd, // group total, or one person's amount
    members: [{ userId, capVnd, interests }], // the session's user must be one
    dates,
    from,
    to,
    startingPoint,
  },
  catalog: loadCatalog(),
  model: geminiFromEnv(),
});
// result: status, limit, warning (show in red when not null), draft.stops with "for" by
// user id, violations by rule and stop, perPersonCost by user id from code, shared: false.
```

The model sees members as `m1`, `m2` (or `me`), never user ids, handles or the group id. A
model error (quota, 503) is thrown: answer it as a problem detail.
