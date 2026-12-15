import { createPrivateKey } from "node:crypto";
import { SQL } from "bun";
import { decryptValue, encryptValue, newDataKey, unwrapDataKey } from "./crypto";

export type App = { id: string; name: string; repo: string };
export type ServerAdmin = { user: string; port: number; auth: "password" | "key"; password: string; privateKey: string; passphrase: string };
export type AppEnv = { name: string; allowedSubjects: string[] };
export type SecretRow = { key: string; version: number; updatedBy: string; updatedAt: Date };
export type AuditRow = { id: number; at: Date; actor: string; action: string; app: string | null; env: string | null; detail: string | null };

export const KEY_RE = /^[A-Za-z_][A-Za-z0-9_]*$/;
export const NAME_RE = /^[a-z0-9][a-z0-9._-]*$/;
export const ENV_RE = /^[a-z0-9][a-z0-9_-]*$/;
export const REPO_RE = /^[A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+$/;

// Browsers submit textareas with \r\n, and OpenSSH refuses its own key format with \r in it
// ("invalid format"). Store and hand out keys with plain \n.
const unixLines = (v: string) => v.replace(/\r\n?/g, "\n");

export class Store {
  constructor(readonly sql: SQL, private readonly master: Buffer) {}

  static async open(url: string, master: Buffer): Promise<Store> {
    const sql = new SQL(url);
    await sql.unsafe(await Bun.file(new URL("./schema.sql", import.meta.url)).text());
    return new Store(sql, master);
  }

  close() {
    return this.sql.close();
  }

  async setServerAccess(serverId: string, access: { user: string; port: number; privateKey: string; knownHosts: string }, actor: string) {
    access = { ...access, privateKey: unixLines(access.privateKey), knownHosts: unixLines(access.knownHosts) };
    if (!/^[A-Za-z_][A-Za-z0-9_-]*$/.test(access.user) || !Number.isInteger(access.port) || access.port < 1 || access.port > 65535) throw new UserError("Invalid SSH user or port");
    if (!access.knownHosts.trim()) throw new UserError("Pinned SSH host keys are required");
    if (!access.privateKey.trim()) throw new UserError("SSH private key is required");
    const [srv] = await this.sql`select kind from servers where id = ${serverId}`;
    if (srv?.kind === "postgres") throw new UserError("PostgreSQL servers don't take deploy access");
    // OpenSSH keys are validated by ssh-keygen during import; PEM keys can be validated here.
    if (!access.privateKey.includes('BEGIN OPENSSH PRIVATE KEY')) {
      try { createPrivateKey(access.privateKey); } catch { throw new UserError("Use an unencrypted SSH private key"); }
    }
    const scope = `server:${serverId}`;
    const wrapped = newDataKey(this.master, scope);
    const dk = unwrapDataKey(this.master, wrapped, scope);
    const payload = encryptValue(dk, scope, 'ssh', 'access', JSON.stringify(access));
    await this.sql.begin(async tx => {
      await tx`insert into server_access (server_id,data_key,payload,updated_by) values (${serverId},${wrapped},${payload},${actor}) on conflict (server_id) do update set data_key=excluded.data_key,payload=excluded.payload,updated_by=excluded.updated_by,updated_at=now()`;
      await tx`insert into audit (actor,action,detail) values (${actor},'server.access.set',${serverId})`;
    });
  }

  async getServerAccess(serverId: string): Promise<{user:string;port:number;privateKey:string;knownHosts:string}|null> {
    const [row] = await this.sql`select data_key,payload from server_access where server_id=${serverId}`;
    if (!row) return null;
    const scope = `server:${serverId}`;
    const dk = unwrapDataKey(this.master,row.data_key,scope);
    const access = JSON.parse(decryptValue(dk,scope,'ssh','access',row.payload));
    // Keys saved before line endings were normalised may still hold \r\n from the browser.
    return { ...access, privateKey: unixLines(access.privateKey), knownHosts: unixLines(access.knownHosts) };
  }

  async serversWithDeployAccess(): Promise<Set<string>> {
    return new Set((await this.sql`select server_id from server_access`).map((r: any) => r.server_id));
  }

  // ---------- admin logins (Mac app only, never given to CI) ----------

  async listServerAdmins(): Promise<Map<string, Pick<ServerAdmin, "user" | "port" | "auth">>> {
    const rows = await this.sql`select server_id, ssh_user, ssh_port, auth from server_admin`;
    return new Map(rows.map((r: any) => [r.server_id, { user: r.ssh_user, port: r.ssh_port, auth: r.auth }]));
  }

  /** A blank password or key keeps the saved one, as long as the login type stays the same. */
  async setServerAdmin(serverId: string, next: ServerAdmin, actor: string) {
    const [srv] = await this.sql`select kind from servers where id = ${serverId}`;
    const postgres = srv?.kind === "postgres";
    // The first character matters: ssh would read a user starting with "-" as an option.
    // Older Azure PostgreSQL logins look like user@servername.
    if (!(postgres ? /^[A-Za-z_][A-Za-z0-9_.@-]*$/ : /^[A-Za-z_][A-Za-z0-9_.-]*$/).test(next.user)) throw new UserError(postgres ? "Invalid database user" : "Invalid SSH user");
    if (postgres && next.auth !== "password") throw new UserError("PostgreSQL servers sign in with a password");
    if (!Number.isInteger(next.port) || next.port < 1 || next.port > 65535) throw new UserError("Port must be 1–65535");
    const old = await this.getServerAdmin(serverId);
    const kept = old?.auth === next.auth ? old : null;
    let secret: Pick<ServerAdmin, "password" | "privateKey" | "passphrase">;
    if (next.auth === "password") {
      const password = next.password || kept?.password || "";
      if (!password) throw new UserError("Enter the password");
      if (/[\r\n]/.test(password)) throw new UserError("The password can't contain line breaks");
      secret = { password, privateKey: "", passphrase: "" };
    } else {
      const fresh = unixLines(next.privateKey).trim();
      if (fresh && !/^-----BEGIN [A-Z ]*PRIVATE KEY-----/.test(fresh)) throw new UserError("That doesn't look like an SSH private key");
      if (!fresh && !kept) throw new UserError("Add the SSH private key");
      secret = fresh
        ? { password: "", privateKey: `${fresh}\n`, passphrase: next.passphrase }
        : { password: "", privateKey: kept!.privateKey, passphrase: next.passphrase || kept!.passphrase };
    }
    const scope = `server-admin:${serverId}`;
    const wrapped = newDataKey(this.master, scope);
    const payload = encryptValue(unwrapDataKey(this.master, wrapped, scope), scope, "ssh", "admin", JSON.stringify(secret));
    await this.sql.begin(async (tx) => {
      await tx`insert into server_admin (server_id, ssh_user, ssh_port, auth, data_key, payload, updated_by)
               values (${serverId}, ${next.user}, ${next.port}, ${next.auth}, ${wrapped}, ${payload}, ${actor})
               on conflict (server_id) do update set ssh_user = excluded.ssh_user, ssh_port = excluded.ssh_port, auth = excluded.auth,
                 data_key = excluded.data_key, payload = excluded.payload, updated_by = excluded.updated_by, updated_at = now()`;
      await tx`insert into audit (actor, action, detail) values (${actor}, 'server.admin.set', ${serverId})`;
    });
  }

  async getServerAdmin(serverId: string): Promise<ServerAdmin | null> {
    const [r] = await this.sql`select ssh_user, ssh_port, auth, data_key, payload from server_admin where server_id = ${serverId}`;
    if (!r) return null;
    const scope = `server-admin:${serverId}`;
    const secret = JSON.parse(decryptValue(unwrapDataKey(this.master, r.data_key, scope), scope, "ssh", "admin", r.payload));
    return { user: r.ssh_user, port: r.ssh_port, auth: r.auth, ...secret };
  }

  // ---------- apps ----------

  async listApps(): Promise<(App & { envs: string[]; secretCount: number })[]> {
    const rows = await this.sql`
      select a.id, a.name, a.repo,
             coalesce((select string_agg(e.name, ',' order by e.name) from app_envs e where e.app_id = a.id), '') as envs,
             (select count(*)::int from secrets s where s.app_id = a.id) as secret_count
      from apps a order by a.name`;
    return rows.map((r: any) => ({
      id: r.id, name: r.name, repo: r.repo, secretCount: r.secret_count,
      envs: String(r.envs).split(",").filter(Boolean),
    }));
  }

  async getApp(name: string): Promise<App | null> {
    const [r] = await this.sql`select id, name, repo from apps where name = ${name}`;
    return r ? { id: r.id, name: r.name, repo: r.repo } : null;
  }

  async createApp(name: string, repo: string, actor: string): Promise<App> {
    if (!NAME_RE.test(name)) throw new UserError("App name: lowercase letters, digits, . _ -");
    if (!REPO_RE.test(repo)) throw new UserError("Repo must look like owner/name");
    if (await this.getApp(name)) throw new UserError(`App ${name} already exists`);
    const id = crypto.randomUUID();
    await this.sql.begin(async (tx) => {
      await tx`insert into apps (id, name, repo, data_key) values (${id}, ${name}, ${repo}, ${newDataKey(this.master, id)})`;
      await tx`insert into audit (actor, action, app, detail) values (${actor}, 'app.create', ${name}, ${repo})`;
    });
    return { id, name, repo };
  }

  // ---------- environments ----------

  async listEnvs(appId: string): Promise<AppEnv[]> {
    const rows = await this.sql`select name, allowed_subjects from app_envs where app_id = ${appId} order by name`;
    return rows.map((r: any) => ({ name: r.name, allowedSubjects: JSON.parse(r.allowed_subjects) }));
  }

  async getEnv(appId: string, env: string): Promise<AppEnv | null> {
    const [r] = await this.sql`select name, allowed_subjects from app_envs where app_id = ${appId} and name = ${env}`;
    return r ? { name: r.name, allowedSubjects: JSON.parse(r.allowed_subjects) } : null;
  }

  async upsertEnv(app: App, env: string, allowedSubjects: string[], actor: string) {
    if (!ENV_RE.test(env)) throw new UserError("Environment name: lowercase letters, digits, _ -");
    for (const s of allowedSubjects) {
      if (!/^repo:[A-Za-z0-9_.*-]+(?:@[0-9]+)?\/[A-Za-z0-9_.*-]+(?:@[0-9]+)?:[A-Za-z0-9_.:/*@-]+$/.test(s)) {
        throw new UserError(`Not a GitHub OIDC subject pattern: ${s}`);
      }
    }
    const json = JSON.stringify(allowedSubjects);
    await this.sql.begin(async (tx) => {
      await tx`insert into app_envs (app_id, name, allowed_subjects) values (${app.id}, ${env}, ${json})
               on conflict (app_id, name) do update set allowed_subjects = excluded.allowed_subjects`;
      await tx`insert into audit (actor, action, app, env, detail) values (${actor}, 'env.access', ${app.name}, ${env}, ${json})`;
    });
  }

  // ---------- secrets ----------

  private async dataKey(app: App): Promise<Buffer> {
    const [r] = await this.sql`select data_key from apps where id = ${app.id}`;
    if (!r) throw new Error("app vanished");
    return unwrapDataKey(this.master, r.data_key, app.id);
  }

  async listSecrets(app: App, env: string): Promise<SecretRow[]> {
    const rows = await this.sql`
      select key, version, updated_by, updated_at from secrets
      where app_id = ${app.id} and env = ${env} order by key`;
    return rows.map((r: any) => ({ key: r.key, version: r.version, updatedBy: r.updated_by, updatedAt: r.updated_at }));
  }

  /** Set many keys at once (one form save or one .env paste). Returns how many changed. */
  async setSecrets(app: App, env: string, entries: Record<string, string>, actor: string): Promise<number> {
    const keys = Object.keys(entries);
    for (const k of keys) if (!KEY_RE.test(k)) throw new UserError(`Invalid key name: ${k}`);
    if (!(await this.getEnv(app.id, env))) throw new UserError(`Environment ${env} does not exist`);
    const dk = await this.dataKey(app);
    await this.sql.begin(async (tx) => {
      for (const k of keys) {
        const enc = encryptValue(dk, app.id, env, k, entries[k]!);
        await tx`insert into secrets (app_id, env, key, value_enc, updated_by) values (${app.id}, ${env}, ${k}, ${enc}, ${actor})
                 on conflict (app_id, env, key) do update
                 set value_enc = excluded.value_enc, version = secrets.version + 1,
                     updated_by = excluded.updated_by, updated_at = now()`;
      }
      await tx`insert into audit (actor, action, app, env, detail) values (${actor}, 'secret.set', ${app.name}, ${env}, ${keys.join(",")})`;
    });
    return keys.length;
  }

  async deleteSecret(app: App, env: string, key: string, actor: string) {
    await this.sql.begin(async (tx) => {
      await tx`delete from secrets where app_id = ${app.id} and env = ${env} and key = ${key}`;
      await tx`insert into audit (actor, action, app, env, detail) values (${actor}, 'secret.delete', ${app.name}, ${env}, ${key})`;
    });
  }

  /** Decrypt one env. `action` is recorded in the audit log together with the actor. */
  async readEnv(app: App, env: string, actor: string, action: "env.fetch" | "secret.reveal", detail = ""): Promise<Record<string, string>> {
    const dk = await this.dataKey(app);
    const rows = await this.sql`select key, value_enc from secrets where app_id = ${app.id} and env = ${env} order by key`;
    const out: Record<string, string> = {};
    for (const r of rows as any[]) out[r.key] = decryptValue(dk, app.id, env, r.key, r.value_enc);
    await this.sql`insert into audit (actor, action, app, env, detail) values (${actor}, ${action}, ${app.name}, ${env}, ${detail})`;
    return out;
  }

  async audit(actor: string, action: string, app: string | null, env: string | null, detail: string) {
    await this.sql`insert into audit (actor, action, app, env, detail) values (${actor}, ${action}, ${app}, ${env}, ${detail})`;
  }

  /** Newest first, `limit` at a time; `before` (an entry id) starts the page just older than it. */
  async recentAudit(limit = 50, before?: number): Promise<AuditRow[]> {
    return (before
      ? await this.sql`select id, at, actor, action, app, env, detail from audit where id < ${before} order by id desc limit ${limit}`
      : await this.sql`select id, at, actor, action, app, env, detail from audit order by id desc limit ${limit}`) as AuditRow[];
  }
}

/** Errors safe to show the user. */
export class UserError extends Error {}
