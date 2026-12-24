# Wandora

AI Travel Planner: a day-by-day schedule and spending plan for a group visiting Ho Chi Minh City.
CSC13114 Advanced Web Application Development, class 23KTPM1.

## PA#5

[Release notes and live checks](PA5.md) cover Render, the database, demonstration roles, and [operations](https://wandora-pa3.onrender.com/ops). Set the optional business and admin UUID lists from the Group page as described there. Leaflet displays OpenStreetMap tiles on place details and the private visited map.

The configured model is `gemini-3.5-flash-lite`. For a PA#5 web plan, sum `model.call.costUsd` for the saved run through its first successful Save. The configured rates are USD 0.30 per million input tokens and USD 2.50 per million output tokens including thinking. Missing prices remain unknown. The earlier CLI average below is historical. Ten saved production plans cost USD 0.021 each on average on 24 December 2026; the [AI-LOG](AI-LOG.md) gives the limits of this number.

## Setup

Requires Node 24 and npm.

```bash
npm ci
cp .env.example .env
npm run dev
```

Fill in `.env` locally. It is git-ignored and must never be committed.

## Group planning

Set `AUTH_SESSION_SECRET` to at least 32 random bytes before starting the app.
Local development uses SQLite at `PLAN_STORE_PATH` (default `.data/plans.sqlite`).
Production uses Supabase PostgreSQL through `DATABASE_URL`; the app creates and upgrades
its tables automatically. For Render, use the Supabase **session pooler** URI (port 5432)
and set it as the `DATABASE_URL` secret. Keep the password URL-encoded. Do not use the
transaction pooler URI for this app's interactive transactions.

1. In Group, create an account, enter a group name and budget, and create the group.
2. Open its invitation link in another browser session, sign in as a second member and join.
   Each member sets their own cap. A blank cap removes it. The owner sets the group total.
   A solo traveler can use a one-member group.
3. In Explore, choose a date with the time filter. Open a place to see its hours, menu
   and map link. Start here selects that place as the origin.
4. In Plan a trip, select dates and times, pin or remove candidates, then confirm.
   Review the schedule and spending. After editing, recalculate before saving.
   Check Saved from the second account before and after Save.

The web flow ranks candidates using interests and travel minutes. After confirmation, Gemini uses the seven backend tools to build the schedule within the confirmed selection. The timetable option runs without a model. The web planner
uses Open-Meteo. Offline tests use the frozen forecast.

`PATCH /api/account` accepts `{"action":"cap","userId":"…","amount":100000}` with a bearer
session. A different member ID returns 403. `GET /api/planner?id=<planId>` returns an empty
list to other members until Save. `POST /api/planner` supports `propose`, `confirm` and
`edit`. Invalid schedule edits return 422 with the rule name. Publication uses the
[Save contract](docs/contract/save-plan.md).

## Checks

Each check is one command. CI runs exactly these.

| Check    | Command                |
| -------- | ---------------------- |
| Lint     | `npm run lint`         |
| Format   | `npm run format:check` |
| Types    | `npm run typecheck`    |
| Tests    | `npm test`             |
| All four | `npm run check`        |

`npm run format` fixes formatting. CI also runs gitleaks over the whole git history.

## Model and cost

- **Provider:** Google Gemini, through a Google AI Studio API key, called from server code only.
- **Spending cap:** the key's Google Cloud project is on the free tier with **no billing account**,
  so the key cannot be charged. If billing is ever turned on, a budget with alerts is set first
  and this section is updated.
- **Model and cost per plan:** chosen and measured in PA#3.

## Place data and the eval

- **Place data:** `data/` is the product owners' shared set of 150 checked places, byte for byte as
  published in [DuyITLOR/ai-travel-planner](https://github.com/DuyITLOR/ai-travel-planner/tree/50d277c/data)
  at commit **`50d277c`** (9 December 2026, the version the dev set names): `places.json`,
  `menu_items.json`, `travel_time_matrix.json` and their `README.md`. `data/weather.json` is the dev
  set's frozen forecast, copied in as the eval README says.
- **Eval:** `travel-eval/` is the lecturer's `eval.mjs`, README, dev set and fixtures as published on
  10 December 2026.
- **Never edit either.** `tests/published-data.test.ts` pins the SHA-256 of every file, taken from
  the publishers' copies, and fails on any change or extra file. `.gitattributes` keeps git from
  converting their line endings; Prettier and ESLint skip them.
- **Credits:** map data and routing © [OpenStreetMap](https://www.openstreetmap.org/copyright)
  contributors (ODbL), routing by [OSRM](https://project-osrm.org/); weather from
  [Open-Meteo](https://open-meteo.com/) (CC BY 4.0); photos mostly from Wikimedia Commons, some from
  Flickr and the places' own sites, each with its author and licence in `data/places.json`. The
  product's screens must show these credits too (criterion 1).

Check the data with the eval: `node travel-eval/eval.mjs --data data --check-data`.

## Contributing

Work on a branch and open a pull request into `main`. CI must be green to merge.
Rules for the coding assistant are in [`CLAUDE.md`](CLAUDE.md).

## PA#2 save-plan endpoint (Person B)

- Contract: [`docs/contract/save-plan.md`](docs/contract/save-plan.md).
- Route: `POST /api/v1/plans/{planId}/save`.
- Tests: `tests/save-plan.contract.test.ts`, included in the existing `npm test`
  command and the CI `test` job. No API keys, network access or model calls are
  needed to run these tests; they use isolated SQLite databases and synthetic data.
- Backend modules: `src/server/plans/`. Save rechecks ownership and the final
  validator, calculates VND costs in code, then atomically stores the shared
  snapshot and idempotent receipt. Retries survive database reopen.
- Runtime: Node 24, a writable SQLite file (default `.data/plans.sqlite`), and a
  backend-only `AUTH_SESSION_SECRET` of at least 32 random bytes. `.env.example`
  lists the two new variables without values. The test signing key is generated
  in memory and never saved. No key is committed or exposed to the browser.
- Accounts and draft/group editing are outside this checkpoint. A new database
  is empty; the route does not create a plan or issue sessions. The internal
  `PlanStore.putPlan` adapter and `signSession` provisioning helper are ready for
  those integrations. Missing credentials are refused; there is no demo login
  bypass. See [`docs/person-b-handoff.md`](docs/person-b-handoff.md).

The PA#2 model cost is **0 VND per save**: this endpoint makes no model calls.
This does not estimate the PA#3 generation cost.

## Run the agent on a requests file

For PA#4 marking, allow HTTPS to `generativelanguage.googleapis.com` (port 443).
Inject `GEMINI_API_KEY` and `GEMINI_MODEL=gemini-3.5-flash-lite` from the separately
supplied `marking.env` into the process environment. The CLI needs no database or
session credentials. Replace the request path below with the held-out JSONL file
and pass `--data data` for the published catalog.

Needs `GEMINI_API_KEY` and `GEMINI_MODEL` in `.env` (see `.env.example`). Runs the agent on each
request and writes the files `eval.mjs` reads:

```sh
npm run agent -- --requests travel-eval/dev-set/requests.jsonl --out runs/dev
node travel-eval/eval.mjs --data data --requests travel-eval/dev-set/requests.jsonl \
  --plans runs/dev/plans.jsonl --tools runs/dev/tool-log.jsonl
```

`--data <dir>` picks another data folder and `--model <id>` another Gemini model. Besides
`plans.jsonl` and `tool-log.jsonl`, the folder gets `runs.jsonl` (status, limit, tool calls,
seconds and tokens per request) and `run.json` (model and time of the run).

## Model and cost per plan

The agent uses **`gemini-3.5-flash-lite`** with low thinking. `gemini-3.8-flash` was tried first
and returned "high demand" errors (503) on 12 December 2026; see the AI-LOG.

Dev-set run of 12 December 2026, in `runs/dev-2026-12-12-prompts/` (`plans.jsonl`,
`tool-log.jsonl`, `prompts.jsonl` with every prompt and repair round the model was sent,
`system-prompt.txt`, `runs.jsonl` with tokens per request, and `eval-report.txt` and
`eval-summary.json` from `eval.mjs`): **PASS**, 0 violations, 60 of 60 tool calls correctly
shaped, p90 6.0 s, at most 10 tool calls. An earlier run the same morning, before prompts were
logged, is kept in `runs/dev-2026-12-12/` (also PASS).

Cost per plan, from the tokens in `runs.jsonl` and Google's paid prices for this model
($0.30 per 1M input tokens, $2.50 per 1M output tokens, thinking included in output, as listed
on 11 December 2026):

|           | Tokens (12 plans) | Per plan | Price per 1M | Cost per plan    |
| --------- | ----------------- | -------- | ------------ | ---------------- |
| Input     | 329,627           | 27,469   | $0.30        | $0.00824         |
| Output    | 3,890             | 324      | $2.50        | $0.00081         |
| **Total** |                   |          |              | **about $0.009** |

So 1,000 plans cost about $9. Input is most of it, because every model turn re-sends the whole
conversation, including the search results. The run itself used the free tier and cost nothing;
the free tier allows 15 calls a minute per model, hence `--pause 60` between requests.
