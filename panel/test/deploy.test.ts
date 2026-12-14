import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { createHmac } from "node:crypto";
import { fakeGithubApi } from "./fake-github";
import { setup } from "./helpers";

const WEBHOOK_SECRET = "whsec-test-0123456789";
let t: Awaited<ReturnType<typeof setup>>;
let gh: ReturnType<typeof fakeGithubApi>;
let cookie = "";

const req = (path: string, init: RequestInit = {}) =>
  t.app.request(`http://localhost:8080${path}`, { ...init, headers: { cookie, ...(init.headers as any) } });
const form = (path: string, fields: Record<string, string> = {}) =>
  req(path, { method: "POST", body: new URLSearchParams(fields), headers: { "content-type": "application/x-www-form-urlencoded" } });
const flash = (r: Response) => decodeURIComponent(r.headers.get("location") ?? "");
const lastDeploy = async () => (await t.store.sql`select * from deploys order by id desc limit 1`)[0];

beforeAll(async () => {
  gh = fakeGithubApi({ owners: ["joyboy-ae", "AmeerRizvi"] });
  t = await setup({
    githubApp: { appId: gh.appId, privateKeyPem: gh.privateKeyPem, apiUrl: "https://api.github.test" },
    githubFetch: gh.fetchImpl,
    webhookSecret: WEBHOOK_SECRET,
  });
  const r = await t.app.request("http://localhost:8080/auth/dev");
  cookie = (r.headers.get("set-cookie") ?? "").split(";")[0]!;
});
afterAll(async () => {
  t.deploys.stopPolling();
  await t.teardown();
});

describe("servers and app setup", () => {
  test("add a server, then an app on it", async () => {
    expect(flash(await form("/servers", { name: "contabo-1", host: "203.0.113.10", arch: "amd64", note: "test" }))).toContain("ok=Added");
    expect(flash(await form("/servers", { name: "bad", host: "x", arch: "sparc" }))).toContain("err=Chip");
    const [server] = await t.store.sql`select id from servers where name = 'contabo-1'`;
    await form("/apps", { name: "wabridge-api", repo: "joyboy-ae/wabridge", kind: "container", workflow: "deploy-backend.yml", serverId: server.id });
    const home = await (await req("/")).text();
    expect(home).toContain("contabo-1");
    expect(home).toContain("amd64");
    expect(home).toContain("no recorded deploys");
    expect(home).toContain(`action="/apps/wabridge-api/deploy?from=home"`);
    expect(await (await req("/servers")).text()).toContain("wabridge-api");
  });

  test("bad workflow names are refused", async () => {
    expect(flash(await form("/apps/wabridge-api/settings", { kind: "container", workflow: "../evil", deployRef: "", serverId: "" }))).toContain("err=Workflow");
  });
});

