"use client";
import { useEffect, useRef, useState } from "react";
import "leaflet/dist/leaflet.css";
import type { Place } from "@/server/catalog";
import type { Journal } from "@/server/journal";
import { api } from "./client-api";

function MapView({ points }: { points: Place[] }) {
  const ref = useRef<HTMLDivElement>(null);
  const data = JSON.stringify(
    points.map(({ lat, lon, name }) => ({ lat, lon, name })),
  );
  useEffect(() => {
    let disposed = false;
    let map: import("leaflet").Map | undefined;
    void import("leaflet").then((L) => {
      if (disposed || !ref.current) return;
      const pins: Pick<Place, "lat" | "lon" | "name">[] = JSON.parse(data);
      const view = (map = L.map(ref.current, { scrollWheelZoom: false }));
      L.tileLayer("https://tile.openstreetmap.org/{z}/{x}/{y}.png", {
        attribution:
          '&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a> contributors',
      }).addTo(view);
      for (const pin of pins) {
        const label = document.createElement("span");
        label.textContent = pin.name;
        L.circleMarker([pin.lat, pin.lon], {
          radius: 9,
          color: "#fff",
          fillColor: "#006555",
          fillOpacity: 1,
        })
          .bindTooltip(label)
          .bindPopup(label.cloneNode(true) as HTMLElement)
          .addTo(view);
      }
      view.fitBounds(L.latLngBounds(pins.map((p) => L.latLng(p.lat, p.lon))), {
        padding: [24, 24],
        maxZoom: 16,
      });
    });
    return () => {
      disposed = true;
      map?.remove();
    };
  }, [data]);
  return <div className="place-map" ref={ref} aria-label="Place map" />;
}

function useJournal(enabled = true) {
  const [data, set] = useState<Journal>();
  const [error, fail] = useState("");
  const [busy, wait] = useState(false);
  useEffect(() => {
    let live = true;
    if (enabled)
      void api("journal")
        .then((d) => {
          if (live) set(d);
        })
        .catch((e) => {
          if (live) fail(e.message);
        });
    return () => {
      live = false;
    };
  }, [enabled]);
  async function update(body: object) {
    wait(true);
    fail("");
    try {
      set(await api("journal", "POST", body));
    } catch (e) {
      fail((e as Error).message);
    } finally {
      wait(false);
    }
  }
  return { data, error, busy, update };
}
export function PlaceCard({
  place,
  signedIn,
}: {
  place: Place;
  signedIn: boolean;
}) {
  const { data, error, busy, update } = useJournal(signedIn);
  const entry = data?.entries.find((e) => e.place === place.id);
  return (
    <>
      <MapView points={[place]} />
      {!signedIn && <p>Sign in to save places, check in and read reviews.</p>}
      {error && <p role="alert">{error}</p>}
      {data && (
        <>
          <div className="choices">
            <button
              disabled={busy}
              className="outline"
              onClick={() =>
                update({ action: "wish", place: place.id, value: !entry?.wish })
              }
            >
              {entry?.wish ? "Remove from wishlist" : "Add to wishlist"}
            </button>
            {entry?.visited ? (
              <b>Checked in</b>
            ) : (
              <button
                disabled={busy}
                onClick={() => update({ action: "visit", place: place.id })}
              >
                Check in
              </button>
            )}
          </div>
          {entry?.visited && (
            <form
              className="choices"
              onSubmit={(e) => {
                e.preventDefault();
                const f = new FormData(e.currentTarget);
                void update({
                  action: "review",
                  place: place.id,
                  stars: Number(f.get("stars")),
                  note: f.get("note"),
                });
              }}
            >
              <label>
                Stars{" "}
                <select name="stars" defaultValue={entry.stars ?? 5}>
                  {[5, 4, 3, 2, 1].map((n) => (
                    <option key={n}>{n}</option>
                  ))}
                </select>
              </label>
              <input
                name="note"
                required
                maxLength={500}
                aria-label="Public review"
                placeholder="Share a public review"
                defaultValue={entry.note ?? ""}
              />
              <button disabled={busy}>
                {entry.stars ? "Update review" : "Publish review"}
              </button>
            </form>
          )}
          {data.reviews
            .filter((r) => r.place === place.id)
            .map((r) => (
              <p key={r.handle}>
                <b>
                  {r.handle} · {r.stars}/5
                </b>{" "}
                {r.note}
              </p>
            ))}
        </>
      )}
    </>
  );
}
export function MyPlaces({
  places,
  open,
}: {
  places: Place[];
  open: (place: Place) => void;
}) {
  const { data, error } = useJournal();
  if (!data) return <p role="status">{error || "Loading places…"}</p>;
  const visited = places.filter((p) =>
    data.entries.some((e) => e.place === p.id && e.visited),
  );
  const wishes = places.filter((p) =>
    data.entries.some((e) => e.place === p.id && e.wish),
  );
  function list(items: Place[]) {
    return (
      <div className="choices">
        {items.map((p) => (
          <button className="outline" key={p.id} onClick={() => open(p)}>
            {p.name}
          </button>
        ))}
        {!items.length && <p>Open a place in Explore to add it here.</p>}
      </div>
    );
  }
  return (
    <section className="panel">
      <h2>My places</h2>
      <h3>Wishlist · {wishes.length}</h3>
      {list(wishes)}
      <h3>Visited · {visited.length}</h3>
      {!!visited.length && <MapView points={visited} />}
      {list(visited)}
    </section>
  );
}
