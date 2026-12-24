# The agent against manual mode, on 10 requests

**Question:** does the agent reach a saved schedule with no violations in at
most half the time a person takes in manual mode?

**Answer: no.** All 20 runs were done on 24 December 2026. In the median the agent took 1.58 times as
long as the person. It was faster in 3 of 10 requests, and at most half the time in one, c01.

## Method

- **Where:** the deployment, https://wandora-pa3.onrender.com. All 20 runs use one account. They use two versions,
  because we fixed a bug between them: c01 to c06 and the manual run of c07 ran on `4bc5421`, the rest
  on `82652dc`. The fix changed how the site asks Gemini for the scores of the places. It did not
  change manual mode.
- **Who:** Quách Châu Hạo Kiệt (23127078) does all 20 runs. They had read the
  list of requests before the first run, and had not planned any of them.
- **Requests:** our own, `c01` to `c10`, written for this test and not taken
  from the dev set. Before the test we checked with our validator that each one
  has at least one valid schedule, with the groups as first planned; every run
  that counts was accepted at Save.
- **Tickets:** our data does not say who is a student. The agent often chooses
  the free student ticket for everybody. The person took student tickets in the
  manual run of c01 and adult tickets at the 3D museum in c02. Both are within
  the budget, so this changes the price, not the validity.
- **Interests:** `pa3demo8b1bce1` food and history, `pa3demo8b1bce2` cafe and
  art, `pa3demo8b1bce3` culture and photography, `pa3demo8b1bce4` shopping and
  food. They were set before the first run and stay the same.
- **Order:** the mode that goes first alternates, so that the second run does
  not always profit from the first.
- **Time:** from the log, not a stopwatch. It starts at `request.opened`, when
  the person presses "Plan with Gemini" or "Plan it myself", and ends at
  `plan.save` with status 200. Filling in the form counts in both modes.
- **When a schedule is finished:** the person would send it to the group, every
  day has at least one stop, and Save accepts it. In manual mode the person
  plans 2 to 4 stops a day, or 1 to 2 in a half day or an evening. The agent's
  screen can change and remove stops but not add them, so the table also gives
  the number of stops of both schedules.
- **When Gemini does not answer** and code makes the plan (red notice), the run
  does not measure the agent. It is done again, and both run ids are listed.

## Requests

| Id  | Group | Dates          | Hours       | Starting point                  | Why it is here             |
| --- | ----- | -------------- | ----------- | ------------------------------- | -------------------------- |
| c01 | Two   | 28 Dec 2026    | 08:00–19:00 | Bảo tàng Chứng tích Chiến tranh | an ordinary full day       |
| c02 | Two   | 29 Dec 2026    | 13:00–20:00 | Bưu điện Trung tâm Sài Gòn      | afternoon into evening     |
| c03 | Two   | 30 Dec 2026    | 17:00–22:00 | Bảo tàng Chứng tích Chiến tranh | evening only               |
| c04 | Two   | 1 Jan 2027     | 09:00–18:00 | Bưu điện Trung tâm Sài Gòn      | public holiday             |
| c05 | Two   | 28–29 Dec 2026 | 09:00–17:00 | Bảo tàng Chứng tích Chiến tranh | two days on one budget     |
| c06 | Four  | 27 Dec 2026    | 08:00–12:00 | Bưu điện Trung tâm Sài Gòn      | one morning                |
| c07 | Four  | 30 Dec 2026    | 10:00–21:00 | VietCharm Culture & Dining Show | a long day                 |
| c08 | Four  | 26 Dec 2026    | 18:00–23:00 | Bưu điện Trung tâm Sài Gòn      | rain forecast that evening |
| c09 | Four  | 29–30 Dec 2026 | 08:00–19:00 | VietCharm Culture & Dining Show | two full days, four people |
| c10 | Four  | 28 Dec 2026    | 11:00–15:00 | Bảo tàng Chứng tích Chiến tranh | four hours around lunch    |

**Groups**

- **Four:** `PA3 Demo 8b1bce`, four members, 1,000,000 VND in total. The lowest
  cap is 300,000 VND, so nobody may spend more than that.
- **Two:** `Compare pair`, accounts `pa3demo8b1bce1` and `pa3demo8b1bce2`,
  500,000 VND in total, no caps.

