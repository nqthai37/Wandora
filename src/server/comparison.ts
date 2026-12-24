import { savedRequests, spendOf } from "./metrics";
import type { RunLine } from "./run-log";

export function compare(
  requests: { id: string; manual: RunLine[]; agent: RunLine[] }[],
) {
  if (requests.length !== 10 || new Set(requests.map((r) => r.id)).size !== 10)
    throw new Error("Provide ten distinct requests.");
  const seen = new Set<string>();
  const versions = new Set<string>();
  const people = new Set<string>();
  function measure(lines: RunLine[], mode: string) {
    const [result] = savedRequests(lines);
    if (
      !result?.runId ||
      lines.some((l) => l.runId !== result.runId) ||
      seen.has(result.runId) ||
      result.mode !== mode ||
      !(result.seconds > 0)
    )
      throw new Error(
        "Missing, repeated, mixed or incorrectly labelled run: " + mode,
      );
    seen.add(result.runId);
    const end = lines.findIndex(
      (l) => l.event === "plan.save" && l.status === 200,
    );
    const trace = lines.slice(0, end + 1);
    const opened = trace.find((l) => l.event === "request.opened");
    if (!opened?.user) throw new Error("Missing actor.");
    people.add(String(opened.user));
    for (const l of trace) versions.add(l.version);
    const calls = trace.filter((l) => l.event === "model.call");
    return {
      ...result,
      fallback: trace.some((l) => l.event === "fallback.used"),
      calls: calls.length,
      estimatedUsd: calls.some((c) => typeof c.costUsd !== "number")
        ? null
        : spendOf(trace),
      events: trace.map(
        ({ time, event, mode, status, violations, edits, ms, costUsd }) => ({
          time,
          event,
          mode,
          status,
          violations,
          edits,
          ms,
          costUsd,
        }),
      ),
    };
  }
  const pairs = requests.map((r, i) => {
    const manual = measure(r.manual, "manual"),
      agent = measure(r.agent, "agent");
    const [first, last] = i % 2 ? [agent, manual] : [manual, agent];
    if (Date.parse(first.savedAt) > Date.parse(last.openedAt))
      throw new Error("Check alternation or overlap for " + r.id);
    return { id: r.id, manual, agent, ratio: agent.seconds / manual.seconds };
  });
  if (people.size !== 1) throw new Error("Check actor across runs.");
  const sorted = pairs.map((p) => p.ratio).sort((a, b) => a - b);
  const median = (sorted[4] + sorted[5]) / 2;
  return {
    // More than one means that a deploy fell between the runs: say so.
    versions: [...versions],
    pairs,
    median,
    meetsTarget: median <= 0.5,
  };
}
