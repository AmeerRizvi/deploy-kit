/** @jsxImportSource hono/jsx */
import { Hono } from "hono";
import { requireUser, type Env } from "../auth";
import type { Config } from "../config";
import { FormatError, parseDotenv } from "../envfile";
import { UserError, type App, type Store } from "../store";
import { deployedVersion, type DeployStore } from "../deploy-store";
import { isActive, type DeployService } from "../deploys";
import { ago, DeployCard, deployRoutes, SettingsCard, StatusPill } from "./deploy-ui";
import { back, Flash, guard as guardWith, Layout, when } from "./layout";

export function uiRoutes(cfg: Config, store: Store, ds: DeployStore, deploys: DeployService) {
  const ui = new Hono<Env>();
  ui.use("*", requireUser(cfg));
  ui.route("/", deployRoutes(cfg, store, ds, deploys));

  const guard = (fallback: (c: any) => string, fn: (c: any) => Promise<Response>) =>
    guardWith(fallback, fn, (e) => e instanceof UserError || e instanceof FormatError);

  async function loadApp(name: string): Promise<App> {
    const app = await store.getApp(name);
    if (!app) throw new UserError(`No app called ${name}`);
    return app;
  }

  // ---------- Apps ----------
  ui.get("/", async (c) => {
    const [rows, apps, servers] = await Promise.all([ds.dashboard(), store.listApps(), ds.listServers()]);
    const envs = new Map(apps.map((a) => [a.id, a]));
    const anyActive = rows.some((r) => r.last && isActive(r.last.status));
    return c.html(
      <Layout title="Apps" user={c.get("user")} refresh={anyActive && "/"}>
        <h1>Apps</h1>
        <p class="sub">Every app, where it runs, what's live.{anyActive && " Refreshing while deploys run…"}</p>
        <Flash ok={c.req.query("ok")} err={c.req.query("err")} />
        <div class="card">
          {rows.length === 0 ? (
            <p class="muted">No apps yet. Add the first one below.</p>
          ) : (
            <table>
              <thead><tr><th>App</th><th>Server</th><th>Live</th><th>Last deploy</th><th>Env</th><th></th></tr></thead>
              <tbody>
                {rows.map((a) => (
                  <tr>
                    <td><a href={`/apps/${a.name}`}><b>{a.name}</b></a><div class="muted mono" style="font-size:12px">{a.repo}</div></td>
                    <td>{a.serverName ? <>{a.serverName} <span class="pill">{a.arch}</span></> : <span class="muted">—</span>}</td>
                    <td class="mono">{a.live ? <>{deployedVersion(a.live)?.slice(0, 7) ?? "previous release"} <span class="muted">{ago(a.live.updatedAt)}</span></> : <span class="muted">—</span>}</td>
                    <td><StatusPill d={a.last} /></td>
                    <td>{(envs.get(a.id)?.envs ?? []).map((e) => <span class="pill">{e}</span>)} <span class="muted">{envs.get(a.id)?.secretCount ?? 0} values</span></td>
                    <td>
                      {deploys.enabled && a.workflow ? (
                        <form method="post" action={`/apps/${a.name}/deploy?from=home`} class="inline">
                          <button class="primary" disabled={!!a.last && isActive(a.last.status)}>Deploy</button>
                        </form>
                      ) : <span class="muted" title={deploys.enabled ? "Set the workflow in app settings" : "GitHub App not configured"}>—</span>}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}
        </div>
        <div class="card">
          <h2>Add app</h2>
          <form method="post" action="/apps">
            <div class="row">
              <div><label>Name</label><input name="name" placeholder="wabridge-api" required pattern="[a-z0-9][a-z0-9._-]*" /></div>
              <div><label>GitHub repo</label><input name="repo" class="mono" placeholder="joyboy-ae/wabridge" required /></div>
              <div>
                <label>Type</label>
                <select name="kind"><option value="container">Container</option><option value="static">Static site</option></select>
              </div>
            </div>
            <div class="row">
              <div><label>Workflow file (optional)</label><input name="workflow" class="mono" placeholder="deploy-backend.yml" /></div>
              <div>
                <label>Server (optional)</label>
                <select name="serverId"><option value="">—</option>{servers.map((sv) => <option value={sv.id}>{sv.name} ({sv.arch})</option>)}</select>
              </div>
              <div class="fit"><button class="primary">Add</button></div>
            </div>
          </form>
        </div>
      </Layout>,
    );
  });

  ui.post("/apps", guard(() => "/", async (c) => {
    const f = await c.req.parseBody();
    const app = await store.createApp(String(f.name ?? "").trim(), String(f.repo ?? "").trim(), c.get("user"));
    // Every app starts with prod, readable only by its own repo's production environment.
    await store.upsertEnv(app, "prod", [`repo:${app.repo}:environment:production`], c.get("user"));
    await ds.saveSettings(app, {
      kind: String(f.kind ?? "container") === "static" ? "static" : "container",
      workflow: String(f.workflow ?? "").trim(),
      deployRef: "",
      serverId: String(f.serverId ?? "") || null,
    }, c.get("user"));
    return c.redirect(back(`/apps/${app.name}`, "ok", `Created ${app.name} with a prod environment.`));
  }));

  // ---------- One app ----------
  ui.get("/apps/:name", async (c) => {
    const app = await store.getApp(c.req.param("name"));
    if (!app) return c.notFound();
    return appPage(c, app, c.req.query("env"));
  });

  async function appPage(c: any, app: App, envName: string | undefined, revealed?: { key: string; value: string }) {
    const envs = await store.listEnvs(app.id);
    const current = envs.find((e) => e.name === envName) ?? envs[0];
    const secrets = current ? await store.listSecrets(app, current.name) : [];
    const [settings, history, servers] = await Promise.all([ds.getSettings(app.id), ds.listDeploys(app.id), ds.listServers()]);
    const anyActive = history.some((d) => isActive(d.status));
    const base = `/apps/${app.name}`;
    c.header("Cache-Control", "no-store");

    return c.html(
      // Never auto-refresh a page showing a revealed value.
      <Layout title={app.name} user={c.get("user")} refresh={anyActive && !revealed && (current ? `${base}?env=${current.name}` : base)}>
        <p class="muted"><a href="/">Apps</a> /</p>
        <h1>{app.name}</h1>
        <p class="sub mono">{app.repo}</p>
        <Flash ok={c.req.query("ok")} err={c.req.query("err")} />

        <DeployCard app={app} settings={settings} deploys={history} enabled={deploys.enabled} />

        <h2 style="margin-top:24px">Environment variables</h2>
        <div class="tabs">
          {envs.map((e) => <a href={`${base}?env=${e.name}`} class={e.name === current?.name ? "on" : ""}>{e.name}</a>)}
        </div>

        {current && (
          <>
            <div class="card">
              <h2>Variables in {current.name}</h2>
              {secrets.length === 0 ? (
                <p class="muted">Nothing here yet. Add values or paste a .env file below.</p>
              ) : (
                <table>
                  <thead><tr><th>Key</th><th>Value</th><th>Version</th><th>Last change</th><th></th></tr></thead>
                  <tbody>
                    {secrets.map((s) => (
                      <tr>
                        <td class="mono"><b>{s.key}</b></td>
                        <td>
                          {revealed?.key === s.key ? (
                            <div class="reveal mono">{revealed.value}</div>
                          ) : (
                            <form method="post" action={`${base}/envs/${current.name}/secrets/${s.key}/reveal`} class="inline">
                              <span class="muted mono">••••••••</span> <button class="link">Reveal</button>
                            </form>
                          )}
                        </td>
                        <td>v{s.version}</td>
                        <td class="muted">{s.updatedBy}<br />{when(s.updatedAt)}</td>
                        <td>
                          <form method="post" action={`${base}/envs/${current.name}/secrets/${s.key}/delete`} class="inline">
                            <button class="danger">Delete</button>
                          </form>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              )}
            </div>

            <div class="grid2">
              <div class="card">
                <h2>Add or change one value</h2>
                <form method="post" action={`${base}/envs/${current.name}/secrets`}>
                  <label>Key</label><input name="key" class="mono" placeholder="DATABASE_URL" required pattern="[A-Za-z_][A-Za-z0-9_]*" />
                  <label>Value</label><textarea name="value" required></textarea>
                  <p><button class="primary">Save</button></p>
                </form>
              </div>
              <div class="card">
                <h2>Paste a .env file</h2>
                <form method="post" action={`${base}/envs/${current.name}/import`}>
                  <label>KEY=value lines. Existing keys are overwritten; others are left alone.</label>
                  <textarea name="dotenv" placeholder={"DATABASE_URL=postgres://...\nAPI_KEY=..."} style="min-height:132px"></textarea>
                  <p><button class="primary">Import</button></p>
                </form>
              </div>
            </div>

            <div class="card">
              <h2>Who can read {current.name}</h2>
              <form method="post" action={`${base}/envs`}>
                <input type="hidden" name="env" value={current.name} />
                <label>GitHub OIDC subjects, one per line. <code>*</code> matches anything.</label>
                <textarea name="subjects" class="mono">{current.allowedSubjects.join("\n")}</textarea>
                <p class="muted">
                  Deploy job: <code>repo:{app.repo}:environment:production</code> · Build job on main: <code>repo:{app.repo}:ref:refs/heads/main</code>
                </p>
                <p><button>Save access</button></p>
              </form>
            </div>
          </>
        )}

        <div class="card">
          <h2>Add environment</h2>
          <form method="post" action={`${base}/envs`} class="row">
            <div><label>Name</label><input name="env" placeholder="staging" required pattern="[a-z0-9][a-z0-9_-]*" /></div>
            <div><label>Readable by (OIDC subject)</label><input name="subjects" class="mono" value={`repo:${app.repo}:environment:staging`} /></div>
            <div class="fit"><button>Add</button></div>
          </form>
        </div>

        <SettingsCard app={app} settings={settings} servers={servers} />
      </Layout>,
    );
  }

  ui.post("/apps/:name/envs", guard((c) => `/apps/${c.req.param("name")}`, async (c) => {
    const app = await loadApp(c.req.param("name"));
    const f = await c.req.parseBody();
    const env = String(f.env ?? "").trim();
    const subjects = String(f.subjects ?? "").split(/\r?\n/).map((s) => s.trim()).filter(Boolean);
    await store.upsertEnv(app, env, subjects, c.get("user"));
    return c.redirect(back(`/apps/${app.name}?env=${env}`, "ok", `Saved access for ${env}.`));
  }));

  ui.post("/apps/:name/envs/:env/secrets", guard((c) => `/apps/${c.req.param("name")}?env=${c.req.param("env")}`, async (c) => {
    const app = await loadApp(c.req.param("name"));
    const env = c.req.param("env");
    const f = await c.req.parseBody();
    const key = String(f.key ?? "").trim();
    // Browsers submit textarea newlines as CRLF; store what the user meant.
    const value = String(f.value ?? "").replace(/\r\n/g, "\n");
    await store.setSecrets(app, env, { [key]: value }, c.get("user"));
    return c.redirect(back(`/apps/${app.name}?env=${env}`, "ok", `Saved ${key}.`));
  }));

  ui.post("/apps/:name/envs/:env/import", guard((c) => `/apps/${c.req.param("name")}?env=${c.req.param("env")}`, async (c) => {
    const app = await loadApp(c.req.param("name"));
    const env = c.req.param("env");
    const f = await c.req.parseBody();
    const entries = parseDotenv(String(f.dotenv ?? ""));
    if (Object.keys(entries).length === 0) throw new UserError("Nothing to import.");
    const n = await store.setSecrets(app, env, entries, c.get("user"));
    return c.redirect(back(`/apps/${app.name}?env=${env}`, "ok", `Imported ${n} values.`));
  }));

  ui.post("/apps/:name/envs/:env/secrets/:key/delete", guard((c) => `/apps/${c.req.param("name")}?env=${c.req.param("env")}`, async (c) => {
    const app = await loadApp(c.req.param("name"));
    const { env, key } = c.req.param();
    await store.deleteSecret(app, env, key, c.get("user"));
    return c.redirect(back(`/apps/${app.name}?env=${env}`, "ok", `Deleted ${key}.`));
  }));

  // Reveal is a POST so it can't be triggered by a link, and every reveal is audited.
  ui.post("/apps/:name/envs/:env/secrets/:key/reveal", guard((c) => `/apps/${c.req.param("name")}?env=${c.req.param("env")}`, async (c) => {
    const app = await loadApp(c.req.param("name"));
    const { env, key } = c.req.param();
    const values = await store.readEnv(app, env, c.get("user"), "secret.reveal", key);
    if (!(key in values)) throw new UserError(`No ${key} in ${env}.`);
    // Render the page directly (not a redirect) so the value never sits in a URL or history.
    return appPage(c, app, env, { key, value: values[key]! });
  }));

  // ---------- Audit ----------
  ui.get("/audit", async (c) => {
    const rows = await store.recentAudit();
    return c.html(
      <Layout title="Audit" user={c.get("user")}>
        <h1>Audit log</h1>
        <p class="sub">Every login, read, reveal and change. Values are never recorded.</p>
        <div class="card">
          <table>
            <thead><tr><th>When</th><th>Who</th><th>What</th><th>App / env</th><th>Detail</th></tr></thead>
            <tbody>
              {rows.map((r) => (
                <tr>
                  <td class="muted">{when(r.at)}</td>
                  <td class="mono">{r.actor}</td>
                  <td>{r.action}</td>
                  <td class="mono">{[r.app, r.env].filter(Boolean).join(" / ")}</td>
                  <td class="mono muted">{r.detail}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </Layout>,
    );
  });

  return ui;
}
