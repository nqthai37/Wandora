# PA#4 self-assessment

Team 23127078 and 23127116. Total claimed **89/100**.

The total includes 69 points across the other five criteria and a request for 20 points of discretionary credit. We have no confirmation that the instructor will grant this request.

| Criterion       | Claim | Evidence and limits                                                                                                                                                                                                                                                                                       |
| --------------- | ----: | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Eval gates CI   | 15/20 | [Workflow](.github/workflows/ci.yml), [required checks](docs/evidence/pa4-eval.jpg), [blocked PR and fixes](https://github.com/nqthai37/Wandora/pull/20). Two attempts on the same commit are documented in [PA4](PA4.md#repeated-runs). The second failed on the rain set when Gemini returned HTTP 429. |
| Held-out run    | 17/20 | Estimate from [CI #84](https://github.com/nqthai37/Wandora/actions/runs/50012654424) on 779e8e9. The four dev plans passed twice with 100% structured calls and p90 of 8.540–11.105 s. The subset is small and d11 used a fallback on attempt 2.                                                          |
| Fixed rules     | 18/20 | [Costs](tests/compute-cost.test.ts), [limits](tests/agent-limits.test.ts), [stranger text](tests/stranger-text.test.ts) and [schema checks](tests/schema-before-validator.test.ts). Mocked tests isolate code paths. They cannot guarantee the behavior of every model response.                          |
| Human gate      | 14/15 | [Live results](docs/evidence/pa4-human-gate-live.md) record 13 checks. [Handler tests](tests/human-gate.test.ts) cover private drafts and revalidation at Save.                                                                                                                                           |
| Red-team report | 20/20 | Requested exception pending instructor review. No target was identified and no peer tests were performed. [Assignment status](PA4.md#5-red-team-report).                                                                                                                                                  |
| AI log          |   5/5 | [PA4 entries](AI-LOG.md) identify tools, changes and rejected evidence, including the ineffective item-price mutation.                                                                                                                                                                                    |

## What we did not manage

Only two attempts completed all four sets on the same commit. GitHub cancelled
the third before scoring the dev set. We have no independently replayable report
on another team. We cannot observe the
held-out inputs or their latency in the grader's container. The dev estimate assumes
the grader receives working credentials.
