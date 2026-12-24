"use client";
import { useState, useEffect, type FormEvent } from "react";
import type { Place } from "@/server/catalog";
import type { Profile } from "@/server/accounts";
import type { Plan } from "@/server/plans/types";
import Planner from "./planner";
import Community from "./community";
import { PlaceCard, MyPlaces } from "./journal";
import SavedTrips from "./saved-trips";
import Image from "next/image";

import { api, money } from "./client-api";
function photoStyle(place: Place) {
  return place.photo
    ? {
        backgroundImage:
          "linear-gradient(0deg,#081e23a6,transparent 68%), url(" +
          place.photo.url +
          ")",
      }
    : {};
}
const time = (v: number) =>
  String(Math.floor(v / 60)).padStart(2, "0") +
  ":" +
  String(v % 60).padStart(2, "0");
const featured = [
  "p014",
  "p003",
  "p016",
  "p021",
  "p017",
  "p013",
  "p001",
  "p018",
];
const unique = (list: string[]) => Array.from(new Set(list)).sort();
export default function Workspace({ places }: { places: Place[] }) {
  const [tab, setTab] = useState("Explore");
  const [account, setAccount] = useState<Profile>();
  const [invite, setInvite] = useState("");
  const [message, setMessage] = useState("");
  const [busy, setBusy] = useState(false);
  const [selected, select] = useState<Place>();
  const [results, setResults] = useState(places);
  const [plans, setPlans] = useState<Plan[]>([]);
  const [origin, setOrigin] = useState("p014");
  const [limit, setLimit] = useState(12);
  const [register, setRegister] = useState(false);
  const [link, setLink] = useState("");
  async function run(task: () => Promise<void>) {
    setBusy(true);
    setMessage("");
    try {
      await task();
    } catch (e) {
      setMessage((e as Error).message);
    } finally {
      setBusy(false);
    }
  }
  useEffect(() => {
    const code = new URLSearchParams(location.search).get("invite");
    async function init() {
      setLink(location.origin);
      if (code) {
        setInvite(code);
        setTab("Group");
      }
      if (sessionStorage.getItem("wandora")) {
        try {
          setAccount(await api("account"));
        } catch {
          sessionStorage.removeItem("wandora");
        }
      }
    }
    void init();
  }, []);
  function go(next: string) {
    setMessage("");
    setTab(next);
    if (next === "Saved" && account)
      void run(async () => setPlans(await api("planner")));
  }
  async function change(data: object) {
    setAccount(await api("account", "PATCH", data));
    setPlans([]);
  }
  function submit(
    e: FormEvent<HTMLFormElement>,
    fn: (values: Record<string, string>) => Promise<void>,
  ) {
    e.preventDefault();
    const values = Object.fromEntries(new FormData(e.currentTarget)) as Record<
      string,
      string
    >;
    void run(() => fn(values));
  }
  const group = account?.group;
  const sorted = [...results].sort(
    (a, b) =>
      (featured.indexOf(a.id) + 1 || 100) - (featured.indexOf(b.id) + 1 || 100),
  );
  return (
    <>
      <header>
        <nav>
          <button className="logo" onClick={() => go("Explore")}>
            <span>✳</span> Wandora
          </button>
          <div className="tabs">
            {[
              "Explore",
              "My places",
              "Plan a trip",
              "Group",
              "Saved",
              "Community",
            ].map((name) => (
              <button
                key={name}
                aria-pressed={tab === name}
                onClick={() => go(name)}
              >
                {name}
              </button>
            ))}
          </div>
          <button className="outline" onClick={() => go("Group")}>
            {account?.handle || "Sign in"}
          </button>
        </nav>
      </header>
      <main>
        {message && <p role="alert">{message}</p>}
        {busy && <progress aria-label="Loading" />}
        {tab === "Explore" ? (
          <>
            <section
              className="hero"
              style={photoStyle(places.find((p) => p.id === "p017")!)}
            >
              <p>VIETNAM &nbsp; / &nbsp; HO CHI MINH CITY</p>
              <h1>Explore Saigon</h1>
              <button onClick={() => go("Plan a trip")}>
                Plan a trip &nbsp; ↗
              </button>
            </section>
            <form
              className="filters"
              onSubmit={(e) =>
                submit(e, async (values) => {
                  if (values.time && !values.date)
                    throw new Error("Choose a date for opening hours.");
                  setResults(
                    await api("places?" + new URLSearchParams(values)),
                  );
                  setLimit(12);
                })
              }
            >
              <label>
                Search
                <input name="q" placeholder="Place or address" />
              </label>
              {(["type", "district", "price"] as const).map((key) => (
                <label key={key}>
                  {key === "price" ? "Price level" : key}
                  <select name={key}>
                    <option value="">All</option>
                    {unique(places.map((p) => String(p[key]))).map((s) => (
                      <option key={s} value={s}>
                        {key === "price" ? "₫".repeat(Number(s)) : s}
                      </option>
                    ))}
                  </select>
                </label>
              ))}
              <label>
                Date
                <input type="date" name="date" />
              </label>
              <label>
                Open at
                <input type="time" name="time" />
              </label>
              <button>Search</button>
              <button
                type="reset"
                className="plain"
                onClick={() => {
                  setResults(places);
                  setLimit(12);
                }}
              >
                Reset
              </button>
            </form>
            <div className="row">
              <h2>{results.length} places</h2>
              <small>Local time · GMT+7</small>
            </div>
            <div className="grid">
              {sorted.slice(0, limit).map((p) => (
                <button className="card" key={p.id} onClick={() => select(p)}>
                  <div className="photo" style={photoStyle(p)}>
                    <span>{p.type}</span>
                  </div>
                  <div className="copy">
                    <small>
                      {p.district} · {"₫".repeat(p.price)}
                    </small>
                    <h3>{p.name}</h3>
                  </div>
                </button>
              ))}
            </div>
            {limit < sorted.length && (
              <button className="more" onClick={() => setLimit(limit + 12)}>
                Show more
              </button>
            )}
            {!sorted.length && <p>Try another district or time.</p>}
            {selected && (
              <div className="shade" onClick={() => select(undefined)}>
                <article
                  role="dialog"
                  aria-label={selected.name}
                  onClick={(e) => e.stopPropagation()}
                >
                  <button className="close" onClick={() => select(undefined)}>
                    Close ×
                  </button>
                  {selected.photo && (
                    <Image
                      unoptimized
                      width={640}
                      height={260}
                      src={selected.photo.url}
                      alt={selected.name}
                    />
                  )}
                  <h2>{selected.name}</h2>
                  <a
                    href={
                      "https://www.openstreetmap.org/?mlat=" +
                      selected.lat +
                      "&mlon=" +
                      selected.lon
                    }
                    target="_blank"
                  >
                    {selected.address} ↗
                  </a>
                  <p>{selected.description}</p>
                  <PlaceCard
                    key={selected.id}
                    place={selected}
                    signedIn={!!account}
                  />
                  <details>
                    <summary>Opening hours</summary>
                    {["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"].map(
                      (day, i) => (
                        <p key={day}>
                          {day} ·{" "}
                          {selected.hours[i]
                            .map(([a, b]) => time(a) + "–" + time(b))
                            .join(", ") || "Closed"}
                        </p>
                      ),
                    )}
                  </details>
                  <h3>Menu & tickets</h3>
                  {selected.menu.map((item) => (
                    <p className="row" key={item.id}>
                      <span>{item.name}</span>
                      <b>{money(item.priceVnd)}</b>
                    </p>
                  ))}
                  <button
                    onClick={() => {
                      setOrigin(selected.id);
                      select(undefined);
                      go("Plan a trip");
                    }}
                  >
                    Start here
                  </button>
                </article>
              </div>
            )}
          </>
        ) : !account ? (
          <section className="panel narrow">
            <h2>{register ? "Create account" : "Sign in"}</h2>
            {invite && <p>Sign in to accept the group invitation.</p>}
            <form
              onSubmit={(e) =>
                submit(e, async (values) => {
                  const { token } = await api("account", "POST", {
                    ...values,
                    register,
                  });
                  sessionStorage.setItem("wandora", token);
                  setAccount(await api("account"));
                })
              }
            >
              <label>
                Username
                <input name="handle" required pattern="[a-zA-Z0-9_\-]{3,32}" />
              </label>
              <label>
                Password
                <input type="password" name="password" minLength={8} required />
              </label>
              <button disabled={busy}>
                {register ? "Create account" : "Sign in"}
              </button>
              <button
                className="plain"
                type="button"
                onClick={() => setRegister(!register)}
              >
                {register ? "Sign in instead" : "Create account"}
              </button>
            </form>
          </section>
        ) : tab === "My places" ? (
          <MyPlaces
            places={places}
            open={(p) => {
              select(p);
              go("Explore");
            }}
          />
        ) : tab === "Community" ? (
          <Community places={places} />
        ) : tab === "Group" || !group ? (
          <section className="panel">
            <div className="row">
              <h2>{account.handle} · Groups</h2>
              <small>Account ID · {account.user}</small>
              <button
                className="plain"
                onClick={() => {
                  sessionStorage.removeItem("wandora");
                  setAccount(undefined);
                  setPlans([]);
                  go("Explore");
                }}
              >
                Sign out
              </button>
            </div>
            {invite && (
              <button
                onClick={() =>
                  run(async () => {
                    await change({ action: "join", invite });
                    setInvite("");
                    history.replaceState(null, "", "/");
                  })
                }
              >
                Join invited group
              </button>
            )}
            {account.groups.map((g) => (
              <button
                key={g.id}
                className={group?.id === g.id ? "" : "outline"}
                onClick={() =>
                  run(() => change({ action: "switch", id: g.id }))
                }
              >
                {g.name}
              </button>
            ))}
            {group && (
              <div key={group.id}>
                <h3>
                  {group.name} · {money(group.budget)}
                </h3>
                <label>
                  Invitation link
                  <input
                    readOnly
                    value={link + "/?invite=" + group.invite}
                    onFocus={(e) => e.target.select()}
                  />
                </label>
                {account.members.map((m) => (
                  <p key={m.userId} className="row">
                    {m.handle}{" "}
                    <b>{m.capVnd === null ? "No cap" : money(m.capVnd)}</b>
                  </p>
                ))}
                {[
                  ...(account.user === group.owner ? ["budget"] : []),
                  "cap",
                ].map((action) => (
                  <form
                    className="row"
                    key={action}
                    onSubmit={(e) =>
                      submit(e, async (v) =>
                        change({
                          action,
                          userId: account.user,
                          amount: v.amount === "" ? null : Number(v.amount),
                        }),
                      )
                    }
                  >
                    <label>
                      {action === "cap"
                        ? "My cap · blank removes cap"
                        : "Group budget"}
                      <input
                        type="number"
                        min="0"
                        name="amount"
                        required={action === "budget"}
                        placeholder="VND"
                      />
                    </label>
                    <button>Update</button>
                  </form>
                ))}
                <button onClick={() => go("Plan a trip")}>Plan a trip ↗</button>
              </div>
            )}
            <h3>New group</h3>
            <form
              className="row"
              onSubmit={(e) =>
                submit(e, async (v) =>
                  change({
                    action: "create",
                    name: v.name,
                    amount: Number(v.amount),
                  }),
                )
              }
            >
              <label>
                Name
                <input name="name" required />
              </label>
              <label>
                Budget (VND)
                <input name="amount" required type="number" min="0" />
              </label>
              <button>Create</button>
            </form>
            <h3>My interests</h3>
            <div className="choices">
              {unique(places.flatMap((p) => p.interests)).map((value) => (
                <button
                  className={account.interests.includes(value) ? "" : "outline"}
                  key={value}
                  onClick={() =>
                    run(() =>
                      change({
                        action: "interests",
                        values: account.interests.includes(value)
                          ? account.interests.filter((v) => v !== value)
                          : [...account.interests, value],
                      }),
                    )
                  }
                >
                  {value}
                </button>
              ))}
            </div>
          </section>
        ) : tab === "Saved" ? (
          <section className="panel">
            <h2>{group.name} · Saved trips</h2>
            <SavedTrips
              plans={plans}
              places={places}
              members={account.members}
              refresh={() => go("Saved")}
            />
          </section>
        ) : (
          <Planner
            account={account}
            places={places}
            origin={origin}
            run={run}
            busy={busy}
            saved={() => go("Saved")}
          />
        )}
      </main>
      <footer>
        © OpenStreetMap contributors · Weather by Open-Meteo ·{" "}
        <details>
          <summary>Wikimedia Commons photo credits</summary>
          {places.map(
            (p) =>
              p.photo && (
                <p key={p.id}>
                  <a href={p.photo.page}>
                    {p.name} — {p.photo.author}
                  </a>{" "}
                  ·{" "}
                  <a href={p.photo.license_url ?? p.photo.page}>
                    {p.photo.license}
                  </a>
                </p>
              ),
          )}
        </details>
      </footer>
    </>
  );
}
