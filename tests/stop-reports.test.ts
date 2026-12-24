import { expect, it } from "vitest";
import { reportsOn } from "@/app/stop-reports";

const report = {
  id: "r1",
  runId: "run",
  placeId: "p001",
  startsAt: "2026-12-28T09:00:00+07:00",
  reason: "closed",
  note: "",
  createdAt: "2026-12-24T09:00:00.000Z",
};
const at = (placeId: string, startsAt: string) => ({ placeId, startsAt });

it("keeps a report on its stop after the group moves the stop's time", () => {
  const moved = at("p001", "2026-12-28T10:30:00+07:00");
  expect(reportsOn([report], "run", moved)).toEqual([report]);
});

it("does not show a report on another day, place or trip", () => {
  const same = report.startsAt;
  const nextDay = at("p001", "2026-12-29T09:00:00+07:00");
  expect(reportsOn([report], "run", nextDay)).toEqual([]);
  expect(reportsOn([report], "run", at("p002", same))).toEqual([]);
  expect(reportsOn([report], "other", at("p001", same))).toEqual([]);
});
