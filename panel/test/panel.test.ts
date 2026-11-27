import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { setup } from "./helpers";

let t: Awaited<ReturnType<typeof setup>>;
let cookie = "";

const req = (path: string, init: RequestInit = {}) =>
  t.app.request(`http://localhost:8080${path}`, { ...init, headers: { cookie, ...(init.headers as any) } });

const form = (path: string, fields: Record<string, string>, extra: Record<string, string> = {}) =>
  req(path, { method: "POST", body: new URLSearchParams(fields), headers: { "content-type": "application/x-www-form-urlencoded", ...extra } });

async function fetchEnv(token: string, body: unknown) {
  return t.app.request("http://localhost:8080/api/v1/env", {
    method: "POST",
    headers: { authorization: `Bearer ${token}`, "content-type": "application/json" },
    body: JSON.stringify(body),
  });
}

beforeAll(async () => {
  t = await setup();
});
afterAll(async () => {
  await t.teardown();
});

describe("UI", () => {
  test("pages need a login", async () => {
    const r = await req("/");
    expect(r.status).toBe(302);
    expect(r.headers.get("location")).toBe("/login");
  });

  test("dev login sets a session", async () => {
    const r = await t.app.request("http://localhost:8080/auth/dev");
    expect(r.status).toBe(302);
    cookie = (r.headers.get("set-cookie") ?? "").split(";")[0]!;
    expect(cookie).toStartWith("panel_session=");
    expect((await req("/")).status).toBe(200);
  });

  test("a forged session cookie is ignored", async () => {
    const r = await t.app.request("http://localhost:8080/", { headers: { cookie: "panel_session=ameer|9999999999.fakesig" } });
    expect(r.status).toBe(302);
  });

  test("create app gives it a prod env bound to the repo's production environment", async () => {
    const r = await form("/apps", { name: "wabridge-api", repo: "joyboy-ae/wabridge" });
    expect(r.headers.get("location")).toStartWith("/apps/wabridge-api");
    const page = await (await req("/apps/wabridge-api")).text();
    expect(page).toContain("repo:joyboy-ae/wabridge:environment:production");
  });

  test("invalid input comes back as a message, not a crash", async () => {
    const r = await form("/apps", { name: "Bad Name", repo: "x" });
    expect(decodeURIComponent(r.headers.get("location") ?? "")).toContain("err=App name");
  });

  test("set one value and import a .env", async () => {
    await form("/apps/wabridge-api/envs/prod/secrets", { key: "DATABASE_URL", value: "postgres://u:p@db/app" });
    const r = await form("/apps/wabridge-api/envs/prod/import", { dotenv: "API_KEY=abc123\nexport DEBUG=false\n" });
    expect(decodeURIComponent(r.headers.get("location") ?? "")).toContain("Imported 2 values");
    const page = await (await req("/apps/wabridge-api?env=prod")).text();
    for (const k of ["DATABASE_URL", "API_KEY", "DEBUG"]) expect(page).toContain(k);
    expect(page).not.toContain("abc123"); // masked until revealed
  });

  test("values are encrypted at rest", async () => {
    const rows = await t.store.sql`select value_enc from secrets`;
    for (const r of rows as any[]) {
      expect(r.value_enc).toStartWith("v1.");
      expect(r.value_enc).not.toContain("abc123");
      expect(r.value_enc).not.toContain("postgres://");
    }
  });

  test("reveal shows one value and is audited", async () => {
    const r = await form("/apps/wabridge-api/envs/prod/secrets/API_KEY/reveal", {});
    expect(r.status).toBe(200);
    const page = await r.text();
    expect(page).toContain("abc123");
    expect(page).not.toContain("postgres://u:p@db/app"); // only the one asked for
    const audit = await (await req("/audit")).text();
    expect(audit).toContain("secret.reveal");
  });

  test("cross-origin form posts are refused; same-origin ones pass", async () => {
    const r = await form("/apps/wabridge-api/envs/prod/secrets", { key: "X", value: "y" }, { origin: "https://evil.example" });
    expect(r.status).toBe(403);
    const same = await form("/apps/wabridge-api/envs/prod/secrets/API_KEY/reveal", {}, { origin: "http://localhost:8080" });
    expect(same.status).toBe(200);
  });

  test("referrer policy lets the browser send our own Origin on form posts", async () => {
    // With no-referrer, browsers send `Origin: null` and our own forms got refused.
    expect((await req("/")).headers.get("referrer-policy")).toBe("same-origin");
  });

  test("updating a key bumps its version; delete removes it", async () => {
    await form("/apps/wabridge-api/envs/prod/secrets", { key: "DEBUG", value: "true" });
    const [row] = await t.store.sql`select version from secrets where key = 'DEBUG'`;
    expect(row.version).toBe(2);
    await form("/apps/wabridge-api/envs/prod/secrets/DEBUG/delete", {});
    expect((await t.store.sql`select 1 from secrets where key = 'DEBUG'`).length).toBe(0);
  });
});

