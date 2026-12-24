# PA#5 self-assessment

Team 23127078 and 23127116. Total claimed **88/100**.

| Criterion     | Claim | Evidence and limits                                                                                                                                                                                                                           |
| ------------- | ----: | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Deployment    |  9/10 | [URL, environment, deploy and recovery](PA5.md#deploy-and-recover). [Health](https://wandora-pa3.onrender.com/api/health) shows the full commit. The free host sleeps when idle, so the first page can be slow.                               |
| Product       | 21/25 | [Walkthrough](PA5.md#walkthrough-and-checks) and [live checks](PA5.md#checked-on-the-live-site-on-24-december). Reporting and blocking a companion are covered by tests only. Gemini is often busy, and code then chooses the places.         |
| Observability | 18/20 | [Dashboard](https://wandora-pa3.onrender.com/ops), [metrics and alert tests](tests/metrics.test.ts), and the [alert that fired on the live site](docs/evidence/pa5-live-alert.md) with matching log lines. The objective was missed that day. |
| Comparison    | 13/15 | [Twenty timed runs with raw lines](docs/manual-vs-agent.md). The agent missed the target. One person did all runs, on two versions of the site.                                                                                               |
| Post-mortem   | 18/20 | [The Gemini quota incident](docs/postmortem/2026-12-17-gemini-daily-quota.md), with evidence and follow-ups. The change of the key is a conclusion, not a record.                                                                             |
| AI log        |  9/10 | [Both contributors](AI-LOG.md), with what was rejected and what was wrong, and a measured production cost of USD 0.021 per plan.                                                                                                              |

## What we did not manage

- **The weather service refuses our host.** We work around it with a forecast that is up to 24 hours old. If the GitHub job stops for a day, outdoor stops in the next 7 days are refused again.
- **A plan made by code can go over the budget.** When Gemini does not answer, code builds the timetable. Save refuses such a plan, so the user has to correct it.
- **The agent chooses the cheapest ticket.** It gave a whole group free student tickets, and the app does not ask who is a student.
- **Passwords cannot be changed**, and the number of sign-in attempts is not limited.
- **Opening hours on public holidays are not confirmed.** The screen says so; the data has no holiday hours.
- **The agent is slower than a person.** In the [comparison](docs/manual-vs-agent.md) it took 1.58 times as long in the median, against a target of at most half. It won 3 of 10 requests.
- **Gemini was often unavailable.** During the runs, code had to choose the places in 28 of 35 requests. Half of these were our own bug, which is fixed. The other half were 503 errors, which can still happen.

The [previous assessment](PA4_SELF_ASSESSMENT_REPORT.md) belongs to PA#4.
