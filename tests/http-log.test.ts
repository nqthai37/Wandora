import { afterEach, expect, it, vi } from "vitest";
vi.mock("server-only", () => ({}));
vi.mock("@/server/plans/runtime", async () => {
  const { PlanStore } = await import("@/server/plans/store");
  const store = new PlanStore(":memory:");
  return { getStore: async () => store };
});
import { endpoint } from "@/server/http";

afterEach(() => vi.restoreAllMocks());

// The live Group and Saved pages once failed with "Request failed." and no log line.
it("logs one line per request, with the cause of a 500 the client does not see", async () => {
  const printed: string[] = [];
  vi.spyOn(console, "log").mockImplementation((l) => {
    printed.push(String(l));
  });
  const handler = endpoint(() => {
    throw new Error("column capvnd does not exist");
  }, true);
  const response = await handler(new Request("https://local/api/account?x=1"));
  expect(response.status).toBe(500);
  expect(await response.text()).not.toMatch(/capvnd/);
  expect(printed).toHaveLength(1);
  expect(JSON.parse(printed[0])).toMatchObject({
    level: "error",
    service: "wandora",
    event: "http.request",
    method: "GET",
    route: "/api/account",
    status: 500,
    ms: expect.any(Number),
    error: "column capvnd does not exist",
  });
});
