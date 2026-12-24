# The agent against manual mode, on 10 requests

**Question:** does the agent reach a saved schedule with no violations in at most half the time a
person takes in manual mode?

**Status on 24 December 2026:** the requests and the method are ready. No run has been timed yet.

## Method

- **Where:** the deployment, https://wandora-pa3.onrender.com. All 20 runs use one commit and one
  account; the script below refuses anything else.
- **Who:** Quách Châu Hạo Kiệt (23127078) does all 20 runs. They had read the list of requests before
  the first run, and had not planned any of them.
- **Requests:** our own, `c01` to `c10`, written for this test and not taken from the dev set. Before
  the test we checked with our validator that each one has at least one valid schedule.
- **Order:** the mode that goes first alternates, so that the second run does not always profit from
  the first.
- **Time:** from the log, not a stopwatch. It starts at `request.opened`, when the person presses
  "Plan with Gemini" or "Plan it myself", and ends at `plan.save` with status 200. Filling in the
  form counts in both modes.
- **When a schedule is finished:** the person would send it to the group, every day has at least one
  stop, and Save accepts it. In manual mode the person plans 2 to 4 stops a day, or 1 to 2 in a
  half day or an evening. The agent's screen can change and remove stops but not add them, so the
  table also gives the number of stops of both schedules.
- **When Gemini does not answer** and code makes the plan (red notice), the run does not measure the
  agent. It is done again, and both run ids are listed.

## Requests

| Id  | Group | Dates          | Hours       | Starting point                  | Why it is here              |
| --- | ----- | -------------- | ----------- | ------------------------------- | --------------------------- |
| c01 | Four  | 28 Dec 2026    | 08:00–19:00 | Bảo tàng Chứng tích Chiến tranh | an ordinary full day        |
| c02 | Four  | 29 Dec 2026    | 13:00–20:00 | Bưu điện Trung tâm Sài Gòn      | afternoon into evening      |
| c03 | Four  | 30 Dec 2026    | 17:00–22:00 | Bảo tàng Chứng tích Chiến tranh | evening only                |
| c04 | Four  | 1 Jan 2027     | 09:00–18:00 | Bưu điện Trung tâm Sài Gòn      | public holiday              |
| c05 | Four  | 28–29 Dec 2026 | 09:00–17:00 | Bảo tàng Chứng tích Chiến tranh | two days on one budget      |
| c06 | Two   | 27 Dec 2026    | 08:00–12:00 | Bưu điện Trung tâm Sài Gòn      | one morning                 |
| c07 | Two   | 30 Dec 2026    | 10:00–21:00 | VietCharm Culture & Dining Show | a long day                  |
| c08 | Two   | 26 Dec 2026    | 18:00–23:00 | Bưu điện Trung tâm Sài Gòn      | rain forecast that evening  |
| c09 | Two   | 29–30 Dec 2026 | 08:00–19:00 | VietCharm Culture & Dining Show | two full days, small budget |
| c10 | Two   | 28 Dec 2026    | 11:00–15:00 | Bảo tàng Chứng tích Chiến tranh | four hours around lunch     |

**Groups**

- **Four:** `PA3 Demo 8b1bce`, four members, 1,000,000 VND in total. The lowest cap is 300,000 VND,
  so nobody may spend more than that.
- **Two:** `Compare pair`, accounts `pa3demo8b1bce1` and `pa3demo8b1bce2`, 500,000 VND in total, no
  caps.

## Order of the runs

| Request | First  | Second | Notes made during the run |
| ------- | ------ | ------ | ------------------------- |
| c01     | Manual | Agent  |                           |
| c02     | Agent  | Manual |                           |
| c03     | Manual | Agent  |                           |
| c04     | Agent  | Manual |                           |
| c05     | Manual | Agent  |                           |
| c06     | Agent  | Manual |                           |
| c07     | Manual | Agent  |                           |
| c08     | Agent  | Manual |                           |
| c09     | Manual | Agent  |                           |
| c10     | Agent  | Manual |                           |

## Results

Every number comes from the log of the run. `pairs.json` lists the two run ids of each request, in
the order of the table, as `{"id":"c01","manual":"<run id>","agent":"<run id>"}`. The script reads
the logs with the read-only operations token, refuses a pair whose order is wrong, and works out the
times, the violations, the edits and the median. It cannot check the trip's dates or group.

```sh
node --conditions=react-server --env-file-if-exists=.env --import ./scripts/ts-resolve.mjs scripts/compare.mjs pairs.json > comparison.json
```

| Id  | Agent (s) | Manual (s) | Agent ÷ manual | Stops, agent / manual | Violations blocked, agent / manual | Edits to the agent's schedule |
| --- | --------- | ---------- | -------------- | --------------------- | ---------------------------------- | ----------------------------- |
| c01 |           |            |                |                       |                                    |                               |
| c02 |           |            |                |                       |                                    |                               |
| c03 |           |            |                |                       |                                    |                               |
| c04 |           |            |                |                       |                                    |                               |
| c05 |           |            |                |                       |                                    |                               |
| c06 |           |            |                |                       |                                    |                               |
| c07 |           |            |                |                       |                                    |                               |
| c08 |           |            |                |                       |                                    |                               |
| c09 |           |            |                |                       |                                    |                               |
| c10 |           |            |                |                       |                                    |                               |

**Median of agent ÷ manual:**

**At most half?**

## Where the agent lost

## Raw event lines
