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

Four demo accounts share the group PA3 Demo 8b1bce (1,000,000 VND total). Caps on 13 December: member 1 650,000 VND (changed in the recording), member 2 500,000 VND, members 3 and 4 300,000 VND. Spending follows the lowest cap in the group, so each member may spend at most 300,000 VND. All four use the same demo-only password, published here so graders can sign in.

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
Group page crashed (PostgreSQL returned the member cap as `capvnd` instead of `capVnd`) and the
Saved page failed (a query parameter PostgreSQL could not type). Both are fixed, with tests, in
`src/server/accounts.ts` and `src/server/review.ts` (AI-LOG, 12–13 December).

**Re-checked on the live site, 13 December 2026, after the fixes were deployed.** Direct API
requests signed in as `pa3demo8b1bce1` (A) and `pa3demo8b1bce2` (B), all passing:

- A and B are in the same four-member group; A cannot change B's cap (403).
- A manual draft keeps the pinned place and leaves out the removed one.
- Before Save, B's plan list stays empty, B cannot read the draft by id, cannot save it (403)
  and cannot edit it (404).
- The edit request refuses, with 422 and the rule's name: a closed place (`closed`), a gap
  shorter than the motorbike ride (`travel-time`), an invented place (`unknown-place`), an
  invented item (`unknown-item`), and B spending far over the lowest cap (`personal-cap`).
- Gemini mode returns a draft in 10 seconds with no validation errors; B still sees nothing.
- Saving that draft twice with one idempotency key returns 200 both times, and B then sees
  exactly one new plan.

The committed run remains at runs/dev-2026-12-12-prompts/.

## Recording

[https://youtu.be/yh9uuxVYwAo](https://youtu.be/yh9uuxVYwAo) (3 min 32 s, no sound). On the deployment: member 1 signs in, shows the group and its
caps, requests a two-day plan in Gemini mode, pins and removes candidates, reviews the draft with
each member's spending, and saves it; member 4 then signs in and sees the saved plan.
