import { Hono } from "hono";
import { assetRoutes } from "./assets";
import { secureHeaders } from "hono/secure-headers";
import { authRoutes } from "./auth";
import type { Config } from "./config";
import { DeployStore } from "./deploy-store";
import { DeployService } from "./deploys";
import { GitHubApp } from "./github";
import type { Verifier } from "./oidc";
import { DeviceStore } from "./device-store";
import { appApi } from "./routes/app-api";
import { deploymentApi } from "./routes/deployment-api";
import { APP_SCHEME, devicesUi } from "./routes/devices-ui";
import { uiRoutes } from "./routes/ui";
import type { Store } from "./store";

export function createPanel(opts: { cfg: Config; store: Store; verify: Verifier; fetchImpl?: typeof fetch; githubFetch?: typeof fetch }) {
  const { cfg, store, verify } = opts;
  const app = new Hono();
  const ds = new DeployStore(store.sql);
  const devices = new DeviceStore(store.sql);
  const deploys = new DeployService(ds, cfg.githubApp ? new GitHubApp(cfg.githubApp, opts.githubFetch) : null);

  app.use(
    "*",
    secureHeaders({
      contentSecurityPolicy: {
        defaultSrc: ["'none'"],
        // Only the panel's own auto-refresh script (/assets/ops.js): no inline scripts, no eval.
        scriptSrc: ["'self'"],
        // One inline <style> per page.
        styleSrc: ["'unsafe-inline'"],
        imgSrc: ["'self'"],
        connectSrc: ["'none'"],
        // The app scheme: approving a Mac posts a form that redirects back into the Mac app.
        formAction: ["'self'", "https://github.com", `${APP_SCHEME}:`],
        frameAncestors: ["'none'"],
        baseUri: ["'none'"],
      },
      // Not "no-referrer": with it, browsers send `Origin: null` on form posts and the
      // same-origin check in requireUser would refuse the panel's own forms.
      referrerPolicy: "same-origin",
    }),
  );

  assetRoutes(app);

  app.get("/healthz", async (c) => {
    await store.sql`select 1`;
    return c.text("ok");
  });

  app.route("/api", deploymentApi(store, ds, verify));
  app.route("/api/v1", appApi(cfg, store, ds, devices));
  app.route("/", authRoutes(cfg, store, opts.fetchImpl));
  app.route("/", devicesUi(cfg, devices));
  app.route("/", uiRoutes(cfg, store, ds, deploys));

  app.onError((err, c) => {
    console.error(err);
    return c.text("Something went wrong. Check the panel logs.", 500);
  });

  return { app, deploys };
}
