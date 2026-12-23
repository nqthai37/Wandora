# Manual versus Gemini

**Status on 23 December 2026** — protocol prepared. No timed pairs or speed claim yet.

## Inputs

Use [the first ten dev requests](../travel-eval/dev-set/requests.jsonl), moving every trip forward 14 days to keep weekdays and use future dates. This adaptation changes holiday and weather exposure. Use the same live conditions for both modes and record any changes. Dates below are inclusive, in Ho Chi Minh City time. Amounts are thousands of VND. Each slash separates a member, with individual caps in parentheses. Use a one-person group for solo requests.

| ID  | Dates     | Hours       | Origin | Budget | Interests and caps                                         | First  |
| --- | --------- | ----------- | ------ | -----: | ---------------------------------------------------------- | ------ |
| d01 | Dec 28    | 08:00–18:00 | p014   |    300 | history, culture                                           | Manual |
| d02 | Jan 2     | 09:00–21:00 | p079   |    150 | food, street_food                                          | Gemini |
| d03 | Dec 29    | 09:00–20:00 | p017   |    900 | art (200) / food (400) / shopping, entertainment           | Manual |
| d04 | Jan 2–3   | 08:30–21:00 | p013   |   1600 | nature / family / food / nature, photography               | Gemini |
| d05 | Jan 1     | 17:00–23:30 | p017   |    600 | nightlife, view                                            | Manual |
| d06 | Dec 30    | 07:00–12:00 | p020   |    500 | cafe (250) / religion (250)                                | Gemini |
| d07 | Jan 7     | 09:00–17:00 | p016   |    500 | nature, photography                                        | Manual |
| d08 | Jan 3     | 10:00–19:00 | p079   |   1000 | food (100) / shopping (150) / food / local_life / shopping | Gemini |
| d09 | Dec 31    | 13:00–22:00 | p099   |    350 | street_food, local_life                                    | Manual |
| d10 | Dec 28–29 | 08:00–17:00 | p004   |    700 | art, history                                               | Gemini |

## Procedure

1. Record the operator, prior exposure to each request, date, device, deployment SHA and any warm-up. Use one human planner and account throughout. Prepare the relevant group, interests and caps before each pair. Keep those inputs fixed for both attempts.
2. Start with the mode in the last column. From the mode click, enter dates, hours and origin. Build an itinerary you would actually accept. Check hours, interests, travel and spend. Save, then repeat from a fresh request in the other mode. Record failures, fallbacks and interruptions alongside the pair. Do not replace a slow attempt silently.
3. In [operations](https://wandora-pa3.onrender.com/ops), identify both run IDs. Put ten objects like `{"id":"d01","manual":"UUID","agent":"UUID"}` into a JSON array in order. Keep the read-only token in the private environment. From the repo root, run the following on Node 24.

```sh
node --conditions=react-server --env-file-if-exists=.env --import ./scripts/ts-resolve.mjs scripts/compare.mjs pairs.json > comparison.json
```

4. Inspect the exported event fields and attach the reviewed file. The script keeps timestamps, validation codes, edits and cost fields. It rejects mismatched modes, repeated IDs, missing successful saves, order errors within a pair and changes of account or logged version. Check the actual trip inputs by hand. The script cannot verify that a human performed the tasks.
5. Report seconds from `request.opened` to the first `plan.save` with status 200, violations blocked before Save, edits to agent drafts, fallback use and agent/manual time per pair. Average the fifth and sixth sorted ratios. The target is a median at or below 0.50. Explain an actual loss or the case with most rework using its trace, including what a person had to fix. Keep the measured result even if it misses the target.
