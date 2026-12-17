// The command-line agent (brief, PA#3): runs the agent on every request in a
// requests file and writes the files travel-eval/eval.mjs reads.
//
//   npm run agent -- --requests travel-eval/dev-set/requests.jsonl --out runs/dev-1
//   node travel-eval/eval.mjs --data data --requests <file> \
//     --plans runs/dev-1/plans.jsonl --tools runs/dev-1/tool-log.jsonl
//
// Options: --data <dir> (default data), --model <id> (default GEMINI_MODEL),
// --pause <seconds> between requests (for a free tier's calls per minute).
// GEMINI_API_KEY and GEMINI_MODEL come from the environment or .env.
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";

import { geminiFromEnv } from "../src/server/agent/gemini-client";
import { SYSTEM_PROMPT } from "../src/server/agent/prompt";
import { runRequests } from "../src/server/agent/run-requests";
import { loadCatalog } from "../src/server/data/catalog";

function option(name: string, fallback?: string): string {
  const i = process.argv.indexOf(`--${name}`);
  const value = i > 0 ? process.argv[i + 1] : fallback;
  if (!value) {
    console.error(
      "usage: npm run agent -- --requests <file.jsonl> --out <folder> [--data <dir>] [--model <id>] [--pause <seconds>]",
    );
    process.exit(2);
  }
  return value;
}

const dataDir = resolve(option("data", "data"));
const requestsFile = resolve(option("requests"));
const outDir = resolve(option("out"));
const env = {
  ...process.env,
  GEMINI_MODEL: process.argv.includes("--model")
    ? option("model")
    : process.env.GEMINI_MODEL,
};

const requests = readFileSync(requestsFile, "utf8")
  .split("\n")
  .filter((line) => line.trim())
  .map((line) => JSON.parse(line) as unknown);

// Fail once, before any request, when the key or the model is missing.
try {
  geminiFromEnv(env);
} catch (error) {
  console.error((error as Error).message, "Set it in .env or the environment.");
  process.exit(2);
}

mkdirSync(outDir, { recursive: true });
const jsonl = (rows: unknown[]) =>
  rows.map((r) => JSON.stringify(r)).join("\n") + "\n";
const startedAt = new Date().toISOString();

const out = await runRequests({
  catalog: loadCatalog(dataDir),
  requests,
  makeModel: () => geminiFromEnv(env),
  pauseMs:
    Number(process.argv.includes("--pause") ? option("pause") : 0) * 1000,
  onRun: (r) =>
    console.log(
      `${r.requestId}: ${r.status}${r.limit ? ` (${r.limit})` : ""}, ${r.violations} violation(s)${r.fallback ? " (code fallback plan)" : ""}, ` +
        `${r.toolCalls} tool calls, ${r.seconds.toFixed(1)} s, ` +
        `${r.inputTokens} in / ${r.outputTokens} out tokens${r.error ? `, error: ${r.error}` : ""}`,
    ),
});

writeFileSync(join(outDir, "plans.jsonl"), jsonl(out.plans));
writeFileSync(join(outDir, "tool-log.jsonl"), jsonl(out.toolLog));
writeFileSync(join(outDir, "runs.jsonl"), jsonl(out.runs));
writeFileSync(join(outDir, "prompts.jsonl"), jsonl(out.prompts));
writeFileSync(join(outDir, "system-prompt.txt"), SYSTEM_PROMPT + "\n");
writeFileSync(
  join(outDir, "run.json"),
  JSON.stringify(
    {
      model: env.GEMINI_MODEL,
      thinking: "LOW",
      startedAt,
      requests: requestsFile,
      data: dataDir,
    },
    null,
    2,
  ) + "\n",
);
console.log(
  `\nWrote plans.jsonl, tool-log.jsonl, runs.jsonl, prompts.jsonl, system-prompt.txt and run.json to ${outDir}`,
);
