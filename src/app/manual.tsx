"use client";
import { useRef, useState, type DragEvent } from "react";
import type { Place } from "@/server/catalog";
import type { Profile } from "@/server/accounts";
import type { Proposal } from "@/server/proposals";
import type { FieldError, Plan, Stop } from "@/server/plans/types";
import type { CostResult } from "@/server/tools/compute-cost";
import { arrangeDay, stamp } from "./arrange";
import { api, money } from "./client-api";
import { holidayNotice, openFirst } from "@/shared/holidays";
import HolidayNotes from "./holiday-notes";
import StopFields from "./stop-fields";
import styles from "./manual.module.css";

type Row = Record<string, number | null>;
type Checked = { plan: Plan; cost: CostResult; errors: FieldError[] };
type Moved = { place: string } | { date: string; index: number };
const SHOWN = 30;

function daysOf(p: Proposal) {
  const days: string[] = [];
  for (let t = Date.parse(p.date); t <= Date.parse(p.until); t += 86_400_000)
    days.push(new Date(t).toISOString().slice(0, 10));
  return days;
}
const weekday = (date: string) => new Date(date).getUTCDay();
const hoursText = (periods: [number, number][]) =>
  periods
    .map((p) => p.map((m) => stamp("", m).slice(1, 6)).join("–"))
    .join(", ") || "closed";

