import { readdirSync, readFileSync, statSync } from "node:fs";
import { join } from "node:path";
import { expect, it } from "vitest";

// A text file saved in the wrong encoding turns characters such as "·" into
// U+FFFD, which the planner screen then shows as "�" next to every rating.
function files(dir: string): string[] {
  return readdirSync(dir).flatMap((name) => {
    const path = join(dir, name);
    return statSync(path).isDirectory() ? files(path) : [path];
  });
}

it("has no replacement characters in the source or the hand-in documents", () => {
  const checked = [
    ...files("src"),
    "AI-LOG.md",
    "PA3.md",
    "PA3_STATUS.md",
    "README.md",
    "SELF_ASSESSMENT_REPORT.md",
  ].filter((path) => /\.(tsx?|css|md)$/.test(path));
  const broken = checked.filter((path) =>
    readFileSync(path, "utf8").includes("\uFFFD"),
  );
  expect(broken).toEqual([]);
});
