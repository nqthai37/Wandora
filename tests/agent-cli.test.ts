import { spawnSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { expect, it } from "vitest";

// Vitest resolves imports its own way, so a green suite once hid an agent
// command that could not start (CI #91). This starts the real one. With no
// arguments it stops at its usage line, before any model call.
it("the agent command starts", () => {
  const { scripts } = JSON.parse(readFileSync("package.json", "utf8"));
  const [program, ...args] = scripts.agent
    .split(" ")
    .filter((arg: string) => !arg.startsWith("--env-file"));
  expect(program).toBe("node");
  const run = spawnSync(process.execPath, args, { encoding: "utf8" });
  expect(run.stderr).toContain("usage: npm run agent");
  expect(run.status).toBe(2);
}, 20_000);
