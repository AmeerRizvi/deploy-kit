// Machine API. CI authenticates with its GitHub OIDC token; no stored tokens anywhere.
import { Hono } from "hono";
import { FormatError, toRaw, toShell } from "../envfile";
import { subjectMatches, type Verifier } from "../oidc";
import type { Store } from "../store";

export function apiRoutes(store: Store, verify: Verifier) {
  const api = new Hono();

  // POST /api/v1/env  {"app":"wabridge-api","env":"prod","format":"raw"|"shell"|"json"}
  // Authorization: Bearer <GitHub Actions OIDC token, audience = PANEL_URL>
  api.post("/v1/env", async (c) => {
    c.header("Cache-Control", "no-store");
    const auth = c.req.header("authorization") ?? "";
    const token = auth.startsWith("Bearer ") ? auth.slice(7).trim() : "";
    if (!token) return c.json({ error: "missing bearer token" }, 401);

    let claims;
    try {
      claims = await verify(token);
    } catch {
      return c.json({ error: "invalid token" }, 401);
    }

    const body = await c.req.json().catch(() => null) as { app?: unknown; env?: unknown; format?: unknown } | null;
    const appName = typeof body?.app === "string" ? body.app : "";
    const envName = typeof body?.env === "string" ? body.env : "";
    const format = body?.format ?? "raw";
    if (!appName || !envName) return c.json({ error: "app and env are required" }, 400);
    if (format !== "raw" && format !== "shell" && format !== "json") return c.json({ error: "format must be raw, shell or json" }, 400);

    // One answer for every refusal, so the endpoint doesn't reveal which apps exist.
    const deny = async (why: string) => {
      await store.audit(`gha:${claims.sub}`, "env.denied", appName, envName, why);
      return c.json({ error: "not allowed" }, 403);
    };

    const app = await store.getApp(appName);
    if (!app) return deny("unknown app");
    if (claims.repository.toLowerCase() !== app.repo.toLowerCase()) return deny(`repo ${claims.repository} is not ${app.repo}`);
    const env = await store.getEnv(app.id, envName);
    if (!env) return deny("unknown env");
    if (!env.allowedSubjects.some((p) => subjectMatches(p, claims.sub))) return deny(`subject ${claims.sub} not allowed`);

    const values = await store.readEnv(app, envName, `gha:${claims.sub}`, "env.fetch", `run ${claims.run_id ?? "?"} sha ${claims.sha?.slice(0, 8) ?? "?"}`);
    if (format === "json") return c.json(values);
    try {
      const text = format === "shell" ? toShell(values) : toRaw(values);
      return c.text(text, 200, { "Content-Type": "text/plain; charset=utf-8" });
    } catch (e) {
      if (e instanceof FormatError) return c.json({ error: e.message }, 422);
      throw e;
    }
  });

  return api;
}
