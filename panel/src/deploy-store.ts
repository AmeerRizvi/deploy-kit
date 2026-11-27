import type { SQL } from "bun";
import { NAME_RE, UserError, type App } from "./store";

export type Server = { id: string; name: string; host: string; arch: "amd64" | "arm64"; note: string };
export type AppSettings = { kind: "container" | "static"; workflow: string; deployRef: string; serverId: string | null };
export type Deploy = {
  id: number;
  appId: string;
  appName: string;
  repo: string;
  action: "deploy" | "redeploy" | "rollback";
  ref: string;
  tag: string;
  requestedBy: string;
  status: string;
  conclusion: string | null;
  runId: number | null;
  runUrl: string | null;
  headSha: string | null;
  error: string | null;
  createdAt: Date;
  updatedAt: Date;
};
export type DashboardRow = {
  id: string; name: string; repo: string; kind: string; workflow: string;
  serverName: string | null; arch: string | null;
  live: Deploy | null; last: Deploy | null;
};

/**
 * The version a deploy put live. A redeploy runs the workflow on the branch tip but ships the
 * image tag it was given, so its run's head_sha is NOT what went live. A static rollback goes
 * back one release, whose commit the panel doesn't know.
 */
export const deployedVersion = (d: Pick<Deploy, "action" | "tag" | "headSha">): string | null =>
  d.action === "redeploy" ? d.tag : d.action === "rollback" ? null : d.headSha;

/** Statuses that are still moving and need polling. */
export const ACTIVE = ["dispatching", "queued", "in_progress", "waiting", "requested", "pending"];
export const WORKFLOW_RE = /^[A-Za-z0-9_.-]+\.ya?ml$/;
export const REF_RE = /^[A-Za-z0-9_./-]+$/;

const toDeploy = (r: any): Deploy => ({
  id: Number(r.id), appId: r.app_id, appName: r.app_name, repo: r.repo, action: r.action, ref: r.ref, tag: r.tag,
  requestedBy: r.requested_by, status: r.status, conclusion: r.conclusion,
  runId: r.run_id == null ? null : Number(r.run_id), runUrl: r.run_url, headSha: r.head_sha, error: r.error,
  createdAt: r.created_at, updatedAt: r.updated_at,
});

const DEPLOY_COLS = `d.*, a.name as app_name, a.repo`;

export class DeployStore {
  constructor(private readonly sql: SQL) {}

  // ---------- servers ----------

  async listServers(): Promise<(Server & { apps: string[] })[]> {
    const rows = await this.sql`
      select s.*, coalesce((select string_agg(a.name, ',' order by a.name) from apps a where a.server_id = s.id), '') as apps
      from servers s order by s.name`;
    return rows.map((r: any) => ({ id: r.id, name: r.name, host: r.host, arch: r.arch, note: r.note, apps: String(r.apps).split(",").filter(Boolean) }));
  }

  async addServer(name: string, host: string, arch: string, note: string, actor: string) {
    if (!NAME_RE.test(name)) throw new UserError("Server name: lowercase letters, digits, . _ -");
    if (!/^[A-Za-z0-9][A-Za-z0-9.:-]*$/.test(host)) throw new UserError("Host must be an IP or hostname");
    if (arch !== "amd64" && arch !== "arm64") throw new UserError("Chip must be amd64 or arm64");
    const [dup] = await this.sql`select 1 from servers where name = ${name}`;
    if (dup) throw new UserError(`Server ${name} already exists`);
    await this.sql.begin(async (tx) => {
      await tx`insert into servers (name, host, arch, note) values (${name}, ${host}, ${arch}, ${note})`;
      await tx`insert into audit (actor, action, detail) values (${actor}, 'server.add', ${`${name} ${host} ${arch}`})`;
    });
  }

  // ---------- app settings ----------

  async getSettings(appId: string): Promise<AppSettings> {
    const [r] = await this.sql`select kind, workflow, deploy_ref, server_id from apps where id = ${appId}`;
    return { kind: r.kind, workflow: r.workflow, deployRef: r.deploy_ref, serverId: r.server_id };
  }

  async saveSettings(app: App, s: AppSettings, actor: string) {
    if (s.kind !== "container" && s.kind !== "static") throw new UserError("Type must be container or static");
    if (s.workflow && !WORKFLOW_RE.test(s.workflow)) throw new UserError("Workflow is a file name like deploy-backend.yml");
    if (s.deployRef && !REF_RE.test(s.deployRef)) throw new UserError("Branch name has invalid characters");
    if (s.serverId) {
      const [ok] = await this.sql`select 1 from servers where id = ${s.serverId}`;
      if (!ok) throw new UserError("Unknown server");
    }
    await this.sql.begin(async (tx) => {
      await tx`update apps set kind = ${s.kind}, workflow = ${s.workflow}, deploy_ref = ${s.deployRef}, server_id = ${s.serverId} where id = ${app.id}`;
      await tx`insert into audit (actor, action, app, detail) values (${actor}, 'app.settings', ${app.name}, ${`${s.kind} ${s.workflow} ${s.deployRef || "(default branch)"}`})`;
    });
  }

