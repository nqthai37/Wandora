# Wandora — rules for the coding assistant

AI Travel Planner for groups visiting Ho Chi Minh City. Read `AGENTS.md` too: Next.js 16 differs
from older versions; check `node_modules/next/dist/docs/` before using a Next API.

## Stack

- Next.js 16 (App Router) + TypeScript, one app for UI and API. Node 24, npm.
- `src/app/` pages and route handlers · `src/server/` backend-only code · `tests/` Vitest.
- Model: Google Gemini, called from server code only.

## Commands

| Check    | Command                |
| -------- | ---------------------- |
| Lint     | `npm run lint`         |
| Format   | `npm run format:check` |
| Types    | `npm run typecheck`    |
| Tests    | `npm test`             |
| All four | `npm run check`        |

Run `npm run check` before saying a change is done. CI runs these same commands.

## Conventions

- API errors are RFC 9457 problem details (`application/problem+json`, with `type`, `title`,
  `status`, `detail`).
- Money is computed by code only, never by the model.
- The model reaches data only through the seven tools (`get_profile`, `search_places`, `get_menu`,
  `get_travel_time`, `get_weather`, `compute_cost`, `validate_plan`).
- Code that holds a key or talks to the model lives in `src/server/` and starts with
  `import "server-only";`.
- Work on a branch and open a pull request.

## Never

- Put a model key in client code, or name a key variable `NEXT_PUBLIC_*` or `VITE_*`. Graders
  search the deployed JavaScript for it.
- Let a schedule reach the group before the user presses Save. A red limit warning with the draft
  shared anyway makes the limit only a message. Check it with a second member's account through
  direct API requests, not only in the screens.
- Raise the agent's limits (2 repair rounds, 12 tool calls, 90 seconds), make them options, or
  drop a limit's test. They stay fixed constants in `src/server/agent/loop.ts`.
- Use a total or per-person cost from the model's output. Money comes only from `compute_cost`.
- Let a tool read the user, a member or the group from the model's arguments. They come from the
  session; the dispatcher removes identity fields before a tool runs.
- Give the model data any other way than the seven tools: no database reads, no place list pasted
  into a prompt.
- Change `travel-eval/eval.mjs` or the published data. They stay byte for byte as published.
- Write `toolCalls` or seconds into `plans.jsonl` from anything but the tool log and the clock.
  They must match `tool-log.jsonl`, or `eval.mjs` reports `TOOL_COUNT_MISMATCH`.
- Make a real model call in a unit test. Mock the model client.
- Edit a test, the eval data or a validator rule to make a check pass. Fix the code, or change
  the contract first and say so.
- Send names or email addresses to the model. Only places and interests.
- Add `|| true`, `continue-on-error` or `--passWithNoTests` to a check.
- Drop `--max-warnings=0` from `npm run lint`, or turn a lint rule down to `warn`. Our first lint
  job passed with an unused variable because the Next config only warns (AI-LOG, "Lint passed
  with a warning").
- Trust a check's name over what it actually covers. The secrets job once scanned only each PR's
  own commits while the README promised the whole history, and tests in `src/` were once skipped
  without a word. Make a new check fail on purpose before relying on it (AI-LOG, "The secrets job
  did not scan the whole history", "Tests next to the code were silently skipped").
- Commit code before its test, mix several parts (search, groups, a tool, the agent loop, a
  confirmation, the validator) in one commit, or loosen a test in the commit that turns it green.
  Never split or rebuild commits after the work is done to look like one part per commit.
- Push straight to `main`, or rewrite history that is already pushed.

## Permissions

Enforced in `.claude/settings.json`.

- **Allowed:** the check commands above, `npm run dev`, read-only git (`status`, `diff`, `log`).
- **Ask first:** `git commit`, `git push`, `gh pr …`, `npm install …`, editing `.github/` or
  `.claude/`.
- **Never:** reading `.env` files (except `.env.example`), force-push, pushing to `main`,
  `rm -rf`.
