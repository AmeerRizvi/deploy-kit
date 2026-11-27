import { Hono } from "hono";
import { secureHeaders } from "hono/secure-headers";
import { clientRoutes } from "./client-bundle";
import { authRoutes } from "./auth";
import type { Config } from "./config";
import { DeployStore } from "./deploy-store";
import { DeployService } from "./deploys";
import { GitHubApp } from "./github";
import type { Verifier } from "./oidc";
import { deploymentApi } from "./routes/deployment-api";
import { apiRoutes } from "./routes/api";
import { uiRoutes } from "./routes/ui";
import { webhookRoutes } from "./routes/webhooks";
import type { Store } from "./store";

export function createPanel(opts: { cfg: Config; store: Store; verify: Verifier; fetchImpl?: typeof fetch; githubFetch?: typeof fetch }) {
  const { cfg, store, verify } = opts;
  const app = new Hono();
  const ds = new DeployStore(store.sql);
  const deploys = new DeployService(ds, cfg.githubApp ? new GitHubApp(cfg.githubApp, opts.githubFetch) : null);

  app.use(
    "*",
    secureHeaders({
      contentSecurityPolicy: {
        defaultSrc: ["'none'"],
        // Only the panel's own bundle (/assets/glass.js): no inline scripts, no eval, nothing from other sites.
        scriptSrc: ["'self'"],
        // 'self' adds only the panel's own /assets/glass.css (inline styles were already allowed).
        styleSrc: ["'self'", "'unsafe-inline'"],
        // Liquid Glass paints inline SVG icons into its canvas as data: images.
        imgSrc: ["'self'", "data:"],
        // In-page navigation fetches the panel's own pages; every other origin stays blocked.
        connectSrc: ["'self'"],
        formAction: ["'self'", "https://github.com"],
        frameAncestors: ["'none'"],
        baseUri: ["'none'"],
      },
      // Not "no-referrer": with it, browsers send `Origin: null` on form posts and the
      // same-origin check in requireUser would refuse the panel's own forms.
      referrerPolicy: "same-origin",
    }),
  );

  clientRoutes(app);

  app.get("/healthz", async (c) => {
    await store.sql`select 1`;
    return c.text("ok");
  });

  app.route("/api", apiRoutes(store, verify));
  app.route("/api", deploymentApi(store, ds, verify));
  app.route("/webhooks", webhookRoutes(deploys, cfg.webhookSecret));
  app.route("/", authRoutes(cfg, store, opts.fetchImpl));
  app.route("/", uiRoutes(cfg, store, ds, deploys));

  app.onError((err, c) => {
    console.error(err);
    return c.text("Something went wrong. Check the panel logs.", 500);
  });

  return { app, deploys };
}
