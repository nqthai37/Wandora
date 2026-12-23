"use client";
import type { Place } from "@/server/catalog";
import type { Stop } from "@/server/plans/types";
import { money } from "./client-api";

/** The times and each member's items of one stop, in both modes. */
export default function StopFields({
  stop,
  place,
  member,
  change,
}: {
  stop: Stop;
  place: Place;
  member: (id: string) => string | undefined;
  change: (update: Partial<Stop>) => void;
}) {
  const line = (j: number, update: Partial<Stop["selections"][number]>) =>
    change({
      selections: stop.selections.map((l, k) =>
        j === k ? { ...l, ...update } : l,
      ),
    });
  return (
    <>
      <div className="row">
        {(["startsAt", "endsAt"] as const).map((key) => (
          <label key={key}>
            {key === "startsAt" ? "Arrival" : "Departure"}
            <input
              type="time"
              required
              value={stop[key].slice(11, 16)}
              onChange={(e) =>
                e.target.value &&
                change({
                  [key]: stop[key].slice(0, 11) + e.target.value + ":00+07:00",
                })
              }
            />
          </label>
        ))}
      </div>
      {stop.selections.map((l, j) => (
        <div className="row" key={j}>
          <label>
            {member(l.userId)}
            <select
              value={l.itemId}
              onChange={(e) => line(j, { itemId: e.target.value })}
            >
              {place.menu.map((m) => (
                <option key={m.id} value={m.id}>
                  {m.name} · {money(m.priceVnd)}
                </option>
              ))}
            </select>
          </label>
          <label>
            Qty
            <input
              type="number"
              min="1"
              max="20"
              value={l.quantity}
              onChange={(e) => line(j, { quantity: Number(e.target.value) })}
            />
          </label>
        </div>
      ))}
    </>
  );
}
