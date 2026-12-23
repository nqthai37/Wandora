import { holidayNotice, holidaysIn } from "@/shared/holidays";

/**
 * With a place: what we do not know about it on that holiday. Without one:
 * the public holidays of the trip.
 */
export default function HolidayNotes({
  from,
  until = from,
  placeId,
}: {
  from: string;
  until?: string;
  placeId?: string;
}) {
  if (placeId) {
    const notice = holidayNotice(placeId, from);
    return notice && <p>⚠ {notice}</p>;
  }
  const days: string[] = [];
  for (let t = Date.parse(from); t <= Date.parse(until); t += 86_400_000)
    days.push(new Date(t).toISOString().slice(0, 10));
  return Object.entries(holidaysIn(days)).map(([date, name]) => (
    <p key={date}>
      <b>
        {date} is a public holiday: {name}.
      </b>{" "}
      Places known to open that day are suggested first.
    </p>
  ));
}
