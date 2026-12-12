import "server-only";

import { id, strictArgs } from "./args";
import type { ToolContext } from "./context";
import { ToolArgumentError } from "./errors";

/** get_travel_time { from, to }: motorbike minutes from the precomputed matrix. */
export async function getTravelTime(args: unknown, ctx: ToolContext) {
  const { from, to } = strictArgs(args, {
    required: { from: id, to: id },
  }) as { from: string; to: string };
  const known = (place: string) =>
    ctx.catalog.travelMinutes(place, place) !== null;
  if (!known(from))
    throw new ToolArgumentError("/from", "Not a place in the travel matrix.");
  if (!known(to))
    throw new ToolArgumentError("/to", "Not a place in the travel matrix.");
  return {
    from,
    to,
    minutes: ctx.catalog.travelMinutes(from, to),
    mode: "motorbike" as const,
  };
}
