# The model quota ran out, and the eval gate stayed green

A real incident in CI on 17 December 2026. It was not a rehearsal. All times are GMT+7.
Written on 23 December 2026 from the job logs of CI runs #73 to #90.

## 1. Summary

On 17 December our CI used up Gemini's free daily limit of 500 requests twice, and Google
answered HTTP 429 to 102 plan requests. Our agent replaced each of them with a plan made by code.
Those plans break no rule, so 5 of the 10 affected eval runs passed, one of them with 15 of its 18
plans made by code. The gate that should measure the model was measuring our fallback.

## 2. Impact

- **Who:** the two of us. CI is the only place where we have evidence of the failure.
- **How long:** 13:17 to 15:00, then 16:36 to about 18:00: just over three hours in total.
- **What:** 102 of the 180 plans in 10 eval runs. Five runs went red (#80, #81 attempt 1, #84
  attempt 2, #87, #88 attempt 1). Five stayed green (#77, #78, #79, #85, #86).
- **Merges:** [#22](https://github.com/nqthai37/Wandora/pull/22) and
  [#26](https://github.com/nqthai37/Wandora/pull/26) merged on green evals that each had 4 of 18
  plans made by code, 2 of them because of the daily limit. #23 and #25 waited for a rerun.
- **Quality:** the 102 plans had 1.09 stops on average and no violation. In the seven runs
  that day in which the model made every plan, a plan had 2.12 stops.
- **Did a group see a wrong schedule?** No schedule from these runs could reach a group: CI writes
  plans to files and never to the database.
- **What we do not know:** whether a user of the website was affected. The site kept no request
  log then. From the code of that day, a 429 in the web planner would have ended in "Request
  failed." with no plan, because only the command-line agent had a fallback.

## 3. Timeline

| Time (17 December) | What happened                                                                                                           | Evidence                                   |
| ------------------ | ----------------------------------------------------------------------------------------------------------------------- | ------------------------------------------ |
| 16 Dec, 12:37:35   | The command-line agent gets a fallback: when the model gives no stops, code makes the plan                              | commit `a00b431`                           |
| 13:01 to 13:10     | Three eval runs start within ten minutes: #77 on `main`, #78 and #79 on pull requests                                   | [#77][77], [#78][78], [#79][79]            |
| 13:17:06           | **First sign.** o12 gets 429, "requests per day", limit 500                                                             | [#78][78], step 11                         |
| 13:17:29           | o04 gets the same 429, "Please retry in 1h42m30s", which is 15:00                                                       | [#79][79], step 9                          |
| 13:18:22           | #78 finishes **green** with 4 of 18 plans made by code; PR #22 merges at 13:19:39                                       | [#78][78], commit `8cabf50`                |
| 13:26:07           | #79 finishes **green** with 12 of 18 plans made by code, 10 of them because of the daily limit                          | [#79][79]                                  |
| 13:34:29           | **First red.** The rain set fails with `TOOL_STRUCTURE: no tool calls logged`; all 18 plans of the run are made by code | [#80][80], step 12                         |
| 15:00              | The daily limit resets                                                                                                  | the "retry in" times above                 |
| 15:04:14           | #81 is started again; all 18 plans come from the model, green at 15:21                                                  | [#81, attempt 2][81b]                      |
| 15:22 to 16:22     | Five more eval runs start: #82, #83, #84 twice, #85                                                                     | [#82][82], [#83][83], [#84][84], [#85][85] |
| 16:36:52           | The new day's 500 requests are used up, 97 minutes after the reset: "Please retry in 22h23m"                            | [#84, attempt 2][84b], step 9              |
| 16:41:40           | The quota failure is written down for the first time                                                                    | commit `47b1ef8`, PA4.md                   |
| 17:11:24           | PR #26 merges on #85: green, 4 of 18 plans made by code                                                                 | commit `250c4f2`                           |
| 17:27:44           | #86 on `main` finishes **green** with 15 of 18 plans made by code                                                       | [#86][86]                                  |
| 17:41 and 17:59    | #87 and #88 go red, with 17 and 16 of 18 plans made by code                                                             | [#87][87], [#88][88]                       |
| 17:59:39           | The last 429 for the daily limit: "retry in 21h"                                                                        | [#88][88], step 13                         |
| 18:05:21           | The next attempt gets answers from the model again, with no 429. It is red for another reason: o12 took 90 seconds      | [#88, attempt 2][88b], step 7              |
| 18:51:26           | **Resolved.** #88 is green with all 18 plans from the model; PR #25 merges at 18:53                                     | [#88, attempt 3][88c], commit `3e62e6c`    |
| 19:20:00           | The `pa4` tag run is green with all 26 plans from the model                                                             | [#90][90]                                  |

## 4. Detection

A red check told us, at 13:34:29: 17 minutes after the first 429. It was luck. The eval has no rule
about the model being unavailable. It went red because one set of two requests happened to log no
tool call at all. Three runs that hit the limit (#77, #78, #79) had already passed.

PA4.md, written that day, reports the red runs and even the 429s in #86, but not that #86 was green.
We saw that on 23 December, when we counted the fallback lines in every log for this document.

**Would our alert catch it today?**

- **On the website, yes.** A plan made by code counts against the SLO, and the alert fires when at
  least two agent plans in an hour are bad and fewer than 90% are good (`src/server/alert.ts`). In a
  local rehearsal with a wrong key it fired on the second such plan.
- **In CI, where this happened, no.** The alert reads the website's logs, not CI's. Follow-up 4
  closes this gap in the eval job itself. We replayed its rule on the logs of 22 eval runs from that
  day: all ten runs that hit the daily limit would have been red, including the five green ones, and
  the seven runs in which the model made every plan would have stayed green. #75 and #76 would have been
  red too: the limit per minute left one of their sets entirely to code.

## 5. Root cause

**The quota ran out because we planned for the wrong limit.** The free tier has two: 15 requests a
minute and 500 a day. The eval job was designed for the first one. It waits 60 seconds between
requests and uses 4 of the 12 dev requests, and its comment in `ci.yml` names only the limit per
minute. Nobody worked out what a run costs against the daily limit. The logs show it: after the reset at 15:00,
four full runs and two thirds of two more used all 500. Before it, #73 to #79 had done the same. A
run therefore needs roughly 80 to 90 requests, if nothing else used the key: six runs a day.

**The number of runs was multiplied by our own merge rules.** Every push to a pull request runs the
eval, and so does every merge to `main`. `main` also requires branches to be up to date, so each
merge makes the next pull request run it again. Five small pull requests (#22 to #26), of tests
and documents, led to 24 eval runs that day, reruns included.

**The gate stayed green because two correct parts hid the failure together.**

1. The fallback (`a00b431`) turns a model error into a valid plan. It is marked in the log as "code
   fallback plan", but the agent command still exits with 0.
2. `eval.mjs` checks that plans are valid. It says so itself: "this eval only says a plan is valid,
   not that it is good". Its only rule about the model is that 80% of the logged tool calls are well
   formed. A request that fails logs no call, so it is not counted. In #86 the 23 calls that did
   get through were all well formed: 100%, PASS.

The limit per minute was hidden in the same way: with it, 9 green runs that day had at least one
plan made by code.

So the gate fails only when a whole set logs no call at all. Between "all is well" and "the model is
gone" there was no signal.

## 6. Fix

- **That evening.** From 18:05 the same model answered again, although Google had asked us to wait 21
  hours. A daily limit belongs to one Google project, so we conclude that the CI key was replaced
  with a key of another project. We have no commit or message that records the change. The check that
  it worked is [#88, attempt 3][88c] and [#90][90]: 44 plans, none made by code.
- **The website now survives the same failure:** commit `ba08bb0`, with `tests/model-failure.test.ts`
  (a 429 while choosing places, and one while planning). The user gets a plan made by code, a red
  notice that says so, and `fallback.used` in the log. On 23 December at 14:50, Gemini answered a
  local run with a real 503 and the fallback worked (run `d8aa37bc-1b07-46f8-92b0-d33356ba346c`).
- **A correction.** The message of `ba08bb0` says that the website failed on 17 December. We read
  that from the code; we did not see it happen.

## 7. Follow-up

| #   | Action                                                                                                            | Owner    | Status                                                                                                |
| --- | ----------------------------------------------------------------------------------------------------------------- | -------- | ----------------------------------------------------------------------------------------------------- |
| 1   | The web planner falls back to code and says so                                                                    | 23127078 | Done, `ba08bb0`                                                                                       |
| 2   | **Detection:** log every model error and fallback, and alert when plans stop coming from the model                | 23127078 | Done, `a5f84f2` and `b4357b0`; [fired on the live site](../evidence/pa5-live-alert.md) on 24 December |
| 3   | A daily cap on model spending, after which code plans instead of the model                                        | 23127078 | Done, `b4357b0`                                                                                       |
| 4   | **Detection:** fail the eval job when a request meets the daily limit, or when code makes more than half of a set | 23127078 | Done, `scripts/check-model-answered.mjs`, the step "The model answered" in `ci.yml`                   |
| 5   | Open few pull requests and do not push small changes to an open one, until a run costs less                       | Both     | In use for PA#5                                                                                       |
| 6   | Use one Google project for CI and another for the website, so that CI cannot use up the site's quota              | 23127116 | Open                                                                                                  |
| 7   | Write each change of a key or secret in the AI-LOG, with its time                                                 | Both     | Open                                                                                                  |

[77]: https://github.com/nqthai37/Wandora/actions/runs/49988387252/job/154085816749
[78]: https://github.com/nqthai37/Wandora/actions/runs/49988427409/job/154085952430
[79]: https://github.com/nqthai37/Wandora/actions/runs/49989657995/job/154089952319
[80]: https://github.com/nqthai37/Wandora/actions/runs/49990997025/job/154094365666
[81b]: https://github.com/nqthai37/Wandora/actions/runs/49991023595/job/154144866564
[82]: https://github.com/nqthai37/Wandora/actions/runs/50009412712/job/154154921673
[83]: https://github.com/nqthai37/Wandora/actions/runs/50009481021/job/154155158440
[84]: https://github.com/nqthai37/Wandora/actions/runs/50012654424/job/154165881728
[84b]: https://github.com/nqthai37/Wandora/actions/runs/50012654424/job/154189996073
[85]: https://github.com/nqthai37/Wandora/actions/runs/50019745014/job/154189870295
[86]: https://github.com/nqthai37/Wandora/actions/runs/50028596289/job/154220180123
[87]: https://github.com/nqthai37/Wandora/actions/runs/50031207487/job/154229129734
[88]: https://github.com/nqthai37/Wandora/actions/runs/50034382179/job/154240073409
[88b]: https://github.com/nqthai37/Wandora/actions/runs/50034382179/job/154252541485
[88c]: https://github.com/nqthai37/Wandora/actions/runs/50034382179/job/154270765965
[90]: https://github.com/nqthai37/Wandora/actions/runs/50046637280/job/154282248568
