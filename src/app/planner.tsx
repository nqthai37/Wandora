"use client";
import { useState } from "react";
import type { Place } from "@/server/catalog";
import type { Profile } from "@/server/accounts";
import type { Proposal } from "@/server/proposals";
import type { Plan, Stop, FieldError } from "@/server/plans/types";
import type { Report } from "@/server/reports";
import type { CostResult } from "@/server/tools/compute-cost";
import { api, money } from "./client-api";
import HolidayNotes from "./holiday-notes";
import Manual from "./manual";
import manual from "./manual.module.css";
import ReportStop from "./report-stop";
import StopFields from "./stop-fields";
type Result = {
  plan: Plan;
  cost: CostResult;
  errors: FieldError[];
  warning?: string;
};
export default function Planner({
  account,
  places,
  origin,
  run,
  busy,
  saved,
}: {
  account: Profile;
  places: Place[];
  origin: string;
  run: (task: () => Promise<void>) => Promise<void>;
  busy: boolean;
  saved: () => void;
}) {
  // Opening a request starts its log, so its time to Save can be read there.
  const [request, setRequest] = useState<{ id: string; mode: string }>();
  const mode = request?.mode;
  const [proposal, setProposal] = useState<Proposal>();
  const [choices, choose] = useState<Record<string, string>>({});
  const [result, setResult] = useState<Result>();
  const [edited, setEdited] = useState<Stop[]>();
  const [reports, setReports] = useState<Report[]>([]);
  const get = (id: string) => places.find((p) => p.id === id)!;
  const member = (id: string) =>
    account.members.find((m) => m.userId === id)?.handle;
  const picked = (action: string) =>
    Object.keys(choices).filter((id) => choices[id] === action);
  const stops = edited ?? result?.plan.stops ?? [];
  function change(i: number, update: Partial<Stop>) {
    setEdited(stops.map((s, index) => (index === i ? { ...s, ...update } : s)));
  }
  const open = (mode: string) =>
    run(async () => {
      const { id } = await api("planner", "POST", { action: "open", mode });
      setRequest({ id, mode });
    });
  return (
    <section className={"panel" + (proposal?.manual ? " " + manual.wide : "")}>
      <small>
        {account.group?.name} · {money(account.group!.budget)}
      </small>
      {!request ? (
        <>
          <h2>Plan a trip</h2>
          <p>
            Gemini suggests places and builds the schedule for you to review, or
            you choose everything yourself. The same rules check both.
          </p>
          <button disabled={busy} onClick={() => open("agent")}>
            Plan with Gemini
          </button>
          <button
            className="outline"
            disabled={busy}
            onClick={() => open("manual")}
          >
            Plan it myself
          </button>
        </>
      ) : proposal?.manual ? (
        <Manual
          account={account}
          places={places}
          proposal={proposal}
          run={run}
          busy={busy}
          saved={saved}
        />
      ) : !proposal ? (
        <form
          onSubmit={(e) => {
            e.preventDefault();
            const input = Object.fromEntries(new FormData(e.currentTarget));
            void run(async () =>
              setProposal(
                await api("planner", "POST", {
                  action: "propose",
                  mode,
                  run: request.id,
                  ...input,
                }),
              ),
            );
          }}
        >
          <h2>{mode === "manual" ? "Plan it myself" : "Plan with Gemini"}</h2>
          <div className="row">
            <label>
              First day
              <input type="date" name="date" required />
            </label>
            <label>
              Last day (optional)
              <input type="date" name="until" />
            </label>
          </div>
          <div className="row">
            <label>
              Start
              <input type="time" name="from" defaultValue="08:00" required />
            </label>
            <label>
              End
              <input type="time" name="to" defaultValue="19:00" required />
            </label>
          </div>
          <label>
            Starting point
            <select name="origin" defaultValue={origin}>
              {places.map((p) => (
                <option key={p.id} value={p.id}>
                  {p.name}
                </option>
              ))}
            </select>
          </label>
          <button disabled={busy}>
            {mode === "manual" ? "Choose places" : "Find places"}
          </button>
        </form>
      ) : !result ? (
        <>
          <h2>Choose your stops</h2>

          <p>
            Suggestions use group interests and travel time. Pin must-see places
            or remove ones to skip.
          </p>
          <HolidayNotes from={proposal.date} until={proposal.until} />
          {proposal.notice && <p role="alert">{proposal.notice}</p>}
          {proposal.frame && <p>{proposal.frame}</p>}
          {proposal.candidates.map((c) => (
            <div key={c.id} className="row stop">
              <div>
                <b>
                  {get(c.id).name} · {c.score}/10
                </b>
                <p>{c.reason}</p>
                {proposal.memberScores?.[c.id]?.map((m) => (
                  <p key={m.userId}>
                    {member(m.userId)} · {m.score}/10 · {m.reason}
                  </p>
                ))}
              </div>
              <div>
                {["Pin", "Remove"].map((action) => (
                  <button
                    key={action}
                    className={choices[c.id] === action ? "" : "outline"}
                    onClick={() =>
                      choose({
                        ...choices,
                        [c.id]: choices[c.id] === action ? "" : action,
                      })
                    }
                  >
                    {action}
                  </button>
                ))}
              </div>
            </div>
          ))}
          <button
            disabled={busy}
            onClick={() =>
              run(async () =>
                setResult(
                  await api("planner", "POST", {
                    id: proposal.id,
                    action: "confirm",
                    mode,
                    confirmed: true,
                    pinned: picked("Pin"),
                    removed: picked("Remove"),
                  }),
                ),
              )
            }
          >
            Confirm places
          </button>
        </>
      ) : (
        <>
          <h2>Review your trip</h2>
          <p>Private until you save. Times are local to Ho Chi Minh City.</p>
          <p>
            <small>Run id · {result.plan.id}</small>
          </p>
          <HolidayNotes from={proposal.date} until={proposal.until} />
          {result.warning && <p role="alert">{result.warning}</p>}
          {result.errors.map((error, i) => (
            <p key={i} role="alert">
              {error.pointer} · {error.detail}
            </p>
          ))}
          {stops.map((s, i) => (
            <div className="stop" key={i}>
              <h3>
                {s.startsAt.slice(0, 10)} · {get(s.placeId).name}
              </h3>
              <HolidayNotes
                from={s.startsAt.slice(0, 10)}
                placeId={s.placeId}
              />
              <StopFields
                stop={s}
                place={get(s.placeId)}
                member={member}
                change={(update) => change(i, update)}
              />
              {choices[s.placeId] !== "Pin" && stops.length > 1 && (
                <button
                  className="plain"
                  onClick={() => setEdited(stops.filter((_, j) => i !== j))}
                >
                  Remove stop
                </button>
              )}
              {!edited && (
                <ReportStop
                  planId={result.plan.id}
                  placeId={s.placeId}
                  startsAt={s.startsAt}
                  reports={reports}
                  onReported={async () => setReports(await api("reports"))}
                />
              )}
            </div>
          ))}
          {edited ? (
            <button
              disabled={busy}
              onClick={() =>
                run(async () => {
                  setResult(
                    await api("planner", "POST", {
                      action: "edit",
                      id: proposal.id,
                      version: result.plan.version,
                      stops: edited,
                    }),
                  );
                  setEdited(undefined);
                })
              }
            >
              Check changes & recalculate
            </button>
          ) : (
            <>
              <h3>Group total · {money(result.cost.totalVnd)}</h3>
              {result.cost.members.map((m) => (
                <p key={m.member} className="row">
                  {member(m.member)} <b>{money(m.spentVnd)}</b>
                </p>
              ))}
              <button
                disabled={busy || !!result.errors.length}
                onClick={() =>
                  run(async () => {
                    await api(
                      "v1/plans/" + proposal.id + "/save",
                      "POST",
                      { confirmed: true, expectedVersion: result.plan.version },
                      "save-" + proposal.id + "-" + result.plan.version,
                    );
                    saved();
                  })
                }
              >
                Save & share with group
              </button>
            </>
          )}
        </>
      )}
      {request && (
        <button
          className="plain"
          onClick={() => {
            setResult(undefined);
            setProposal(undefined);
            setRequest(undefined);
            setEdited(undefined);
            choose({});
          }}
        >
          Start over
        </button>
      )}
    </section>
  );
}
