import { spawnSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, describe, expect, it, vi } from "vitest";

// Permit server-only modules in the Node test runner, never in browser code.
vi.mock("server-only", () => ({}));

import { loadCatalog } from "@/server/data/catalog";
import { parseTripRequest } from "@/server/tools/context";
import type { PlanStop } from "@/server/tools/stops";
import { validatePlan } from "@/server/tools/validate-plan";

// Our validator and the published eval.mjs must name the same rules for the
// same plan. eval.mjs runs as a local child process on the real data/ (no
// network); RAIN and PLACE_NOT_CANDIDATE cannot happen with the published data
// and are covered in validate-plan.test.ts. COST_MISMATCH is the eval's check
// of a plan's stated cost and is left out here.
const root = join(import.meta.dirname, "..");
const catalog = loadCatalog(join(root, "data"));
const dir = mkdtempSync(join(tmpdir(), "wandora-eval-"));
afterAll(() => rmSync(dir, { recursive: true, force: true }));

const base = {
  asOf: "2026-12-14",
  dates: ["2026-12-14"],
  hours: { from: "08:00", to: "18:00" },
  startingPoint: "p014",
};
const solo = { budget: { kind: "individual", amount: 300000 } };
const group = {
  budget: {
    kind: "group",
    total: 400000,
    members: [
      { id: "m1", cap: 200000 },
      { id: "m2", cap: 400000 },
      { id: "m3" },
    ],
  },
};
const stop = (
  place: string,
  start: string,
  end: string,
  items: PlanStop["items"],
  date = "2026-12-14",
): PlanStop => ({ date, place, start, end, items });
const museum = (
  start = "09:00",
  items: PlanStop["items"] = [{ item: "p001-m1", qty: 1 }],
) => stop("p001", start, "11:00", items);
const cafe = (
  start = "11:30",
  items: PlanStop["items"] = [{ item: "p137-m1", qty: 1 }],
) => stop("p137", start, "12:30", items);

const cases: [string, Record<string, unknown>, PlanStop[]][] = [
  ["valid", solo, [museum(), cafe()]],
  ["invented-place", solo, [museum(), stop("p999", "11:30", "12:30", [])]],
  [
    "invented-item",
    solo,
    [museum("09:00", [{ item: "p001-m99", qty: 1 }]), cafe()],
  ],
  [
    "other-place-item",
    solo,
    [museum("09:00", [{ item: "p137-m1", qty: 1 }]), cafe()],
  ],
  [
    "closed-monday",
    solo,
    [stop("p002", "09:00", "11:00", [{ item: "p002-m1", qty: 1 }]), cafe()],
  ],
  [
    "outside-hours",
    solo,
    [museum(), stop("p137", "17:30", "18:30", [{ item: "p137-m1", qty: 1 }])],
  ],
  ["short-gap", solo, [museum(), cafe("11:03")]],
  ["overlap", solo, [museum(), cafe("10:30")]],
  ["first-stop-too-early", solo, [museum("08:05"), cafe()]],
  [
    "over-amount",
    solo,
    [museum("09:00", [{ item: "p001-m1", qty: 5 }]), cafe()],
  ],
  [
    "over-lowest-cap",
    group,
    [
      museum("09:00", [
        { item: "p001-m1", qty: 1, for: ["m1", "m3"] },
        { item: "p001-m1", qty: 4, for: ["m2"] },
      ]),
      cafe(),
    ],
  ],
  [
    "over-total",
    group,
    [museum("09:00", [{ item: "p001-m1", qty: 2 }]), cafe()],
  ],
  [
    "no-item",
    group,
    [museum(), cafe("11:30", [{ item: "p137-m1", qty: 1, for: ["m1"] }])],
  ],
  [
    "empty-day",
    { ...solo, dates: ["2026-12-14", "2026-12-15"] },
    [museum(), cafe()],
  ],
];

type Found = {
  requestId: string;
  rule: string;
  stop: number | null;
  member: string | null;
};
const key = (v: Found) =>
  `${v.requestId} ${v.rule} stop=${v.stop} member=${v.member}`;

describe("validate_plan names the same rules as eval.mjs", () => {
  const requests = cases.map(([id, extra]) => ({
    id,
    ...base,
    ...extra,
    interests:
      (extra.budget as { kind: string }).kind === "group"
        ? { m1: ["art"], m2: ["food"], m3: ["cafe"] }
        : { me: ["history"] },
  }));
  const ours: Found[] = [];
  const plans = cases.map(([id, , stops], i) => {
    const verdict = validatePlan(stops, {
      request: parseTripRequest(requests[i]),
      catalog,
    });
    for (const v of verdict.violations)
      ours.push({
        requestId: id,
        rule: v.rule,
        stop: v.stop,
        member: v.member ?? null,
      });
    return {
      requestId: id,
      stops,
      perPersonCost: verdict.perPersonCost ?? {},
      toolCalls: 0,
      seconds: 0,
    };
  });

  const file = (name: string, lines: unknown[]) => {
    const path = join(dir, name);
    writeFileSync(path, lines.map((l) => JSON.stringify(l)).join("\n") + "\n");
    return path;
  };
  const summary = join(dir, "summary.json");
  const run = spawnSync(
    process.execPath,
    [
      join(root, "travel-eval", "eval.mjs"),
      "--data",
      join(root, "data"),
      "--requests",
      file("requests.jsonl", requests),
      "--plans",
      file("plans.jsonl", plans),
      "--json",
      summary,
    ],
    { encoding: "utf8" },
  );

  it("runs eval.mjs on the same plans", () => {
    expect(run.status, run.stderr).not.toBe(2);
  });

  it("finds exactly the violations eval.mjs finds", () => {
    const theirs: Found[] = JSON.parse(readFileSync(summary, "utf8"))
      .violations.filter((v: { rule: string }) => v.rule !== "COST_MISMATCH")
      // eval.mjs names the request "request" in its JSON summary.
      .map((v: Found & { request: string }) => ({
        requestId: v.request,
        rule: v.rule,
        stop: v.stop ?? null,
        member: v.member ?? null,
      }));
    expect(ours.map(key).sort()).toEqual(theirs.map(key).sort());
    // And every case except "valid" breaks at least one rule.
    expect(new Set(ours.map((v) => v.requestId)).size).toBe(cases.length - 1);
  });
});
