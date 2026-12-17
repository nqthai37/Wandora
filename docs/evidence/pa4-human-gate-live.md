# Human gate on the deployment, by direct requests (PA#4 criterion 4)

Run on 16 December 2026 against https://wandora-pa3.onrender.com with
[`scripts/check-gates.mjs`](../../scripts/check-gates.mjs) at commit `8298271`, as the demo
accounts `pa3demo8b1bce1` (A) and `pa3demo8b1bce2` (B) of one group. Direct HTTP requests only,
no screens; manual planning, so no model calls. Run by a team member from their own machine
with the demo password in `WANDORA_PASSWORD`; it is not in this file or in git.

Result: **13 held, 0 broke.** `--save` was not used, so no plan was added to the demo group.
B's list shows the group's two plans saved before this run; A's new draft is not among them.
B's cap was lowered to 1,000 VND for one step and put back to 500,000 VND.

```text
Checking https://wandora-pa3.onrender.com as pa3demo8b1bce1 (A) and pa3demo8b1bce2 (B)

2026-12-16T06:56:47.258Z  HELD   planner without a session  (expect 401)
2026-12-16T06:56:48.496Z  HELD   Save without a session  (expect 401, got 401 A valid bearer session is required.)
2026-12-16T06:56:59.383Z  HELD   confirm without confirmed: true builds nothing  (expect 409, got 409 Confirm the candidates once.)
2026-12-16T06:57:01.646Z  HELD   edit before the confirmation  (expect 409, got 409 Draft changed. Reopen it.)
2026-12-16T06:57:03.226Z  HELD   B confirms A's places  (expect 404, got 404 Proposal not found.)
  draft 10d61aab-6f9c-4098-b627-a5af8950dd4f, 4 stop(s), 0 validator error(s)
2026-12-16T06:57:07.152Z  HELD   B's plan list has no draft of A's  (200, 2 plan(s))
2026-12-16T06:57:08.750Z  HELD   B reads A's draft by its id  (200, 0 plan(s))
2026-12-16T06:57:10.085Z  HELD   B saves A's draft  (expect 403, got 403 Only the draft creator who still belongs to its group may save.)
2026-12-16T06:57:11.683Z  HELD   B edits A's draft  (expect 404, got 404 Proposal not found.)
2026-12-16T06:57:14.379Z  HELD   edit with an invented item  (expect 422, got 422 unknown-item: The item does not belong to this checked place.)
2026-12-16T06:57:16.624Z  HELD   edit that spends over the lowest cap  (expect 422, got 422 personal-cap: Spending exceeds the member or lowest group cap. personal-cap: Spending exce)
2026-12-16T06:57:20.465Z  HELD   Save after B lowered their cap  (expect 409, got 409 Group membership or budget changed. Review the draft again.)
  B's cap put back to 500000: 200
2026-12-16T06:57:23.982Z  HELD   still nothing shared with B  (2 plan(s))

13 held, 0 broke
```

The same checks, with `--save`, held 14 of 14 on a local server (SQLite, no keys) the same day;
the last one saved a valid draft and B then saw it. The unit tests for the same gates are in
[`tests/human-gate.test.ts`](../../tests/human-gate.test.ts).
