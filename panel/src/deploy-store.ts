import type { SQL } from "bun";
import { NAME_RE, REPO_RE, UserError, type App } from "./store";

export type ServerKind = "ssh" | "postgres";
export type BillingCycle = "monthly" | "yearly" | "fixed";
/** What a server costs and when it renews (monthly/yearly) or ends (fixed). */
export type Billing = { cycle: BillingCycle; account: string; amount: number | null; currency: string; expiresOn: string | null };
/** The parts of a server only the Mac app edits. The web form leaves them alone. */
export type ServerDetails = { kind: ServerKind; notebook: string; billing: Billing | null };
export type Server = { id: string; name: string; host: string; arch: "amd64" | "arm64"; note: string; hostKeys: string } & ServerDetails;
/** A project documented by hand on a server, optionally linked to the Ops app it describes. */
export type Entry = {
  id: string; serverId: string; name: string; environment: string; location: string; notes: string; repo: string;
  appId: string | null; appName: string | null;
};
export type EntryInput = { name: string; environment: string; location: string; notes: string; repo: string; app: string };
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

const toServer = (r: any): Server => ({
  id: r.id, name: r.name, host: r.host, arch: r.arch, note: r.note, hostKeys: r.host_keys,
  kind: r.kind, notebook: r.notebook,
  billing: r.billing_cycle ? {
    cycle: r.billing_cycle, account: r.billing_account, currency: r.billing_currency, expiresOn: r.billing_expires_on,
    amount: r.billing_amount == null ? null : Number(r.billing_amount),
  } : null,
});

const isDay = (v: string) => {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(v)) return false;
  const d = new Date(`${v}T00:00:00Z`);
  return !Number.isNaN(d.getTime()) && d.toISOString().startsWith(v); // rejects 2026-02-30
};
const oneLine = (v: string, max: number, label: string) => {
  if (v.length > max) throw new UserError(`${label} is too long (${max} characters at most)`);
  if (/[\r\n]/.test(v)) throw new UserError(`${label} must be one line`);
};

function checkDetails(d: ServerDetails) {
  if (d.kind !== "ssh" && d.kind !== "postgres") throw new UserError("Type must be SSH or PostgreSQL");
  if (d.notebook.length > 100_000) throw new UserError("The notebook is too long (100,000 characters at most)");
  const b = d.billing;
  if (!b) return;
  if (!["monthly", "yearly", "fixed"].includes(b.cycle)) throw new UserError("Billing must be monthly, yearly or a fixed term");
  oneLine(b.account, 200, "Billing account");
  if (b.amount !== null && !(Number.isFinite(b.amount) && b.amount >= 0 && b.amount < 1e10)) throw new UserError("Cost must be a positive number");
  if (b.currency && !/^[A-Z]{3}$/.test(b.currency)) throw new UserError("Currency is a three-letter code like USD or EUR");
  if (b.amount !== null && !b.currency) throw new UserError("Pick the currency for the cost");
  if (b.expiresOn !== null && !isDay(b.expiresOn)) throw new UserError("Renewal date must be a real date (YYYY-MM-DD)");
}

function checkEntry(e: EntryInput) {
  if (!e.name || e.name.length > 120) throw new UserError("Project name: 1–120 characters");
  oneLine(e.name, 120, "Project name");
  oneLine(e.environment, 40, "Environment");
  oneLine(e.location, 500, "Location");
  if (e.notes.length > 20_000) throw new UserError("Project notes are too long (20,000 characters at most)");
  if (e.repo && !REPO_RE.test(e.repo)) throw new UserError("Repo must look like owner/name");
}

export class DeployStore {
  constructor(private readonly sql: SQL) {}

  // ---------- servers ----------

  async listServers(): Promise<(Server & { apps: string[] })[]> {
    const rows = await this.sql`
      select s.*, coalesce((select string_agg(a.name, ',' order by a.name) from apps a where a.server_id = s.id), '') as apps
      from servers s order by s.name`;
    return rows.map((r: any) => ({ ...toServer(r), apps: String(r.apps).split(",").filter(Boolean) }));
  }

