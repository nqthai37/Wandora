import { it, expect, vi } from "vitest";
vi.mock("server-only", () => ({}));
import { catalog, openingHours, searchPlaces } from "@/server/catalog";
it("filters by district, price, type and the selected weekday and time", () => {
  expect(catalog).toHaveLength(150);
  const search = (time: string) =>
    searchPlaces(
      new URLSearchParams({
        district: "Quận 3",
        type: "Bảo tàng",
        price: "2",
        date: "2026-12-14",
        time,
      }),
    ).map((p) => p.id);
  expect(search("07:30")).toContain("p001");
  expect(search("17:30")).not.toContain("p001");
});
it("keeps split shifts and carries late hours into Sunday", () => {
  const hours = openingHours({
    sat: [
      ["08:00", "11:00"],
      ["17:00", "26:00"],
    ],
  });
  expect(hours[6]).toEqual([
    [480, 660],
    [1020, 1440],
  ]);
  expect(hours[0]).toEqual([[0, 120]]);
});
