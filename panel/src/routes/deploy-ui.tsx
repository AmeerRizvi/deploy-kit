/** @jsxImportSource hono/jsx */
import { Hono } from "hono";
import { requireUser, type Env } from "../auth";
import type { Config } from "../config";
import { deployedVersion, type AppSettings, type Deploy, type DeployStore, type Server } from "../deploy-store";
import { isActive, type DeployService } from "../deploys";
import { UserError, type App, type Store } from "../store";
import { back, Flash, guard, Layout } from "./layout";

export function ago(d: Date | string): string {
  const s = Math.max(0, Math.round((Date.now() - new Date(d).getTime()) / 1000));
  if (s < 60) return `${s}s ago`;
  if (s < 3600) return `${Math.floor(s / 60)} min ago`;
  if (s < 86400) return `${Math.floor(s / 3600)} h ago`;
  return `${Math.floor(s / 86400)} d ago`;
}

const short = (sha: string | null | undefined) => (sha ? sha.slice(0, 7) : "—");

export function StatusPill(props: { d: Deploy | null }) {
  const d = props.d;
  if (!d) return <span class="st none">no recorded deploys</span>;
  if (isActive(d.status)) return <span class="st active">{d.status === "dispatching" ? "starting" : d.status.replace("_", " ")}…</span>;
  if (d.status === "completed") return <span class={`st ${d.conclusion ?? "none"}`}>{d.conclusion ?? "done"}</span>;
  return <span class={`st ${d.status}`}>{d.status.replace("_", " ")}</span>;
}

const what = (d: Deploy) =>
  d.action === "deploy" ? `deploy ${d.ref}` : d.action === "redeploy" ? `redeploy ${short(d.tag)}` : "rollback (previous release)";

