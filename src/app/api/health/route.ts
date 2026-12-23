import { connection } from "next/server";

export async function GET(): Promise<Response> {
  await connection();
  return Response.json(
    { status: "ok", commit: process.env.RENDER_GIT_COMMIT || "local" },
    { headers: { "Cache-Control": "no-store" } },
  );
}
