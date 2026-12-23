import { actor, RequestError, setup } from "./accounts";
import { getStore } from "./plans/runtime";
import type { AppStore } from "./plans/store";
import { errorText, logLine } from "./run-log";
type Handler = (
  store: AppStore,
  user: string,
  body: Record<string, unknown>,
  url: URL,
) => unknown;
export function endpoint(handle: Handler, anonymous = false) {
  return async function (request: Request) {
    const started = Date.now();
    const done = (response: Response, error?: unknown) => {
      const { status } = response;
      logLine("http.request", {
        level: status >= 500 ? "error" : status >= 400 ? "warn" : "info",
        method: request.method,
        route: new URL(request.url).pathname,
        status,
        ms: Date.now() - started,
        ...(error === undefined ? {} : { error: errorText(error) }),
      });
      return response;
    };
    try {
      const store = await getStore();
      await setup(store);
      const user = anonymous ? "" : actor(request);
      const body =
        request.method === "GET" ? {} : await request.json().catch(() => null);
      if (!body || typeof body !== "object" || Array.isArray(body))
        throw new RequestError("Expected a JSON object.");
      return done(
        Response.json(await handle(store, user, body, new URL(request.url)), {
          headers: { "Cache-Control": "no-store" },
        }),
      );
    } catch (error) {
      const failure =
        error instanceof RequestError
          ? error
          : new RequestError("Request failed.", 500);
      const response = Response.json(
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
      return done(response, error);
    }
  };
}
