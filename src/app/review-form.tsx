"use client";
import type { Journal } from "@/server/journal";

/**
 * The public review of a place. It shows before a check-in too; the server is
 * what refuses a review from someone who has not checked in.
 */
export default function ReviewForm({
  entry,
  busy,
  submit,
}: {
  entry?: Journal["entries"][number];
  busy: boolean;
  submit: (stars: number, note: string) => void;
}) {
  return (
    <form
      className="choices"
      onSubmit={(e) => {
        e.preventDefault();
        const f = new FormData(e.currentTarget);
        submit(Number(f.get("stars")), String(f.get("note")));
      }}
    >
      <label>
        Stars{" "}
        <select name="stars" defaultValue={entry?.stars ?? 5}>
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
        defaultValue={entry?.note ?? ""}
      />
      <button disabled={busy}>
        {entry?.stars ? "Update review" : "Publish review"}
      </button>
      {!entry?.visited && (
        <small>Check in first: only visitors can review.</small>
      )}
    </form>
  );
}
