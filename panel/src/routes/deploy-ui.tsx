/** @jsxImportSource hono/jsx */
import { Hono } from "hono";
import { requireUser, type Env } from "../auth";
import type { Config } from "../config";
import { deployedVersion, type AppSettings, type Deploy, type DeployStore, type Server } from "../deploy-store";
import { isActive, type DeployService } from "../deploys";
import { UserError, type App, type Store } from "../store";
import { Empty, Flash, Layout, Notice, PageHead, Sheet, back, guard } from "./layout";

export function ago(d: Date | string): string {
  const s = Math.max(0, Math.round((Date.now() - new Date(d).getTime()) / 1000));
  if (s < 60) return `${s}s ago`;
  if (s < 3600) return `${Math.floor(s / 60)} min ago`;
  if (s < 86400) return `${Math.floor(s / 3600)} h ago`;
  return `${Math.floor(s / 86400)} d ago`;
}

const short = (sha: string | null | undefined) => (sha ? sha.slice(0, 7) : "—");

/** Waiting to start for this long means something is in the way (runner offline, approval, queue). */
const STUCK_AFTER_MS = 5 * 60_000;
const WAITING = ["dispatching", "queued", "waiting", "requested", "pending"];
export const stuck = (d: Deploy | null): boolean =>
  !!d && WAITING.includes(d.status) && Date.now() - new Date(d.createdAt).getTime() > STUCK_AFTER_MS;

/** A stuck deploy: what is probably in the way, and where to look. Nothing is started or cancelled here. */
export function StuckAlert(props: { d: Deploy; repo: string }) {
  const { d, repo } = props;
  return (
    <div class="flash err" role="alert">
      <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="m21.73 18-8-14a2 2 0 0 0-3.48 0l-8 14A2 2 0 0 0 4 21h16a2 2 0 0 0 1.73-3" /><path d="M12 9v4M12 17h.01" /></svg>
      <div>
        <b>Deploy #{d.id} has been {d.status === "waiting" ? "waiting for approval" : "waiting to start"} for {ago(d.createdAt).replace(" ago", "")}.</b>
        <ul class="reasons">
          {d.status === "waiting"
            ? <li>The production environment needs a reviewer to approve the run in GitHub.</li>
            : <>
                <li>The runner for this job is offline. deploy-kit runs on the self-hosted Mac (labels <code>self-hosted, macOS, ARM64</code>); check it's started.</li>
                <li>The runner is busy with another job: it runs one at a time.</li>
                <li>Another deploy of this app is still running: deploys of one app wait in line.</li>
                <li>GitHub Actions is degraded, or the account hit its Actions limit.</li>
              </>}
        </ul>
        <div class="actions">
          {d.runUrl && <a class="btn sm" href={d.runUrl} target="_blank" rel="noopener noreferrer">Open run (cancel there) ↗</a>}
          <a class="btn sm" href={`https://github.com/${repo}/settings/actions/runners`} target="_blank" rel="noopener noreferrer">Runners ↗</a>
          <a class="btn sm" href="https://www.githubstatus.com" target="_blank" rel="noopener noreferrer">GitHub status ↗</a>
        </div>
      </div>
    </div>
  );
}