  async getServer(id: string): Promise<Server | null> {
    const [r] = await this.sql`select * from servers where id = ${id}`;
    return r ? toServer(r) : null;
  }

  private async checkServer(name: string, host: string, arch: string, id: string | null) {
    if (!NAME_RE.test(name)) throw new UserError("Server name: lowercase letters, digits, . _ -");
    if (!/^[A-Za-z0-9][A-Za-z0-9.:-]*$/.test(host)) throw new UserError("Host must be an IP or hostname");
    if (arch !== "amd64" && arch !== "arm64") throw new UserError("Chip must be amd64 or arm64");
    const [dup] = await this.sql`select id from servers where name = ${name}`;
    if (dup && dup.id !== id) throw new UserError(`Server ${name} already exists`);
  }

  async addServer(name: string, host: string, arch: string, note: string, actor: string, details?: ServerDetails): Promise<string> {
    await this.checkServer(name, host, arch, null);
    const d = details ?? { kind: "ssh", notebook: "", billing: null };
    checkDetails(d);
    const id = crypto.randomUUID();
    await this.sql.begin(async (tx) => {
      await tx`insert into servers (id, name, host, arch, note) values (${id}, ${name}, ${host}, ${arch}, ${note})`;
      await this.writeDetails(tx, id, d);
      await tx`insert into audit (actor, action, detail) values (${actor}, 'server.add', ${`${name} ${host} ${arch} ${d.kind}`})`;
    });
    return id;
  }

  /** Without `details` (the web form), the type, notebook and billing stay as they are. */
  async updateServer(id: string, name: string, host: string, arch: string, note: string, actor: string, details?: ServerDetails) {
    await this.checkServer(name, host, arch, id);
    if (details) checkDetails(details);
    await this.sql.begin(async (tx) => {
      // A different host is a different machine: its old host key no longer applies.
      const [ok] = await tx`update servers set name = ${name}, arch = ${arch}, note = ${note}, host = ${host},
                              host_keys = case when host = ${host} then host_keys else '' end
                            where id = ${id} returning id`;
      if (!ok) throw new UserError("That server no longer exists");
      if (details) {
        if (details.kind === "postgres") {
          const apps = await tx`select name from apps where server_id = ${id} order by name`;
          if (apps.length) throw new UserError(`Apps deploy here (${apps.map((a: any) => a.name).join(", ")}), so it has to stay an SSH server`);
          const [access] = await tx`select 1 from server_access where server_id = ${id}`;
          if (access) throw new UserError("Remove this server's deploy access before making it a PostgreSQL server");
        }
        await this.writeDetails(tx, id, details);
      }
      await tx`insert into audit (actor, action, detail) values (${actor}, 'server.update', ${`${name} ${host} ${arch}${details ? ` ${details.kind}` : ""}`})`;
    });
  }

  private async writeDetails(tx: SQL, id: string, d: ServerDetails) {
    const b = d.billing;
    await tx`update servers set kind = ${d.kind}, notebook = ${d.notebook},
               billing_cycle = ${b?.cycle ?? null}, billing_account = ${b?.account ?? ""}, billing_amount = ${b?.amount ?? null},
               billing_currency = ${b?.currency ?? ""}, billing_expires_on = ${b?.expiresOn ?? null}
             where id = ${id}`;
  }

  // ---------- hand-documented projects ----------

  async listEntries(): Promise<Entry[]> {
    const rows = await this.sql`
      select e.*, a.name as app_name from server_entries e left join apps a on a.id = e.app_id
      order by lower(e.name), e.created_at`;
    return rows.map((r: any) => ({
      id: r.id, serverId: r.server_id, name: r.name, environment: r.environment, location: r.location,
      notes: r.notes, repo: r.repo, appId: r.app_id, appName: r.app_name,
    }));
  }

  /** The linked app must deploy to this server, and each app gets at most one entry. */
  private async linkedApp(tx: SQL, serverId: string, app: string, entryId: string | null): Promise<string | null> {
    if (!app) return null;
    const [a] = await tx`select id, server_id from apps where name = ${app}`;
    if (!a) throw new UserError(`There's no Ops app called ${app}`);
    if (a.server_id !== serverId) throw new UserError(`${app} doesn't deploy to this server`);
    const [taken] = await tx`select name from server_entries where app_id = ${a.id} and id is distinct from ${entryId}`;
    if (taken) throw new UserError(`${app} is already described by “${taken.name}”`);
    return a.id;
  }

