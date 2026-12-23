import type { Stop } from "@/server/plans/types";

/**
 * New times for one day after the user moved a stop: each stop starts after
 * the ride from the one before, or when the place opens, and lasts as long as
 * it did. Only a suggestion: the user can change any time, and the backend's
 * validator decides.
 */
export type Day = {
  date: string;
  /** The trip's first hour, HH:MM. */
  from: string;
  origin: string;
  travel: (from: string, to: string) => number;
  /** Opening periods that day, in minutes from midnight. */
  openings: (placeId: string) => [number, number][];
};

export const toMinutes = (time: string) =>
  Number(time.slice(0, 2)) * 60 + Number(time.slice(3, 5));
const LAST = 23 * 60 + 59;
export const stamp = (date: string, minutes: number) =>
  `${date}T${String(Math.floor(minutes / 60)).padStart(2, "0")}:${String(minutes % 60).padStart(2, "0")}:00+07:00`;

export function arrangeDay(stops: Stop[], day: Day): Stop[] {
  let free = toMinutes(day.from);
  let place = day.origin;
  return stops.map((stop) => {
    const lasts =
      toMinutes(stop.endsAt.slice(11)) - toMinutes(stop.startsAt.slice(11));
    const arrive = free + day.travel(place, stop.placeId);
    const period = day
      .openings(stop.placeId)
      .find(([, close]) => arrive + lasts <= close);
    const start = Math.min(Math.max(arrive, period?.[0] ?? 0), LAST - 1);
    const end = Math.min(start + Math.max(1, lasts), LAST);
    free = end;
    place = stop.placeId;
    return {
      ...stop,
      startsAt: stamp(day.date, start),
      endsAt: stamp(day.date, end),
    };
  });
}
