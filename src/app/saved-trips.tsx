"use client";
import { useEffect, useState } from "react";
import type { Place } from "@/server/catalog";
import type { Plan } from "@/server/plans/types";
import type { Report } from "@/server/reports";
import { api } from "./client-api";
import ReportStop from "./report-stop";
import StopFields from "./stop-fields";
import type { Profile } from "@/server/accounts";

/** The group's saved trips, each stop with the problems reported on it. */
export default function SavedTrips({
  plans,
  places,
  members,
  refresh,
}: {
  members: Profile["members"];
  refresh: () => void;
  plans: Plan[];
  places: Place[];
}) {
  const [reports, setReports] = useState<Report[]>([]);
  const load = async () => setReports(await api("reports"));
  useEffect(() => {
    // Without the list the trips still show; sending a report says any error.
    api("reports").then(setReports, () => {});
  }, []);
  const saved = plans.filter((p) => p.state === "saved");
  return (
    <>
      {!saved.length && <p>No shared trips yet.</p>}
      {saved.map((p) => (
        <section key={p.id}>
          <h3>{p.startsAt.slice(0, 10)}</h3>
          <Revision
            key={p.version}
            plan={p}
            places={places}
            members={members}
            refresh={refresh}
          />
          {p.stops.map((s, i) => (
            <div key={i} className="stop">
              <p>
                {s.startsAt.slice(0, 16).replace("T", " ")} –{" "}
                {s.endsAt.slice(11, 16)} ·{" "}
                {places.find((v) => v.id === s.placeId)?.name}
              </p>
              <ReportStop
                planId={p.id}
                placeId={s.placeId}
                startsAt={s.startsAt}
                reports={reports}
                onReported={load}
              />
            </div>
          ))}
        </section>
      ))}
    </>
  );
}

function Revision({
  plan,
  places,
  members,
  refresh,
}: {
  plan: Plan;
  places: Place[];
  members: Profile["members"];
  refresh: () => void;
}) {
  const [stops, setStops] = useState(plan.stops);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [latest, setLatest] = useState<Plan>();
  async function save() {
    setBusy(true);
    setError("");
    try {
      await api("planner", "POST", {
        action: "revise",
        id: plan.id,
        version: plan.version,
        stops,
        confirmed: true,
      });
      refresh();
    } catch (e) {
      setError((e as Error).message);
      const [next] = await api(
        "planner?id=" + encodeURIComponent(plan.id),
      ).catch(() => []);
      if (next?.version > plan.version) setLatest(next);
    } finally {
      setBusy(false);
    }
  }
  return (
    <details>
      <summary>Edit shared trip · v{plan.version}</summary>
      <p>Changes are shared with the group when you save.</p>
      {stops.map((s, i) => (
        <div className="stop" key={i}>
          <b>
            {s.startsAt.slice(0, 10)} ·{" "}
            {places.find((p) => p.id === s.placeId)?.name}
          </b>
          <StopFields
            stop={s}
            place={places.find((p) => p.id === s.placeId)!}
            member={(id) => members.find((m) => m.userId === id)?.handle}
            change={(patch) =>
              setStops((old) =>
                old.map((v, j) => (j === i ? { ...v, ...patch } : v)),
              )
            }
          />
        </div>
      ))}
      {error && <p role="alert">{error}</p>}
      {latest ? (
        <>
          <h4>Current group schedule · v{latest.version}</h4>
          {latest.stops.map((s, i) => (
            <p key={i}>
              {s.startsAt.slice(0, 16)} – {s.endsAt.slice(11, 16)} ·{" "}
              {places.find((p) => p.id === s.placeId)?.name} ·{" "}
              {s.selections
                .map(
                  (l) =>
                    l.quantity +
                    " × " +
                    places
                      .find((p) => p.id === s.placeId)
                      ?.menu.find((m) => m.id === l.itemId)?.name,
                )
                .join(", ")}
            </p>
          ))}
          <button onClick={refresh}>Discard my edits and reload</button>
        </>
      ) : (
        <button disabled={busy} onClick={save}>
          Save changes for group
        </button>
      )}
    </details>
  );
}