describe("env API (what deploy-kit calls)", () => {
  test("the app's own production job gets its env", async () => {
    const r = await fetchEnv(await t.gh.token(t.gh.job("joyboy-ae/wabridge")), { app: "wabridge-api", env: "prod" });
    expect(r.status).toBe(200);
    expect(r.headers.get("cache-control")).toBe("no-store");
    expect(await r.text()).toBe("API_KEY=abc123\nDATABASE_URL=postgres://u:p@db/app\n");
  });

  test("json and shell formats", async () => {
    const tok = await t.gh.token(t.gh.job("joyboy-ae/wabridge"));
    expect(await (await fetchEnv(tok, { app: "wabridge-api", env: "prod", format: "json" })).json()).toEqual({
      API_KEY: "abc123",
      DATABASE_URL: "postgres://u:p@db/app",
    });
    expect(await (await fetchEnv(tok, { app: "wabridge-api", env: "prod", format: "shell" })).text()).toContain("export API_KEY='abc123'");
  });

  test("repo name match is case-insensitive, like GitHub", async () => {
    const r = await fetchEnv(await t.gh.token(t.gh.job("Joyboy-AE/Wabridge")), { app: "wabridge-api", env: "prod" });
    expect(r.status).toBe(200);
  });

  test("another repo is refused, with the same answer as an unknown app", async () => {
    const other = await fetchEnv(await t.gh.token(t.gh.job("joyboy-ae/evil")), { app: "wabridge-api", env: "prod" });
    const unknown = await fetchEnv(await t.gh.token(t.gh.job("joyboy-ae/evil")), { app: "nope", env: "prod" });
    expect(other.status).toBe(403);
    expect(unknown.status).toBe(403);
    expect(await other.json()).toEqual(await unknown.json());
  });

  test("same repo but a branch build (no production environment) is refused", async () => {
    const claims = { ...t.gh.job("joyboy-ae/wabridge"), sub: "repo:joyboy-ae/wabridge:ref:refs/heads/feature", environment: undefined };
    expect((await fetchEnv(await t.gh.token(claims), { app: "wabridge-api", env: "prod" })).status).toBe(403);
  });

  test("missing, garbage and wrong-audience tokens get 401", async () => {
    const noAuth = await t.app.request("http://localhost:8080/api/v1/env", { method: "POST", body: "{}" });
    expect(noAuth.status).toBe(401);
    expect((await fetchEnv("garbage", { app: "wabridge-api", env: "prod" })).status).toBe(401);
    const wrongAud = await t.gh.token(t.gh.job("joyboy-ae/wabridge"), { aud: "https://someone-else" });
    expect((await fetchEnv(wrongAud, { app: "wabridge-api", env: "prod" })).status).toBe(401);
  });

  test("multi-line values: raw refuses clearly, json works", async () => {
    await form("/apps/wabridge-api/envs/prod/secrets", { key: "PEM", value: "line1\r\nline2" });
    const tok = await t.gh.token(t.gh.job("joyboy-ae/wabridge"));
    const raw = await fetchEnv(tok, { app: "wabridge-api", env: "prod" });
    expect(raw.status).toBe(422);
    expect((await raw.json()).error).toContain("PEM");
    expect(((await (await fetchEnv(tok, { app: "wabridge-api", env: "prod", format: "json" })).json()) as any).PEM).toBe("line1\nline2");
    await form("/apps/wabridge-api/envs/prod/secrets/PEM/delete", {});
  });

  test("fetches and denials land in the audit log, values never do", async () => {
    const rows = (await t.store.sql`select action, actor, detail from audit`) as any[];
    expect(rows.some((r) => r.action === "env.fetch" && r.actor === "gha:repo:joyboy-ae/wabridge:environment:production")).toBe(true);
    expect(rows.some((r) => r.action === "env.denied" && String(r.detail).includes("joyboy-ae/evil"))).toBe(true);
    for (const r of rows) {
      expect(String(r.detail)).not.toContain("abc123");
      expect(String(r.detail)).not.toContain("postgres://u:p");
    }
  });
});


test("immutable GitHub OIDC subjects preserve owner and repository identity", async () => {
  const app = await t.store.createApp("immutable-api", "joyboy-ae/immutable", "ameer");
  const sub = "repo:joyboy-ae@123/immutable@456:environment:production";
  await t.store.upsertEnv(app, "prod", [sub], "ameer");
  await t.store.setSecrets(app, "prod", { KEY: "immutable-only" }, "ameer");
  const claims = { ...t.gh.job("joyboy-ae/immutable"), sub };
  const body = { app: "immutable-api", env: "prod", format: "json" };
  const good = await fetchEnv(await t.gh.token(claims), body);
  expect(good.status).toBe(200);
  expect(await good.json()).toEqual({ KEY: "immutable-only" });
  for (const wrong of [sub.replace("@456", "@999"), sub.replace("@123", "@999"), "repo:joyboy-ae/immutable:environment:production", sub.replace("production", "staging")]) {
    expect((await fetchEnv(await t.gh.token({ ...claims, sub: wrong }), body)).status).toBe(403);
  }
  await expect(t.store.upsertEnv(app, "bad", [sub.replace("@123", "@invalid")], "ameer")).rejects.toThrow();
});
