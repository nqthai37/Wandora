import { afterEach, expect, it, vi } from "vitest";
import { GET } from "@/app/api/health/route";
vi.mock("next/server", () => ({ connection: async () => {} }));

afterEach(() => {
  vi.unstubAllEnvs();
});
it("GET /api/health returns status ok", async () => {
  vi.stubEnv("RENDER_GIT_COMMIT", undefined);
  const res = await GET();
  expect(res.status).toBe(200);
  expect(await res.json()).toEqual({ status: "ok", commit: "local" });
});
it("reports the full deployed SHA without exposing environment secrets", async () => {
  const commit = "a".repeat(40);
  vi.stubEnv("RENDER_GIT_COMMIT", commit);
  expect(await (await GET()).json()).toEqual({ status: "ok", commit });
});
