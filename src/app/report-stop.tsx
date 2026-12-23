"use client";
import { useState } from "react";
import type { Report } from "@/server/reports";
import { api } from "./client-api";

export const REASONS: Record<string, string> = {
  closed: "It was closed",
  "wrong-price": "Wrong price",
  "too-far": "Too far",
  "not-a-fit": "Not a good fit",
};

/** The problems reported on one stop, and a form to report one. */
export default function ReportStop({
  planId,
  placeId,
  startsAt,
  reports,
  onReported,
}: {
  planId: string;
  placeId: string;
  startsAt: string;
  reports: Report[];
  onReported: () => Promise<void>;
}) {
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState("");
  return (
    <>
      {reports
        .filter(
          (r) =>
            r.runId === planId &&
            r.placeId === placeId &&
            r.startsAt === startsAt,
        )
        .map((r) => (
          <p key={r.id}>
            <small>
              Reported by {r.by}: {REASONS[r.reason]}
              {r.note && " · " + r.note}
            </small>
          </p>
        ))}
      <details>
        <summary>Report a problem</summary>
        <form
          onSubmit={async (e) => {
            e.preventDefault();
            const form = e.currentTarget;
            const input = Object.fromEntries(new FormData(form));
            setBusy(true);
            setMessage("");
            try {
              await api("reports", "POST", {
                planId,
                placeId,
                startsAt,
                ...input,
              });
              await onReported();
              form.reset();
              setMessage("Report sent.");
            } catch (error) {
              setMessage((error as Error).message);
            } finally {
              setBusy(false);
            }
          }}
        >
          <label>
            Problem
            <select name="reason">
              {Object.entries(REASONS).map(([value, text]) => (
                <option key={value} value={value}>
                  {text}
                </option>
              ))}
            </select>
          </label>
          <label>
            Note (optional)
            <input name="note" maxLength={500} />
          </label>
          <button className="outline" disabled={busy}>
            Send report
          </button>
          <p role="status">{message}</p>
        </form>
      </details>
    </>
  );
}
