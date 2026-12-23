"use client";
import type { Alert } from "@/server/alert";
import type { Metrics } from "@/server/metrics";
import styles from "./runs.module.css";

export type Health = { metrics: Metrics; alerts: Alert[] };

const zone = { timeZone: "Asia/Ho_Chi_Minh" } as const;
const local = (time: string) => new Date(time).toLocaleString("en-GB", zone);
const seconds = (ms: number | null) =>
  ms === null ? "–" : (ms / 1000).toFixed(1) + " s";
const percent = (share: number | null) =>
  share === null ? "–" : (share * 100).toFixed(share === 1 ? 0 : 1) + "%";
const usd = (value: number) => "$" + value.toFixed(value < 1 ? 3 : 2);

function Tile(props: { label: string; value: string; note?: string }) {
  return (
    <div className={styles.tile}>
      <dt>{props.label}</dt>
      <dd>{props.value}</dd>
      {props.note && <small>{props.note}</small>}
    </div>
  );
}

function PlansPerHour({ perHour }: Pick<Metrics, "perHour">) {
  const most = Math.max(1, ...perHour.map((h) => h.plans));
  const label = (hour: string) =>
    new Date(hour).toLocaleString("en-GB", {
      ...zone,
      weekday: "short",
      hour: "2-digit",
      minute: "2-digit",
    });
  const step = perHour.length / 4;
  return (
    <figure className={styles.chart}>
      <figcaption>Agent plans per hour (GMT+7)</figcaption>
      <div className={styles.plot}>
        <span className={styles.most}>{most}</span>
        {perHour.map((h) => (
          <div
            key={h.hour}
            className={styles.slot}
            data-tip={`${label(h.hour)} · ${h.plans} ${h.plans === 1 ? "plan" : "plans"}`}
          >
            <span style={{ height: (h.plans / most) * 100 + "%" }} />
          </div>
        ))}
      </div>
      <div className={styles.ticks}>
        {[0, 1, 2, 3].map((i) => (
          <span key={i}>{label(perHour[i * step].hour)}</span>
        ))}
      </div>
      <details>
        <summary>Hours with plans, as a table</summary>
        <table className={styles.runs}>
          <tbody>
            {perHour
              .filter((h) => h.plans)
              .map((h) => (
                <tr key={h.hour}>
                  <td>{local(h.hour)}</td>
                  <td>{h.plans}</td>
                </tr>
              ))}
          </tbody>
        </table>
      </details>
    </figure>
  );
}

export default function Dashboard({
  metrics: m,
  alerts,
  onHours,
}: Health & { onHours: (hours: number) => void }) {
  const firing = alerts.find((a) => !a.resolvedAt);
  const rules = Object.entries(m.blocked).sort((a, b) => b[1] - a[1]);
  const total = (values: number[]) => values.reduce((a, b) => a + b, 0);
  return (
    <section>
      <label className={styles.range}>
        Time range
        <select
          value={m.hours}
          onChange={(e) => onHours(Number(e.target.value))}
        >
          <option value={24}>Last 24 hours</option>
          <option value={168}>Last 7 days</option>
        </select>
      </label>
      <p className={styles.state} data-firing={!!firing}>
        {firing
          ? `▲ Alert firing since ${local(firing.firedAt)}`
          : "● No alert firing"}
      </p>
      <dl className={styles.tiles}>
        <Tile
          label="SLO: from the model within 60 s"
          value={percent(m.slo.share)}
          note={`${m.slo.good} of ${m.slo.total} plans · target ${percent(m.slo.target)}`}
        />
        <Tile label="Plan time, p50" value={seconds(m.p50Ms)} />
        <Tile label="Plan time, p90" value={seconds(m.p90Ms)} />
        <Tile
          label="Tool calls, correct structure"
          value={percent(m.structureShare)}
          note={`${m.toolCalls} calls`}
        />
        <Tile label="Repair rounds" value={String(m.repairRounds)} />
        <Tile
          label="Violations blocked"
          value={String(total(Object.values(m.blocked)))}
          note={rules.map(([rule, n]) => `${rule} ${n}`).join(" · ")}
        />
        <Tile
          label="Runs stopped by a limit"
          value={String(total(Object.values(m.limits)))}
          note={`12 calls: ${m.limits["tool-calls"]} · 90 s: ${m.limits.time} · repairs: ${m.limits["repair-rounds"]}`}
        />
        <Tile
          label="Model errors"
          value={String(m.modelErrors)}
          note={`${m.modelTimeouts} timeouts · ${m.modelCalls} model calls`}
        />
        <Tile
          label="Plans or places made by code"
          value={String(m.fallbacks)}
          note="the model failed or gave no usable plan"
        />
        <Tile
          label="Model spend"
          value={usd(m.spendUsd)}
          note={`at paid prices · cap ${usd(m.capUsd)} in any 24 hours`}
        />
      </dl>
      <PlansPerHour perHour={m.perHour} />
      <h2>From opening a request to Save</h2>
      {m.requests.length ? (
        <table className={styles.runs}>
          <thead>
            <tr>
              <th>Opened (GMT+7)</th>
              <th>Mode</th>
              <th>Time to Save</th>
              <th>Violations blocked</th>
              <th>Edits to the agent&apos;s schedule</th>
              <th>Run id</th>
            </tr>
          </thead>
          <tbody>
            {m.requests.map((r) => (
              <tr key={r.runId}>
                <td>{local(r.openedAt)}</td>
                <td>{r.mode}</td>
                <td>{r.seconds.toFixed(1)} s</td>
                <td>{r.blocked}</td>
                <td>{r.mode === "agent" ? r.edits : "–"}</td>
                <td>{r.runId}</td>
              </tr>
            ))}
          </tbody>
        </table>
      ) : (
        <p>No request was saved in this time range.</p>
      )}
      <h2>Alert history</h2>
      <p>
        Fires when, in the last hour, two or more agent plans missed the SLO and
        fewer than 90% met it.
      </p>
      {alerts.length ? (
        <table className={styles.runs}>
          <thead>
            <tr>
              <th>Fired (GMT+7)</th>
              <th>Resolved</th>
              <th>Plans that missed it</th>
            </tr>
          </thead>
          <tbody>
            {alerts.map((a) => (
              <tr key={a.firedAt}>
                <td>{local(a.firedAt)}</td>
                <td>{a.resolvedAt ? local(a.resolvedAt) : "still firing"}</td>
                <td>
                  {a.bad} of {a.total}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      ) : (
        <p>It has not fired yet.</p>
      )}
    </section>
  );
}