describe("deploying", () => {
  test("Deploy dispatches the workflow on the default branch and records the run", async () => {
    const r = await form("/apps/wabridge-api/deploy", { ref: "" });
    expect(flash(r)).toContain("ok=Deploy #");
    expect(gh.dispatches.at(-1)).toEqual({ repo: "joyboy-ae/wabridge", workflow: "deploy-backend.yml", ref: "main", inputs: {} });
    const d = await lastDeploy();
    expect(d.status).toBe("queued");
    expect(Number(d.run_id)).toBe(gh.runs.at(-1)!.id);
  });

  test("status follows the run, and the page refreshes itself while it runs", async () => {
    const run = gh.runs.at(-1)!;
    gh.set(run.id, "in_progress");
    await t.deploys.sync();
    expect((await lastDeploy()).status).toBe("in_progress");
    const page = await (await req("/apps/wabridge-api")).text();
    expect(page).toContain(`http-equiv="refresh"`); // in <noscript>; /assets/ops.js reads ops-refresh
    expect(page).toContain(`name="ops-refresh"`);
    expect(page).toContain(`<script src="/assets/ops.js" defer=""></script>`);
    expect(page).toContain("in progress…");
    expect(page).toContain(run.html_url); // Logs link

    gh.set(run.id, "completed", "success");
    await t.deploys.sync();
    const d = await lastDeploy();
    expect([d.status, d.conclusion, d.head_sha]).toEqual(["completed", "success", run.head_sha]);
    const home = await (await req("/")).text();
    expect(home).not.toContain(`http-equiv="refresh"`);
    expect(home).toContain(run.head_sha.slice(0, 7)); // Live column
  });

  test("Redeploy sends the exact image tag of an earlier successful deploy", async () => {
    const ok = await lastDeploy();
    const r = await form(`/apps/wabridge-api/redeploy/${ok.id}`);
    expect(flash(r)).toContain(`sending ${ok.head_sha.slice(0, 7)} again`);
    expect(gh.dispatches.at(-1)!.inputs).toEqual({ tag: ok.head_sha });
    expect((await lastDeploy()).action).toBe("redeploy");
    gh.set(gh.runs.at(-1)!.id, "completed", "failure");
    await t.deploys.sync();
  });

  test("redeploying a redeploy ships the original image, and Live shows it", async () => {
    const [first] = await t.store.sql`select * from deploys where action = 'deploy' and conclusion = 'success' order by id limit 1`;
    const [redo] = await t.store.sql`select * from deploys where action = 'redeploy' order by id desc limit 1`;
    // Make the redeploy a success whose run ran on a different branch tip, like real GitHub.
    await t.store.sql`update deploys set conclusion = 'success', head_sha = ${"f".repeat(40)} where id = ${redo.id}`;
    expect(await (await req("/")).text()).toContain(first.head_sha.slice(0, 7));
    await form(`/apps/wabridge-api/redeploy/${redo.id}`);
    expect(gh.dispatches.at(-1)!.inputs).toEqual({ tag: first.head_sha });
    gh.set(gh.runs.at(-1)!.id, "completed", "failure");
    await t.deploys.sync();
  });

  test("a failed deploy can't be redeployed", async () => {
    const failed = await lastDeploy();
    expect(failed.conclusion).toBe("failure");
    expect(flash(await form(`/apps/wabridge-api/redeploy/${failed.id}`))).toContain("err=Pick a successful deploy");
  });

  test("older GitHub API (204, no run id): runs are matched by time, two quick deploys get different runs", async () => {
    gh.state.mode = "204";
    await form("/apps/wabridge-api/deploy", { ref: "release" });
    await form("/apps/wabridge-api/deploy", { ref: "release" });
    await t.deploys.sync();
    const two = await t.store.sql`select run_id from deploys order by id desc limit 2`;
    const ids = two.map((r: any) => Number(r.run_id));
    expect(ids.every((x: number) => x > 0)).toBe(true);
    expect(new Set(ids).size).toBe(2);
    expect(gh.dispatches.at(-1)!.ref).toBe("release");
    for (const id of ids) gh.set(id, "completed", "cancelled");
    await t.deploys.sync();
    gh.state.mode = "details";
  });

  test("a dispatch that never produces a run is marked lost after 5 minutes", async () => {
    gh.state.mode = "204";
    const before = gh.runs.length;
    await form("/apps/wabridge-api/deploy");
    gh.runs.splice(before); // GitHub "forgot" the run
    await t.store.sql`update deploys set created_at = now() - interval '6 minutes' where id = (select max(id) from deploys)`;
    await t.deploys.sync();
    expect((await lastDeploy()).status).toBe("lost");
    gh.state.mode = "details";
  });

  test("GitHub errors show up with a hint, not a crash", async () => {
    gh.state.mode = "404";
    await form("/apps/wabridge-api/deploy");
    const d = await lastDeploy();
    expect(d.status).toBe("dispatch_failed");
    expect(d.error).toContain("workflow_dispatch");
    expect(await (await req("/apps/wabridge-api")).text()).toContain("dispatch failed");
    gh.state.mode = "details";
  });

  test("installation tokens are cached, not fetched per call", () => {
    expect(gh.state.tokenCalls).toBe(1);
  });
});

