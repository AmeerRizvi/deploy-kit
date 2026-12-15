// JSON API for the Mac app. Every call needs a device token; see device-store.ts.
import { Hono, type MiddlewareHandler } from "hono";
import type { Config } from "../config";
import { deployedVersion, type Billing, type DeployStore, type EntryInput, type ServerDetails } from "../deploy-store";
import type { Device, DeviceStore } from "../device-store";
import { UserError, type Store } from "../store";

type ApiEnv = { Variables: { device: Device } };
const ID = ":id{[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}}";
const text = (v: unknown) => (typeof v === "string" ? v : "");

/** One project on the server map: an Ops app, a hand-written entry, or both linked together. */
type Project = {
  entryId: string | null; app: string | null; name: string; environment: string; location: string; notes: string; repo: string;
  deploy: { kind: string; version: string | null; status: string | null; deployedAt: Date | null } | null;
};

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
    const [rows, dash, admins, deployKeys, entries] = await Promise.all([
      ds.listServers(), ds.dashboard(), store.listServerAdmins(), store.serversWithDeployAccess(), ds.listEntries(),
    ]);
    return rows.map((s) => {
      const apps = dash.filter((a) => a.serverName === s.name).map((a) => ({
        name: a.name, repo: a.repo, kind: a.kind,
        version: a.live ? deployedVersion(a.live) : null,
        status: a.last ? (a.last.conclusion ?? a.last.status) : null,
        deployedAt: a.last?.createdAt ?? null,
      }));
      const mine = entries.filter((e) => e.serverId === s.id);
      // Every Ops app on this server is a project, described by its linked entry if it has one.
      // Entries left over (not linked, or linked to an app that moved away) are hand-written projects.
      const linked = new Set<string>();
      const projects: Project[] = apps.map((a) => {
        const e = mine.find((x) => x.appName === a.name);
        if (e) linked.add(e.id);
        return {
          entryId: e?.id ?? null, app: a.name, name: e?.name ?? a.name, environment: e?.environment ?? "",
          location: e?.location ?? "", notes: e?.notes ?? "", repo: a.repo,
          deploy: { kind: a.kind, version: a.version, status: a.status, deployedAt: a.deployedAt },
        };
      });
      for (const e of mine) {
        if (linked.has(e.id)) continue;
        projects.push({ entryId: e.id, app: null, name: e.name, environment: e.environment, location: e.location, notes: e.notes, repo: e.repo, deploy: null });
      }
      projects.sort((a, b) => a.name.localeCompare(b.name, undefined, { sensitivity: "base" }));
      return {
        id: s.id, name: s.name, host: s.host, arch: s.arch, note: s.note, kind: s.kind, notebook: s.notebook, billing: s.billing,
        hostKeyPinned: s.hostKeys !== "",
        deployAccess: deployKeys.has(s.id),
        admin: admins.get(s.id) ?? null,
        apps, projects,
      };
    });
  }
  const one = async (id: string) => (await servers()).find((s) => s.id === id);
  const fields = (b: Record<string, unknown>) => [text(b.name).trim(), text(b.host).trim(), text(b.arch), text(b.note).trim()] as const;

  /** Fields the request leaves out keep their current value. */
  const details = (b: Record<string, unknown>, old: ServerDetails): ServerDetails => ({
    kind: "kind" in b ? (text(b.kind) as ServerDetails["kind"]) : old.kind,
    notebook: "notebook" in b ? text(b.notebook).replace(/\r\n?/g, "\n") : old.notebook,
    billing: "billing" in b ? billing(b.billing) : old.billing,
  });
  const billing = (v: unknown): Billing | null => {
    if (v === null) return null;
    if (!v || typeof v !== "object" || Array.isArray(v)) throw new UserError("Billing must be an object or null");
    const b = v as Record<string, unknown>;
    if (b.amount != null && typeof b.amount !== "number") throw new UserError("Cost must be a number");
    return {
      cycle: text(b.cycle) as Billing["cycle"], account: text(b.account).trim(),
      amount: b.amount == null ? null : (b.amount as number),
      currency: text(b.currency).trim().toUpperCase(),
      expiresOn: text(b.expiresOn).trim() || null,
    };
  };
  const entry = (b: Record<string, unknown>): EntryInput => ({
    name: text(b.name).trim(), environment: text(b.environment).trim(), location: text(b.location).trim(),
    notes: text(b.notes).replace(/\r\n?/g, "\n"), repo: text(b.repo).trim(), app: text(b.app).trim(),
  });

  api.get("/servers", async (c) => c.json({ servers: await servers() }));

  api.post("/servers", async (c) => {
    const b = await body(c);
    const id = await ds.addServer(...fields(b), c.get("device").login, details(b, { kind: "ssh", notebook: "", billing: null }));
    return c.json({ server: await one(id) }, 201);
  });

  api.use(`/servers/${ID}/*`, async (c, next) => {
    if (!(await ds.getServer(c.req.param("id")!))) return c.json({ error: "That server no longer exists." }, 404);
    await next();
  });

  api.put(`/servers/${ID}`, async (c) => {
    const b = await body(c);
    const old = (await ds.getServer(c.req.param("id")))!;
    await ds.updateServer(c.req.param("id"), ...fields(b), c.get("device").login, details(b, old));
    return c.json({ server: await one(c.req.param("id")) });
  });

  api.delete(`/servers/${ID}`, async (c) => {
    await ds.removeServer(c.req.param("id"), c.get("device").login);
    return c.json({ ok: true });
  });

  // ---------- hand-documented projects ----------

  const ENTRY = ":entry{[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}}";
  api.post(`/servers/${ID}/entries`, async (c) => {
    await ds.addEntry(c.req.param("id"), entry(await body(c)), c.get("device").login);
    return c.json({ server: await one(c.req.param("id")) }, 201);
  });
  api.put(`/servers/${ID}/entries/${ENTRY}`, async (c) => {
    await ds.updateEntry(c.req.param("id"), c.req.param("entry"), entry(await body(c)), c.get("device").login);
    return c.json({ server: await one(c.req.param("id")) });
  });
  api.delete(`/servers/${ID}/entries/${ENTRY}`, async (c) => {
    await ds.removeEntry(c.req.param("id"), c.req.param("entry"), c.get("device").login);
    return c.json({ server: await one(c.req.param("id")) });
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
    return c.json({ kind: server.kind, host: server.host, ...admin, knownHosts });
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
