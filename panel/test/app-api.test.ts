import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { challengeFor } from "../src/device-store";
import { defaultProfile } from "../src/deployment-config";
import { DeployStore } from "../src/deploy-store";
import { setup } from "./helpers";

let t: Awaited<ReturnType<typeof setup>>;
let cookie = "", token = "";
const BASE = "http://localhost:8080";
const verifier = "v".repeat(43), state = "s".repeat(43);
const KEY = "-----BEGIN OPENSSH PRIVATE KEY-----\nabc\n-----END OPENSSH PRIVATE KEY-----\n";
const HOSTKEY = "203.0.113.9 ssh-ed25519 AAAATEST";

const api = async (method: string, path: string, body?: unknown, auth = token) => {
  const r = await t.app.request(`${BASE}/api/v1${path}`, {
    method, body: body === undefined ? undefined : JSON.stringify(body),
    headers: { "content-type": "application/json", ...(auth ? { authorization: `Bearer ${auth}` } : {}) },
  });
  return { status: r.status, json: (await r.json()) as any };
};
const approve = async (name = "Studio") => {
  const r = await t.app.request(`${BASE}/devices/connect`, {
    method: "POST", headers: { cookie, "content-type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({ name, challenge: challengeFor(verifier), state }),
  });
  return new URL(r.headers.get("location")!);
};
const signIn = async () => (await api("POST", "/devices/token", { code: (await approve()).searchParams.get("code"), verifier }, "")).json.token as string;
const add = async (name: string, host = "203.0.113.9") => (await api("POST", "/servers", { name, host, arch: "amd64", note: "" })).json.server;

beforeAll(async () => {
  t = await setup();
  cookie = ((await t.app.request(`${BASE}/auth/dev`)).headers.get("set-cookie") ?? "").split(";")[0]!;
});
afterAll(() => t.teardown());

describe("Mac sign-in", () => {
  test("a logged-out browser comes back to the approval page after login", async () => {
    const path = `/devices/connect?name=Studio&challenge=${challengeFor(verifier)}&state=${state}`;
    const r = await t.app.request(BASE + path);
    expect(r.headers.get("location")).toBe("/login");
    const next = r.headers.get("set-cookie")!.split(";")[0]!;
    expect((await t.app.request(`${BASE}/auth/dev`, { headers: { cookie: next } })).headers.get("location")).toBe(path);
  });
  test("a planted return address is ignored", async () => {
    const r = await t.app.request(`${BASE}/auth/dev`, { headers: { cookie: `panel_next=${encodeURIComponent("https://evil.test/")}` } });
    expect(r.headers.get("location")).toBe("/");
  });
  test("approval needs a login and a same-origin form", async () => {
    const post = (headers: Record<string, string>) => t.app.request(`${BASE}/devices/connect`, { method: "POST", headers });
    expect((await post({})).headers.get("location")).toBe("/login");
    expect((await post({ cookie, origin: "https://evil.test" })).status).toBe(403);
  });
  test("the code goes only to the app, works once, and needs the right verifier", async () => {
    const url = await approve();
    expect(url.protocol).toBe("joyboy-ops:");
    expect(url.searchParams.get("state")).toBe(state);
    const code = url.searchParams.get("code");
    expect((await api("POST", "/devices/token", { code, verifier: "wrong" }, "")).status).toBe(400);
    expect((await api("POST", "/devices/token", { code, verifier }, "")).status).toBe(400); // burned by the failed try
    token = await signIn();
    expect(token).toStartWith("opsd_");
    expect((await api("GET", "/me")).json).toEqual({ login: "ameer", device: "Studio" });
  });
  test("expired codes, bad tokens and idle Macs are refused", async () => {
    const code = (await approve()).searchParams.get("code");
    await t.store.sql`update device_codes set expires_at = now() - interval '1 second'`;
    expect((await api("POST", "/devices/token", { code, verifier }, "")).status).toBe(400);
    expect((await api("GET", "/servers", undefined, "")).status).toBe(401);
    expect((await api("GET", "/servers", undefined, "opsd_nope")).status).toBe(401);
    const idle = await signIn();
    await t.store.sql`update devices set last_used_at = now() - interval '31 days' where id = (select id from devices order by created_at desc limit 1)`;
    expect((await api("GET", "/servers", undefined, idle)).status).toBe(401);
  });
  test("signing out, and leaving the allow-list, both cut the Mac off", async () => {
    const other = await signIn();
    expect((await api("DELETE", "/me", undefined, other)).status).toBe(200);
    expect((await api("GET", "/me", undefined, other)).status).toBe(401);
    t.cfg.allowedLogins.splice(0, 1, "someone-else");
    expect((await api("GET", "/servers")).status).toBe(401);
    t.cfg.allowedLogins.splice(0, 1, "ameer");
    expect((await api("GET", "/servers")).status).toBe(200);
  });
});

describe("servers", () => {
  test("add, edit and remove", async () => {
    const s = await add("box-1");
    expect(s).toMatchObject({ name: "box-1", admin: null, deployAccess: false, hostKeyPinned: false, projects: [] });
    const r = await api("PUT", `/servers/${s.id}`, { name: "box-one", host: "203.0.113.10", arch: "arm64", note: "hi" });
    expect(r.json.server).toMatchObject({ name: "box-one", host: "203.0.113.10", arch: "arm64", note: "hi" });
    expect((await api("DELETE", `/servers/${s.id}`)).status).toBe(200);
    expect((await api("POST", `/servers/${s.id}/connect`)).status).toBe(404);
  });
  test("bad input is explained", async () => {
    await add("taken");
    expect((await api("POST", "/servers", { name: "taken", host: "203.0.113.1", arch: "amd64" })).json.error).toContain("already exists");
    expect((await api("POST", "/servers", { name: "x", host: "-oProxyCommand=x", arch: "amd64" })).status).toBe(400);
  });
  test("a server that still runs apps can't be removed", async () => {
    const s = await add("busy");
    const app = await t.store.createApp("busy-api", "a/b", "ameer");
    await new DeployStore(t.store.sql).saveSettings(app, { kind: "container", workflow: "d.yml", deployRef: "", serverId: s.id }, "ameer");
    expect((await api("DELETE", `/servers/${s.id}`)).json.error).toContain("busy-api");
    expect((await api("GET", "/servers")).json.servers.find((x: any) => x.id === s.id).projects[0].app).toBe("busy-api");
  });
});

describe("admin login", () => {
  test("never listed, only handed out on connect, encrypted and audited", async () => {
    const s = await add("secret-box");
    const login = { user: "root", port: 22, auth: "password", password: "hunter2-not-real" };
    expect((await api("PUT", `/servers/${s.id}/admin`, login)).json.server.admin).toEqual({ user: "root", port: 22, auth: "password" });
    expect(JSON.stringify((await api("GET", "/servers")).json)).not.toContain("hunter2");
    expect(JSON.stringify(await t.store.sql`select * from server_admin`)).not.toContain("hunter2");
    expect((await api("POST", `/servers/${s.id}/connect`)).json).toMatchObject({ host: "203.0.113.9", user: "root", password: "hunter2-not-real", knownHosts: "" });
    const audit = JSON.stringify(await t.store.recentAudit());
    expect(audit).toContain("secret-box from Studio");
    expect(audit).not.toContain("hunter2");
  });
  test("blank keeps the saved secret, switching type needs a new one", async () => {
    const s = await add("keep");
    const put = (b: object) => api("PUT", `/servers/${s.id}/admin`, b);
    expect((await api("POST", `/servers/${s.id}/connect`)).status).toBe(409);
    await put({ user: "root", port: 22, auth: "password", password: "pw" });
    await put({ user: "ubuntu", port: 2222, auth: "password" });
    expect((await api("POST", `/servers/${s.id}/connect`)).json).toMatchObject({ user: "ubuntu", port: 2222, password: "pw" });
    expect((await put({ user: "root", port: 22, auth: "key" })).status).toBe(400);
    expect((await put({ user: "root", port: 22, auth: "key", privateKey: KEY.replace(/\n/g, "\r\n") })).status).toBe(200);
    expect((await api("POST", `/servers/${s.id}/connect`)).json).toMatchObject({ auth: "key", privateKey: KEY, password: "" });
    expect((await put({ user: "-oX", port: 22, auth: "password", password: "x" })).status).toBe(400);
  });
  test("host keys: first one wins, changing host or forgetting clears it", async () => {
    const s = await add("pinned");
    await api("PUT", `/servers/${s.id}/admin`, { user: "root", port: 22, auth: "password", password: "x" });
    const pin = (knownHosts: string, host = "203.0.113.9") => api("PUT", `/servers/${s.id}/host-keys`, { host, knownHosts });
    const seen = async () => (await api("POST", `/servers/${s.id}/connect`)).json.knownHosts;
    expect((await pin("garbage")).status).toBe(400);
    await pin(HOSTKEY, "198.51.100.1");
    expect(await seen()).toBe("");
    await pin(HOSTKEY);
    await pin("203.0.113.9 ssh-ed25519 AAAAOTHER");
    expect(await seen()).toBe(`${HOSTKEY}\n`);
    await api("PUT", `/servers/${s.id}`, { name: "pinned", host: "203.0.113.77", arch: "amd64", note: "" });
    expect(await seen()).toBe("");
  });
  test("a deploy never receives the admin login", async () => {
    const s = await add("ci-box");
    await api("PUT", `/servers/${s.id}/admin`, { user: "root", port: 22, auth: "password", password: "admin-only-pw" });
    const key = (await import("node:crypto")).generateKeyPairSync("rsa", { modulusLength: 2048 }).privateKey.export({ type: "pkcs8", format: "pem" }) as string;
    await t.store.setServerAccess(s.id, { user: "deploy", port: 22, privateKey: key, knownHosts: HOSTKEY }, "ameer");
    const sub = "repo:a/c:environment:production";
    const app = await t.store.createApp("ci-app", "a/c", "ameer");
    await new DeployStore(t.store.sql).saveSettings(app, { kind: "container", workflow: "d.yml", deployRef: "", serverId: s.id }, "ameer");
    for (const env of ["prod", "deploy"]) await t.store.upsertEnv(app, env, [sub], "ameer");
    await t.store.setSecrets(app, "deploy", { PROFILE: JSON.stringify(defaultProfile("container")) }, "ameer");
    const oidc = await t.gh.token({ ...t.gh.job("a/c"), workflow_ref: "a/c/.github/workflows/d.yml@refs/heads/main" });
    const { configHash } = (await api("POST", "/deployment", { app: "ci-app", phase: "build" }, oidc)).json;
    const r = await api("POST", "/deployment", { app: "ci-app", phase: "deploy", configHash }, oidc);
    expect(r.json.server.user).toBe("deploy");
    expect(JSON.stringify(r.json)).not.toContain("admin-only-pw");
    expect((await api("GET", "/servers", undefined, oidc)).status).toBe(401);
    // No pin of its own yet: the deploy key's pinned host key is used.
    expect((await api("POST", `/servers/${s.id}/connect`)).json.knownHosts.trim()).toBe(HOSTKEY);
  });
});

describe("server details", () => {
  const BILL = { cycle: "monthly", account: "Contabo · ops@", amount: 12.5, currency: "eur", expiresOn: "2027-01-31" };
  test("type, notebook and billing round-trip, and a plain edit keeps them", async () => {
    const s = (await api("POST", "/servers", { name: "billed", host: "203.0.113.30", arch: "amd64", note: "", notebook: "line 1\r\nline 2", billing: BILL })).json.server;
    expect(s).toMatchObject({ kind: "ssh", notebook: "line 1\nline 2", billing: { ...BILL, currency: "EUR" } });
    const r = await api("PUT", `/servers/${s.id}`, { name: "billed", host: "203.0.113.30", arch: "arm64", note: "renamed" });
    expect(r.json.server).toMatchObject({ arch: "arm64", notebook: "line 1\nline 2", billing: { amount: 12.5, expiresOn: "2027-01-31" } });
    expect((await api("PUT", `/servers/${s.id}`, { name: "billed", host: "203.0.113.30", arch: "amd64", billing: null })).json.server.billing).toBeNull();
  });
  test("bad billing is explained", async () => {
    const s = await add("bad-bill");
    const put = (billing: object) => api("PUT", `/servers/${s.id}`, { name: "bad-bill", host: "203.0.113.9", arch: "amd64", billing });
    expect((await put({ ...BILL, cycle: "weekly" })).status).toBe(400);
    expect((await put({ ...BILL, expiresOn: "2027-02-30" })).json.error).toContain("real date");
    expect((await put({ ...BILL, currency: "" })).json.error).toContain("currency");
    expect((await put({ ...BILL, amount: -1 })).status).toBe(400);
    expect((await put({ ...BILL, amount: "12" })).status).toBe(400);
    expect((await put({ ...BILL, account: "two\nlines" })).status).toBe(400);
    expect((await put({ cycle: "fixed", account: "", amount: null, currency: "", expiresOn: "" })).json.server.billing)
      .toEqual({ cycle: "fixed", account: "", amount: null, currency: "", expiresOn: null });
  });
  test("PostgreSQL servers: password login, user@server allowed, no apps or deploy access", async () => {
    const pg = (await api("POST", "/servers", { name: "pg-1", host: "pg-1.postgres.database.azure.com", arch: "amd64", kind: "postgres" })).json.server;
    expect(pg.kind).toBe("postgres");
    expect((await api("PUT", `/servers/${pg.id}/admin`, { user: "admin", port: 5432, auth: "key", privateKey: KEY })).status).toBe(400);
    expect((await api("PUT", `/servers/${pg.id}/admin`, { user: "admin@pg-1", port: 5432, auth: "password", password: "pw" })).status).toBe(200);
    expect((await api("POST", `/servers/${pg.id}/connect`)).json).toMatchObject({ kind: "postgres", user: "admin@pg-1", port: 5432 });
    const ds = new DeployStore(t.store.sql);
    const app = await t.store.createApp("pg-app", "a/pg", "ameer");
    await expect(ds.saveSettings(app, { kind: "container", workflow: "d.yml", deployRef: "", serverId: pg.id }, "ameer")).rejects.toThrow("SSH servers");
    const key = (await import("node:crypto")).generateKeyPairSync("rsa", { modulusLength: 2048 }).privateKey.export({ type: "pkcs8", format: "pem" }) as string;
    await expect(t.store.setServerAccess(pg.id, { user: "deploy", port: 22, privateKey: key, knownHosts: HOSTKEY }, "ameer")).rejects.toThrow("deploy access");
    // An SSH user can't contain @, and a server running apps can't become PostgreSQL.
    const ssh = await add("ssh-host");
    expect((await api("PUT", `/servers/${ssh.id}/admin`, { user: "a@b", port: 22, auth: "password", password: "pw" })).status).toBe(400);
    await ds.saveSettings(app, { kind: "container", workflow: "d.yml", deployRef: "", serverId: ssh.id }, "ameer");
    expect((await api("PUT", `/servers/${ssh.id}`, { name: "ssh-host", host: "203.0.113.9", arch: "amd64", kind: "postgres" })).json.error).toContain("pg-app");
  });
});

describe("hosted projects", () => {
  test("hand-written entries: add, edit, remove, all audited", async () => {
    const s = await add("docs-box");
    const e = { name: "Legacy CMS", environment: "Production", location: "https://cms.example.test", notes: "PHP 7", repo: "" };
    let srv = (await api("POST", `/servers/${s.id}/entries`, e)).json.server;
    expect(srv.projects).toEqual([{ entryId: expect.any(String), app: null, ...e, deploy: null }]);
    const id = srv.projects[0].entryId;
    srv = (await api("PUT", `/servers/${s.id}/entries/${id}`, { ...e, environment: "Staging", repo: "acme/cms" })).json.server;
    expect(srv.projects[0]).toMatchObject({ environment: "Staging", repo: "acme/cms" });
    expect((await api("POST", `/servers/${s.id}/entries`, { ...e, repo: "not a repo" })).status).toBe(400);
    expect((await api("POST", `/servers/${s.id}/entries`, { ...e, name: "" })).status).toBe(400);
    srv = (await api("DELETE", `/servers/${s.id}/entries/${id}`)).json.server;
    expect(srv.projects).toEqual([]);
    const audit = JSON.stringify(await t.store.recentAudit());
    for (const a of ["server.entry.add", "server.entry.update", "server.entry.remove"]) expect(audit).toContain(a);
  });
  test("an entry can't be edited through another server", async () => {
    const a = await add("owner-box"), b = await add("other-box");
    const id = (await api("POST", `/servers/${a.id}/entries`, { name: "Mine" })).json.server.projects[0].entryId;
    expect((await api("PUT", `/servers/${b.id}/entries/${id}`, { name: "Stolen" })).status).toBe(400);
    await api("DELETE", `/servers/${b.id}/entries/${id}`);
    expect((await api("GET", "/servers")).json.servers.find((x: any) => x.id === a.id).projects[0].name).toBe("Mine");
  });
  test("Ops apps show by themselves, and a linked entry describes the app instead of duplicating it", async () => {
    const s = await add("app-box");
    const ds = new DeployStore(t.store.sql);
    for (const name of ["shop-api", "shop-web"]) {
      const app = await t.store.createApp(name, "acme/shop", "ameer");
      await ds.saveSettings(app, { kind: "container", workflow: "d.yml", deployRef: "", serverId: s.id }, "ameer");
    }
    let projects = (await api("GET", "/servers")).json.servers.find((x: any) => x.id === s.id).projects;
    expect(projects.map((p: any) => [p.name, p.app, p.entryId])).toEqual([["shop-api", "shop-api", null], ["shop-web", "shop-web", null]]);
    expect(projects[0].deploy).toMatchObject({ kind: "container", status: null });
    projects = (await api("POST", `/servers/${s.id}/entries`, { name: "Shop API", environment: "Production", location: "https://api.shop.test", app: "shop-api" })).json.server.projects;
    expect(projects.map((p: any) => [p.name, p.app])).toEqual([["Shop API", "shop-api"], ["shop-web", "shop-web"]]);
    expect(projects[0]).toMatchObject({ location: "https://api.shop.test", repo: "acme/shop", deploy: { kind: "container" } });
    // One entry per app, and only for apps on this server.
    expect((await api("POST", `/servers/${s.id}/entries`, { name: "Again", app: "shop-api" })).json.error).toContain("already described");
    expect((await api("POST", `/servers/${(await add("elsewhere")).id}/entries`, { name: "X", app: "shop-web" })).json.error).toContain("doesn't deploy");
    expect((await api("POST", `/servers/${s.id}/entries`, { name: "X", app: "nope" })).status).toBe(400);
  });
  test("removing a server removes its entries", async () => {
    const s = await add("gone-box");
    await api("POST", `/servers/${s.id}/entries`, { name: "Temp" });
    await api("DELETE", `/servers/${s.id}`);
    expect((await t.store.sql`select count(*)::int as n from server_entries where server_id = ${s.id}`)[0].n).toBe(0);
  });
});
