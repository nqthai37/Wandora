import "server-only";
import { randomUUID } from "node:crypto";
import { openFirst } from "../shared/holidays";
import { profile, RequestError, type Profile } from "./accounts";
import { byId, catalog, minutes, travel } from "./catalog";
import type { AppStore } from "./plans/store";
import type { Plan, Stop } from "./plans/types";
import type { Weather } from "./product-validator";

export type Proposal = {
  id: string;
  date: string;
  until: string;
  from: string;
  to: string;
  origin: string;
  /** Planned by hand: any place of the catalog, no candidates. */
  manual?: boolean;
  candidates: { id: string; score: number; reason: string }[];
  frame?: string;
  memberScores?: Record<
    string,
    { userId: string; score: number; reason: string }[]
  >;
  usage?: { elapsedMs: number; toolCalls: number };
  /** Shown in red: why code, not the model, chose these places. */
  notice?: string;
  pinned?: string[];
  removed?: string[];
};
export const timestamp = (date: string, time: string) =>
  date + "T" + time + ":00+07:00";
export const clock = (time: number) =>
  String(Math.floor(time / 60)).padStart(2, "0") +
  ":" +
  String(time % 60).padStart(2, "0");
export function dates(date: string, until: string) {
  const start = Date.parse(date),
    end = Date.parse(until);
  if (
    ![date, until].every(
      (d) =>
        /^\d{4}-\d{2}-\d{2}$/.test(d) &&
        Number.isFinite(Date.parse(d)) &&
        new Date(d).toISOString().slice(0, 10) === d,
    ) ||
    end < start ||
    end - start > 6 * 86400000
  )
    throw new RequestError("Choose one to seven days.");
  return Array.from({ length: 1 + (end - start) / 86400000 }, (_, i) =>
    new Date(start + i * 86400000).toISOString().slice(0, 10),
  );
}
export async function prepareProposal(
  store: AppStore,
  user: string,
  body: Record<string, unknown>,
  id: string = randomUUID(),
) {
  const { group, members } = await profile(store, user);
  if (!group) throw new RequestError("Select a group first.");
  const date = String(body.date),
    until = String(body.until || date),
    from = String(body.from),
    to = String(body.to),
    origin = String(body.origin);
  const days = dates(date, until);
  if (
    !byId.has(origin) ||
    ![from, to].every((s) => /^([01]\d|2[0-3]):[0-5]\d$/.test(s)) ||
    from >= to
  )
    throw new RequestError("Choose a starting place and valid hours.");
  const proposal: Proposal = {
    id,
    origin,
    date,
    until,
    from,
    to,
    candidates: [],
  };
  return { proposal, group, members, days };
}
export async function persistProposal(
  store: AppStore,
  user: string,
  groupId: string,
  proposal: Proposal,
) {
  await store.run(
    "INSERT INTO proposals VALUES (?,?,?,?)",
    proposal.id,
    user,
    groupId,
    JSON.stringify(proposal),
  );
  return proposal;
}
export async function propose(
  store: AppStore,
  user: string,
  body: Record<string, unknown>,
  id?: string,
  extra: Pick<Proposal, "usage" | "notice"> = {},
) {
  const { proposal, group, members, days } = await prepareProposal(
    store,
    user,
    body,
    id,
  );
  const { origin, from, to } = proposal;
  const interests = new Set(
    members.flatMap((member) => JSON.parse(member.interests) as string[]),
  );
  const open = catalog.filter((p) =>
    days.some((day) =>
      p.hours[new Date(day).getUTCDay()].some(
        ([a, b]) => Math.min(b, minutes(to)) - Math.max(a, minutes(from)) >= 30,
      ),
    ),
  );
  const scored = open
    .map((p) => {
      const match = p.interests.filter((i) => interests.has(i));
      const distance = travel(origin, p.id) ?? 60;
      return {
        id: p.id,
        score: Math.min(
          10,
          Math.max(0, 7 - Math.floor(distance / 10)) + match.length * 2,
        ),
        reason: [
          p.type,
          p.district,
          distance + " min from start",
          ...match,
        ].join(" · "),
      };
    })
    .sort((a, b) => b.score - a.score);
  const candidates = openFirst(scored, days).slice(0, 10);
  if (candidates.length < 8)
    throw new RequestError(
      "Try a wider time window for at least eight places.",
    );
  proposal.candidates = candidates;
  Object.assign(proposal, extra);
  return persistProposal(store, user, group.id, proposal);
}
/** Manual mode: the trip's dates, hours and start. The user picks the places. */
export async function proposeByHand(
  store: AppStore,
  user: string,
  body: Record<string, unknown>,
  id?: string,
) {
  const { proposal, group } = await prepareProposal(store, user, body, id);
  proposal.manual = true;
  return persistProposal(store, user, group.id, proposal);
}
export async function loadProposal(
  store: AppStore,
  account: Profile,
  id: string,
) {
  const row = await store.get(
    "SELECT payload FROM proposals WHERE id=? AND owner=? AND trip=?",
    id,
    account.user,
    account.group?.id ?? "",
  );
  if (!row) throw new RequestError("Proposal not found.", 404);
  return JSON.parse(String(row.payload)) as Proposal;
}
export function groupFields(account: Profile) {
  if (!account.group) throw new RequestError("Select a group.");
  return {
    groupId: account.group.id,
    creatorId: account.user,
    groupBudgetVnd: account.group.budget,
    members: account.members.map((m) => ({
      userId: m.userId,
      capVnd: m.capVnd ?? Number.MAX_SAFE_INTEGER,
    })),
  };
}
export function selection(p: Proposal, body: Record<string, unknown>) {
  if (p.pinned || body.confirmed !== true)
    throw new RequestError("Confirm the candidates once.", 409);
  const ids = p.candidates.map((c) => c.id);
  function selected(input: unknown) {
    if (
      !Array.isArray(input) ||
      input.some((id) => !ids.includes(id)) ||
      new Set(input).size !== input.length
    )
      throw new RequestError("Invalid selection.");
    return input as string[];
  }
  const pinned = selected(body.pinned),
    removed = selected(body.removed);
  if (pinned.some((id) => removed.includes(id)))
    throw new RequestError("A pinned place cannot be removed.");
  return { pinned, removed };
}
export async function confirm(
  store: AppStore,
  account: Profile,
  p: Proposal,
  body: Record<string, unknown>,
  weather: Weather,
  generated?: Stop[],
): Promise<Plan> {
  const { pinned, removed } = selection(p, body);
  const ids = p.candidates.map((c) => c.id);
  const fields = groupFields(account);
  const stops: Stop[] = generated ?? [];
  const remaining = new Set([
    ...pinned,
    ...ids.filter((id) => !removed.includes(id)),
  ]);
  for (const date of generated ? [] : dates(p.date, p.until)) {
    let cursor = minutes(p.from),
      prev = p.origin,
      count = 0;
    for (const id of remaining) {
      if (count >= 4 && !pinned.includes(id)) break;
      const place = byId.get(id)!;
      const earliest = cursor + (travel(prev, id) ?? 1440);
      const duration = Math.min(90, place.duration);
      const times = place.hours[new Date(date).getUTCDay()]
        .map(([a, b]) => ({
          start: Math.max(a, earliest),
          end: Math.min(b, minutes(p.to)),
        }))
        .filter((t) => t.start + duration <= t.end)
        .sort((a, b) => a.start - b.start);
      if (!times.length) continue;
      const { start } = times[0];
      if (
        !place.indoors &&
        !pinned.includes(id) &&
        Array.from(
          {
            length: Math.ceil((start + duration) / 60) - Math.floor(start / 60),
          },
          (_, i) =>
            weather.hours[
              timestamp(date, clock((Math.floor(start / 60) + i) * 60))
            ],
        ).some(
          (r) =>
            r > 60 ||
            (!Number.isFinite(r) &&
              date >= weather.forecastStart &&
              Date.parse(date) < Date.parse(weather.forecastStart) + 604800000),
        )
      )
        continue;
      cursor = start + duration;
      stops.push({
        placeId: id,
        startsAt: timestamp(date, clock(start)),
        endsAt: timestamp(date, clock(cursor)),
        selections: fields.members.map((m) => ({
          userId: m.userId,
          itemId: place.menu[0].id,
          quantity: 1,
        })),
      });
      prev = id;
      remaining.delete(id);
      count++;
    }
  }
  if (
    !stops.length ||
    pinned.some((id) => !stops.some((s) => s.placeId === id)) ||
    stops.some((s) => !ids.includes(s.placeId) || removed.includes(s.placeId))
  )
    throw new RequestError(
      "The selected stops do not fit. Change the pins or hours.",
      422,
    );
  await store.run(
    "UPDATE proposals SET payload=? WHERE id=?",
    JSON.stringify({ ...p, pinned, removed }),
    p.id,
  );
  return {
    ...fields,
    id: p.id,
    state: "draft",
    version: 1,
    candidateConfirmed: true,
    startPlaceId: p.origin,
    startsAt: timestamp(p.date, p.from),
    stops,
  };
}