  // ---------- deploys ----------

  async createDeploy(app: App, action: Deploy["action"], ref: string, tag: string, actor: string): Promise<number> {
    const [r] = await this.sql.begin(async (tx) => {
      const rows = await tx`insert into deploys (app_id, action, ref, tag, requested_by) values (${app.id}, ${action}, ${ref}, ${tag}, ${actor}) returning id`;
      await tx`insert into audit (actor, action, app, detail) values (${actor}, ${`deploy.${action}`}, ${app.name}, ${tag ? `${ref} tag ${tag}` : ref})`;
      return rows;
    });
    return Number(r.id);
  }

  async getDeploy(id: number): Promise<Deploy | null> {
    const [r] = await this.sql.unsafe(`select ${DEPLOY_COLS} from deploys d join apps a on a.id = d.app_id where d.id = $1`, [id]);
    return r ? toDeploy(r) : null;
  }

  async listDeploys(appId: string, limit = 25): Promise<Deploy[]> {
    const rows = await this.sql.unsafe(
      `select ${DEPLOY_COLS} from deploys d join apps a on a.id = d.app_id where d.app_id = $1 order by d.id desc limit $2`,
      [appId, limit],
    );
    return rows.map(toDeploy);
  }

  async activeDeploys(): Promise<Deploy[]> {
    const rows = await this.sql.unsafe(
      // ACTIVE is a fixed list of plain words, so inlining it is safe (Bun doesn't bind JS arrays).
      `select ${DEPLOY_COLS} from deploys d join apps a on a.id = d.app_id
       where d.status in (${ACTIVE.map((s) => `'${s}'`).join(",")}) order by d.id`,
    );
    return rows.map(toDeploy);
  }

  async update(id: number, f: Partial<Pick<Deploy, "status" | "conclusion" | "runId" | "runUrl" | "headSha" | "error">>) {
    await this.sql`
      update deploys set
        status     = coalesce(${f.status ?? null}, status),
        conclusion = coalesce(${f.conclusion ?? null}, conclusion),
        run_id     = coalesce(${f.runId ?? null}::bigint, run_id),
        run_url    = coalesce(${f.runUrl ?? null}, run_url),
        head_sha   = coalesce(${f.headSha ?? null}, head_sha),
        error      = coalesce(${f.error ?? null}, error),
        updated_at = now()
      where id = ${id}`;
  }

  async findByRunId(runId: number): Promise<Deploy | null> {
    const [r] = await this.sql.unsafe(`select ${DEPLOY_COLS} from deploys d join apps a on a.id = d.app_id where d.run_id = $1`, [runId]);
    return r ? toDeploy(r) : null;
  }

  /** Run ids already claimed, so two quick deploys of one app don't grab the same run. */
  async claimedRunIds(appId: string): Promise<Set<number>> {
    const rows = await this.sql`select run_id from deploys where app_id = ${appId} and run_id is not null order by id desc limit 50`;
    return new Set(rows.map((r: any) => Number(r.run_id)));
  }

  async dashboard(): Promise<DashboardRow[]> {
    const apps = await this.sql`
      select a.id, a.name, a.repo, a.kind, a.workflow, s.name as server_name, s.arch
      from apps a left join servers s on s.id = a.server_id order by a.name`;
    const latest = await this.sql.unsafe(`
      select distinct on (d.app_id) ${DEPLOY_COLS} from deploys d join apps a on a.id = d.app_id
      order by d.app_id, d.id desc`);
    const live = await this.sql.unsafe(`
      select distinct on (d.app_id) ${DEPLOY_COLS} from deploys d join apps a on a.id = d.app_id
      where d.status = 'completed' and d.conclusion = 'success'
      order by d.app_id, d.id desc`);
    const byApp = (rows: any[]) => new Map(rows.map((r) => [r.app_id, toDeploy(r)]));
    const L = byApp(latest), V = byApp(live);
    return apps.map((a: any) => ({
      id: a.id, name: a.name, repo: a.repo, kind: a.kind, workflow: a.workflow,
      serverName: a.server_name, arch: a.arch, last: L.get(a.id) ?? null, live: V.get(a.id) ?? null,
    }));
  }
}