describe("static sites", () => {
  test("Roll back sends rollback=true; Redeploy is container-only", async () => {
    await form("/apps", { name: "wabridge-web", repo: "joyboy-ae/wabridge", kind: "static", workflow: "deploy-frontend.yml", serverId: "" });
    expect(await (await req("/apps/wabridge-web")).text()).toContain("Roll back one release");
    await form("/apps/wabridge-web/rollback");
    expect(gh.dispatches.at(-1)).toMatchObject({ workflow: "deploy-frontend.yml", inputs: { rollback: "true" } });
  });

  test("container rollback route refuses static-only action", async () => {
    expect(flash(await form("/apps/wabridge-api/rollback"))).toContain("err=Use a version's Redeploy");
  });
});

describe("guard rails", () => {
  test("repo owner without the App installed gets a clear message", async () => {
    await form("/apps", { name: "other", repo: "someone-else/thing", kind: "container", workflow: "deploy.yml", serverId: "" });
    expect(flash(await form("/apps/other/deploy"))).toContain("not installed on someone-else");
  });

  test("an app without a workflow can't deploy", async () => {
    await form("/apps", { name: "no-wf", repo: "AmeerRizvi/x", kind: "container", workflow: "", serverId: "" });
    expect(flash(await form("/apps/no-wf/deploy"))).toContain("err=Set this app's workflow");
  });
});

describe("webhooks", () => {
  const send = (body: string, sig: string, event = "workflow_run") =>
    t.app.request("http://localhost:8080/webhooks/github", {
      method: "POST", body, headers: { "x-hub-signature-256": sig, "x-github-event": event },
    });
  const sign = (b: string) => "sha256=" + createHmac("sha256", WEBHOOK_SECRET).update(b).digest("hex");

  test("a signed workflow_run event updates the deploy", async () => {
    await form("/apps/wabridge-api/deploy");
    const d = await lastDeploy();
    const run = { ...gh.runs.find((r) => r.id === Number(d.run_id))!, status: "completed", conclusion: "success" };
    const body = JSON.stringify({ action: "completed", workflow_run: run });
    expect((await send(body, sign(body))).status).toBe(200);
    expect((await lastDeploy()).conclusion).toBe("success");
  });

  test("bad signatures are rejected and change nothing", async () => {
    const d = await lastDeploy();
    const body = JSON.stringify({ workflow_run: { id: Number(d.run_id), status: "completed", conclusion: "failure" } });
    expect((await send(body, "sha256=" + "0".repeat(64))).status).toBe(401);
    expect((await send(body, "")).status).toBe(401);
    expect((await lastDeploy()).conclusion).toBe("success");
  });
});

describe("without a GitHub App", () => {
  test("deploy buttons are off and explain why", async () => {
    const plain = await setup();
    const r = await plain.app.request("http://localhost:8080/auth/dev");
    const ck = (r.headers.get("set-cookie") ?? "").split(";")[0]!;
    const h = { cookie: ck, "content-type": "application/x-www-form-urlencoded" };
    await plain.app.request("http://localhost:8080/apps", { method: "POST", headers: h, body: new URLSearchParams({ name: "a", repo: "o/r", workflow: "d.yml" }) });
    expect(await (await plain.app.request("http://localhost:8080/apps/a", { headers: { cookie: ck } })).text()).toContain("Deploy buttons are off");
    const d = await plain.app.request("http://localhost:8080/apps/a/deploy", { method: "POST", headers: h, body: "" });
    expect(decodeURIComponent(d.headers.get("location") ?? "")).toContain("need the GitHub App");
    expect((await plain.app.request("http://localhost:8080/webhooks/github", { method: "POST", body: "{}" })).status).toBe(404);
    await plain.teardown();
  });
});
