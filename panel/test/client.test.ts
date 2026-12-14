import { afterAll, beforeAll, expect, test } from "bun:test";
import { setup } from "./helpers";

let t: Awaited<ReturnType<typeof setup>>;
let cookie: string;
beforeAll(async () => {
  t = await setup();
  cookie = (await t.app.request("http://localhost:8080/auth/dev")).headers.get("set-cookie")!.split(";")[0]!;
});
afterAll(async () => { await t.teardown(); });

const csp = (r: Response) => Object.fromEntries(
  r.headers.get("content-security-policy")!.split(";").map((d) => d.trim().split(/\s+/)).map(([k, ...v]) => [k!, v]),
);

test("pages run only the panel's own script, never inline ones", async () => {
  const r = await t.app.request("http://localhost:8080/", { headers: { cookie } });
  const p = csp(r);
  expect(p["default-src"]).toEqual(["'none'"]);
  expect(p["script-src"]).toEqual(["'self'"]);
  expect(p["style-src"]).toEqual(["'unsafe-inline'"]);
  expect(p["connect-src"]).toEqual(["'none'"]);
  expect(p["frame-ancestors"]).toEqual(["'none'"]);
  const html = await r.text();
  expect(html.match(/<script[^>]*>/g)).toEqual(['<script src="/assets/ops.js" defer="">']);
  expect(html).not.toContain('name="ops-refresh"'); // nothing running, so no auto-refresh
  expect(html).not.toContain('rel="stylesheet"');
});

test("the audit log shows 50 entries at a time, with a link to older ones", async () => {
  for (let i = 0; i < 60; i++) await t.store.audit("tester", "page.test", null, null, `entry ${i}`);
  const req = async (path: string) => (await t.app.request(`http://localhost:8080${path}`, { headers: { cookie } })).text();
  const first = await req("/audit");
  expect(first.match(/<tr>/g)?.length).toBe(1 + 50); // header + one page
  expect(first).toContain("entry 59");
  const older = first.match(/href="(\/audit\?before=\d+)"/)![1]!;
  const second = await req(older);
  expect(second).not.toContain("entry 59");
  expect(second).toContain('href="/audit"'); // back to the newest
});
