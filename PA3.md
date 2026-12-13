# PA#3 — Wandora

Team members: 23127078 and 23127116.

## Submitted run

The [committed Gemini run](runs/dev-2026-12-12-prompts/) contains the twelve dev requests' outputs, tool calls, prompts and token measurements. Re-scoring on 12 December returned PASS with zero violations, 60/60 structurally correct calls, p90 5.966 seconds and at most ten calls per plan. The published place data is version 50d277c. Model and cost arithmetic are in the [README](README.md).

To generate a fresh run with Node 24 and the server-side model credentials:

```sh
npm ci
npm run agent -- --data data --requests travel-eval/dev-set/requests.jsonl --out runs/local
node travel-eval/eval.mjs --data data --requests travel-eval/dev-set/requests.jsonl --plans runs/local/plans.jsonl --tools runs/local/tool-log.jsonl
```

## Public deployment and demo accounts

The public demo is deployed at https://wandora-pa3.onrender.com. Health check: https://wandora-pa3.onrender.com/api/health.

Four demo accounts share the group PA3 Demo 8b1bce (1,000,000 VND total). Each member's cap is 300,000 VND. All four use the same demo-only password, published here so graders can sign in.

| Handle         | Password                   |
| -------------- | -------------------------- |
| pa3demo8b1bce1 | `Wa3-112e4e036d3d0812a28e` |
| pa3demo8b1bce2 | `Wa3-112e4e036d3d0812a28e` |
| pa3demo8b1bce3 | `Wa3-112e4e036d3d0812a28e` |
| pa3demo8b1bce4 | `Wa3-112e4e036d3d0812a28e` |

Verified on 12 December 2026. The public app returned HTTP 200 and /api/health returned {"status":"ok"}. Search by type, district, price level, weekday and opening time returned the matching place. Gemini returned ten candidate places with per-member ratings, and the planner produced a four-stop draft. Pinning kept the selected place and removing a place excluded it. A second group member saw no draft before Save and saw the saved plan afterward. The API refused attempts to change another member's cap, save an invented menu item, use an invented place, schedule outside opening/request hours, violate travel time, or exceed the member cap and group budget. Repeating Save with the same idempotency key returned the existing receipt at version 2.

The service runs on Render Free from `main`. Accounts, groups and plans are stored in Supabase
PostgreSQL through the `DATABASE_URL` secret, so they survive the free instance spinning down; an
earlier SQLite file on the instance was erased that way, and the demo group was recreated. Keep
the service running through PA#4 grading as far as the free plan allows.

**No key in the browser.** Every JavaScript and CSS file the live site sends (8 files, about
600 KB) and its HTML were searched for `AIza` (the start of every Google key), `GEMINI`,
`AUTH_SESSION_SECRET`, `DATABASE_URL`, `postgres`, `supabase`, `generativelanguage`,
`@google/genai` and `NEXT_PUBLIC_`. The only match is the planner's "Gemini" option label. The
same search on a local build made with a fake, recognisable key found nothing either.

**Group page after the move to PostgreSQL.** The checks above ran before the move. Afterwards the
Group page crashed: PostgreSQL returned the member cap as `capvnd` instead of `capVnd`. The fix is
in `src/server/accounts.ts` with a test in `tests/groups.test.ts` (AI-LOG, "The Group page
crashed on the live site"). The group checks are repeated on the live site after it is deployed.

The committed run remains at runs/dev-2026-12-12-prompts/. The recording link is pending.
