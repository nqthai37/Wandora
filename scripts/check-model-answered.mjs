// Fails when the plans of an eval run did not come from the model. eval.mjs says
// that a plan is valid, not who made it: when the model fails, code makes a valid
// plan, and CI #86 was green with 15 of 18 plans made that way.
//
//   node scripts/check-model-answered.mjs out/dev/runs.jsonl out/own/runs.jsonl
//
// A set fails when one request met Gemini's daily limit (every later request will
// too), or when code made more than half of its plans.
import { existsSync, readFileSync } from "node:fs";

const files = process.argv.slice(2);
let failed = files.length === 0;
if (failed) console.log("FAIL  no run logs given");

for (const file of files) {
  const runs = existsSync(file)
    ? readFileSync(file, "utf8")
        .split("\n")
        .filter((line) => line.trim())
        .map((line) => JSON.parse(line))
    : [];
  const byCode = runs.filter((r) => r.fallback).length;
  const daily = runs.filter((r) => /per day/i.test(r.error ?? "")).length;
  const why = [];
  if (!runs.length) why.push("no plans");
  if (daily) why.push(`${daily} request(s) over the model's daily limit`);
  if (byCode * 2 > runs.length) why.push("the model made less than half");
  if (why.length) failed = true;
  console.log(
    `${why.length ? "FAIL" : "PASS"}  ${file}: code made ${byCode} of ${runs.length} plans${why.length ? ` (${why.join("; ")})` : ""}`,
  );
}
process.exit(failed ? 1 : 0);