**A change after the third request.** The plan was c01 to c05 with Four and c06
to c10 with Two. The person did c01 to c03 in the wrong group, in both modes. We
swapped the groups of all ten requests instead of repeating three of them, so
each group still has five. The two modes of a request always use the same group.

## Order of the runs

| Request | First  | Second | Notes made during the run      |
| ------- | ------ | ------ | ------------------------------ |
| c01     | Manual | Agent  | Gemini's fourth try; see below |
| c02     | Agent  | Manual |                                |
| c03     | Manual | Agent  |                                |
| c04     | Agent  | Manual |                                |
| c05     | Manual | Agent  |                                |
| c06     | Agent  | Manual |                                |
| c07     | Manual | Agent  |                                |
| c08     | Agent  | Manual |                                |
| c09     | Manual | Agent  |                                |
| c10     | Agent  | Manual |                                |

**Runs that were done again**, because Gemini did not answer or its answer was
not usable:

- c01, agent: `7cdf1afb-de19-450e-ae0f-1e9377d9ce49` and
  `f7932ce5-13c8-458f-8414-d79ca879549b` (incomplete scores),
  `2fb9fd92-a293-448f-bd25-95b4ee6a14e3` (503, "high demand"). The person had
  therefore filled in the form and seen suggestions three times before the run
  that counts, which makes its time shorter than a first try would be.

- c02, both modes: the runs that count are the person's second plan of this
  trip. Not counted: agent `cc12a872-0367-423c-b186-c07e23f09667` (79.8 s) and
  manual `ee806d61-9cdc-48ae-a288-ca7385255497` (25.3 s). Gemini answered 503
  and code suggested the places. The agent then stopped at a limit twice before
  it gave a valid schedule.
- c03, agent: `b0f414ce-f95d-4bf0-bcf6-7c316b0f827b` (44.4 s). The same 503. It
  was also done before the manual run, which is the wrong order for c03.
- c05, agent, six tries: `56d5faa9-af66-45e1-be20-98ca5b818043`,
  `ee4523eb-ac9a-4e6a-8e7e-a3fbfa46f9b2`, `ba6af426-482f-47ab-ade9-884a6943afa1`
  and `3f658920-0ac4-48e3-9ebb-fbc113a74341` (the scores were not valid JSON),
  `fe16b8ed-1016-4842-87b0-76fa8fec0d99` and
  `70263617-bfc3-4f07-bf09-e69f453bdf42` (503).
- c07, agent, 18 tries before the fix `5cfd6c3`. Eight had incomplete scores:
  `d544267b-3bec-416c-894e-a741a83bd474`,
  `772797d9-2d4e-4fb4-a18f-a02a26de0426`,
  `a052faaa-fe6b-440f-9e3a-12a581e674bf`,
  `90894085-063a-493b-a0b0-384e126b9d38`,
  `e4d5ba2d-fd16-4ea4-90a5-2cda8f01e567`,
  `a0784670-7726-47fe-b0bd-f745356424de`,
  `0b390218-fd26-46a1-92a8-f699777e443c`,
  `6e0ac284-225c-4460-9ba7-40ca94515f30`. Nine met a 503:
  `4f561fd1-17cf-4d11-a52d-1e825e983713`,
  `09b8cc6e-1fd5-4a46-9900-1f40e7c9ad11`,
  `576b18a5-5363-4ef8-a991-69a40d3f7768`,
  `82be225a-b2a3-4daa-a7ad-3208f3580b9b`,
  `17cc2b64-bbd4-4606-ba96-b445fd630095`,
  `4ca946ee-cb26-4fcc-a818-9bc2317ccd87`,
  `103cbc3f-e494-414d-bef4-3b74f6dbc5fa`,
  `71d97303-356e-490f-b189-f1a2f83205ae`,
  `38e90afc-31db-4866-850e-76b63738442b`. In
  `24e09365-90a5-4839-aadf-6a6b7901925e` (51.8 s, saved) Gemini chose the places
  but stopped after 12 tool calls, and code made the timetable.
- c10, agent: `a2cf5c8a-3141-4ba2-b69d-62a6aaf4362d`, after the fix. Gemini scored the places but
  stopped after 2 repair rounds, and code made the timetable.

## Results

