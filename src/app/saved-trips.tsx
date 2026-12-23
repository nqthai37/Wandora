"use client";
import { useEffect, useState } from "react";
import type { Place } from "@/server/catalog";
import type { Plan } from "@/server/plans/types";
import type { Report } from "@/server/reports";
import { api } from "./client-api";
import ReportStop from "./report-stop";

/** The group's saved trips, each stop with the problems reported on it. */
export default function SavedTrips({
  plans,
  places,
}: {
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
