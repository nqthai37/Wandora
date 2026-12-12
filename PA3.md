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

## Deployment handoff

Build the Dockerfile on a Node-compatible Docker host. Mount a persistent volume at /var/lib/wandora writable by UID 1000. Set AUTH_SESSION_SECRET to a stable random secret of at least 32 bytes, GEMINI_API_KEY to the server-side key and GEMINI_MODEL to gemini-3.5-flash-lite. Route HTTPS to port 3000 and check /api/health. Use one application instance with the persistent SQLite volume.

Public URL, four demo accounts in one group and the recording link are pending hosting. Create demo accounts through Group, invite three members, set their caps and verify the full Gemini-to-Save flow on the public site. Keep it online until PA#4 marks are released.
