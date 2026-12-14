/** @jsxImportSource hono/jsx */
import { Hono } from "hono";
import { requireUser, type Env } from "../auth";
import type { Config } from "../config";
import { FormatError, parseDotenv } from "../envfile";
import { UserError, type App, type Store } from "../store";
import { type DeployStore } from "../deploy-store";
import { isActive, type DeployService } from "../deploys";
import { DeployCard, deployRoutes, SettingsCard, stuck } from "./deploy-ui";
import type { Deploy } from "../deploy-store";

/** Reload every 5 s while something runs; every 30 s when everything "running" is stuck waiting to start. */
const every = (ds: (Deploy | null)[]) => (ds.some((d) => d && isActive(d.status) && !stuck(d)) ? 5 : 30);
import { back, Card, Empty, Flash, Group, guard as guardWith, Layout, Notice, PageHead, Sheet, Stats, Tab, when } from "./layout";
import { deploymentUi } from "./deployment-ui";
import { appStats, groupProjects, projectPath, ProjectApps } from "./projects";

/** The one place to add an app: a sheet opened from "+ Add app". repo pre-fills the repository. */
function AddAppSheet(props: { servers: { id: string; name: string; arch: string }[]; repo?: string }) {
  return (
    <Sheet id="add-app" title="Add app" sub="One deployable part of a repository: an API, a site, a worker." action="/apps" submit="Add app">
      <div class="fields">
        <div class="field"><label>Name</label><input name="name" placeholder="wabridge-api" required pattern="[a-z0-9][a-z0-9._\-]*" /></div>
        <div class="field"><label>GitHub repository</label><input name="repo" class="mono" placeholder="joyboy-ae/wabridge" value={props.repo ?? ""} required /></div>
        <div class="field">
          <label>Type</label>
          <select name="kind"><option value="container">Container</option><option value="static">Static site</option></select>
        </div>
        <div class="field">
          <label>Server <span class="muted">(optional)</span></label>
          <select name="serverId"><option value="">—</option>{props.servers.map((sv) => <option value={sv.id}>{sv.name} ({sv.arch})</option>)}</select>
        </div>
      </div>
      <div class="field"><label>Workflow file <span class="muted">(optional)</span></label><input name="workflow" class="mono" placeholder="deploy-backend.yml" /></div>
      <p class="hint">It starts with a <b>prod</b> environment. You can add more later.</p>
    </Sheet>
  );
}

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
      <Layout title="Projects" user={c.get("user")} refresh={anyActive && "/"} refreshEvery={every(rows.map((r) => r.last))}>
        <PageHead title="Projects" sub={<>Every repository, its apps, and what's live.{anyActive && " Updates itself while deploys run."}</>}>
          {projects.length > 0 && <a class="btn primary" href="#add-app">Add app</a>}
        </PageHead>
        <Flash ok={c.req.query("ok")} err={c.req.query("err")} />
        {rows.length > 0 && <Stats items={[
          { label: "Projects", value: projects.length },
          ...appStats(rows),
        ]} />}
        {!deploys.enabled && <Notice>Deploy buttons are off until the GitHub App is configured. Deploys still run from GitHub.</Notice>}
        {projects.length === 0 && <div class="card"><Empty title="No projects yet" cta={["Add your first app", "#add-app"]}>A project appears when you add an app from its GitHub repository.</Empty></div>}
        {projects.map(project => (
          <Card
            flush
            title={<><a href={projectPath(project.repo)}>{project.name}</a> <span class="pill secondary">{project.apps.length} {project.apps.length === 1 ? 'app' : 'apps'}</span></>}
            sub={<span class="mono">{project.repo}</span>}
            actions={<a class="btn sm" href={projectPath(project.repo)}>Open project</a>}
          >
            <ProjectApps rows={project.apps} apps={apps} />
          </Card>
        ))}
        <AddAppSheet servers={servers} repo={c.req.query("repo")} />
      </Layout>,
    );
  });

  ui.get("/projects/:owner/:repo", async (c) => {
    const repo = `${c.req.param('owner')}/${c.req.param('repo')}`;
    const [rows, apps, servers] = await Promise.all([ds.dashboard(), store.listApps(), ds.listServers()]);
    const project = groupProjects(rows).find(p => p.repo.toLowerCase() === repo.toLowerCase());
    if (!project) return c.notFound();
    const path = projectPath(project.repo);
    const active = project.apps.some(a => a.last && isActive(a.last.status));
    return c.html(<Layout title={project.name} user={c.get('user')} refresh={active && path} refreshEvery={every(project.apps.map(a => a.last))} crumbs={[["Projects", "/"]]}>
      <PageHead title={project.name} sub={<span class="mono">{project.repo}</span>}>
        <a class="btn" href={`https://github.com/${project.repo}/actions`} target="_blank" rel="noopener noreferrer">GitHub Actions ↗</a>
        <a class="btn primary" href="#add-app">Add app</a>
      </PageHead>
      <Stats items={appStats(project.apps)} />
      <Card flush title="Apps" sub="Each app has its own deploys and environment variables.">
        <ProjectApps rows={project.apps} apps={apps} />
      </Card>
      <AddAppSheet servers={servers} repo={project.repo} />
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
    const editKey = c.req.query("edit");
    const editing = secrets.some((s) => s.key === editKey) ? editKey : undefined;
    c.header("Cache-Control", "no-store");

    return c.html(
      // Never auto-refresh a page showing a revealed value.
      <Layout title={app.name} user={c.get("user")} refresh={anyActive && !revealed && (current ? `${base}?env=${current.name}` : base)} refreshEvery={every(history)} crumbs={[["Projects", "/"], [app.repo.split("/")[1]!, projectPath(app.repo)]]}>
        <PageHead
          title={app.name}
          sub={<><span class="mono">{app.repo}</span> · {settings.kind === "static" ? "Static site" : "Container"}</>}
        >
          <Group label="App" items={[
            ["Deployment settings", `${base}/deployment`],
            ...(settings.workflow ? [["Workflow ↗", `https://github.com/${app.repo}/actions/workflows/${settings.workflow}`, true] as [string, string, boolean]] : []),
          ]} />
        </PageHead>
        <Flash ok={c.req.query("ok")} err={c.req.query("err")} />

        <DeployCard app={app} settings={settings} deploys={history} enabled={deploys.enabled} />

        <div class="section-title">
          <h2>Environment variables</h2>
          <div class="actions">
            <div class="tabs" role="tablist" aria-label="Environments">
              {envs.map((e) => <Tab href={`${base}?env=${e.name}`} selected={e.name === current?.name}>{e.name}</Tab>)}
            </div>
            <a class="btn sm" href="#add-env">New environment</a>
          </div>
        </div>

        {current && (
          <>
            <Card flush title={<>Variables in {current.name} <span class="pill secondary">{secrets.length}</span></>} sub="Encrypted at rest. Every reveal is recorded in the audit log."
              actions={secrets.length > 0 && <><a class="btn sm" href="#import-env">Import .env</a><a class="btn sm primary" href="#set-var">Add variable</a></>}>
              {secrets.length === 0 ? (
                <Empty title={`No variables in ${current.name} yet`} cta={["Add variable", "#set-var"]}>Add them one at a time, or <a href="#import-env">paste a .env file</a>.</Empty>
              ) : (
                <div class="table-scroll"><table>
                  <thead><tr><th>Key</th><th>Value</th><th>Version</th><th>Last change</th><th class="right"></th></tr></thead>
                  <tbody>
                    {secrets.map((s) => (
                      <tr>
                        <td class="mono"><b>{s.key}</b></td>
                        <td style="max-width:420px">
                          {revealed?.key === s.key ? (
                            <div class="reveal mono">{revealed.value}</div>
                          ) : (
                            <form method="post" action={`${base}/envs/${current.name}/secrets/${s.key}/reveal`} class="inline">
                              <span class="masked mono">••••••••</span><button class="ghost sm">Reveal</button>
                            </form>
                          )}
                        </td>
                        <td class="muted">v{s.version}</td>
                        <td class="muted nowrap">{s.updatedBy}<div class="muted">{when(s.updatedAt)}</div></td>
                        <td class="right nowrap">
                          <a class="btn ghost sm" href={`${base}?env=${current.name}&edit=${s.key}#set-var`}>Edit</a>
                          <form method="post" action={`${base}/envs/${current.name}/secrets/${s.key}/delete`} class="inline">
                            <button class="ghost sm danger-text">Delete</button>
                          </form>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table></div>
              )}
            </Card>

            <Card title={`Who can read ${current.name}`} sub="GitHub workflows allowed to fetch these values, by OIDC subject.">
              <form method="post" action={`${base}/envs`}>
                <input type="hidden" name="env" value={current.name} />
                <div class="field">
                  <label>Subjects, one per line</label>
                  <textarea name="subjects" class="mono">{current.allowedSubjects.join("\n")}</textarea>
                  <p class="hint">
                    Use the exact subject from GitHub; <code>*</code> matches anything. Deploy job: <code>repo:{app.repo}:environment:production</code> · Build job on main: <code>repo:{app.repo}:ref:refs/heads/main</code>
                  </p>
                </div>
                <button class="primary">Save access</button>
              </form>
            </Card>

            <Sheet id="set-var" title={editing ? <>Change <span class="mono">{editing}</span></> : `Add variable to ${current.name}`} sub="Saving an existing key creates a new version." action={`${base}/envs/${current.name}/secrets`} submit={editing ? "Save new value" : "Add variable"}>
              <div class="field"><label>Key</label><input name="key" class="mono" placeholder="DATABASE_URL" required pattern="[A-Za-z_][A-Za-z0-9_]*" value={editing ?? ""} readonly={!!editing} /></div>
              <div class="field"><label>Value</label><textarea name="value" required placeholder={editing ? "New value (the current one is never shown here)" : ""}></textarea></div>
            </Sheet>
            <Sheet id="import-env" wide title={`Import into ${current.name}`} sub="Existing keys are overwritten; other keys are left alone." action={`${base}/envs/${current.name}/import`} submit="Import">
              <div class="field"><label>KEY=value lines</label><textarea name="dotenv" required placeholder={"DATABASE_URL=postgres://...\nAPI_KEY=..."} style="min-height:200px"></textarea></div>
            </Sheet>
          </>
        )}

        <SettingsCard app={app} settings={settings} servers={servers} />
        <Sheet id="add-env" title="New environment" sub="For example staging, with its own variables and access." action={`${base}/envs`} submit="Create environment">
          <div class="field"><label>Name</label><input name="env" placeholder="staging" required pattern="[a-z0-9][a-z0-9_\-]*" /></div>
          <div class="field"><label>Readable by (OIDC subject)</label><input name="subjects" class="mono" value={`repo:${app.repo}:environment:staging`} />
            <p class="hint">You can change who can read it later.</p></div>
        </Sheet>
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
    // A page at a time (the newest first): a long log rendered at once is slow to scroll and to draw.
    const PAGE = 50;
    const before = Number(c.req.query("before")) || undefined;
    const fetched = await store.recentAudit(PAGE + 1, before);
    const rows = fetched.slice(0, PAGE);
    const older = fetched.length > PAGE ? `/audit?before=${rows[rows.length - 1]!.id}` : null;
    return c.html(
      <Layout title="Audit" user={c.get("user")} nav="audit">
        <PageHead title="Audit log" sub="Every login, read, reveal and change. Values are never recorded.">
          {before && <a class="btn sm" href="/audit">Newest</a>}
          {older && <a class="btn sm" href={older}>Older</a>}
        </PageHead>
        <div class="card">
          <div class="table-scroll"><table>
            <thead><tr><th>When</th><th>Who</th><th>What</th><th>App / env</th><th>Detail</th></tr></thead>
            <tbody>
              {rows.map((r) => (
                <tr>
                  <td class="muted nowrap">{when(r.at)}</td>
                  <td class="mono">{r.actor}</td>
                  <td>{r.action}</td>
                  <td class="mono">{[r.app, r.env].filter(Boolean).join(" / ")}</td>
                  <td class="mono muted">{r.detail}</td>
                </tr>
              ))}
            </tbody>
          </table></div>
          {rows.length === 0 && <div class="empty">No entries{before ? " older than this" : " yet"}.</div>}
          {older && <div class="card-foot"><a class="btn sm" href={older}>Older entries</a></div>}
        </div>
        
      </Layout>,
    );
  });

  return ui;
}
