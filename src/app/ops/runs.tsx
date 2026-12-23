"use client";
import { useState, type FormEvent } from "react";
import type { Report } from "@/server/reports";
import type { RunLine } from "@/server/run-log";
import { REASONS } from "../report-stop";
import Dashboard, { type Health } from "./dashboard";
import styles from "./runs.module.css";

type Run = { runId: string; startedAt: string; lastAt: string; lines: number };

const local = (time: string) =>
  new Date(time).toLocaleString("en-GB", { timeZone: "Asia/Ho_Chi_Minh" });
const list = (value: unknown) =>
  Array.isArray(value) && value.length ? value.join(", ") : "none";

/** One line of text for a step: what it was, and what came of it. */
function describe(line: RunLine): string {
  switch (line.event) {
    case "tool.call":
      return `${line.structureOk ? "structure correct" : "wrong structure"} · ${line.args ?? ""}${line.error ? " · " + line.error : ""}`;
    case "model.call":
      return `${line.model ?? "unknown model"} · ${line.inputTokens ?? 0} tokens in, ${line.outputTokens ?? 0} out · ${line.costUsd == null ? "no price" : "$" + line.costUsd}${line.error ? " · " + line.error : ""}`;
    case "repair.round":
      return `round ${line.round} · to fix: ${list(line.violations)}`;
    case "validator.check":
    case "validator.final":
      return `${line.ok ? "passed" : "blocked"} · violations: ${list(line.violations)}`;
    case "agent.finished":
      return `${line.limit ? "stopped by " + line.limit : "done"} · ${line.toolCalls} tool calls · ${line.repairRounds} repair rounds · ${(Number(line.totalMs) / 1000).toFixed(1)} s`;
    case "plan.save":
      return `status ${line.status}${line.error ? " · " + line.error : ""}`;
    case "stop.reported":
      return `${line.reason} · ${line.place} · ${local(String(line.startsAt))}`;
    case "holiday.found":
      return Object.entries(line.holidays as Record<string, string>)
        .map((h) => h.join(" "))
        .join(", ");
    default:
      return [line.mode, line.error].filter(Boolean).join(" · ");
  }
}
const name = (line: RunLine) =>
  line.event === "tool.call"
    ? `tool ${line.seq} · ${line.tool}`
    : line.phase
      ? `${line.phase} · ${line.event.slice(6)}`
      : line.event;

/** Bars on one time axis per request: waiting for the user is not drawn. */
function Trace({ lines }: { lines: RunLine[] }) {
  const parts: RunLine[][] = [];
  for (const line of lines) {
    if (line.event === "phase.started" || line.event === "plan.save")
      parts.push([]);
    (parts.at(-1) ?? parts[parts.push([]) - 1]).push(line);
  }
  return parts.map((part, i) => {
    const end = (l: RunLine) => Date.parse(l.time);
    const from = Math.min(...part.map((l) => end(l) - (l.ms ?? 0)));
    const width = Math.max(1, Math.max(...part.map(end)) - from);
    return (
      <table key={i} className={styles.trace}>
        <caption>{local(part[0].time)}</caption>
        <tbody>
          {part.map((line, j) => (
            <tr key={j} data-level={line.level}>
              <th scope="row">{name(line)}</th>
              <td className={styles.ms}>
                {line.ms === undefined ? "" : line.ms + " ms"}
              </td>
              <td className={styles.axis}>
                <span
                  style={{
                    marginLeft:
                      ((end(line) - (line.ms ?? 0) - from) / width) * 98 + "%",
                    width: ((line.ms ?? 0) / width) * 98 + "%",
                  }}
                />
              </td>
              <td>{describe(line)}</td>
            </tr>
          ))}
        </tbody>
      </table>
    );
  });
}