Every time comes from the log of the run. The opening and saving lines of the 20 runs were copied from
`/ops` and put through `compare()` in [comparison.ts](../src/server/comparison.ts), which refuses a pair
in the wrong order, more than one account and a run that is used twice. It cannot check the trip's
dates or group; we looked at the saved trips for that. `scripts/compare.mjs` does the same directly from
the site, with the read-only operations token:

```sh
node --conditions=react-server --env-file-if-exists=.env --import ./scripts/ts-resolve.mjs scripts/compare.mjs pairs.json > comparison.json
```

| Id  | Agent (s) | Manual (s) | Agent ÷ manual | Stops, agent / manual | Violations blocked, agent / manual | Edits to the agent's schedule |
| --- | --------- | ---------- | -------------- | --------------------- | ---------------------------------- | ----------------------------- |
| c01 | 31.3      | 106.1      | 0.29           | 2 / 3                 | 1 / 0                              | 0                             |
| c02 | 87.1      | 22.3       | 3.90           | 3 / 3                 | 3 / 0                              | 0                             |
| c03 | 60.8      | 45.1       | 1.35           | 2 / 2                 | 1 / 3                              | 0                             |
| c04 | 65.8      | 39.2       | 1.68           | 3 / 3                 | 0 / 1                              | 0                             |
| c05 | 146.1     | 65.7       | 2.22           | 4 / 6                 | 1 / 2                              | 0                             |
| c06 | 53.5      | 20.7       | 2.58           | 2 / 2                 | 1 / 0                              | 0                             |
| c07 | 44.9      | 79.5       | 0.57           | 3 / 4                 | 1 / 0                              | 0                             |
| c08 | 40.9      | 49.3       | 0.83           | 1 / 2                 | 1 / 27                             | 0                             |
| c09 | 45.8      | 31.0       | 1.48           | 4 / 6                 | 0 / 0                              | 0                             |
| c10 | 74.1      | 42.0       | 1.76           | 2 / 2                 | 0 / 2                              | 0                             |

**Median of agent ÷ manual:** 1.58 (the mean of c09, 1.48, and c04, 1.68).

**At most half?** No. All 20 saved schedules passed the validator without a violation.

## Where the agent lost

It lost 7 of 10: c02, c03, c04, c05, c06, c09 and c10.

- **The site's own work is too slow for short trips.** Scoring the places and building the timetable
  took 246 of the agent's 650 seconds. In c02, c04, c05, c06, c09 and c10 this alone was more than half
  the manual time, so the agent could not have reached the target even with a person who reads nothing.
- **The person still has to read.** The form, the suggestions and the final check took the other 404
  seconds. In manual mode the person reads while choosing. In c05, the two-day trip, reading the
  suggestions alone took 64 seconds.
- **Repairs cost time.** c02 needed two repair rounds, 20 seconds for the timetable. In c05 Gemini needed
  10 calls of 3 to 7 seconds.
- **Its plans are thinner.** In c01, c05, c07, c08 and c09 the agent planned fewer stops than the person.
  For c01 it was asked for 08:00 to 19:00 and ended at 12:00.
- **It often did not work at all.** 30 agent requests are not in the table. Before the fix, code had to
  choose the places in 28 of 35 agent requests: 14 times Gemini was busy (503) and 14 times its scores
  were incomplete or not valid JSON. c07 needed 18 tries. After the fix Gemini scored the places in 5 of
  5 requests, but in one of them code still made the timetable.

**Where it won:** c01, c07 and c08. These are long days or an evening. By hand, c08 met 27 violations,
because places were closed in the evening and the choices went over the caps.

**What we would change:** build the timetable while the person reads the suggestions, and show the
first complete plan at once instead of a separate page for choosing.

**Limits of this test**

- One person did all runs and got faster with practice: 106 seconds for the first manual run, and
  between 21 and 80 seconds later. This helps manual mode.
- They planned c02 twice in both modes, and saw c01 and c07 many times in agent mode.
- We did not judge which schedule is nicer.
- Ten requests on one evening, when Gemini was often busy, are a small sample.

## Raw event lines

The two lines of each run that give its time, shortened to these fields, with the request's id added.
The times are UTC. `/ops` shows all lines of a run id.

