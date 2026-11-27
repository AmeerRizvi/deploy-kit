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

test("the CSP allows only the panel's own script, and scripts still cannot reach the network", async () => {
  const r = await t.app.request("http://localhost:8080/", { headers: { cookie } });
  const p = csp(r);
  expect(p["default-src"]).toEqual(["'none'"]);
  expect(p["script-src"]).toEqual(["'self'"]); // no inline, no eval, no other origins
  expect(p["img-src"]).toEqual(["'self'", "data:"]);
  expect(p["connect-src"]).toBeUndefined(); // falls back to default-src 'none'
  expect(p["frame-ancestors"]).toEqual(["'none'"]);
  const html = await r.text();
  expect(html).toContain('<script type="module" src="/assets/glass.js"></script>');
  expect(html).not.toMatch(/<script(?![^>]*\ssrc=)[^>]*>/); // no inline scripts
});

test("the glass bundle is served as JavaScript with an ETag, and has no network or eval calls", async () => {
  const r = await t.app.request("http://localhost:8080/assets/glass.js");
  expect(r.status).toBe(200);
  expect(r.headers.get("content-type")).toContain("javascript");
  const etag = r.headers.get("etag")!;
  const code = await r.text();
  expect(code.length).toBeGreaterThan(10_000);
  for (const bad of ["eval(", "new Function", "fetch(", "XMLHttpRequest", "sendBeacon", "WebSocket", "Worker("]) expect(code).not.toContain(bad);
  const again = await t.app.request("http://localhost:8080/assets/glass.js", { headers: { "if-none-match": etag } });
  expect(again.status).toBe(304);
}, 30_000);
