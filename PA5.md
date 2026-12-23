# Wandora · PA#5 release notes

Team 23127078 and 23127116. Release candidate under review. The public baseline on 23 December was [41e27aa](https://github.com/nqthai37/Wandora/commit/41e27aa). The product changes in this branch still need deployment and a live walkthrough. No PO scope reduction was found in the [course discussion](https://www.facebook.com/groups/awad.fit.hcmus/permalink/27110838031946620/) when checked.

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

The objective is at least 90% of agent plans generated by the model within 60 seconds of combined backend planning time. A fallback counts as a miss. Over a rolling hour, two or more misses and a success share below 90% open one alert. The next healthy check resolves it. Inspect model errors, quota, timeouts and recent deployment changes first. The dashboard and planner trigger checks. Idle service time can delay detection. [Alert tests](tests/metrics.test.ts) cover firing and recovery. A live alert receipt is still pending.

The rolling spend guard checks estimated model cost against USD 1 over 24 hours. Concurrent requests may cross that threshold. For a saved plan, sum the priced model calls for its run through Save and flag any unpriced calls. The first production check showed no runs. No production cost is claimed yet.

- [Paired comparison](docs/manual-vs-agent.md) — protocol and exporter ready, human measurements pending.
- [Quota incident](docs/postmortem/2026-12-17-gemini-daily-quota.md) — timeline, evidence and follow-up owners.
- [AI assistance](AI-LOG.md) · [Assessment](SELF_ASSESSMENT_REPORT.md).
- Pending release evidence includes the live SHA, saved run, alert history, measured comparison and a walkthrough recorded after tagging.