/** Plan by hand: drag places into days, set times and items, check, save. */
export default function Manual({
  account,
  places,
  proposal,
  run,
  busy,
  saved,
}: {
  account: Profile;
  places: Place[];
  proposal: Proposal;
  run: (task: () => Promise<void>) => Promise<void>;
  busy: boolean;
  saved: () => void;
}) {
  const days = daysOf(proposal);
  const [plan, setPlan] = useState<Record<string, Stop[]>>({});
  const [checked, setChecked] = useState<Checked>();
  const [version, setVersion] = useState(0);
  const [search, setSearch] = useState("");
  const [type, setType] = useState("");
  const [over, setOver] = useState("");
  const rows = useRef(new Map<string, Row>());

  const get = (id: string) => places.find((p) => p.id === id)!;
  const member = (id: string) =>
    account.members.find((m) => m.userId === id)?.handle;
  const all = days.flatMap((d) => plan[d] ?? []);

  function update(next: Record<string, Stop[]>) {
    setPlan(next);
    setChecked(undefined); // an old verdict says nothing about a new schedule
  }
  /** Works out the times of the days that changed, with real travel times. */
  async function arrange(next: Record<string, Stop[]>, changed: string[]) {
    const from = new Set([
      proposal.origin,
      ...changed.flatMap((d) => next[d].map((s) => s.placeId)),
    ]);
    await Promise.all(
      [...from]
        .filter((id) => !rows.current.has(id))
        .map(async (id) =>
          rows.current.set(id, await api("travel?from=" + id)),
        ),
    );
    for (const date of changed)
      next[date] = arrangeDay(next[date], {
        date,
        from: proposal.from,
        origin: proposal.origin,
        travel: (a, b) => (a === b ? 0 : (rows.current.get(a)?.[b] ?? 0)),
        openings: (id) => get(id).hours[weekday(date)],
      });
    update(next);
  }
  function move(what: Moved, date: string, index: number) {
    const next = Object.fromEntries(days.map((d) => [d, [...(plan[d] ?? [])]]));
    let stop: Stop;
    let at = index;
    if ("place" in what) {
      const place = get(what.place);
      stop = {
        placeId: place.id,
        startsAt: stamp(date, 0),
        endsAt: stamp(date, Math.min(place.duration, 23 * 60)),
        selections: account.members.map((m) => ({
          userId: m.userId,
          itemId: place.menu[0].id,
          quantity: 1,
        })),
      };
    } else {
      [stop] = next[what.date].splice(what.index, 1);
      if (what.date === date && what.index < index) at--;
    }
    next[date].splice(at, 0, stop);
    void run(() =>
      arrange(next, [
        ...new Set([date, ...("date" in what ? [what.date] : [])]),
      ]),
    );
  }
  function remove(date: string, index: number) {
    const next = { ...plan, [date]: plan[date].filter((_, i) => i !== index) };
    void run(() => arrange(next, [date]));
  }
  const drag = (what: Moved) => ({
    draggable: true,
    onDragStart: (e: DragEvent) => {
      e.dataTransfer.setData("text/plain", JSON.stringify(what));
      e.dataTransfer.effectAllowed = "move";
      e.stopPropagation();
    },
    onDragEnd: () => setOver(""),
  });
  const drop = (date: string, index: number) => ({
    onDragOver: (e: DragEvent) => {
      e.preventDefault();
      e.stopPropagation();
      setOver(date + index);
    },
    onDrop: (e: DragEvent) => {
      e.preventDefault();
      e.stopPropagation();
      setOver("");
      try {
        move(JSON.parse(e.dataTransfer.getData("text/plain")), date, index);
      } catch {
        // Something else was dropped here, such as a link or a file.
      }
    },
  });

  const query = search.trim().toLowerCase();
  const matches = places.filter(
    (p) =>
      (!type || p.type === type) &&
      (p.name + " " + p.address).toLowerCase().includes(query) &&
      days.some((d) => p.hours[weekday(d)].length),
  );
  const found = openFirst(matches, days);
  const errorsAt = (i: number) =>
    checked?.errors.filter((e) => e.pointer.split("/")[2] === String(i)) ?? [];
  const general = checked?.errors.filter(
    (e) => !/^\/stops\/\d/.test(e.pointer),
  );

  return (
    <>
      <h2>Build your schedule</h2>
      <p>
        Drag places into a day, or use Add. Private until you save. Times are
        local to Ho Chi Minh City.
      </p>
      <p>
        <small>
          Run id · {proposal.id} · from {get(proposal.origin).name},{" "}
          {proposal.from}–{proposal.to}
        </small>
      </p>
      <HolidayNotes from={proposal.date} until={proposal.until} />
      <div className={styles.board}>
        <section aria-label="Places" className={styles.places}>
          <label>
            Search places
            <input value={search} onChange={(e) => setSearch(e.target.value)} />
          </label>
          <label>
            Type
            <select value={type} onChange={(e) => setType(e.target.value)}>
              <option value="">All</option>
              {[...new Set(places.map((p) => p.type))].sort().map((t) => (
                <option key={t}>{t}</option>
              ))}
            </select>
          </label>
          <ul>
            {found.slice(0, SHOWN).map((p) => (
              <li key={p.id} {...drag({ place: p.id })}>
                <b>{p.name}</b>
                <small>
                  {p.type} · {p.district} · {"₫".repeat(p.price)} ·{" "}
                  {p.indoors ? "indoor" : "outdoor"} ·{" "}
                  {hoursText(p.hours[weekday(days[0])])}
                  {days.some((d) => holidayNotice(p.id, d)) &&
                    " · holiday hours not confirmed"}
                </small>
                <span>
                  {days.map((d) => (
                    <button
                      key={d}
                      type="button"
                      className="outline"
                      disabled={busy}
                      onClick={() =>
                        move({ place: p.id }, d, plan[d]?.length ?? 0)
                      }
                      aria-label={`Add ${p.name} to ${d}`}
                    >
                      {days.length > 1 ? "Add " + d.slice(5) : "Add"}
                    </button>
                  ))}
                </span>
              </li>
            ))}
          </ul>
          <small>
            {found.length > SHOWN
              ? `${SHOWN} of ${found.length} places. Search to see others.`
              : `${found.length} places`}
          </small>
        </section>
        <div>
          {days.map((date) => {
            const stops = plan[date] ?? [];
            return (
              <section
                key={date}
                aria-label={date}
                className={styles.day}
                data-over={over === date + stops.length}
                {...drop(date, stops.length)}
              >
                <h3>{date}</h3>
                {stops.map((s, i) => {
                  const flat = all.indexOf(s);
                  return (
                    <div
                      key={i}
                      className={styles.stop}
                      data-over={over === date + i}
                      {...drop(date, i)}
                    >
                      <div
                        className={styles.grip}
                        {...drag({ date, index: i })}
                      >
                        ⠿ {get(s.placeId).name}
                      </div>
                      <HolidayNotes from={date} placeId={s.placeId} />
                      <StopFields
                        stop={s}
                        place={get(s.placeId)}
                        member={member}
                        change={(change) =>
                          update({
                            ...plan,
                            [date]: stops.map((v, k) =>
                              k === i ? { ...v, ...change } : v,
                            ),
                          })
                        }
                      />
                      {errorsAt(flat).map((e, k) => (
                        <p key={k} className={styles.error}>
                          {e.code}: {e.detail}
                        </p>
                      ))}
                      <button
                        type="button"
                        className="plain"
                        disabled={busy || i === 0}
                        onClick={() => move({ date, index: i }, date, i - 1)}
                      >
                        Move up
                      </button>
                      <button
                        type="button"
                        className="plain"
                        disabled={busy || i === stops.length - 1}
                        onClick={() => move({ date, index: i }, date, i + 2)}
                      >
                        Move down
                      </button>
                      <button
                        type="button"
                        className="plain"
                        disabled={busy}
                        onClick={() => remove(date, i)}
                      >
                        Remove stop
                      </button>
                    </div>
                  );
                })}
                {!stops.length && <p>Drop a place here.</p>}
              </section>
            );
          })}
          {general?.map((e, i) => (
            <p key={i} role="alert">
              {e.code}: {e.detail}
            </p>
          ))}
          {checked && (
            <>
              <h3>Group total · {money(checked.cost.totalVnd)}</h3>
              {checked.cost.members.map((m) => (
                <p key={m.member} className="row">
                  {member(m.member)} <b>{money(m.spentVnd)}</b>
                </p>
              ))}
            </>
          )}
          {!checked || checked.errors.length ? (
            <button
              disabled={busy || !all.length || !!checked}
              onClick={() =>
                run(async () => {
                  const result: Checked = await api("planner", "POST", {
                    action: "edit",
                    id: proposal.id,
                    version,
                    stops: all,
                  });
                  setVersion(result.plan.version);
                  setChecked(result);
                })
              }
            >
              {checked ? "Fix the marked stops" : "Check schedule"}
            </button>
          ) : (
            <button
              disabled={busy}
              onClick={() =>
                run(async () => {
                  await api(
                    "v1/plans/" + proposal.id + "/save",
                    "POST",
                    { confirmed: true, expectedVersion: version },
                    "save-" + proposal.id + "-" + version,
                  );
                  saved();
                })
              }
            >
              Save & share with group
            </button>
          )}
        </div>
      </div>
    </>
  );
}
