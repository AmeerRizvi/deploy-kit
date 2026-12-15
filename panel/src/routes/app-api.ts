// JSON API for the Mac app. Every call needs a device token; see device-store.ts.
import { Hono, type MiddlewareHandler } from "hono";
import type { Config } from "../config";
import { deployedVersion, type DeployStore } from "../deploy-store";
import type { Device, DeviceStore } from "../device-store";
import { UserError, type Store } from "../store";

type ApiEnv = { Variables: { device: Device } };
const ID = ":id{[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}}";
const text = (v: unknown) => (typeof v === "string" ? v : "");

export function appApi(cfg: Config, store: Store, ds: DeployStore, devices: DeviceStore) {
  const api = new Hono<ApiEnv>();

  const auth: MiddlewareHandler<ApiEnv> = async (c, next) => {
    c.header("Cache-Control", "no-store");
    const token = c.req.header("authorization")?.match(/^Bearer (opsd_[A-Za-z0-9_-]+)$/)?.[1];
    const device = token ? await devices.authenticate(token) : null;
    // Re-checked on every call, so taking someone off the allow-list also cuts off their Macs.
    if (!device || !cfg.allowedLogins.includes(device.login)) return c.json({ error: "Sign in again." }, 401);
    c.set("device", device);
    await next();
  };
  for (const path of ["/me", "/servers", "/servers/*"]) api.use(path, auth);

  const body = async (c: any): Promise<Record<string, unknown>> => {
    const b = await c.req.json().catch(() => null);
    if (!b || typeof b !== "object" || Array.isArray(b)) throw new UserError("Expected a JSON object");
    return b;
  };

  api.post("/devices/token", async (c) => {
    c.header("Cache-Control", "no-store");
    const b = await body(c);
    const r = await devices.redeem(text(b.code), text(b.verifier));
    if (!r) return c.json({ error: "This sign-in expired. Try again." }, 400);
    return c.json({ token: r.token, login: r.device.login, device: r.device.name });
  });

  api.get("/me", (c) => c.json({ login: c.get("device").login, device: c.get("device").name }));
  api.delete("/me", async (c) => {
    await devices.revoke(c.get("device").id, c.get("device").login);
    return c.json({ ok: true });
  });

  // ---------- servers ----------

  async function servers() {
    const [rows, dash, admins, deployKeys] = await Promise.all([ds.listServers(), ds.dashboard(), store.listServerAdmins(), store.serversWithDeployAccess()]);
    return rows.map((s) => ({
      id: s.id, name: s.name, host: s.host, arch: s.arch, note: s.note,
      hostKeyPinned: s.hostKeys !== "",
      deployAccess: deployKeys.has(s.id),
      admin: admins.get(s.id) ?? null,
      apps: dash.filter((a) => a.serverName === s.name).map((a) => ({
        name: a.name, repo: a.repo, kind: a.kind,
        version: a.live ? deployedVersion(a.live) : null,
        status: a.last ? (a.last.conclusion ?? a.last.status) : null,
        deployedAt: a.last?.createdAt ?? null,
      })),
    }));
  }
  const one = async (id: string) => (await servers()).find((s) => s.id === id);
  const fields = (b: Record<string, unknown>) => [text(b.name).trim(), text(b.host).trim(), text(b.arch), text(b.note).trim()] as const;

  api.get("/servers", async (c) => c.json({ servers: await servers() }));

  api.post("/servers", async (c) => {
    const id = await ds.addServer(...fields(await body(c)), c.get("device").login);
    return c.json({ server: await one(id) }, 201);
  });

  api.use(`/servers/${ID}/*`, async (c, next) => {
    if (!(await ds.getServer(c.req.param("id")!))) return c.json({ error: "That server no longer exists." }, 404);
    await next();
  });

  api.put(`/servers/${ID}`, async (c) => {
    await ds.updateServer(c.req.param("id"), ...fields(await body(c)), c.get("device").login);
    return c.json({ server: await one(c.req.param("id")) });
  });

  api.delete(`/servers/${ID}`, async (c) => {
    await ds.removeServer(c.req.param("id"), c.get("device").login);
    return c.json({ ok: true });
  });

  // ---------- admin login ----------

  api.put(`/servers/${ID}/admin`, async (c) => {
    const b = await body(c);
    await store.setServerAdmin(c.req.param("id"), {
      user: text(b.user).trim(), port: Number(b.port), auth: b.auth === "key" ? "key" : "password",
      password: text(b.password), privateKey: text(b.privateKey), passphrase: text(b.passphrase),
    }, c.get("device").login);
    return c.json({ server: await one(c.req.param("id")) });
  });

  /** Everything needed to open a session. POST because it hands out a secret and is audited. */
  api.post(`/servers/${ID}/connect`, async (c) => {
    const server = (await ds.getServer(c.req.param("id")))!;
    const admin = await store.getServerAdmin(server.id);
    if (!admin) return c.json({ error: "Add an admin login to this server first." }, 409);
    // The deploy key's pinned host keys are just as good, when they are for the same SSH port.
    const deploy = server.hostKeys ? null : await store.getServerAccess(server.id);
    const knownHosts = server.hostKeys || (deploy?.port === admin.port ? deploy.knownHosts : "");
    await store.audit(c.get("device").login, "server.admin.connect", null, null, `${server.name} from ${c.get("device").name}`);
    return c.json({ host: server.host, ...admin, knownHosts });
  });

  /** First connection: remember the host key for every Mac. Never replaces a pinned one. */
  api.put(`/servers/${ID}/host-keys`, async (c) => {
    const b = await body(c);
    await ds.pinHostKeys(c.req.param("id"), text(b.host), text(b.knownHosts), c.get("device").login);
    return c.json({ ok: true });
  });
  api.delete(`/servers/${ID}/host-keys`, async (c) => {
    await ds.forgetHostKeys(c.req.param("id"), c.get("device").login);
    return c.json({ server: await one(c.req.param("id")) });
  });

  api.onError((err, c) => {
    if (err instanceof UserError) return c.json({ error: err.message }, 400);
    console.error(err);
    return c.json({ error: "Something went wrong. Check the panel logs." }, 500);
  });

  return api;
}
