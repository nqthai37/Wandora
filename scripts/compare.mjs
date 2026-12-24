import { readFileSync } from "node:fs";
import { compare } from "../src/server/comparison.ts";

const token = process.env.OPS_READ_TOKEN;
if (!token || token.length < 24)
  throw new Error("Supply OPS_READ_TOKEN privately.");
const input = JSON.parse(readFileSync(process.argv[2], "utf8"));
if (!Array.isArray(input) || input.length !== 10)
  throw new Error("Expected ten pairs.");
async function read(id) {
  if (typeof id !== "string" || !/^[a-f0-9-]{36}$/.test(id))
    throw new Error("Expected a run UUID.");
  const res = await fetch(
    "https://wandora-pa3.onrender.com/api/ops/runs?id=" + id,
    {
      redirect: "error",
      headers: { Authorization: "Bearer " + token },
      signal: AbortSignal.timeout(60000),
    },
  );
  if (!res.ok) throw new Error("Run " + id + " returned HTTP " + res.status);
  const { runId, lines } = await res.json();
  if (runId !== id) throw new Error("Unexpected run");
  return lines;
}
const rows = [];
for (const { id, manual, agent } of input)
  rows.push({ id, manual: await read(manual), agent: await read(agent) });
console.log(JSON.stringify(compare(rows), null, 2));
