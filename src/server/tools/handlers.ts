import "server-only";

import { computeCost } from "./compute-cost";
import type { ToolContext } from "./context";
import type { ToolHandlers } from "./dispatch";
import { getMenu } from "./get-menu";
import { getProfile } from "./get-profile";
import { getTravelTime } from "./get-travel-time";
import { getWeather } from "./get-weather";
import { searchPlaces } from "./search-places";
import { costContext, validatePlanTool } from "./validate-plan";

/**
 * The seven tools for one run. `ctx` (the trip request and the checked data) is
 * built by code from the session or the requests file, never by the model.
 */
export function createToolHandlers(ctx: ToolContext): ToolHandlers {
  return {
    get_profile: (args) => getProfile(args, ctx),
    search_places: (args) => searchPlaces(args, ctx),
    get_menu: (args) => getMenu(args, ctx),
    get_travel_time: (args) => getTravelTime(args, ctx),
    get_weather: (args) => getWeather(args, ctx),
    compute_cost: async (args) => computeCost(args, costContext(ctx)),
    validate_plan: (args) => validatePlanTool(args, ctx),
  };
}
