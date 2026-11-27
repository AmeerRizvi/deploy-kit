// GitHub App client. The App is installed on each of your accounts/orgs; the panel signs a
// short JWT with the App's private key, swaps it for a per-owner installation token, and
// uses that to start workflows and read runs. No personal access token anywhere.
import { importPKCS8, SignJWT } from "jose";
import { createPrivateKey } from "node:crypto";

export type Run = {
  id: number;
  status: string; // queued, in_progress, completed, waiting, requested, pending
  conclusion: string | null; // success, failure, cancelled, skipped, timed_out, ...
  html_url: string;
  head_sha: string;
  created_at: string;
  event: string;
};

export class GitHubError extends Error {
  constructor(message: string, readonly status: number) {
    super(message);
  }
}

export type GitHubAppConfig = { appId: string; privateKeyPem: string; apiUrl?: string };

export class GitHubApp {
  private readonly api: string;
  private key?: CryptoKey;
  private installations?: { at: number; byOwner: Map<string, number> };
  private tokens = new Map<number, { token: string; exp: number }>();

  constructor(private readonly cfg: GitHubAppConfig, private readonly fetchImpl: typeof fetch = fetch) {
    this.api = (cfg.apiUrl ?? "https://api.github.com").replace(/\/$/, "");
  }

  private async appJwt(): Promise<string> {
    // GitHub hands out PKCS#1 keys ("BEGIN RSA PRIVATE KEY"); jose wants PKCS#8.
    this.key ??= await importPKCS8(
      createPrivateKey(this.cfg.privateKeyPem).export({ type: "pkcs8", format: "pem" }).toString(),
      "RS256",
    );
    const now = Math.floor(Date.now() / 1000);
    return new SignJWT({}).setProtectedHeader({ alg: "RS256" }).setIssuer(this.cfg.appId)
      .setIssuedAt(now - 60).setExpirationTime(now + 9 * 60).sign(this.key);
  }

  private async call(path: string, token: string, init: RequestInit = {}): Promise<Response> {
    const res = await this.fetchImpl(`${this.api}${path}`, {
      ...init,
      headers: {
        Authorization: `Bearer ${token}`,
        Accept: "application/vnd.github+json",
        "X-GitHub-Api-Version": "2022-11-28",
        "User-Agent": "deploy-panel",
        ...(init.body ? { "Content-Type": "application/json" } : {}),
      },
    });
    if (!res.ok) {
      const body = (await res.json().catch(() => ({}))) as { message?: string };
      throw new GitHubError(`GitHub ${res.status} on ${path}: ${body.message ?? res.statusText}`, res.status);
    }
    return res;
  }

  /** Installation id for a repo owner, refreshed every 5 minutes (or on a miss). */
  private async installationFor(owner: string): Promise<number> {
    const fresh = this.installations && Date.now() - this.installations.at < 5 * 60_000;
    const find = () => this.installations?.byOwner.get(owner.toLowerCase());
    if (!fresh || find() === undefined) {
      const byOwner = new Map<string, number>();
      for (let page = 1; page <= 10; page++) {
        const res = await this.call(`/app/installations?per_page=100&page=${page}`, await this.appJwt());
        const list = (await res.json()) as { id: number; account: { login: string } }[];
        for (const i of list) byOwner.set(i.account.login.toLowerCase(), i.id);
        if (list.length < 100) break;
      }
      this.installations = { at: Date.now(), byOwner };
    }
    const id = find();
    if (id === undefined) throw new GitHubError(`The GitHub App is not installed on ${owner}. Install it there first.`, 404);
    return id;
  }

  private async tokenFor(owner: string): Promise<string> {
    const inst = await this.installationFor(owner);
    const cached = this.tokens.get(inst);
    if (cached && cached.exp - Date.now() > 5 * 60_000) return cached.token;
    const res = await this.call(`/app/installations/${inst}/access_tokens`, await this.appJwt(), { method: "POST" });
    const { token, expires_at } = (await res.json()) as { token: string; expires_at: string };
    this.tokens.set(inst, { token, exp: Date.parse(expires_at) });
    return token;
  }

  private async repoCall(repo: string, path: string, init?: RequestInit) {
    const owner = repo.split("/")[0]!;
    return this.call(`/repos/${repo}${path}`, await this.tokenFor(owner), init);
  }

  async defaultBranch(repo: string): Promise<string> {
    return ((await (await this.repoCall(repo, "")).json()) as { default_branch: string }).default_branch;
  }

  /** Start a workflow_dispatch run. Returns the run id when GitHub reports it (newer API), else null. */
  async dispatch(repo: string, workflow: string, ref: string, inputs: Record<string, string>): Promise<number | null> {
    const res = await this.repoCall(repo, `/actions/workflows/${encodeURIComponent(workflow)}/dispatches`, {
      method: "POST",
      body: JSON.stringify({ ref, inputs, return_run_details: true }),
    });
    if (res.status === 204) return null;
    const body = (await res.json().catch(() => ({}))) as { workflow_run_id?: number };
    return body.workflow_run_id ?? null;
  }

  /** Recent workflow_dispatch runs of one workflow created at or after `since`. */
  async recentRuns(repo: string, workflow: string, since: Date): Promise<Run[]> {
    const created = encodeURIComponent(`>=${new Date(since.getTime() - 60_000).toISOString().slice(0, 19)}Z`);
    const res = await this.repoCall(repo, `/actions/workflows/${encodeURIComponent(workflow)}/runs?event=workflow_dispatch&per_page=20&created=${created}`);
    return ((await res.json()) as { workflow_runs: Run[] }).workflow_runs;
  }

  async run(repo: string, runId: number): Promise<Run> {
    return (await (await this.repoCall(repo, `/actions/runs/${runId}`)).json()) as Run;
  }
}
