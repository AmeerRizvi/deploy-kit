/** @jsxImportSource hono/jsx */
import { Hono } from "hono";
import { requireUser, type Env } from "../auth";
import type { Config } from "../config";
import { IDLE_DAYS, type DeviceStore } from "../device-store";
import { Card, DownloadMacButton, Empty, Layout, PageHead, when } from "./layout";

/** The Mac app's own URL scheme: the only place a sign-in code is ever sent. */
export const APP_SCHEME = "ops";
const TOKEN_RE = /^[A-Za-z0-9_-]{43}$/;

const connectParams = (get: (k: string) => unknown) => {
  const name = String(get("name") ?? "").replace(/[\u0000-\u001f]/g, "").trim().slice(0, 80) || "Mac";
  const challenge = String(get("challenge") ?? ""), state = String(get("state") ?? "");
  return TOKEN_RE.test(challenge) && TOKEN_RE.test(state) ? { name, challenge, state } : null;
};

export function devicesUi(cfg: Config, devices: DeviceStore) {
  const r = new Hono<Env>();
  r.use("/devices", requireUser(cfg));
  r.use("/devices/*", requireUser(cfg));

  r.get("/devices/connect", (c) => {
    const p = connectParams((k) => c.req.query(k));
    if (!p) return c.text("This sign-in link is incomplete. Start again from the Mac app.", 400);
    return c.html(
      <Layout title="Connect Mac" user={c.get("user")} nav="devices">
        <PageHead title="Connect this Mac?" sub="Only approve this if you just clicked Sign in inside the Mac app." />
        <form method="post" action="/devices/connect">
          <input type="hidden" name="name" value={p.name} />
          <input type="hidden" name="challenge" value={p.challenge} />
          <input type="hidden" name="state" value={p.state} />
          <Card title={p.name} sub={`Signs in as ${c.get("user")}`} foot={<><a class="btn" href="/">Cancel</a><button class="primary">Connect</button></>}>
            <p>It will be able to view and edit your servers, and use their saved admin logins.</p>
          </Card>
        </form>
      </Layout>,
    );
  });

  r.post("/devices/connect", async (c) => {
    const f = await c.req.parseBody();
    const p = connectParams((k) => f[k]);
    if (!p) return c.text("This sign-in link is incomplete. Start again from the Mac app.", 400);
    const code = await devices.createCode(c.get("user"), p.name, p.challenge);
    return c.redirect(`${APP_SCHEME}://connected?code=${code}&state=${p.state}`);
  });

  r.get("/devices", async (c) => {
    const list = await devices.list(c.get("user"));
    return c.html(
      <Layout title="Macs" user={c.get("user")} nav="devices">
        <PageHead title="Macs" sub={`Macs signed in to Ops. One unused for ${IDLE_DAYS} days has to sign in again.`}><DownloadMacButton /></PageHead>
        <Card flush>
          {list.length === 0 ? <Empty title="No Macs connected">Open the Mac app and choose Sign in.</Empty> : (
            <div class="table-scroll"><table>
              <thead><tr><th>Name</th><th>Connected</th><th>Last used</th><th></th></tr></thead>
              <tbody>
                {list.map((d) => (
                  <tr>
                    <td><b>{d.name}</b></td><td class="nowrap">{when(d.createdAt)}</td><td class="nowrap">{when(d.lastUsedAt)}</td>
                    <td class="right"><form class="inline" method="post" action={`/devices/${d.id}/revoke`}><button class="sm">Disconnect</button></form></td>
                  </tr>
                ))}
              </tbody>
            </table></div>
          )}
        </Card>
      </Layout>,
    );
  });

  r.post("/devices/:id{[0-9a-f-]{36}}/revoke", async (c) => {
    await devices.revoke(c.req.param("id"), c.get("user"));
    return c.redirect("/devices");
  });

  return r;
}
