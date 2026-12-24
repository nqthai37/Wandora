import "server-only";
import { GoogleGenAI } from "@google/genai";
import { RequestError } from "./accounts";
import { byId, minutes } from "./catalog";
import { loadCatalog } from "./data/catalog";
import { AGENT_LIMITS } from "./agent/loop";
import { persistProposal, prepareProposal, type Proposal } from "./proposals";
import type { AppStore } from "./plans/store";
import { parseTripRequest } from "./tools/context";
import { withHolidays } from "./product-validator";
import { getProfile } from "./tools/get-profile";
import { getMenu } from "./tools/get-menu";
import { searchPlaces } from "./tools/search-places";
import { loggedModelCall, type ModelUsage, type RunLog } from "./run-log";

export async function generateRanking(
  prompt: string,
  signal: AbortSignal,
  onUsage?: (usage: ModelUsage) => void,
  schema?: object,
) {
  const apiKey = process.env.GEMINI_API_KEY,
    model = process.env.GEMINI_MODEL;
  if (!apiKey || !model)
    throw new RequestError(
      "AI planning needs a model configured on the server.",
      503,
    );
  const response = await new GoogleGenAI({
    apiKey,
    // One retry when the model is busy, as in the agent's own client.
    httpOptions: { retryOptions: { attempts: 2 } },
  }).models.generateContent({
    model,
    contents: prompt,
    config: {
      responseMimeType: "application/json",
      responseJsonSchema: schema,
      abortSignal: signal,
    },
  });
  const used = response.usageMetadata;
  onUsage?.({
    model,
    inputTokens: used?.promptTokenCount ?? 0,
    outputTokens:
      (used?.candidatesTokenCount ?? 0) + (used?.thoughtsTokenCount ?? 0),
  });
  try {
    return JSON.parse(response.text ?? "") as unknown;
  } catch {
    throw new RequestError("Gemini returned unreadable candidate scores.", 502);
  }
}

/**
 * The exact shape of the answer: one entry per place and member, in order.
 * Without it, Gemini sometimes sent broken JSON or skipped a member, and code
 * had to choose the places.
 */
function scoresSchema(places: string[], members: string[]) {
  const record = (properties: Record<string, object>) => ({
    type: "object",
    properties,
    required: Object.keys(properties),
  });
  const list = (entries: object[]) => ({
    type: "array",
    prefixItems: entries,
    minItems: entries.length,
    maxItems: entries.length,
  });
  const only = (id: string) => ({ type: "string", enum: [id] });
  return {
    ...record({
      frame: { type: "string" },
      places: list(
        places.map((id) =>
          record({ id: only(id), ratings: { $ref: "#/$defs/ratings" } }),
        ),
      ),
    }),
    $defs: {
      ratings: list(
        members.map((id) =>
          record({
            member: only(id),
            score: { type: "number", minimum: 0, maximum: 10 },
            reason: { type: "string" },
          }),
        ),
      ),
    },
  };
}

export async function proposeWithAgent(
  store: AppStore,
  user: string,
  body: Record<string, unknown>,
  generate: (
    ...args: Parameters<typeof generateRanking>
  ) => Promise<unknown> = generateRanking,
  log?: RunLog,
  id?: string,
) {
  const start = Date.now();
  const { proposal, group, members, days } = await prepareProposal(
    store,
    user,
    body,
    id,
  );
  // Code calls these three tools itself; they count towards the 12.
  let seq = 0;
  const tool = async <T>(name: string, args: object, run: () => Promise<T>) => {
    const started = performance.now();
    let ok = false;
    try {
      const result = await run();
      ok = true;
      return result;
    } finally {
      log?.add("tool.call", {
        level: ok ? "info" : "warn",
        seq: ++seq,
        tool: name,
        ok,
        structureOk: true,
        ms: Math.round(performance.now() - started),
        args: JSON.stringify(args),
        by: "code",
      });
    }
  };
  const people = members.map((m, i) => ({
    id: "m" + (i + 1),
    cap: m.capVnd,
    interests: JSON.parse(m.interests) as string[],
  }));
  const ctx = {
    catalog: withHolidays(loadCatalog()),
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
  const me = { member: people[members.findIndex((m) => m.userId === user)].id };
  const profile = await tool("get_profile", me, () => getProfile(me, ctx));
  const search = await tool("search_places", {}, () => searchPlaces({}, ctx));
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
  const first = { place: places[0].id };
  const menu = await tool("get_menu", first, () => getMenu(first, ctx));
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
      504,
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
  let used: ModelUsage | undefined;
  try {
    data = await loggedModelCall(
      log,
      () =>
        Promise.race([
          generate(
            prompt,
            controller.signal,
            (usage) => (used = usage),
            scoresSchema(
              places.map((p) => p.id),
              people.map((m) => m.id),
            ),
          ),
          timeout,
        ]),
      () => used,
    );
  } finally {
    clearTimeout(timer);
  }
  if (Date.now() - start >= AGENT_LIMITS.timeoutMs) throw expired();
  const fail = (what: string): never => {
    throw new RequestError(
      `Gemini returned incomplete candidate scores: ${what}.`,
      502,
    );
  };
  const object = (x: unknown): Record<string, unknown> =>
    x && typeof x === "object" && !Array.isArray(x)
      ? (x as Record<string, unknown>)
      : fail("not an object");
  const answer = object(data);
  if (typeof answer.frame !== "string" || !answer.frame.trim())
    return fail("frame");
  if (!Array.isArray(answer.places)) return fail("places");
  if (answer.places.length !== places.length)
    return fail(`${answer.places.length} of ${places.length} places`);
  const rows = answer.places.map((x) => object(x));
  const memberScores: NonNullable<Proposal["memberScores"]> = {};
  proposal.candidates = places
    .map((p) => {
      const row = rows.find((r) => r.id === p.id);
      if (!Array.isArray(row?.ratings) || row.ratings.length !== people.length)
        return fail(`${p.id} ratings`);
      const ratings = row.ratings.map((x) => object(x));
      const scores = people.map((m, i) => {
        const r = ratings.find((x) => x.member === m.id);
        if (!r) return fail(`${p.id} ${m.id}`);
        if (
          typeof r.score !== "number" ||
          !Number.isFinite(r.score) ||
          r.score < 0 ||
          r.score > 10
        )
          return fail(`${p.id} ${m.id} score`);
        if (typeof r.reason !== "string" || !r.reason.trim())
          return fail(`${p.id} ${m.id} reason`);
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
