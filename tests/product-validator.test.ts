import { it, expect, vi } from "vitest";
vi.mock("server-only", () => ({}));
import { fixture } from "./fixtures/plans";
import { checkedData, checkDraft } from "@/server/product-validator";
import { validatePlan } from "@/server/plans/validate";
import { frozen } from "@/server/catalog";
function sample(date = "2026-12-14") {
  const { plan } = fixture();
  plan.startPlaceId = "p001";
  plan.startsAt = date + "T08:00:00+07:00";
  plan.stops = [
    {
      placeId: "p001",
      startsAt: date + "T09:00:00+07:00",
      endsAt: date + "T10:00:00+07:00",
      selections: plan.members.map((m) => ({
        userId: m.userId,
        itemId: "p001-m1",
        quantity: 1,
      })),
    },
  ];
  return plan;
}
it("checks published menu prices and every member beyond the forecast window", () => {
  const plan = sample("2026-12-24");
  expect(validatePlan(plan, checkedData(plan, frozen)).cost?.totalVnd).toBe(
    120000,
  );
  plan.stops[0].selections.pop();
  expect(validatePlan(plan, checkedData(plan, frozen)).errors[0].code).toBe(
    "no-item",
  );
});
it("charges travel from the starting point again on each requested day", () => {
  const plan = sample();
  const next = sample("2026-12-15").stops[0];
  next.startsAt = "2026-12-15T08:00:00+07:00";
  plan.startPlaceId = "p014";
  plan.stops.push(next);
  expect(validatePlan(plan, checkedData(plan, frozen)).errors).toContainEqual(
    expect.objectContaining({ pointer: "/stops/1", code: "travel-time" }),
  );
});
it("rejects malformed agent output and plans for another session", async () => {
  const plan = sample();
  const session = { userId: plan.creatorId, groupId: plan.groupId };
  const check = checkDraft(plan, frozen);
  expect((await check({}, session)).violations[0].rule).toBe("schema");
  expect((await check(plan, { ...session, userId: "other" })).ok).toBe(false);
  expect((await check(plan, session)).ok).toBe(true);
});
it("checks outdoor rain only during the seven-day forecast", () => {
  const plan = sample();
  const data = checkedData(plan, {
    forecastStart: "2026-12-14",
    hours: { [plan.stops[0].startsAt]: 61 },
  });
  data.places.p001.indoors = false;
  expect(validatePlan(plan, data).errors[0].code).toBe("rain");
  data.weather.forecastStart = "2026-12-07";
  expect(validatePlan(plan, data).errors).toEqual([]);
});