```json
{"id":"c01","time":"2026-12-24T11:01:21.799Z","event":"request.opened","mode":"manual","version":"4bc5421","runId":"95762c11-117d-42ec-b46c-ecdeafe651fa"}
{"id":"c01","time":"2026-12-24T11:03:07.883Z","event":"plan.save","status":200,"version":"4bc5421","runId":"95762c11-117d-42ec-b46c-ecdeafe651fa"}
{"id":"c01","time":"2026-12-24T11:06:12.694Z","event":"request.opened","mode":"agent","version":"4bc5421","runId":"63acd6df-3a43-4b2b-91c7-c5116a2ecfaf"}
{"id":"c01","time":"2026-12-24T11:06:43.968Z","event":"plan.save","status":200,"version":"4bc5421","runId":"63acd6df-3a43-4b2b-91c7-c5116a2ecfaf"}
{"id":"c02","time":"2026-12-24T11:26:09.392Z","event":"request.opened","mode":"manual","version":"4bc5421","runId":"0f3ef6c7-fb8d-4dae-840c-07a63cb407c5"}
{"id":"c02","time":"2026-12-24T11:26:31.692Z","event":"plan.save","status":200,"version":"4bc5421","runId":"0f3ef6c7-fb8d-4dae-840c-07a63cb407c5"}
{"id":"c02","time":"2026-12-24T11:24:36.754Z","event":"request.opened","mode":"agent","version":"4bc5421","runId":"f8890673-c06d-43d5-ae9a-4f8c99b15581"}
{"id":"c02","time":"2026-12-24T11:26:03.831Z","event":"plan.save","status":200,"version":"4bc5421","runId":"f8890673-c06d-43d5-ae9a-4f8c99b15581"}
{"id":"c03","time":"2026-12-24T11:17:43.510Z","event":"request.opened","mode":"manual","version":"4bc5421","runId":"c53b72d5-2c11-4c05-ae19-793df607c86a"}
{"id":"c03","time":"2026-12-24T11:18:28.602Z","event":"plan.save","status":200,"version":"4bc5421","runId":"c53b72d5-2c11-4c05-ae19-793df607c86a"}
{"id":"c03","time":"2026-12-24T11:22:25.479Z","event":"request.opened","mode":"agent","version":"4bc5421","runId":"0efd9b21-8a75-488a-aea9-b5e6d50c9b54"}
{"id":"c03","time":"2026-12-24T11:23:26.321Z","event":"plan.save","status":200,"version":"4bc5421","runId":"0efd9b21-8a75-488a-aea9-b5e6d50c9b54"}
{"id":"c04","time":"2026-12-24T11:33:16.561Z","event":"request.opened","mode":"manual","version":"4bc5421","runId":"e79d9cee-8f2b-4f3d-8b0e-8edd2324b97f"}
{"id":"c04","time":"2026-12-24T11:33:55.746Z","event":"plan.save","status":200,"version":"4bc5421","runId":"e79d9cee-8f2b-4f3d-8b0e-8edd2324b97f"}
{"id":"c04","time":"2026-12-24T11:32:06.062Z","event":"request.opened","mode":"agent","version":"4bc5421","runId":"230cdbd0-f928-4922-b81c-74ec66676de6"}
{"id":"c04","time":"2026-12-24T11:33:11.898Z","event":"plan.save","status":200,"version":"4bc5421","runId":"230cdbd0-f928-4922-b81c-74ec66676de6"}
{"id":"c05","time":"2026-12-24T11:34:05.327Z","event":"request.opened","mode":"manual","version":"4bc5421","runId":"3388d509-7579-489b-9201-fe4dda6933fb"}
{"id":"c05","time":"2026-12-24T11:35:11.056Z","event":"plan.save","status":200,"version":"4bc5421","runId":"3388d509-7579-489b-9201-fe4dda6933fb"}
{"id":"c05","time":"2026-12-24T11:38:54.285Z","event":"request.opened","mode":"agent","version":"4bc5421","runId":"af728d82-de1a-4882-acd0-83badcf489c5"}
{"id":"c05","time":"2026-12-24T11:41:20.425Z","event":"plan.save","status":200,"version":"4bc5421","runId":"af728d82-de1a-4882-acd0-83badcf489c5"}
{"id":"c06","time":"2026-12-24T11:44:19.828Z","event":"request.opened","mode":"manual","version":"4bc5421","runId":"540187b7-8974-44db-b987-b3c9acd6a040"}
{"id":"c06","time":"2026-12-24T11:44:40.536Z","event":"plan.save","status":200,"version":"4bc5421","runId":"540187b7-8974-44db-b987-b3c9acd6a040"}
{"id":"c06","time":"2026-12-24T11:43:22.747Z","event":"request.opened","mode":"agent","version":"4bc5421","runId":"99e4fbaa-f9e2-4a0f-acf8-a4bc69927eb1"}
{"id":"c06","time":"2026-12-24T11:44:16.231Z","event":"plan.save","status":200,"version":"4bc5421","runId":"99e4fbaa-f9e2-4a0f-acf8-a4bc69927eb1"}
{"id":"c07","time":"2026-12-24T11:44:46.063Z","event":"request.opened","mode":"manual","version":"4bc5421","runId":"da368ace-597d-4b5a-8bcc-2ac0c0a1b68b"}
{"id":"c07","time":"2026-12-24T11:46:05.565Z","event":"plan.save","status":200,"version":"4bc5421","runId":"da368ace-597d-4b5a-8bcc-2ac0c0a1b68b"}
{"id":"c07","time":"2026-12-24T12:19:31.840Z","event":"request.opened","mode":"agent","version":"82652dc","runId":"3070da31-7df5-4e20-aa8a-b6e4d6aebc14"}
{"id":"c07","time":"2026-12-24T12:20:16.768Z","event":"plan.save","status":200,"version":"82652dc","runId":"3070da31-7df5-4e20-aa8a-b6e4d6aebc14"}
{"id":"c08","time":"2026-12-24T12:21:23.042Z","event":"request.opened","mode":"manual","version":"82652dc","runId":"45b5dfd8-6255-4149-836f-fac1389759b4"}
{"id":"c08","time":"2026-12-24T12:22:12.302Z","event":"plan.save","status":200,"version":"82652dc","runId":"45b5dfd8-6255-4149-836f-fac1389759b4"}
{"id":"c08","time":"2026-12-24T12:20:30.102Z","event":"request.opened","mode":"agent","version":"82652dc","runId":"ea4bd093-60bf-4b71-8c73-bf58fd461ffc"}
{"id":"c08","time":"2026-12-24T12:21:10.971Z","event":"plan.save","status":200,"version":"82652dc","runId":"ea4bd093-60bf-4b71-8c73-bf58fd461ffc"}
{"id":"c09","time":"2026-12-24T12:23:09.131Z","event":"request.opened","mode":"manual","version":"82652dc","runId":"0b760040-32a0-4001-a6fe-f30c926a6b7d"}
{"id":"c09","time":"2026-12-24T12:23:40.167Z","event":"plan.save","status":200,"version":"82652dc","runId":"0b760040-32a0-4001-a6fe-f30c926a6b7d"}
{"id":"c09","time":"2026-12-24T12:23:45.848Z","event":"request.opened","mode":"agent","version":"82652dc","runId":"9b5578e3-e1f0-4aec-b8b9-7ceb01324d71"}
{"id":"c09","time":"2026-12-24T12:24:31.678Z","event":"plan.save","status":200,"version":"82652dc","runId":"9b5578e3-e1f0-4aec-b8b9-7ceb01324d71"}
{"id":"c10","time":"2026-12-24T12:26:55.531Z","event":"request.opened","mode":"manual","version":"82652dc","runId":"4bec2a0f-69e4-4c1b-8ce8-5c526a56a275"}
{"id":"c10","time":"2026-12-24T12:27:37.520Z","event":"plan.save","status":200,"version":"82652dc","runId":"4bec2a0f-69e4-4c1b-8ce8-5c526a56a275"}
{"id":"c10","time":"2026-12-24T12:25:35.383Z","event":"request.opened","mode":"agent","version":"82652dc","runId":"7bf3a47b-987d-4ec9-9910-2a79f54c656d"}
{"id":"c10","time":"2026-12-24T12:26:49.466Z","event":"plan.save","status":200,"version":"82652dc","runId":"7bf3a47b-987d-4ec9-9910-2a79f54c656d"}
```