export function StatusPill(props: { d: Deploy | null }) {
  const d = props.d;
  if (!d) return <span class="st none">no recorded deploys</span>;
  if (stuck(d)) return <span class="st stuck" title="Waiting to start for too long. Open the app for likely reasons.">{d.status === "waiting" ? "awaiting approval" : "stuck in queue"} · {ago(d.createdAt).replace(" ago", "")}</span>;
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
  const busy = deploys.some((d) => isActive(d.status));
  const blocked = deploys.find(stuck);
  return (
    <>
    {blocked && <StuckAlert d={blocked} repo={app.repo} />}
    <section class="card">
      <div class="card-head">
        <div>
          <h2>Deploys</h2>
          <p class="sub">{settings.workflow ? <>Runs <span class="mono">{settings.workflow}</span> on {settings.deployRef || "the default branch"}.</> : "No workflow set yet."}</p>
        </div>
        {ready && (
          <div class="actions">
            {settings.kind === "static" && (
              <a class="btn" href="#confirm-rollback">Roll back one release</a>
            )}
            <form method="post" action={`${base}/deploy`} style="display:flex;gap:8px">
              <input name="ref" class="mono" placeholder={settings.deployRef || "main"} aria-label="Branch" title="Branch (empty = default)" style="width:160px" />
              <button class="primary" disabled={busy}>Deploy</button>
            </form>
          </div>
        )}
      </div>
      {!enabled && <div class="card-body"><Notice>Deploy buttons are off: the GitHub App isn't configured (see panel/README.md).</Notice></div>}
      {enabled && !settings.workflow && <div class="card-body"><Notice>Set the workflow file in App settings below to enable deploys.</Notice></div>}
      {deploys.length === 0 ? (
        <div class="empty">No deploys from the panel yet.</div>
      ) : (
        <div class="table-scroll"><table>
          <thead><tr><th>#</th><th>What</th><th>Version</th><th>Status</th><th>By</th><th>When</th><th class="right"></th></tr></thead>
          <tbody>
            {deploys.map((d) => (
              <tr>
                <td class="muted">{d.id}</td>
                <td>{what(d)}</td>
                <td class="mono">{d.action === "rollback" ? <span class="muted">previous</span> : short(deployedVersion(d))}</td>
                <td>
                  <StatusPill d={d} />
                  {d.error && <div class="muted" style="max-width:320px;margin-top:4px">{d.error}</div>}
                </td>
                <td class="muted">{d.requestedBy}</td>
                <td class="muted nowrap">{ago(d.createdAt)}</td>
                <td class="right nowrap">
                  {d.runUrl && <a class="btn ghost sm" href={d.runUrl} target="_blank" rel="noopener noreferrer">Logs ↗</a>}
                  {ready && settings.kind === "container" && d.status === "completed" && d.conclusion === "success" && deployedVersion(d) && (
                    <form method="post" action={`${base}/redeploy/${d.id}`} class="inline">
                      <button class="ghost sm" title="Send this exact image again (rollback to this version)">Redeploy</button>
                    </form>
                  )}
                </td>
              </tr>
            ))}
          </tbody>
        </table></div>
      )}
      {ready && settings.kind === "static" && (
        <Sheet id="confirm-rollback" title="Roll back one release?" sub={<>The site switches back to the release before the live one. You can deploy again at any time.</>} action={`${base}/rollback`} submit="Roll back" destructive />
      )}
    </section>
    </>
  );
}

export function SettingsCard(props: { app: App; settings: AppSettings; servers: Server[] }) {
  const { app, settings, servers } = props;
  return (
    <section class="card">
      <div class="card-head"><div><h2>App settings</h2><p class="sub">What the Deploy button runs, and where.</p></div></div>
      <form method="post" action={`/apps/${app.name}/settings`}>
        <div class="card-body">
        <div class="fields">
        <div class="field">
          <label>Type</label>
          <select name="kind">
            <option value="container" selected={settings.kind === "container"}>Container (API, worker)</option>
            <option value="static" selected={settings.kind === "static"}>Static site</option>
          </select>
        </div>
        <div class="field"><label>Workflow file in {app.repo}</label><input name="workflow" class="mono" value={settings.workflow} placeholder="deploy-backend.yml" /></div>
        <div class="field"><label>Deploy branch <span class="muted">(empty = default)</span></label><input name="deployRef" class="mono" value={settings.deployRef} placeholder="main" /></div>
        <div class="field">
          <label>Server</label>
          <select name="serverId">
            <option value="">—</option>
            {servers.map((s) => <option value={s.id} selected={settings.serverId === s.id}>{s.name} ({s.arch})</option>)}
          </select>
        </div>
        </div>
        </div>
        <div class="card-foot"><button class="primary">Save settings</button></div>
      </form>
    </section>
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
      <Layout title="Servers" user={c.get("user")} nav="servers">
        <PageHead title="Servers" sub="Where apps run. The chip decides which runner builds an app's image.">
          {servers.length > 0 && <a class="btn primary" href="#add-server">Add server</a>}
        </PageHead>
        <Flash ok={c.req.query("ok")} err={c.req.query("err")} />
        <div class="card">
          {servers.length === 0 ? <Empty title="No servers yet" cta={["Add your first server", "#add-server"]}>Add a machine so apps have somewhere to run.</Empty> : (
            <div class="table-scroll"><table>
              <thead><tr><th>Name</th><th>Host</th><th>Chip</th><th>Apps</th><th>Note</th><th class="right"></th></tr></thead>
              <tbody>
                {servers.map((s) => (
                  <tr>
                    <td><b>{s.name}</b></td>
                    <td class="mono">{s.host}</td>
                    <td><span class="pill secondary">{s.arch}</span></td>
                    <td>{s.apps.length ? s.apps.map((a) => <a href={`/apps/${a}`} class="pill">{a}</a>) : <span class="muted">none</span>}</td>
                    <td class="muted">{s.note}</td>
                    <td class="right"><a class="btn sm" href={`/servers/${s.name}/access`}>SSH access</a></td>
                  </tr>
                ))}
              </tbody>
            </table></div>
          )}
        </div>
        <Sheet id="add-server" title="Add server" sub="A machine your apps deploy to over SSH." action="/servers" submit="Add server">
          <div class="fields">
            <div class="field"><label>Name</label><input name="name" placeholder="contabo-1" required pattern="[a-z0-9][a-z0-9._\-]*" /></div>
            <div class="field"><label>Host / IP</label><input name="host" class="mono" placeholder="203.0.113.10" required /></div>
            <div class="field">
              <label>Chip</label>
              <select name="arch"><option value="amd64">amd64 (Intel/AMD)</option><option value="arm64">arm64 (ARM)</option></select>
            </div>
            <div class="field"><label>Note <span class="muted">(optional)</span></label><input name="note" placeholder="Contabo, Germany" /></div>
          </div>
          <p class="hint">The chip decides which runner builds this server's images. Set up SSH access after adding it.</p>
        </Sheet>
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
    return c.redirect(back(`/apps/${app.name}`, "ok", `Deploy #${id} started for ${app.name}.`));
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
