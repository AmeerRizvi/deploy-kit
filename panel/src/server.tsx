import { createPanel } from "./app";
import { loadConfig, loadMasterKey } from "./config";
import { githubVerifier } from "./oidc";
import { Store } from "./store";

const cfg = loadConfig();
const store = await Store.open(cfg.databaseUrl, loadMasterKey());
const { app, deploys } = createPanel({ cfg, store, verify: githubVerifier(cfg.publicUrl) });
deploys.startPolling();

const server = Bun.serve({ port: cfg.port, fetch: app.fetch });
console.log(`deploy panel on :${server.port} (${cfg.publicUrl})${cfg.devLogin ? " — DEV LOGIN ON" : ""}${deploys.enabled ? "" : " — deploys off (no GitHub App)"}`);

for (const sig of ["SIGINT", "SIGTERM"] as const) {
  process.on(sig, async () => {
    deploys.stopPolling();
    server.stop();
    await store.close();
    process.exit(0);
  });
}
