# Wandora · PA#5 release notes

Team 23127078 and 23127116. The product is deployed. On 24 December at 19:18 (GMT+7) the live version was [82652dc](https://github.com/nqthai37/Wandora/commit/82652dc5c9f86d0f7687060b316f7a763a12176a); [health](https://wandora-pa3.onrender.com/api/health) always shows the current one. No PO scope reduction was found in the [course discussion](https://www.facebook.com/groups/awad.fit.hcmus/permalink/27110838031946620/) when checked.

## Deploy and recover

- [Website](https://wandora-pa3.onrender.com/) · [health](https://wandora-pa3.onrender.com/api/health) · [operations](https://wandora-pa3.onrender.com/ops). The Render service for this URL is named **wandora**. Match by public URL before changing anything.
- Run `npm ci`, `npm run check` and `npm run build` with Node 24. Review [the Docker image](Dockerfile), the PR checks and the migration in [store.ts](src/server/plans/store.ts). Keep manual deployment enabled. Record the previous live SHA and back up PostgreSQL before deployment.
- Supply the Supabase session pooler URL through `DATABASE_URL`, a long random `AUTH_SESSION_SECRET`, `GEMINI_API_KEY`, `GEMINI_MODEL` and a separate random `OPS_READ_TOKEN` of at least 24 characters. The server database role must own the new tables. Set `ALERT_WEBHOOK_URL` for external alerts. Never include credentials in a recording or commit.
- Create separate demonstration accounts. Under Group, read the verified business and moderator account IDs. Set disjoint comma-separated UUID lists in `WANDORA_BUSINESS_IDS` and `WANDORA_ADMIN_IDS`. Empty lists leave all accounts as members. Keep the two member accounts, business, admin and read-only dashboard access in the private submission file.
- After review, manually deploy the intended main commit. Compare the full SHA in health with Render and Git. Verify sign-in, group membership, a saved Gemini plan, its trace, and both privileged roles. Keep the final tag and deployed commit aligned.
- If checks fail, redeploy the previous known good commit from Render Events. Verify the deployment SHA in Render, then health, sign-in and an existing saved itinerary. The earlier health route only reports status. The new tables are additive. Preserve them and investigate separately before considering any data restore.

## Walkthrough and checks

| Area                     | Demonstration                                                                                                                                                                                  | Evidence                                                               |
| ------------------------ | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------- |
| Places and accounts      | Filter by date, time, district and price. Open a pin, check the menu and save interests across sign-ins.                                                                                       | [Workspace](src/app/workspace.tsx)                                     |
| Personal places          | Wishlist, check in, view visited pins, publish a review. A second member needs their own check-in.                                                                                             | [Tests](tests/journal.test.ts)                                         |
| Groups and planning      | Join by invite, set caps, compare manual and Gemini planning, inspect weather and holiday treatment, review and Save.                                                                          | [Planner](src/app/planner.tsx), [validation](src/server/review.ts)     |
| Shared edits and reports | Two members open one saved version. Save A, then save B. Compare the newer schedule after HTTP 409 before discarding or reapplying. Report a problem at a stop and find the run in operations. | [Tests](tests/reports.test.ts)                                         |
| Community                | Publish a moment, like and comment. Submit a promotion as a business, verify it is hidden, approve as admin, then reload as a member.                                                          | [Tests](tests/community.test.ts)                                       |
| Companions               | Opt in with interests on both accounts. Ask Gemini for scores, report a member and verify a block excludes each from the other's future matches.                                               | [Matching](src/server/companions.ts), [tests](tests/community.test.ts) |

## Operations and evidence

The [local drill](docs/evidence/pa5-local-drill.jsonl) used two simulated 80-second confirmations in a fresh in-memory store. The first miss left the alert closed. The second opened it once at 15:37:54 UTC on 23 December. Advancing the evaluation clock 61 minutes resolved it. Console timestamps reflect real execution time, whereas the history records simulated evaluation time. The drill disables the webhook. Reproduce with `node --no-warnings --conditions=react-server --experimental-transform-types --import ./scripts/ts-resolve.mjs scripts/alert-drill.mjs`.

Open operations with the separate token. Select the 24-hour or seven-day window and search a run ID. Follow proposal, confirmation, tool calls, repairs, validator results and Save. Compare timestamps with the deployment version. Inspect plans per hour, p50/p90, tool structure, blocked violations, limit exits, model errors, timeouts and spend. [Metric definitions](src/server/metrics.ts) and [run events](src/server/run-log.ts) describe the calculations.

The objective is at least 90% of agent plans generated by the model within 60 seconds of combined backend planning time. A fallback counts as a miss. Over a rolling hour, two or more misses and a success share below 90% open one alert. The next healthy check resolves it. Inspect model errors, quota, timeouts and recent deployment changes first. The dashboard and planner trigger checks. Idle service time can delay detection. [Alert tests](tests/metrics.test.ts) cover firing and recovery. On the live site the alert fired by itself on 24 December at 18:04:14 (GMT+7), after two plans that needed the code fallback: [times and log lines](docs/evidence/pa5-live-alert.md).

The rolling spend guard checks estimated model cost against USD 1 over 24 hours. Concurrent requests may cross that threshold. For a saved plan, sum the priced model calls for its run through Save and flag any unpriced calls. The ten agent plans of the comparison cost USD 0.021 each on average, from 0.014 to 0.044.

### Weather

An outdoor stop within the next 7 days needs an hourly rain forecast. The site asks Open-Meteo first. Open-Meteo can refuse our host with HTTP 429, because its limit counts requests per address. The site then uses the newest copy of the last 24 hours, from [the published file](https://github.com/nqthai37/Wandora/blob/forecast-data/forecast.json) or from the database. The [Forecast job](.github/workflows/forecast.yml) updates that file every three hours. The log line `forecast.failed` gives the reason and the time of the copy.

If a log shows `weather-unavailable` for outdoor stops, open the repository's Actions page, choose **Forecast** and press **Run workflow**. Do not delete the `forecast-data` branch.

### Checked on the live site on 24 December

- A Gemini plan with an outdoor stop on 27 December was made and saved, and its log opened by run id.
- A review was refused without a check-in and published after it. The wishlist and the private map showed the place.
- A post, a like and a comment worked.
- Two members edited one saved trip. The second save was refused with "Someone saved a newer version", the member's own edit stayed on the screen, and version 3 was shown beside it.
- The business account sent a promotion, the admin approved it, and a member saw it without an approve button.
- Two members opted in to companions, and Gemini gave a match score.
- Not checked live: reporting and blocking a companion. [Tests](tests/community.test.ts) cover both.

### Documents

- [Paired comparison](docs/manual-vs-agent.md) — 20 timed runs. The agent missed the target: in the median it took 1.58 times as long as the person.
- [Quota incident](docs/postmortem/2026-12-17-gemini-daily-quota.md) — timeline, evidence and follow-up owners.
- [AI assistance](AI-LOG.md) · [Assessment](SELF_ASSESSMENT_REPORT.md).
- [Video walkthrough](https://drive.google.com/drive/folders/1yXiEcAlJ-D2_pNsTNyt8qsm8nK1vPxAp?usp=sharing) of the version tagged `pa5`. It is recorded after the tag, so the folder was made first.
- The tagged commit is the one that [health](https://wandora-pa3.onrender.com/api/health) shows.
