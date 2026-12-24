import { afterEach, beforeEach, expect, it, vi } from "vitest";

// Permit server-only modules in the Node test runner, never in browser code.
vi.mock("server-only", () => ({}));

import { PlanStore } from "@/server/plans/store";
import { forecast } from "@/server/product-validator";
import { createRunLog, readRun } from "@/server/run-log";

// On 24 December 2026 the live site had no forecast: one failed download left
// every outdoor stop refused, and no log line said why.
const NOW = new Date("2026-12-24T07:00:00Z");
const HOUR = "2026-12-26T15:00:00+07:00";
const answer = (rain: number) =>
  Response.json({
    hourly: { time: ["2026-12-26T15:00"], precipitation_probability: [rain] },
  });
const refused = () => new Response("too many requests", { status: 429 });

let store: PlanStore;
const download = vi.fn<() => Promise<Response>>();
beforeEach(() => {
  store = new PlanStore(":memory:");
  download.mockReset();
  vi.stubGlobal("fetch", download);
  vi.useFakeTimers({ toFake: ["Date"], now: NOW });
});
afterEach(() => {
  store.close();
  vi.useRealTimers();
  vi.unstubAllGlobals();
});
const later = (minutes: number) =>
  vi.setSystemTime(NOW.getTime() + minutes * 60_000);
async function load() {
  const log = createRunLog(store, "run-1");
  const weather = await forecast(store, log);
  await log.flush();
  return weather;
}
const failures = async () =>
  (await readRun(store, "run-1")).filter((l) => l.event === "forecast.failed");

it("tries a second time before giving up", async () => {
  download.mockRejectedValueOnce(new Error("timeout"));
  download.mockResolvedValueOnce(answer(20));
  expect((await load()).hours).toEqual({ [HOUR]: 20 });
  expect(await failures()).toEqual([]);
});

it("does not ask again within half an hour", async () => {
  download.mockImplementation(async () => answer(20));
  await load();
  later(29);
  await load();
  expect(download).toHaveBeenCalledTimes(1);
  later(31);
  await load();
  expect(download).toHaveBeenCalledTimes(2);
});

it("uses the last good forecast when the service refuses, and logs why", async () => {
  download.mockResolvedValueOnce(answer(20));
  await load();
  later(120);
  download.mockImplementation(async () => refused());
  expect(await load()).toEqual({
    forecastStart: "2026-12-24",
    hours: { [HOUR]: 20 },
  });
  expect(await failures()).toMatchObject([
    { level: "warn", error: "HTTP 429", copyFrom: NOW.toISOString() },
  ]);
});

it("does not use a forecast older than a day: outdoor stops stay blocked", async () => {
  download.mockResolvedValueOnce(answer(20));
  await load();
  later(25 * 60);
  download.mockImplementation(async () => refused());
  expect((await load()).hours).toEqual({});
  expect(await failures()).toMatchObject([
    { level: "error", error: "HTTP 429" },
  ]);
});

// The host shares its internet address with other sites, so the service can
// refuse ours all day. A job elsewhere publishes the same forecast as a file.
const published = (at: string, hours: object = { [HOUR]: 30 }) =>
  Response.json({ at, hours });
const byAddress = (file: () => Response | Promise<Response>) =>
  vi.stubGlobal("fetch", async (url: string) =>
    url.includes("open-meteo") ? download() : file(),
  );
const ago = (hours: number) =>
  new Date(NOW.getTime() - hours * 3_600_000).toISOString();

it("reads the published copy when the service refuses the host", async () => {
  download.mockImplementation(async () =>
    Response.json({ reason: "Daily limit exceeded" }, { status: 429 }),
  );
  byAddress(() => published(ago(3)));
  expect((await load()).hours).toEqual({ [HOUR]: 30 });
  // Asking again at once cannot help against a request limit.
  expect(download).toHaveBeenCalledTimes(1);
  expect(await failures()).toMatchObject([
    {
      level: "warn",
      error: "HTTP 429: Daily limit exceeded",
      copyFrom: ago(3),
    },
  ]);
});

it("takes the newer of the published and the stored copy", async () => {
  download.mockResolvedValueOnce(answer(20));
  await load();
  later(120);
  download.mockImplementation(async () => refused());
  byAddress(() => published(ago(3)));
  expect((await load()).hours).toEqual({ [HOUR]: 20 });
});

it("does not trust an old, future or malformed published copy", async () => {
  download.mockImplementation(async () => refused());
  for (const file of [
    () => published(ago(25)),
    () => published(ago(-2)),
    () => published("yesterday"),
    () => published(ago(1), { [HOUR]: 130 }),
    () => published(ago(1), { [HOUR]: "0" }),
    () => published(ago(1), { later: 10 }),
    () => published(ago(1), {}),
    () => Response.json(null),
    () => new Response("<html>"),
  ]) {
    byAddress(file);
    expect((await load()).hours).toEqual({});
    expect((await failures()).at(-1)?.level).toBe("error");
  }
});

it("keeps a good download when the copy cannot be stored", async () => {
  download.mockResolvedValueOnce(answer(20));
  vi.spyOn(store, "run").mockRejectedValueOnce(new Error("read-only"));
  expect((await load()).hours).toEqual({ [HOUR]: 20 });
  expect(await failures()).toMatchObject([
    { level: "warn", error: "Not stored: read-only" },
  ]);
});
