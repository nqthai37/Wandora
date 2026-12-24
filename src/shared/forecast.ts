/** Hourly rain probability by local hour, "2026-12-26T15:00:00+07:00". */
export type Hours = Record<string, number>;
/** A forecast and when it was downloaded. */
export type Forecast = { at: string; hours: Hours };

const FORECAST_URL =
  "https://api.open-meteo.com/v1/forecast?latitude=10.7769&longitude=106.7009&hourly=precipitation_probability&timezone=Asia%2FHo_Chi_Minh&forecast_days=7";

/** The service itself. The website and the publishing job both use it. */
export async function downloadForecast(): Promise<Hours> {
  const response = await fetch(FORECAST_URL, {
    cache: "no-store",
    signal: AbortSignal.timeout(5000),
  });
  if (!response.ok) {
    const body = await response.json().catch(() => null);
    const why = body?.reason ? ": " + String(body.reason).slice(0, 200) : "";
    throw new Error(`HTTP ${response.status}${why}`);
  }
  const { hourly } = await response.json();
  return Object.fromEntries(
    hourly.time.map((time: string, i: number) => [
      time + ":00+07:00",
      hourly.precipitation_probability[i],
    ]),
  );
}

/** A published file is checked before use, like any other input. */
export function readForecast(file: unknown): Forecast | undefined {
  const { at, hours } = (file ?? {}) as Partial<Forecast>;
  if (typeof at !== "string" || !Number.isFinite(Date.parse(at))) return;
  if (!hours || typeof hours !== "object") return;
  const entries = Object.entries(hours);
  const valid = entries.every(
    ([hour, rain]) =>
      /^\d{4}-\d\d-\d\dT\d\d:00:00\+07:00$/.test(hour) &&
      typeof rain === "number" &&
      rain >= 0 &&
      rain <= 100,
  );
  if (entries.length && valid)
    return { at: new Date(at).toISOString(), hours: hours as Hours };
}
