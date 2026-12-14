import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { setup } from "./helpers";

let t: Awaited<ReturnType<typeof setup>>;
let cookie = "";

const req = (path: string, init: RequestInit = {}) =>
  t.app.request(`http://localhost:8080${path}`, { ...init, headers: { cookie, ...(init.headers as any) } });

const form = (path: string, fields: Record<string, string>, extra: Record<string, string> = {}) =>
  req(path, { method: "POST", body: new URLSearchParams(fields), headers: { "content-type": "application/x-www-form-urlencoded", ...extra } });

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
