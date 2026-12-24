# The alert on the live site — 24 December 2026

The alert fired by itself, during normal use. Nobody set a wrong key or changed a setting.

| Time (GMT+7) | What happened                                                            | Run                                    |
| ------------ | ------------------------------------------------------------------------ | -------------------------------------- |
| 17:55:27     | Gemini answered 503, "high demand". Code suggested the places instead.   | `1617f0cf-e393-4f8f-ba83-2b288ad47146` |
| 17:55:55     | The plan was finished: the first miss. One miss does not fire the alert. | the same                               |
| 18:03:57     | Gemini's scores were incomplete. Code suggested the places instead.      | `7cdf1afb-de19-450e-ae0f-1e9377d9ce49` |
| 18:04:14     | The plan was finished: the second miss.                                  | the same                               |
| **18:04:14** | **The alert fired: 2 of 2 plans in the last hour missed the objective.** | `/ops`, Alert history                  |

It resolved at 19:20:05. It fired again at 19:25:16, with 2 misses in 8 plans.

A plan counts as a miss when code did part of Gemini's work, even if the plan is valid and fast.

![The operations page with the red line: Alert firing since 24/12/2026, 18:04:14](pa5-live-alert.webp)

The screenshot was taken later, when two more plans had been made. It counts the plans of the last 24
hours; the alert looks at the last hour only.

## Log lines

Copied from `/ops` on version `4bc5421`. The times are UTC, so add 7 hours.

```json
{"time":"2026-12-24T10:55:27.527Z","level":"error","service":"wandora","version":"4bc5421","ok":false,"ms":5814,"costUsd":null,"status":503,"error":"{\"error\":{\"code\":503,\"message\":\"This model is currently experiencing high demand. Spikes in demand are usually temporary. Please try again later.\",\"status\":\"UNAVAILABLE\"}}","runId":"1617f0cf-e393-4f8f-ba83-2b288ad47146","event":"model.call"}
{"time":"2026-12-24T10:55:55.404Z","level":"info","service":"wandora","version":"4bc5421","phase":"confirm","ms":8242,"runId":"1617f0cf-e393-4f8f-ba83-2b288ad47146","event":"phase.finished"}
{"time":"2026-12-24T11:03:57.191Z","level":"warn","service":"wandora","version":"4bc5421","phase":"propose","error":"Gemini returned incomplete candidate scores.","runId":"7cdf1afb-de19-450e-ae0f-1e9377d9ce49","event":"fallback.used"}
{"time":"2026-12-24T11:04:14.893Z","level":"info","service":"wandora","version":"4bc5421","phase":"confirm","ms":4456,"runId":"7cdf1afb-de19-450e-ae0f-1e9377d9ce49","event":"phase.finished"}
```
