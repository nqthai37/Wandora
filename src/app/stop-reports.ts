import type { Report } from "@/server/reports";

/**
 * The reports on one stop of a trip. The group can change a stop's time after
 * it was reported, but not its day, so the day and the place identify it.
 */
export const reportsOn = (
  reports: Report[],
  planId: string,
  stop: { placeId: string; startsAt: string },
) =>
  reports.filter(
    (r) =>
      r.runId === planId &&
      r.placeId === stop.placeId &&
      r.startsAt.slice(0, 10) === stop.startsAt.slice(0, 10),
  );
