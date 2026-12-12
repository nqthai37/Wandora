import "server-only";
import { GoogleGenAI } from "@google/genai";
import { RequestError } from "./accounts";
import { byId, minutes } from "./catalog";
import { loadCatalog } from "./data/catalog";
import { AGENT_LIMITS } from "./agent/loop";
import { persistProposal, prepareProposal, type Proposal } from "./proposals";
import type { AppStore } from "./plans/store";
import { parseTripRequest } from "./tools/context";
import { getProfile } from "./tools/get-profile";
import { getMenu } from "./tools/get-menu";
import { searchPlaces } from "./tools/search-places";

export async function generateRanking(prompt: string, signal: AbortSignal) {
  const apiKey = process.env.GEMINI_API_KEY,
    model = process.env.GEMINI_MODEL;
  if (!apiKey || !model)
    throw new RequestError(
      "AI planning needs a model configured on the server.",
      503,
    );
  const response = await new GoogleGenAI({ apiKey }).models.generateContent({
    model,
    contents: prompt,
    config: { responseMimeType: "application/json", abortSignal: signal },
  });
  try {
    return JSON.parse(response.text ?? "") as unknown;
  } catch {
    throw new RequestError("Gemini returned unreadable candidate scores.", 502);
  }
}

export async function proposeWithAgent(
  store: AppStore,
  user: string,
  body: Record<string, unknown>,
  generate = generateRanking,
) {
  const start = Date.now();
  const { proposal, group, members, days } = await prepareProposal(
    store,
    user,
    body,
  );
  const people = members.map((m, i) => ({
    id: "m" + (i + 1),
    cap: m.capVnd,
    interests: JSON.parse(m.interests) as string[],
  }));
  const ctx = {
    catalog: loadCatalog(),
    request: parseTripRequest({
      id: "trip",
      asOf: new Date(Date.now() + 7 * 3600000).toISOString().slice(0, 10),
      dates: days,
      hours: { from: proposal.from, to: proposal.to },
      startingPoint: proposal.origin,
      budget: { kind: "group", total: group.budget, members: people },
      interests: Object.fromEntries(people.map((m) => [m.id, m.interests])),
    }),
  };
  const profile = await getProfile(
    { member: people[members.findIndex((m) => m.userId === user)].id },
    ctx,
  );
  const search = await searchPlaces({}, ctx);
  const places = search.places
    .filter((p) =>
      days.some((d) =>
        byId
          .get(p.id)
          ?.hours[new Date(d).getUTCDay()].some(
            ([a, b]) =>
              Math.min(b, minutes(proposal.to)) -
                Math.max(a, minutes(proposal.from)) >=
              30,
          ),
      ),
    )
    .slice(0, 10);
  if (places.length < 8)
    throw new RequestError(
      "Try a wider time window for at least eight places.",
    );
  const menu = await getMenu({ place: places[0].id }, ctx);
  const prompt = JSON.stringify({
    task: "For each listed place return each member's interest fit from 0 to 10 and one sentence based only on the supplied facts. Propose a short day frame by time of day within the requested hours. Return JSON {frame:string,places:[{id:string,ratings:[{member:string,score:number,reason:string}]}]}. Use every place and member exactly once per applicable list.",
    people,
    profile,
    groupBudgetVnd: group.budget,
    days,
    from: proposal.from,
    to: proposal.to,
    places: places.map((p) => ({ ...p, hours: byId.get(p.id)!.hours })),
    menu,
  });
  const controller = new AbortController();
  const expired = () =>
    new RequestError(
      "The 90-second planning limit was reached before candidate review.",
      422,
    );
  const remaining = AGENT_LIMITS.timeoutMs - (Date.now() - start);
  if (remaining <= 0) throw expired();
  let timer: ReturnType<typeof setTimeout> | undefined;
  const timeout = new Promise<never>((_, reject) => {
    timer = setTimeout(() => {
      reject(expired());
      controller.abort();
    }, remaining);
  });
  let data: unknown;
  try {
    data = await Promise.race([generate(prompt, controller.signal), timeout]);
  } finally {
    clearTimeout(timer);
  }
  if (Date.now() - start >= AGENT_LIMITS.timeoutMs) throw expired();
  const fail = (): never => {
    throw new RequestError("Gemini returned incomplete candidate scores.", 502);
  };
  const object = (x: unknown): Record<string, unknown> =>
    x && typeof x === "object" && !Array.isArray(x)
      ? (x as Record<string, unknown>)
      : fail();
  const answer = object(data);
  if (
    typeof answer.frame !== "string" ||
    !answer.frame.trim() ||
    !Array.isArray(answer.places) ||
    answer.places.length !== places.length
  )
    return fail();
  const rows = answer.places.map(object);
  const memberScores: NonNullable<Proposal["memberScores"]> = {};
  proposal.candidates = places
    .map((p) => {
      const row = rows.find((r) => r.id === p.id);
      if (!Array.isArray(row?.ratings) || row.ratings.length !== people.length)
        return fail();
      const ratings = row.ratings.map(object);
      const scores = people.map((m, i) => {
        const r = ratings.find((x) => x.member === m.id);
        if (
          !r ||
          typeof r.score !== "number" ||
          !Number.isFinite(r.score) ||
          r.score < 0 ||
          r.score > 10 ||
          typeof r.reason !== "string" ||
          !r.reason.trim()
        )
          return fail();
        return {
          userId: members[i].userId,
          score: r.score,
          reason: r.reason.trim(),
        };
      });
      memberScores[p.id] = scores;
      return {
        id: p.id,
        score:
          Math.round(
            (scores.reduce((sum, m) => sum + m.score, 0) / scores.length) * 10,
          ) / 10,
        reason: [p.type, p.district].join(" · "),
      };
    })
    .sort((a, b) => b.score - a.score);
  proposal.frame = answer.frame;
  proposal.memberScores = memberScores;
  proposal.usage = { toolCalls: 3, elapsedMs: Date.now() - start };
  return persistProposal(store, user, group.id, proposal);
}
