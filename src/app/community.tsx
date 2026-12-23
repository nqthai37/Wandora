"use client";
import { useEffect, useState } from "react";
import type { Board } from "@/server/community";
import type { companions } from "@/server/companions";
import type { Place } from "@/server/catalog";
import { api } from "./client-api";

function useBoard<T>(route: string) {
  const [data, set] = useState<T>();
  const [notice, say] = useState("");
  const [busy, wait] = useState(false);
  useEffect(() => {
    let live = true;
    void api(route)
      .then((d) => {
        if (live) set(d);
      })
      .catch((e) => {
        if (live) say(e.message);
      });
    return () => {
      live = false;
    };
  }, [route]);
  async function send(body: object, success = "", form?: HTMLFormElement) {
    wait(true);
    say("");
    try {
      set(await api(route, "POST", body));
      say(success);
      form?.reset();
    } catch (e) {
      say((e as Error).message);
    } finally {
      wait(false);
    }
  }
  return {
    data,
    send,
    busy,
    status: (
      <p role="status">
        {busy ? "Working…" : notice || (!data ? "Loading…" : "")}
      </p>
    ),
  };
}

function People() {
  const { data, send, status, busy } =
    useBoard<Awaited<ReturnType<typeof companions>>>("companions");
  return (
    <section className="panel">
      <h2>Travel companions</h2>
      <p>
        Choose interests in Group. Opting in shares your handle and common
        interests with other participants. Gemini compares interests without
        handles. Block hides both people from future matches.
      </p>
      {status}
      {data && (
        <fieldset disabled={busy} className="social">
          <div className="choices">
            {data.enabled && (
              <button
                onClick={() =>
                  send(
                    { action: "match" },
                    "Search complete. Only eligible members appear below.",
                  )
                }
              >
                Find with Gemini
              </button>
            )}
            <button
              className="outline"
              onClick={() => send({ action: data.enabled ? "leave" : "join" })}
            >
              {data.enabled ? "Opt out" : "Opt in"}
            </button>
          </div>
          {data.matches.map((m) => (
            <div className="stop" key={m.id}>
              <h3>
                {m.handle} · {m.score}/100
              </h3>
              <p>Shared interests · {m.common.join(", ") || "None"}</p>
              <form
                className="choices"
                onSubmit={(e) => {
                  e.preventDefault();
                  void send(
                    {
                      action: "report",
                      target: m.id,
                      message: new FormData(e.currentTarget).get("reason"),
                    },
                    "Report sent to moderators.",
                  );
                }}
              >
                <input
                  name="reason"
                  required
                  maxLength={500}
                  placeholder="Reason for reporting"
                  aria-label="Reason for reporting"
                />
                <button className="outline">Report</button>
                <button
                  type="button"
                  onClick={() =>
                    send(
                      { action: "block", target: m.id },
                      "Blocked in both directions.",
                    )
                  }
                >
                  Block
                </button>
              </form>
            </div>
          ))}
        </fieldset>
      )}
    </section>
  );
}

export default function Community({ places }: { places: Place[] }) {
  const { data, send, status, busy } = useBoard<Board>("community");
  return (
    <>
      <People />
      <section className="panel">
        <h2>Community · {data?.access}</h2>
        {status}
        {data && (
          <fieldset disabled={busy} className="social">
            <form
              className="choices"
              onSubmit={(e) => {
                e.preventDefault();
                const form = e.currentTarget;
                const body = Object.fromEntries(new FormData(form));
                void send(
                  body,
                  body.action === "promo"
                    ? "Sent for approval."
                    : "Moment published.",
                  form,
                );
              }}
            >
              <select name="action" aria-label="Post type">
                <option value="moment">Moment</option>
                {data.access === "business" && (
                  <option value="promo">Promotion</option>
                )}
              </select>
              <select name="place" aria-label="Place" required defaultValue="">
                <option value="" disabled>
                  Choose a place
                </option>
                {places.map((p) => (
                  <option key={p.id} value={p.id}>
                    {p.name}
                  </option>
                ))}
              </select>
              <input
                name="message"
                required
                maxLength={500}
                aria-label="Post text"
                placeholder="Share a moment…"
              />
              <button>Submit post</button>
            </form>
            {data.reports.length > 0 && (
              <details>
                <summary>Companion reports ({data.reports.length})</summary>
                {data.reports.map((r) => (
                  <p key={r.id}>
                    {r.created} · {r.handle} · {r.message}
                  </p>
                ))}
              </details>
            )}
            {!data.posts.length && <p>Be the first to share a moment.</p>}
            {data.posts.map((p) => (
              <div className="stop" key={p.id}>
                <small>
                  {p.kind === "promo" ? "Promotion" : "Moment"} · {p.status} ·{" "}
                  {new Date(p.created).toLocaleString()}
                </small>
                <h3>
                  {p.handle} ·{" "}
                  {places.find((place) => place.id === p.place)?.name}
                </h3>
                <p>{p.message}</p>
                {p.status === "pending" && data.access === "admin" && (
                  <div className="choices">
                    <button
                      onClick={() => send({ action: "approve", post: p.id })}
                    >
                      Approve
                    </button>
                    <button
                      className="outline"
                      onClick={() => send({ action: "reject", post: p.id })}
                    >
                      Reject
                    </button>
                  </div>
                )}
                {p.status === "published" && (
                  <>
                    {data.comments
                      .filter((c) => c.post === p.id)
                      .map((c) => (
                        <p key={c.id}>
                          <b>{c.handle}</b> {c.message}
                        </p>
                      ))}
                    <form
                      className="choices"
                      onSubmit={(e) => {
                        e.preventDefault();
                        const form = e.currentTarget;
                        void send(
                          {
                            action: "comment",
                            post: p.id,
                            message: new FormData(form).get("message"),
                          },
                          "Comment posted.",
                          form,
                        );
                      }}
                    >
                      <button
                        type="button"
                        className="outline"
                        onClick={() =>
                          send({
                            action: p.liked ? "unlike" : "like",
                            post: p.id,
                          })
                        }
                      >
                        {p.liked ? "Unlike" : "Like"} · {p.likes}
                      </button>
                      <input
                        name="message"
                        aria-label="Comment"
                        required
                        maxLength={500}
                        placeholder="Write a comment…"
                      />
                      <button>Comment</button>
                    </form>
                  </>
                )}
              </div>
            ))}
          </fieldset>
        )}
      </section>
    </>
  );
}
