import "server-only";

/**
 * What the model is told about the seven tools: names, purposes and JSON
 * schemas that match the eval's tool table exactly (travel-eval/README.md).
 * No tool takes a user, a group, a price or a total: those come from code.
 */
const stopsSchema = {
  type: "array",
  description:
    "Stops in the plan format. Every member of the trip goes to every stop.",
  items: {
    type: "object",
    properties: {
      date: { type: "string", description: "YYYY-MM-DD, a requested date" },
      place: { type: "string", description: "Place id, e.g. p001" },
      start: { type: "string", description: "HH:MM, 24-hour" },
      end: {
        type: "string",
        description: "HH:MM, after start, same day",
      },
      items: {
        type: "array",
        description:
          "Menu items chosen here. Every member needs at least one item at every stop, a free entry included.",
        items: {
          type: "object",
          properties: {
            item: { type: "string", description: "Menu item id from get_menu" },
            qty: {
              type: "integer",
              minimum: 1,
              description: "How many each person has; 1 if left out",
            },
            for: {
              type: "array",
              items: { type: "string" },
              description: "Member ids who have it; everyone if left out",
            },
          },
          required: ["item"],
          additionalProperties: false,
        },
      },
    },
    required: ["date", "place", "start", "end", "items"],
    additionalProperties: false,
  },
};

const object = (
  properties: Record<string, unknown>,
  required: string[] = [],
) => ({
  type: "object",
  properties,
  ...(required.length ? { required } : {}),
  additionalProperties: false,
});

export const TOOL_DECLARATIONS = [
  {
    name: "get_profile",
    description:
      "A trip member's interests, spending cap and places already visited. Members are ids (me, or m1, m2, ...).",
    parametersJsonSchema: object({ member: { type: "string" } }, ["member"]),
  },
  {
    name: "search_places",
    description:
      "Search the checked places in Ho Chi Minh City. Only places with known hours, ticket price and menu are returned, at most 30. With date (and time), only places open then. All filters are optional.",
    parametersJsonSchema: object({
      type: {
        type: "string",
        description:
          "museum, landmark, religious_site, park_nature, entertainment, art_culture, shopping_mall, market, street_food, restaurant, cafe or nightlife",
      },
      district: {
        type: "string",
        description: "Old district name in Vietnamese, e.g. Quận 1, Bình Thạnh",
      },
      setting: { type: "string", enum: ["indoor", "outdoor"] },
      date: { type: "string", description: "YYYY-MM-DD" },
      time: { type: "string", description: "HH:MM; open at this minute" },
      priceLevel: {
        type: "integer",
        minimum: 1,
        maximum: 4,
        description:
          "1 under 50k, 2 50-150k, 3 150-400k, 4 over 400k VND per person",
      },
    }),
  },
  {
    name: "get_menu",
    description:
      "The checked menu items or tickets of one place, with their ids. The entry ticket is a menu item.",
    parametersJsonSchema: object({ place: { type: "string" } }, ["place"]),
  },
  {
    name: "get_travel_time",
    description:
      "Motorbike minutes from one place to another. The two directions can differ.",
    parametersJsonSchema: object(
      { from: { type: "string" }, to: { type: "string" } },
      ["from", "to"],
    ),
  },
  {
    name: "get_weather",
    description:
      "Hourly chance of rain and the public holiday for a date. Outdoor stops must avoid hours above 60% inside the 7-day forecast.",
    parametersJsonSchema: object(
      {
        date: { type: "string", description: "YYYY-MM-DD" },
        hour: { type: "integer", minimum: 0, maximum: 23 },
      },
      ["date"],
    ),
  },
  {
    name: "compute_cost",
    description:
      "Works out each member's spending and the group's from the checked prices, against the amount, the lowest cap and the group total. Never add up money yourself.",
    parametersJsonSchema: object({ stops: stopsSchema }, ["stops"]),
  },
  {
    name: "validate_plan",
    description:
      "Checks stops against every rule: places and items exist, opening hours, travel time, spending, rain. Returns each violation with its rule and stop.",
    parametersJsonSchema: object({ stops: stopsSchema }, ["stops"]),
  },
] as const;