  async addEntry(serverId: string, e: EntryInput, actor: string): Promise<string> {
    checkEntry(e);
    return this.sql.begin(async (tx) => {
      const [s] = await tx`select name from servers where id = ${serverId}`;
      if (!s) throw new UserError("That server no longer exists");
      const appId = await this.linkedApp(tx, serverId, e.app, null);
      const [r] = await tx`insert into server_entries (server_id, name, environment, location, notes, repo, app_id)
                           values (${serverId}, ${e.name}, ${e.environment}, ${e.location}, ${e.notes}, ${e.repo}, ${appId}) returning id`;
      await tx`insert into audit (actor, action, detail) values (${actor}, 'server.entry.add', ${`${s.name}: ${e.name}`})`;
      return r.id as string;
    });
  }

  async updateEntry(serverId: string, id: string, e: EntryInput, actor: string) {
    checkEntry(e);
    await this.sql.begin(async (tx) => {
      const appId = await this.linkedApp(tx, serverId, e.app, id);
      const [r] = await tx`update server_entries set name = ${e.name}, environment = ${e.environment}, location = ${e.location},
                             notes = ${e.notes}, repo = ${e.repo}, app_id = ${appId}
                           where id = ${id} and server_id = ${serverId} returning id`;
      if (!r) throw new UserError("That project no longer exists");
      await tx`insert into audit (actor, action, detail)
               select ${actor}, 'server.entry.update', s.name || ': ' || ${e.name} from servers s where s.id = ${serverId}`;
    });
  }

  async removeEntry(serverId: string, id: string, actor: string) {
    await this.sql.begin(async (tx) => {
      const [r] = await tx`delete from server_entries e using servers s
                           where e.id = ${id} and e.server_id = ${serverId} and s.id = e.server_id returning s.name as server, e.name`;
      if (r) await tx`insert into audit (actor, action, detail) values (${actor}, 'server.entry.remove', ${`${r.server}: ${r.name}`})`;
    });
  }

  async removeServer(id: string, actor: string) {
    await this.sql.begin(async (tx) => {
      const apps = await tx`select name from apps where server_id = ${id} order by name`;
      if (apps.length) throw new UserError(`Still used by ${apps.map((a: any) => a.name).join(", ")}. Move those apps to another server first.`);
      const [s] = await tx`delete from servers where id = ${id} returning name`;
      if (s) await tx`insert into audit (actor, action, detail) values (${actor}, 'server.remove', ${s.name})`;
    });
  }

  /** `host` is the address the key was seen on, in case the server was edited while connecting. */
  async pinHostKeys(id: string, host: string, knownHosts: string, actor: string) {
    const keys = knownHosts.replace(/\r\n?/g, "\n").trim();
    if (!keys || keys.length > 16_384 || !keys.split("\n").every((l) => /^\S+ (ssh|ecdsa|sk)-\S+ [A-Za-z0-9+/=]+( .*)?$/.test(l))) throw new UserError("Not a valid host key");
    await this.sql.begin(async (tx) => {
      const [s] = await tx`update servers set host_keys = ${`${keys}\n`} where id = ${id} and host = ${host} and host_keys = '' returning name`;
      if (s) await tx`insert into audit (actor, action, detail) values (${actor}, 'server.hostkey.pin', ${s.name})`;
    });
  }

  async forgetHostKeys(id: string, actor: string) {
    await this.sql.begin(async (tx) => {
      const [s] = await tx`update servers set host_keys = '' where id = ${id} returning name`;
      if (s) await tx`insert into audit (actor, action, detail) values (${actor}, 'server.hostkey.forget', ${s.name})`;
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
      const [srv] = await this.sql`select kind from servers where id = ${s.serverId}`;
      if (!srv) throw new UserError("Unknown server");
      if (srv.kind !== "ssh") throw new UserError("Apps deploy to SSH servers, not PostgreSQL servers");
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
