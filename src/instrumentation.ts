/**
 * Server start-up hook. Records every server error to data/logs/errors.log (one JSON line each),
 * so problems on a laptop or on Railway can be diagnosed without screenshots.
 */
export async function register() {}

export async function onRequestError(
  err: unknown,
  request: { path: string; method: string },
  context: { routePath?: string; routeType?: string },
) {
  if (process.env.NEXT_RUNTIME === "nodejs") {
    try {
      const fs = await import("node:fs");
      const path = await import("node:path");
      const dir = path.join(process.cwd(), "data", "logs");
      fs.mkdirSync(dir, { recursive: true });
      const e = err as { message?: string; stack?: string; digest?: string };
      const line = JSON.stringify({
        at: new Date().toISOString(),
        method: request.method,
        path: request.path.split("?")[0],
        route: context.routePath,
        type: context.routeType,
        digest: e?.digest,
        message: e?.message,
        stack: e?.stack?.split("\n").slice(0, 8).join("\n"),
      });
      fs.appendFileSync(path.join(dir, "errors.log"), line + "\n");
    } catch {
      /* never let logging break a request */
    }
  }
}
