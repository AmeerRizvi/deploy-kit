// Demo mode: the real panel wired to a fake GitHub, with sample servers and apps, and
// runs that progress on their own (queued → in progress → success).
//   bun test/harness.ts        → http://localhost:8090 (dev login)
// Uses a throwaway database that is dropped on exit. Never use in production.
import { randomBytes } from "node:crypto";
import { createPanel } from "../src/app";
import { DeployStore } from "../src/deploy-store";
import { Store } from "../src/store";
import { fakeGithubApi } from "./fake-github";
import { fakeGithub, freshDb, testConfig } from "./helpers";

const port = Number(process.env.DEMO_PORT ?? 8090);
const db = await freshDb();
const store = await Store.open(db.url, randomBytes(32));
const gh = fakeGithubApi({ owners: ["joyboy-ae", "digidoy-fr", "AmeerRizvi"] });
const cfg = { ...testConfig(), publicUrl: `http://localhost:${port}`, githubApp: { appId: gh.appId, privateKeyPem: gh.privateKeyPem, apiUrl: "https://api.github.test" } };
const oidc = await fakeGithub(cfg.publicUrl);
const { app, deploys } = createPanel({ cfg, store, verify: oidc.verify, githubFetch: gh.fetchImpl });
deploys.startPolling(2000);

// Sample data
const ds = new DeployStore(store.sql);
await ds.addServer("contabo-1", "203.0.113.10", "amd64", "Contabo DE", "demo", {
  kind: "ssh", notebook: "Docker + Caddy. Backups at 03:00 to R2.",
  billing: { cycle: "monthly", account: "Contabo · demo", amount: 12.5, currency: "EUR", expiresOn: new Date(Date.now() + 4 * 86400_000).toISOString().slice(0, 10) },
});
await ds.addServer("oracle-arm", "203.0.113.20", "arm64", "Oracle ARM", "demo", {
  kind: "ssh", notebook: "", billing: { cycle: "fixed", account: "Oracle free tier", amount: 0, currency: "USD", expiresOn: "2027-09-01" },
});
await ds.addServer("azure-pg", "demo-pg.postgres.database.azure.com", "amd64", "Azure Database for PostgreSQL", "demo", {
  kind: "postgres", notebook: "", billing: { cycle: "yearly", account: "Azure sponsorship", amount: 180, currency: "USD", expiresOn: "2026-03-01" },
});
const servers = await ds.listServers();
const sid = (n: string) => servers.find((s) => s.name === n)!.id;
for (const [name, repo, kind, workflow, server] of [
  ["wabridge-api", "joyboy-ae/wabridge", "container", "deploy-backend.yml", "contabo-1"],
  ["wabridge-web", "joyboy-ae/wabridge", "static", "deploy-frontend.yml", "contabo-1"],
  ["playpool-backend", "joyboy-ae/playdesk", "container", "playpool-backend.yml", "oracle-arm"],
  ["digiplus-backend", "digidoy-fr/digiplus-store", "container", "deploy-backend.yml", "contabo-1"],
] as const) {
  const a = await store.createApp(name, repo, "demo");
  await store.upsertEnv(a, "prod", [`repo:${repo}:environment:production`], "demo");
  await ds.saveSettings(a, { kind, workflow, deployRef: "", serverId: sid(server) }, "demo");
}

// Hand-written projects: one describes an Ops app, the rest are things Ops doesn't deploy.
await ds.addEntry(sid("contabo-1"), { name: "WaBridge API", environment: "Production", location: "https://api.wabridge.test", notes: "Container on :8080 behind Caddy.", repo: "joyboy-ae/wabridge", app: "wabridge-api" }, "demo");
await ds.addEntry(sid("contabo-1"), { name: "Legacy CMS", environment: "Deprecated", location: "/opt/legacy-cms", notes: "PHP 7, retire in Q1.", repo: "", app: "" }, "demo");
await ds.addEntry(sid("oracle-arm"), { name: "Status page", environment: "Production", location: "https://status.joyboy.test", notes: "", repo: "", app: "" }, "demo");
const pg = (await ds.listServers()).find((s) => s.name === "azure-pg")!.id;
for (const name of ["playpool", "digiplus", "wabridge"]) {
  await ds.addEntry(pg, { name: `${name} database`, environment: "Production", location: `postgres://…/${name}`, notes: "", repo: "", app: "" }, "demo");
}

// Runs move along by themselves; any run whose branch is "fail" fails.
setInterval(() => {
  const now = Date.now();
  for (const r of gh.runs) {
    const age = now - Date.parse(r.created_at);
    const failing = gh.dispatches.find((_, i) => i === r.id - 9000)?.ref === "fail";
    if (r.status === "queued" && age > 3000) gh.set(r.id, "in_progress");
    else if (r.status === "in_progress" && age > 12000) gh.set(r.id, "completed", failing ? "failure" : "success");
  }
}, 1000);

Bun.serve({ port, fetch: app.fetch });
console.log(`demo panel: http://localhost:${port}/auth/dev  (fake GitHub; branch "fail" makes a run fail)`);
for (const sig of ["SIGINT", "SIGTERM"] as const) {
  process.on(sig, async () => {
    deploys.stopPolling();
    await store.close();
    await db.drop();
    process.exit(0);
  });
}
