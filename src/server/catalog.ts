import "server-only";
import { createHash } from "node:crypto";
import places from "../../data/places.json";
import items from "../../data/menu_items.json";
import matrix from "../../data/travel_time_matrix.json";
import weather from "../../data/weather.json";
import type { CheckedData } from "./plans/types";

const weekdays = ["sun", "mon", "tue", "wed", "thu", "fri", "sat"];
export function minutes(time: string) {
  const [hour, minute] = time.split(":").map(Number);
  return hour * 60 + minute;
}
export function openingHours(periods: Record<string, string[][]>) {
  const hours: Record<string, [number, number][]> = Object.fromEntries(
    weekdays.map((_, index) => [index, []]),
  );
  weekdays.forEach((day, index) => {
    for (const [from, to] of periods[day] ?? []) {
      const close = minutes(to);
      hours[index].push([minutes(from), Math.min(close, 1440)]);
      if (close > 1440) hours[(index + 1) % 7].push([0, close - 1440]);
    }
  });
  return hours;
}

function cover(images: (typeof places)[number]["images"]) {
  const photo = images.find(
    (i) =>
      i.license.startsWith("CC") &&
      i.page.startsWith("https://commons.wikimedia.org/wiki/File:"),
  );
  if (!photo) return;
  const file = decodeURIComponent(photo.page.split("File:")[1]).replaceAll(
    " ",
    "_",
  );
  const hash = createHash("md5").update(file).digest("hex");
  const name = encodeURIComponent(file);
  return {
    ...photo,
    url:
      "https://upload.wikimedia.org/wikipedia/commons/thumb/" +
      hash[0] +
      "/" +
      hash.slice(0, 2) +
      "/" +
      name +
      "/960px-" +
      name,
  };
}
export const catalog = places
  .map((p) => {
    const menu = items
      .filter((item) => item.place_id === p.id)
      .map((item) => ({
        id: item.item_id,
        name: item.name,
        priceVnd: item.price_vnd,
      }));
    return {
      id: p.id,
      name: p.name,
      district: p.district,
      type: p.category_vi,
      price: p.price_level,
      address: p.address,
      description: p.description,
      interests: p.interests,
      lat: p.lat,
      lon: p.lon,
      indoors: p.indoor_outdoor === "indoor",
      hours: openingHours(p.opening_hours ?? {}),
      menu,
      duration: p.typical_duration_min,
      ticket: p.ticket_price_vnd,
      photo: cover(p.images),
    };
  })
  .filter(
    (p) =>
      p.menu.length &&
      p.ticket != null &&
      Object.values(p.hours).some((period) => period.length),
  );
export type Place = (typeof catalog)[number];
export const byId = new Map(catalog.map((p) => [p.id, p]));
export function searchPlaces(query: URLSearchParams) {
  const q = query.get("q")?.toLowerCase().trim();
  const date = query.get("date"),
    time = query.get("time");
  const day = date ? new Date(date + "T00:00:00Z").getUTCDay() : null;
  return catalog.filter(
    (p) =>
      (!q ||
        p.name.toLowerCase().includes(q) ||
        p.address.toLowerCase().includes(q)) &&
      (!query.get("type") || p.type === query.get("type")) &&
      (!query.get("district") || p.district === query.get("district")) &&
      (!query.get("price") || String(p.price) === query.get("price")) &&
      (day === null ||
        p.hours[day]?.some(
          ([start, end]) =>
            !time || (start <= minutes(time) && minutes(time) < end),
        )),
  );
}
const distances = new Map(matrix.place_ids.map((id, i) => [id, i]));
export function travel(from: string, to: string) {
  const i = distances.get(from),
    j = distances.get(to);
  return i === undefined || j === undefined ? undefined : matrix.minutes[i][j];
}
export const frozen: CheckedData["weather"] = {
  forecastStart: Object.keys(weather.days)[0],
  hours: {},
};
for (const [date, day] of Object.entries(weather.days))
  day.rain.forEach((rain, hour) => {
    frozen.hours[date + "T" + String(hour).padStart(2, "0") + ":00:00+07:00"] =
      rain;
  });
