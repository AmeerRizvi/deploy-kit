// Demo mode: the real panel wired to a fake GitHub, with sample servers and apps, and
// runs that progress on their own (queued → in progress → success). Also serves a fake
// GitHub OIDC token endpoint on :8081 so actions/panel-env can be tried end-to-end.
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
await ds.addServer("contabo-1", "203.0.113.10", "amd64", "Contabo DE", "demo");
await ds.addServer("oracle-arm", "203.0.113.20", "arm64", "Oracle ARM", "demo");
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

// Runs move along by themselves; any run whose branch is "fail" fails.
setInterval(() => {
  const now = Date.now();
  for (const r of gh.runs) {
    const age = now - Date.parse(r.created_at);
    const failing = gh.dispatches.find((d, i) => i === r.id - 9000)?.ref === "fail";
    if (r.status === "queued" && age > 3000) gh.set(r.id, "in_progress");
    else if (r.status === "in_progress" && age > 12000) gh.set(r.id, "completed", failing ? "failure" : "success");
  }
}, 1000);

Bun.serve({ port, fetch: app.fetch });
Bun.serve({
  port: port + 1,
  async fetch(req) {
    const u = new URL(req.url);
    if (req.headers.get("authorization") !== "Bearer fake-request-token") return new Response("no", { status: 401 });
    return Response.json({ value: await oidc.token(oidc.job(process.env.FAKE_REPO ?? "joyboy-ae/wabridge"), { aud: u.searchParams.get("audience") ?? "" }) });
  },
});
console.log(`demo panel: http://localhost:${port}/auth/dev  (fake GitHub; branch "fail" makes a run fail)`);
for (const sig of ["SIGINT", "SIGTERM"] as const) {
  process.on(sig, async () => {
    deploys.stopPolling();
    await store.close();
    await db.drop();
    process.exit(0);
  });
}