export function DeployCard(props: { app: App; settings: AppSettings; deploys: Deploy[]; enabled: boolean }) {
  const { app, settings, deploys, enabled } = props;
  const base = `/apps/${app.name}`;
  const ready = enabled && settings.workflow;
  return (
    <div class="card">
      <h2>Deploys</h2>
      {!enabled && <p class="muted">Deploy buttons are off: the GitHub App isn't configured (see panel/README.md).</p>}
      {enabled && !settings.workflow && <p class="muted">Set the workflow file in App settings below to enable deploys.</p>}
      {ready && (
        <div class="row" style="margin-bottom:12px">
          <form method="post" action={`${base}/deploy`} class="row" style="flex:3">
            <div><label>Branch (empty = {settings.deployRef || "default branch"})</label><input name="ref" class="mono" placeholder={settings.deployRef || "main"} /></div>
            <div class="fit"><button class="primary">Deploy</button></div>
          </form>
          {settings.kind === "static" && (
            <form method="post" action={`${base}/rollback`} class="fit">
              <button>Roll back one release</button>
            </form>
          )}
        </div>
      )}
      {deploys.length === 0 ? (
        <p class="muted">No deploys from the panel yet.</p>
      ) : (
        <table>
          <thead><tr><th>#</th><th>What</th><th>Commit</th><th>Status</th><th>Who</th><th>When</th><th></th></tr></thead>
          <tbody>
            {deploys.map((d) => (
              <tr>
                <td class="muted">{d.id}</td>
                <td>{what(d)}</td>
                <td class="mono">{d.action === "rollback" ? <span class="muted">previous</span> : short(deployedVersion(d))}</td>
                <td>
                  <StatusPill d={d} />
                  {d.error && <div class="muted" style="font-size:12px;max-width:320px">{d.error}</div>}
                </td>
                <td class="muted">{d.requestedBy}</td>
                <td class="muted">{ago(d.createdAt)}</td>
                <td>
                  {d.runUrl && <a href={d.runUrl} target="_blank" rel="noopener noreferrer">Logs</a>}{" "}
                  {ready && settings.kind === "container" && d.status === "completed" && d.conclusion === "success" && deployedVersion(d) && (
                    <form method="post" action={`${base}/redeploy/${d.id}`} class="inline">
                      <button class="link" title="Send this exact image again (rollback to this version)">Redeploy</button>
                    </form>
                  )}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
    </div>
  );
}

export function SettingsCard(props: { app: App; settings: AppSettings; servers: Server[] }) {
  const { app, settings, servers } = props;
  return (
    <div class="card">
      <h2>App settings</h2>
      <form method="post" action={`/apps/${app.name}/settings`}>
        <div class="row">
          <div>
            <label>Type</label>
            <select name="kind">
              <option value="container" selected={settings.kind === "container"}>Container (API, worker)</option>
              <option value="static" selected={settings.kind === "static"}>Static site</option>
            </select>
          </div>
          <div><label>Workflow file in {app.repo}</label><input name="workflow" class="mono" value={settings.workflow} placeholder="deploy-backend.yml" /></div>
          <div><label>Deploy branch (empty = default)</label><input name="deployRef" class="mono" value={settings.deployRef} placeholder="main" /></div>
          <div>
            <label>Server</label>
            <select name="serverId">
              <option value="">—</option>
              {servers.map((s) => <option value={s.id} selected={settings.serverId === s.id}>{s.name} ({s.arch})</option>)}
            </select>
          </div>
        </div>
        <p><button>Save settings</button></p>
      </form>
    </div>
  );
}

export function deployRoutes(cfg: Config, store: Store, ds: DeployStore, deploys: DeployService) {
  const r = new Hono<Env>();
  r.use("*", requireUser(cfg));
  const safe = (e: unknown) => e instanceof UserError;
  const appBack = (c: any) => `/apps/${c.req.param("name")}`;

  async function loadApp(name: string): Promise<App> {
    const app = await store.getApp(name);
    if (!app) throw new UserError(`No app called ${name}`);
    return app;
  }

  // ---------- Servers ----------
  r.get("/servers", async (c) => {
    const servers = await ds.listServers();
    return c.html(
      <Layout title="Servers" user={c.get("user")}>
        <h1>Servers</h1>
        <p class="sub">Where apps run. The chip decides which runner builds an app's image.</p>
        <Flash ok={c.req.query("ok")} err={c.req.query("err")} />
        <div class="card">
          {servers.length === 0 ? <p class="muted">No servers yet.</p> : (
            <table>
              <thead><tr><th>Name</th><th>Host</th><th>Chip</th><th>Apps</th><th>Note</th></tr></thead>
              <tbody>
                {servers.map((s) => (
                  <tr>
                    <td><b>{s.name}</b><div><a href={`/servers/${s.name}/access`}>SSH access</a></div></td>
                    <td class="mono">{s.host}</td>
                    <td><span class="pill">{s.arch}</span></td>
                    <td>{s.apps.length ? s.apps.map((a) => <a href={`/apps/${a}`} class="pill" style="text-decoration:none">{a}</a>) : <span class="muted">none</span>}</td>
                    <td class="muted">{s.note}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}
        </div>
        <div class="card">
          <h2>Add server</h2>
          <form method="post" action="/servers" class="row">
            <div><label>Name</label><input name="name" placeholder="contabo-1" required pattern="[a-z0-9][a-z0-9._-]*" /></div>
            <div><label>Host / IP</label><input name="host" class="mono" required /></div>
            <div>
              <label>Chip</label>
              <select name="arch"><option value="amd64">amd64 (Intel/AMD)</option><option value="arm64">arm64 (ARM)</option></select>
            </div>
            <div><label>Note</label><input name="note" placeholder="Contabo, Germany" /></div>
            <div class="fit"><button class="primary">Add</button></div>
          </form>
        </div>
      </Layout>,
    );
  });

  r.post("/servers", guard(() => "/servers", async (c) => {
    const f = await c.req.parseBody();
    const name = String(f.name ?? "").trim();
    await ds.addServer(name, String(f.host ?? "").trim(), String(f.arch ?? ""), String(f.note ?? "").trim(), c.get("user"));
    return c.redirect(back("/servers", "ok", `Added ${name}.`));
  }, safe));

  // ---------- App settings ----------
  r.post("/apps/:name/settings", guard(appBack, async (c) => {
    const app = await loadApp(c.req.param("name"));
    const f = await c.req.parseBody();
    await ds.saveSettings(app, {
      kind: String(f.kind ?? "container") as AppSettings["kind"],
      workflow: String(f.workflow ?? "").trim(),
      deployRef: String(f.deployRef ?? "").trim(),
      serverId: String(f.serverId ?? "") || null,
    }, c.get("user"));
    return c.redirect(back(`/apps/${app.name}`, "ok", "Settings saved."));
  }, safe));

  // ---------- Deploy actions ----------
  r.post("/apps/:name/deploy", guard(appBack, async (c) => {
    const app = await loadApp(c.req.param("name"));
    const f = await c.req.parseBody();
    const id = await deploys.start(app, "deploy", c.get("user"), { ref: String(f.ref ?? "") });
    return c.redirect(back(c.req.query("from") === "home" ? "/" : `/apps/${app.name}`, "ok", `Deploy #${id} started for ${app.name}.`));
  }, safe));

  r.post("/apps/:name/redeploy/:id", guard(appBack, async (c) => {
    const app = await loadApp(c.req.param("name"));
    const prev = await ds.getDeploy(Number(c.req.param("id")));
    const version = prev && deployedVersion(prev);
    if (!prev || prev.appId !== app.id || prev.conclusion !== "success" || !version) throw new UserError("Pick a successful deploy to send again.");
    // container.yml tags images with the full commit SHA.
    const id = await deploys.start(app, "redeploy", c.get("user"), { ref: prev.ref, tag: version });
    return c.redirect(back(`/apps/${app.name}`, "ok", `Deploy #${id}: sending ${version.slice(0, 7)} again.`));
  }, safe));

  r.post("/apps/:name/rollback", guard(appBack, async (c) => {
    const app = await loadApp(c.req.param("name"));
    const id = await deploys.start(app, "rollback", c.get("user"));
    return c.redirect(back(`/apps/${app.name}`, "ok", `Deploy #${id}: rolling back one release.`));
  }, safe));

  return r;
}
