export function GET(): Response {
  return Response.json(
    { status: "ok", commit: process.env.RENDER_GIT_COMMIT || "local" },
    { headers: { "Cache-Control": "no-store" } },
  );
}
