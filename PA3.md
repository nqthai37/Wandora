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

Four demo accounts share the group PA3 Demo 8b1bce (1,000,000 VND total). Each member's cap is 300,000 VND. Passwords are provided separately to the team.

| Handle         |
| -------------- |
| pa3demo8b1bce1 |
| pa3demo8b1bce2 |
| pa3demo8b1bce3 |
| pa3demo8b1bce4 |

Verified on 12 December 2026. The public app returned HTTP 200 and /api/health returned {"status":"ok"}. Search by type, district, price level, weekday and opening time returned the matching place. Gemini returned ten candidate places with per-member ratings, and the planner produced a four-stop draft. Pinning kept the selected place and removing a place excluded it. A second group member saw no draft before Save and saw the saved plan afterward. The API refused attempts to change another member's cap, save an invented menu item, use an invented place, schedule outside opening/request hours, violate travel time, or exceed the member cap and group budget. Repeating Save with the same idempotency key returned the existing receipt at version 2.

The service uses Render Free. Its filesystem is ephemeral, so SQLite-backed accounts, groups, and plans can disappear when the service restarts or spins down after inactivity. Recreate the demo group and accounts if that happens. Keep the service running through PA#4 grading as far as the free plan allows.

The committed run remains at runs/dev-2026-12-12-prompts/. The recording link is pending.
