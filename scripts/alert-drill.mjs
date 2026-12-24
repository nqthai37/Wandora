// Isolated drill, no production requests, model calls or outbound notifications.
import { PlanStore } from "../src/server/plans/store.ts";
import { alertHistory, checkAlert } from "../src/server/alert.ts";
import { strict as assert } from "node:assert";
import { randomUUID } from "node:crypto";
delete process.env.ALERT_WEBHOOK_URL;
delete process.env.RENDER_GIT_COMMIT;
const db = new PlanStore(":memory:");
const now = new Date();
try {
  for (const minutes of [30, 20]) {
    const runId = randomUUID();
    for (const [n, event] of ["phase.started", "phase.finished"].entries()) {
      const time = new Date(+now - minutes * 60000 + n * 80000).toISOString();
      const line = {
        event,
        time,
        runId,
        phase: "confirm",
        mode: "agent",
        ...(n ? { ms: 80000 } : {}),
      };
      await db.run(
        "INSERT INTO run_logs(id,run_id,at,n,line) VALUES(?,?,?,?,?)",
        randomUUID(),
        runId,
        time,
        n,
        JSON.stringify(line),
      );
      console.log(JSON.stringify({ fixture: true, ...line }));
    }
    await checkAlert(db, now);
    assert.equal((await alertHistory(db)).length, minutes === 30 ? 0 : 1);
  }
  await checkAlert(db, now);
  const later = new Date(+now + 61 * 60000);
  await checkAlert(db, later);
  const history = await alertHistory(db);
  assert.deepEqual(history, [
    {
      firedAt: now.toISOString(),
      resolvedAt: later.toISOString(),
      bad: 2,
      total: 2,
    },
  ]);
  console.log(
    JSON.stringify({ drill: "local", simulatedClock: true, history }),
  );
} finally {
  db.close();
}
