import { it, expect, vi } from "vitest";
vi.mock("server-only", () => ({}));
import { compare } from "@/server/comparison";
import type { RunLine } from "@/server/run-log";
function fixture() {
  return Array.from({ length: 10 }, (_, i) => {
    function trace(mode: string, start: number, duration: number) {
      const line = (event: string, seconds: number): RunLine => ({
        level: "info",
        service: "wandora",
        version: "example",
        runId: mode + i,
        event,
        time: new Date((i * 1000 + start + seconds) * 1000).toISOString(),
      });
      return [
        { ...line("request.opened", 0), mode, user: "private-id" },
        { ...line("plan.save", duration), status: 200 },
      ];
    }
    return {
      id: String(i),
      manual: trace("manual", i % 2 ? 100 : 0, 20),
      agent: trace("agent", i % 2 ? 0 : 100, 5 + i),
    };
  });
}
it("uses both middle ratios and excludes private fields", () => {
  const result = compare(fixture());
  expect(result.median).toBeCloseTo(0.475);
  expect(result.meetsTarget).toBe(true);
  expect(JSON.stringify(result)).not.toContain("private-id");
});
it("refuses missing saves, wrong order and duplicated measurements", () => {
  const rows = fixture();
  rows[0].manual.pop();
  expect(() => compare(rows)).toThrow();
  expect(() => compare(fixture().reverse())).toThrow();
  const repeated = fixture();
  repeated[2].agent = repeated[0].agent;
  expect(() => compare(repeated)).toThrow();
});
it("lists every version that the runs used", () => {
  const rows = fixture();
  expect(compare(rows).versions).toEqual(["example"]);
  for (const line of rows[9].agent) line.version = "fixed";
  expect(compare(rows).versions).toEqual(["example", "fixed"]);
});
