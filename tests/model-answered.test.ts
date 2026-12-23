import { spawnSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, describe, expect, it } from "vitest";

// CI #86 was green with 15 of 18 plans made by code, because eval.mjs only says
// that a plan is valid (docs/postmortem/2026-12-17-gemini-daily-quota.md).
const dir = mkdtempSync(join(tmpdir(), "wandora-answered-"));
afterAll(() => rmSync(dir, { recursive: true, force: true }));

const model = { status: "done", fallback: false };
const slow = { status: "limit", limit: "time", fallback: true };
const quota = (per: string) => ({
  status: "error",
  fallback: true,
  error: `{"error":{"code":429,"message":"Generate content requests per ${per} limit exceeded on Free Tier."}}`,
});

let files = 0;
function check(...sets: object[][]) {
  const paths = sets.map((lines) => {
    const path = join(dir, `runs-${files++}.jsonl`);
    writeFileSync(path, lines.map((l) => JSON.stringify(l) + "\n").join(""));
    return path;
  });
  return spawnSync(
    process.execPath,
    ["scripts/check-model-answered.mjs", ...paths],
    { encoding: "utf8" },
  );
}

describe("the model answered", () => {
  it("passes when the model made the plans", () => {
    const run = check([model, model], [model]);
    expect(run.stdout).toContain("PASS");
    expect(run.status).toBe(0);
  });

  it("allows code to make up to half of a set", () => {
    expect(check([model, quota("minute")]).status).toBe(0);
  });

  it("fails when code made more than half of any set", () => {
    const run = check([model, model, model], [slow, quota("minute"), model]);
    expect(run.stdout).toContain("code made 2 of 3 plans");
    expect(run.status).toBe(1);
  });

  it("fails on one request over the daily limit", () => {
    const run = check([model, model, model, quota("day")]);
    expect(run.stdout).toContain("daily limit");
    expect(run.status).toBe(1);
  });

  it("fails on an empty or missing run log, or none at all", () => {
    expect(check([]).stdout).toContain("no plans");
    expect(check([]).status).toBe(1);
    expect(check().status).toBe(1);
    const missing = spawnSync(
      process.execPath,
      ["scripts/check-model-answered.mjs", join(dir, "none.jsonl")],
      { encoding: "utf8" },
    );
    expect(missing.stdout).toContain("no plans");
    expect(missing.status).toBe(1);
  });

  it("runs in the eval job on every set the agent writes", () => {
    const ci = readFileSync(".github/workflows/ci.yml", "utf8");
    const step = ci
      .split("\n")
      .find((l) => l.includes("scripts/check-model-answered.mjs"));
    const sets = [...ci.matchAll(/--out (out\/\w+) --pause/g)].map((m) => m[1]);
    expect(sets).toHaveLength(4);
    for (const set of sets) expect(step).toContain(`${set}/runs.jsonl`);
  });
});
