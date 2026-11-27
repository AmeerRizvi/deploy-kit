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

test("the CSP allows only the panel's own script, and scripts can reach only the panel itself", async () => {
  const r = await t.app.request("http://localhost:8080/", { headers: { cookie } });
  const p = csp(r);
  expect(p["default-src"]).toEqual(["'none'"]);
  expect(p["script-src"]).toEqual(["'self'"]); // no inline, no eval, no other origins
  expect(p["img-src"]).toEqual(["'self'", "data:"]);
  expect(p["style-src"]).toEqual(["'self'", "'unsafe-inline'"]);
  expect(p["connect-src"]).toEqual(["'self'"]); // in-page navigation: the panel's own pages only
  expect(p["frame-ancestors"]).toEqual(["'none'"]);
  const html = await r.text();
  expect(html).toContain('<script type="module" src="/assets/glass.js" blocking="render"></script>');
  expect(html).toContain('<link rel="stylesheet" href="/assets/glass.css"/>');
  expect(html).not.toMatch(/<script(?![^>]*\ssrc=)[^>]*>/); // no inline scripts
});

test("the glass bundle is served as JavaScript with an ETag, with no eval and no sockets or beacons", async () => {
  const r = await t.app.request("http://localhost:8080/assets/glass.js");
  expect(r.status).toBe(200);
  expect(r.headers.get("content-type")).toContain("javascript");
  const etag = r.headers.get("etag")!;
  const code = await r.text();
  expect(code.length).toBeGreaterThan(10_000);
  // fetch() is used for in-page navigation, and the CSP limits it to the panel (connect-src 'self').
  for (const bad of ["eval(", "new Function", "XMLHttpRequest", "sendBeacon", "WebSocket", "Worker("]) expect(code).not.toContain(bad);
  const again = await t.app.request("http://localhost:8080/assets/glass.js", { headers: { "if-none-match": etag } });
  expect(again.status).toBe(304);
}, 30_000);

test("the components' Tailwind utilities are served as CSS, without Tailwind's reset", async () => {
  const r = await t.app.request("http://localhost:8080/assets/glass.css");
  expect(r.status).toBe(200);
  expect(r.headers.get("content-type")).toContain("text/css");
  const css = await r.text();
  expect(css).toContain("@layer theme, base, components, panel, utilities;");
  expect(css).toContain(".rounded-\\[28px\\]"); // GlassCard's corners
  expect(css).not.toContain("@layer base {"); // no preflight
}, 30_000);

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
