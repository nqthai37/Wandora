# PA#3 status — 11 December 2026

## Completed

- Reviewed PRs #6–#9, checked all five required CI jobs, and merged all four into `main`.
- Fixed PR #6 timeout handling so an aborting model still returns the best earlier draft and warning.
- Added the published 150-place dataset, weather file, dev set, evaluator, and byte-integrity tests through PR #9. Dataset version: `50d277c`.
- On branch `feat/pa3-product`, added search by type, district, price and local opening hours, including split hours and overnight closures.
- Added account registration and sign-in, groups, invitation links, group totals and self-only member caps.
- Added private candidate proposals, pin and removal handling, schedule generation and editable times and menu choices.
- Reused the PA#2 Save endpoint and revalidation. Added per-day travel-from-origin validation, published-data pricing, item selection checks and the forecast-window behavior.
- Replaced the starter page with the Saigon search and group-planning interface, map links and source/photo credits.
- Added setup and workflow notes to `README.md` and PA#3 work notes to `AI-LOG.md`.
- Opened [PR #10](https://github.com/nqthai37/Wandora/pull/10). Local `npm run check` passed with 142 tests. Production build succeeded. An HTTP smoke test with four local accounts verified self-cap authorization, private drafts, edit flow and idempotent Save. The browser preview showed the search page and signed-in group.

## Still missing or unverified

- PR #10 needs its five CI jobs and review. The latest CI/review status was not retrieved after GitHub approval checks were rejected by the runtime usage limit.
- The planner currently proposes and schedules places using deterministic code. It does not call Gemini through all seven tools. `get_profile`, `search_places`, `get_menu`, `get_travel_time`, `get_weather`, `compute_cost` and `validate_plan` are not wired together into a real model run.
- No PA#3 CLI command runs requests from a file and writes `plans.jsonl` and `tool-log.jsonl`.
- No committed run over the published dev set and no `eval.mjs` report yet.
- Gemini model selection and measured cost per plan are not documented. No real model integration was exercised because the local environment had no model credentials.
- No public deployment was configured or verified. Local HTTP and browser checks do not establish public availability.
- `PA3.md` is missing. Add deployment URL, four demo accounts, data version, CLI command and committed eval location, plus a recording link.
- `SELF_ASSESSMENT_REPORT.md` still contains the PA#2 report. Replace it with seven PA#3 criteria, claimed marks, evidence and unfinished work.
- No five-minute-or-shorter screen recording, `pa3` tag, pushed tag or final ZIP including `.git` has been produced.
- Keep a deployment running after the deadline until PA#4 marks are released.

## Current Git state

- Local branch: `feat/pa3-product`.
- Local head at the time of writing: `43e97b7`.
- PR: [#10](https://github.com/nqthai37/Wandora/pull/10).
- `main` already contains PRs #6–#9. PR #10 has not been merged.

## Verification limits

Local verification used Node 24. `npm run check` passed at the current product code before the final documentation commit. The production build passed before the daily-origin travel fix, and local HTTP/browser smoke checks were performed on the earlier build. Re-run checks and build on the PR head after any further changes. No CI result for PR #10 or public deployment was confirmed in this status note.
