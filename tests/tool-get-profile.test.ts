import { join } from "node:path";
import { describe, expect, it, vi } from "vitest";

// Permit server-only modules in the Node test runner, never in browser code.
vi.mock("server-only", () => ({}));

import { loadCatalog } from "@/server/data/catalog";
import { parseTripRequest, type ToolContext } from "@/server/tools/context";
import { getProfile } from "@/server/tools/get-profile";

const ctx: ToolContext = {
  catalog: loadCatalog(join(import.meta.dirname, "..", "data")),
  request: parseTripRequest({
    id: "g1",
    asOf: "2026-12-14",
    dates: ["2026-12-15"],
    hours: { from: "09:00", to: "20:00" },
    startingPoint: "p017",
    budget: {
      kind: "group",
      total: 900000,
      // A name or email in the request must never reach the model.
      members: [
        { id: "m1", cap: 200000, name: "Linh", email: "linh@example.com" },
        { id: "m2", cap: null },
      ],
    },
    interests: { m1: ["art", "cafe"], m2: ["food"] },
  }),
};

describe("get_profile", () => {
  it("gives a member's interests and cap by id, and nothing else", async () => {
    expect(await getProfile({ member: "m1" }, ctx)).toEqual({
      member: "m1",
      interests: ["art", "cafe"],
      cap: 200000,
      visited: [],
    });
    expect(JSON.stringify(await getProfile({ member: "m1" }, ctx))).not.toMatch(
      /Linh|example\.com/,
    );
  });

  it("answers only for members of this trip, never anyone else", async () => {
    await expect(getProfile({ member: "m9" }, ctx)).rejects.toMatchObject({
      pointer: "/member",
    });
    await expect(getProfile({ member: "me" }, ctx)).rejects.toMatchObject({
      pointer: "/member",
    });
  });

  it("refuses missing or extra arguments", async () => {
    await expect(getProfile({}, ctx)).rejects.toMatchObject({
      pointer: "/member",
    });
    await expect(
      getProfile({ member: "m1", email: true }, ctx),
    ).rejects.toMatchObject({ pointer: "/email" });
  });
});
