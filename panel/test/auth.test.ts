import { expect, test } from "bun:test";
import { authRoutes } from "../src/auth";
import type { Config } from "../src/config";
import type { Store } from "../src/store";

const cfg: Config = {
  publicUrl: "https://ops.example.test", databaseUrl: "unused", port: 0,
  sessionSecret: "test-session-secret-with-at-least-32-characters",
  githubClientId: "client", githubClientSecret: "secret",
  allowedLogins: ["ameer"], devLogin: false, githubApp: null,
};
const store = { audit: async () => {} } as unknown as Store;

test("public sign-in page offers the Mac download without starting OAuth", async () => {
  const app = authRoutes(cfg, store);
  const res = await app.request("https://ops.example.test/login");
  expect(res.status).toBe(200);
  expect(res.headers.get("set-cookie")).toBeNull();
  const body = await res.text();
  expect(body).toContain('href="/download/mac"');
  expect(body).toContain('href="/auth/github"');
});

test("explicit GitHub sign-in preserves OAuth state and the pending Mac connection", async () => {
  let calls = 0;
  const fetchImpl = (async () => Response.json(++calls === 1 ? { access_token: "test" } : { login: "ameer" })) as unknown as typeof fetch;
  const app = authRoutes(cfg, store, fetchImpl);
  const start = await app.request("https://ops.example.test/auth/github");
  expect(start.status).toBe(302);
  const target = new URL(start.headers.get("location")!);
  expect(target.origin).toBe("https://github.com");
  expect(target.searchParams.get("client_id")).toBe("client");
  const stateCookie = start.headers.get("set-cookie")!.split(";")[0]!;
  const pending = "/devices/connect?challenge=test&state=example";
  const callback = await app.request(`https://ops.example.test/auth/callback?code=test&state=${target.searchParams.get("state")}`, {
    headers: { cookie: `${stateCookie}; panel_next=${encodeURIComponent(pending)}` },
  });
  expect(callback.status).toBe(302);
  expect(callback.headers.get("location")).toBe(pending);
  expect(callback.headers.get("set-cookie")).toContain("panel_session=");
});

test("OAuth still refuses an invalid state before exchanging a code", async () => {
  const app = authRoutes(cfg, store, (async () => { throw new Error("must not fetch"); }) as unknown as typeof fetch);
  const res = await app.request("https://ops.example.test/auth/callback?state=forged&code=test");
  expect(res.status).toBe(400);
});
