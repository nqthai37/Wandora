# PA#3 preliminary self-assessment

Team: 23127078 and 23127116. Provisional total: **72/100** before public deployment. Update the evidence and marks after the public user journey is verified.

| Criterion                    | Claim | Evidence and limits                                                                                                                                                                            |
| ---------------------------- | ----: | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Search and groups            | 12/20 | [Catalog tests](tests/catalog.test.ts), [group permissions](tests/groups.test.ts). Verified locally.                                                                                           |
| Agent and tools              | 19/25 | [Gemini run](runs/dev-2026-12-12-prompts/), [fixed limits](tests/agent-limits.test.ts). Browser candidate ranking now requests Gemini scores per member. Public model flow remains unverified. |
| Two confirmations            | 11/15 | [Confirmation tests](tests/confirmations.test.ts) cover pin, remove, private draft and repeated Save. Public Gemini journey remains unverified.                                                |
| Backend validator            | 13/20 | [Published-data tests](tests/product-validator.test.ts) and [Save contract](tests/save-plan.contract.test.ts). Public direct requests still pending.                                           |
| Agent command and first eval | 10/10 | [Command and reproducible run](PA3.md).                                                                                                                                                        |
| Tests and commit history     |   3/5 | [Product PR](https://github.com/nqthai37/Wandora/pull/10) and [limits PR](https://github.com/nqthai37/Wandora/pull/6). Some commits combine interface work.                                    |
| AI log                       |   4/5 | [Log with Changed and Rejected decisions](AI-LOG.md).                                                                                                                                          |

We have not verified the public deployment or recorded the required demonstration.
