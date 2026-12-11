import "server-only";

import { id, strictArgs } from "./args";
import type { ToolContext } from "./context";
import { ToolArgumentError } from "./errors";

/**
 * get_profile { member }: one trip member's interests, cap and places already
 * visited, by member id. Only members of the request in the session; never a
 * name or an email address, whatever the request holds.
 */
export async function getProfile(args: unknown, ctx: ToolContext) {
  const { member } = strictArgs(args, { required: { member: id } }) as {
    member: string;
  };
  const found = ctx.request.members.find((m) => m.id === member);
  if (!found)
    throw new ToolArgumentError(
      "/member",
      `Not a member of this trip. Members: ${ctx.request.members.map((m) => m.id).join(", ")}.`,
    );
  return {
    member,
    interests: [...(ctx.request.interests[member] ?? [])],
    cap: found.cap,
    // Check-ins are not built yet (brief 4.3); none are known on the command line.
    visited: [] as string[],
  };
}
