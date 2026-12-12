import { actor, RequestError, setup } from "./accounts";
import { getStore } from "./plans/runtime";
import type { AppStore } from "./plans/store";
type Handler = (
  store: AppStore,
  user: string,
  body: Record<string, unknown>,
  url: URL,
) => unknown;
export function endpoint(handle: Handler, anonymous = false) {
  return async function (request: Request) {
    try {
      const store = await getStore();
      await setup(store);
      const user = anonymous ? "" : actor(request);
      const body =
        request.method === "GET" ? {} : await request.json().catch(() => null);
      if (!body || typeof body !== "object" || Array.isArray(body))
        throw new RequestError("Expected a JSON object.");
      return Response.json(
        await handle(store, user, body, new URL(request.url)),
        { headers: { "Cache-Control": "no-store" } },
      );
    } catch (error) {
      const failure =
        error instanceof RequestError
          ? error
          : new RequestError("Request failed.", 500);
      return Response.json(
        {
          type: "about:blank",
          title: failure.message,
          detail: failure.message,
          status: failure.status,
        },
        {
          status: failure.status,
          headers: { "Content-Type": "application/problem+json" },
        },
      );
    }
  };
}
