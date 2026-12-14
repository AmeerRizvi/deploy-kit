import type { Hono } from "hono";

/** The panel's one script, served from the image itself. */
export const OPS_JS = "/assets/ops.js";
const body = await Bun.file(new URL("./assets/ops.js", import.meta.url)).text();
const etag = `"${Bun.hash(body).toString(36)}"`;

export function assetRoutes(app: Hono) {
  app.get(OPS_JS, (c) => {
    c.header("ETag", etag);
    c.header("Cache-Control", "no-cache");
    if (c.req.header("if-none-match") === etag) return c.body(null, 304);
    return c.body(body, 200, { "Content-Type": "text/javascript; charset=utf-8" });
  });
}
