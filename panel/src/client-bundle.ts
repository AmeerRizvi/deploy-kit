import { join } from "node:path";
import type { Hono } from "hono";

/** The one script the panel serves: Liquid Glass on top of the server-rendered pages (client/glass.tsx). */
export const GLASS_JS = "/assets/glass.js";

let built: Promise<{ code: string; etag: string }> | null = null;

/** Bundled once, on first request, from the vendored source; nothing is fetched at runtime. */
function build() {
  built ??= (async () => {
    const out = await Bun.build({
      entrypoints: [join(import.meta.dir, "../client/glass.tsx")],
      target: "browser",
      minify: true,
      define: { "process.env.NODE_ENV": '"production"' },
    });
    if (!out.success) throw new AggregateError(out.logs, "client bundle failed to build");
    const code = await out.outputs[0]!.text();
    return { code, etag: `"${Bun.hash(code).toString(36)}"` };
  })().catch((e) => {
    built = null; // try again next time rather than serving a broken bundle forever
    throw e;
  });
  return built;
}

export function clientRoutes(app: Hono) {
  app.get(GLASS_JS, async (c) => {
    const { code, etag } = await build();
    c.header("ETag", etag);
    c.header("Cache-Control", "no-cache");
    if (c.req.header("if-none-match") === etag) return c.body(null, 304);
    return c.body(code, 200, { "Content-Type": "text/javascript; charset=utf-8" });
  });
}