export default function Runs() {
  const [token, setToken] = useState("");
  const [runs, setRuns] = useState<Run[]>();
  const [open, setOpen] = useState<{ runId: string; lines: RunLine[] }>();
  const [reports, setReports] = useState<Report[]>([]);
  const [health, setHealth] = useState<Health>();
  const [message, setMessage] = useState("");

  async function read(path: string) {
    const response = await fetch("/api/ops/" + path, {
      headers: { Authorization: "Bearer " + token },
    });
    const data = await response.json();
    if (!response.ok) throw new Error(data.detail);
    return data;
  }
  async function load(id?: string, hours = health?.metrics.hours ?? 24) {
    setMessage("");
    try {
      if (id) {
        setOpen(await read("runs?id=" + encodeURIComponent(id)));
        return;
      }
      const [numbers, recent, problems] = await Promise.all([
        read("metrics?hours=" + hours),
        read("runs"),
        read("reports"),
      ]);
      setReports(problems.reports);
      setHealth(numbers);
      setRuns(recent.runs);
    } catch (error) {
      setMessage((error as Error).message);
    }
  }
  const submit = (e: FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    const id = new FormData(e.currentTarget).get("id");
    void load(id ? String(id).trim() : undefined);
  };

  return (
    <main className={styles.page}>
      <h1>Operations</h1>
      {message && <p role="alert">{message}</p>}
      {!runs ? (
        <form className={styles.bar} onSubmit={submit}>
          <label>
            Log token
            <input
              type="password"
              autoComplete="off"
              required
              value={token}
              onChange={(e) => setToken(e.target.value)}
            />
          </label>
          <button>Open logs</button>
        </form>
      ) : open ? (
        <>
          <button className="outline" onClick={() => setOpen(undefined)}>
            All runs
          </button>
          <h2>Run {open.runId}</h2>
          <Trace lines={open.lines} />
          <details>
            <summary>{open.lines.length} log lines as JSON</summary>
            <pre>{open.lines.map((l) => JSON.stringify(l)).join("\n")}</pre>
          </details>
        </>
      ) : (
        <>
          {health && (
            <Dashboard
              {...health}
              onHours={(hours) => load(undefined, hours)}
            />
          )}
          <h2>Problem reports</h2>
          {reports.length ? (
            <table className={styles.runs}>
              <thead>
                <tr>
                  <th>Reported (GMT+7)</th>
                  <th>Problem</th>
                  <th>Place</th>
                  <th>Stop starts (GMT+7)</th>
                  <th>Note</th>
                  <th>Log of the run</th>
                </tr>
              </thead>
              <tbody>
                {reports.map((r) => (
                  <tr key={r.id}>
                    <td>{local(r.createdAt)}</td>
                    <td>{REASONS[r.reason]}</td>
                    <td>{r.placeId}</td>
                    <td>{local(r.startsAt)}</td>
                    <td>{r.note || "–"}</td>
                    <td>
                      <button className="plain" onClick={() => load(r.runId)}>
                        {r.runId}
                      </button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          ) : (
            <p>No problem has been reported.</p>
          )}
          <h2>Runs</h2>
          <p>Every log line of one plan, from the request to Save.</p>
          <form className={styles.bar} onSubmit={submit}>
            <label>
              Run id
              <input name="id" placeholder="Leave empty to refresh the list" />
            </label>
            <button>Find</button>
          </form>
          <table className={styles.runs}>
            <thead>
              <tr>
                <th>Started (GMT+7)</th>
                <th>Run id</th>
                <th>Lines</th>
              </tr>
            </thead>
            <tbody>
              {runs.map((r) => (
                <tr key={r.runId}>
                  <td>{local(r.startedAt)}</td>
                  <td>
                    <button className="plain" onClick={() => load(r.runId)}>
                      {r.runId}
                    </button>
                  </td>
                  <td>{r.lines}</td>
                </tr>
              ))}
            </tbody>
          </table>
          {!runs.length && <p>No runs yet.</p>}
        </>
      )}
    </main>
  );
}
