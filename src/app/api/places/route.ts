import { searchPlaces } from "@/server/catalog";
export function GET(request: Request) {
  return Response.json(searchPlaces(new URL(request.url).searchParams));
}
