// Optional: expose only /webhooks/github publicly (e.g. tailscale funnel or a Caddy route)
// for instant status. Without it, the poller still keeps status current.
import { Hono } from "hono";
import type { DeployService } from "../deploys";

export function webhookRoutes(deploys: DeployService, secret: string | undefined) {
  const r = new Hono();
  r.post("/github", async (c) => {
    if (!secret) return c.text("webhooks not configured", 404);
    const raw = await c.req.text();
    if (raw.length > 5_000_000) return c.text("too large", 413);
    const ok = await deploys.webhook(secret, c.req.header("x-hub-signature-256"), c.req.header("x-github-event"), raw);
    return ok ? c.text("ok") : c.text("bad signature", 401);
  });
  return r;
}
