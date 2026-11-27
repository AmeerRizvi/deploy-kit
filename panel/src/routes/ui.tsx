/** @jsxImportSource hono/jsx */
import { Hono } from "hono";
import { requireUser, type Env } from "../auth";
import type { Config } from "../config";
import { FormatError, parseDotenv } from "../envfile";
import { UserError, type App, type Store } from "../store";
import { type DeployStore } from "../deploy-store";
import { isActive, type DeployService } from "../deploys";
import { DeployCard, deployRoutes, SettingsCard } from "./deploy-ui";
import { back, Flash, guard as guardWith, Layout, when } from "./layout";
import { deploymentUi } from "./deployment-ui";
import { groupProjects, projectPath, ProjectApps } from "./projects";

export function uiRoutes(cfg: Config, store: Store, ds: DeployStore, deploys: DeployService) {
  const ui = new Hono<Env>();
  ui.use("*", requireUser(cfg));
  ui.route("/", deployRoutes(cfg, store, ds, deploys));
  ui.route("/", deploymentUi(cfg, store, ds));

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
    const projects = groupProjects(rows);
    const anyActive = rows.some((r) => r.last && isActive(r.last.status));
    return c.html(
      <Layout title="Projects" user={c.get("user")} refresh={anyActive && "/"}>
        <h1>Projects</h1>
        <p class="sub">Repositories and their apps, workflows, environments, and live versions.{anyActive && " Refreshing while deploys run…"}</p>
        <Flash ok={c.req.query("ok")} err={c.req.query("err")} />
        {projects.length === 0 && <div class="card"><p class="muted">No projects yet. Add an app and its GitHub repository below.</p></div>}
        {projects.map(project => <section class="card">
          <div class="project-heading">
            <div><h2><a href={projectPath(project.repo)}>{project.name}</a> <span class="pill">{project.apps.length} {project.apps.length === 1 ? 'app' : 'apps'}</span></h2><p class="sub mono">{project.repo}</p></div>
            <a href={projectPath(project.repo)}>Open project →</a>
          </div>
          <ProjectApps rows={project.apps} apps={apps} enabled={deploys.enabled} />
        </section>)}
        <div class="card">
          <h2>Add app to a project</h2>
          <form method="post" action="/apps">
            <div class="row">
              <div><label>Name</label><input name="name" placeholder="wabridge-api" required pattern="[a-z0-9][a-z0-9._-]*" /></div>
              <div><label>Project / GitHub repository</label><input name="repo" class="mono" placeholder="joyboy-ae/wabridge" value={c.req.query("repo") ?? ""} required /></div>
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

  ui.get("/projects/:owner/:repo", async (c) => {
    const repo = `${c.req.param('owner')}/${c.req.param('repo')}`;
    const [rows, apps] = await Promise.all([ds.dashboard(), store.listApps()]);
    const project = groupProjects(rows).find(p => p.repo.toLowerCase() === repo.toLowerCase());
    if (!project) return c.notFound();
    const path = projectPath(project.repo);
    const active = project.apps.some(a => a.last && isActive(a.last.status));
    return c.html(<Layout title={project.name} user={c.get('user')} refresh={active && path}>
      <p class="muted"><a href="/">Projects</a> /</p>
      <h1>{project.name}</h1><p class="sub mono">{project.repo}</p>
      <div class="project-heading"><p>Each app has its own deployment history and environment values.</p><a href={`/?repo=${encodeURIComponent(project.repo)}`}>Add app</a></div>
      <section class="card"><h2>Apps &amp; deployment workflows</h2><ProjectApps rows={project.apps} apps={apps} enabled={deploys.enabled} /></section>
      <section class="card"><h2>Repository workflows</h2><p>Builds, checks, and other workflows are available in GitHub Actions. App deployment workflows are linked above.</p><a href={`https://github.com/${project.repo}/actions`} target="_blank" rel="noopener noreferrer">View all workflows in GitHub →</a></section>
    </Layout>);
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
        <p class="muted"><a href="/">Projects</a> / <a href={projectPath(app.repo)}>{app.repo.split("/")[1]}</a> /</p>
        <h1>{app.name}</h1>
        <p class="sub mono">{app.repo}</p>
        <Flash ok={c.req.query("ok")} err={c.req.query("err")} />

        <p><a href={`${base}/deployment`}>Deployment settings →</a></p>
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
                  Use the exact subject from GitHub. Immutable subjects include owner and repository IDs (<code>owner@123/repo@456</code>). Legacy deploy job: <code>repo:{app.repo}:environment:production</code> · Build job on main: <code>repo:{app.repo}:ref:refs/heads/main</code>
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
