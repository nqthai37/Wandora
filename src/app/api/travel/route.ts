import { catalog, travel } from "@/server/catalog";
/** Motorbike minutes from one place to every other, from the shared data. */
export function GET(request: Request) {
  const from = new URL(request.url).searchParams.get("from") ?? "";
  return Response.json(
    Object.fromEntries(catalog.map((p) => [p.id, travel(from, p.id) ?? null])),
  );
}
