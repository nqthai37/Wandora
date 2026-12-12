import "server-only";

import { id, strictArgs } from "./args";
import type { ToolContext } from "./context";
import { ToolArgumentError } from "./errors";

/** get_menu { place }: the checked items or tickets of one place, with prices. */
export async function getMenu(args: unknown, ctx: ToolContext) {
  const { place } = strictArgs(args, { required: { place: id } }) as {
    place: string;
  };
  const found = ctx.catalog.places.get(place);
  if (!found)
    throw new ToolArgumentError("/place", "No checked place with this id.");
  return {
    place,
    name: found.name,
    items: ctx.catalog.menuOf(place).map((m) => ({
      item: m.id,
      name: m.name,
      kind: m.kind,
      price: m.price,
    })),
  };
}
