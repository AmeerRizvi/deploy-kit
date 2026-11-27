// Starts deploys through the GitHub App and keeps their status current, by polling
// active runs (works behind Tailscale) and, if exposed, from GitHub webhooks.
import { createHmac, timingSafeEqual } from "node:crypto";
import { ACTIVE, REF_RE, type Deploy, type DeployStore } from "./deploy-store";
import { GitHubError, type GitHubApp, type Run } from "./github";
import { UserError, type App } from "./store";

const LOST_AFTER_MS = 3 * 60 * 60_000; // a run that never shows up or never finishes
const FIND_RUN_FOR_MS = 5 * 60_000; // how long to look for the run of a dispatch

export class DeployService {
  private timer?: ReturnType<typeof setInterval>;
  private running: Promise<void> | null = null;
  private again = false;

  constructor(private readonly ds: DeployStore, private readonly gh: GitHubApp | null) {}

  get enabled() {
    return this.gh !== null;
  }

  /**
   * deploy:   build + deploy the branch head
   * redeploy: send an earlier image tag again (container apps), i.e. rollback to a chosen version
   * rollback: static sites switch `current` back one release
   */
  async start(app: App, action: Deploy["action"], actor: string, opts: { ref?: string; tag?: string } = {}): Promise<number> {
    if (!this.gh) throw new UserError("Deploys need the GitHub App. See panel/README.md → GitHub App.");
    const s = await this.ds.getSettings(app.id);
    if (!s.workflow) throw new UserError("Set this app's workflow file first (App settings).");
    if (action === "redeploy" && s.kind !== "container") throw new UserError("Redeploying a version only works for container apps.");
    if (action === "rollback" && s.kind !== "static") throw new UserError("Use a version's Redeploy button for container apps.");
    const tag = opts.tag ?? "";
    if (action === "redeploy" && !/^[A-Za-z0-9_.-]{7,}$/.test(tag)) throw new UserError("That deploy has no image tag to send again.");
    let ref = opts.ref?.trim() || s.deployRef;
    if (ref && !REF_RE.test(ref)) throw new UserError("Branch name has invalid characters");

    if (!ref) {
      try {
        ref = await this.gh.defaultBranch(app.repo);
      } catch (e) {
        throw new UserError(e instanceof GitHubError ? e.message : "Could not reach GitHub");
      }
    }
    const inputs: Record<string, string> =
      action === "redeploy" ? { tag } : action === "rollback" ? { rollback: "true" } : {};

    const id = await this.ds.createDeploy(app, action, ref, tag, actor);
    try {
      const runId = await this.gh.dispatch(app.repo, s.workflow, ref, inputs);
      await this.ds.update(id, runId ? { status: "queued", runId } : { status: "queued" });
    } catch (e) {
      const msg = e instanceof GitHubError ? e.message : String(e);
      await this.ds.update(id, { status: "dispatch_failed", error: hint(msg) });
    }
    void this.sync(); // pick up the run straight away
    return id;
  }

  /**
   * Bring every active deploy up to date. Calls never run in parallel; a call made while a
   * pass is running waits for one more full pass, so no trigger (webhook, new deploy) is lost.
   */
  sync(): Promise<void> {
    if (!this.gh) return Promise.resolve();
    if (this.running) {
      this.again = true;
      return this.running;
    }
    this.running = (async () => {
      do {
        this.again = false;
        await this.pass();
      } while (this.again);
    })().finally(() => {
      this.running = null;
    });
    return this.running;
  }

  private async pass() {
    for (const d of await this.ds.activeDeploys()) {
      try {
        await this.syncOne(d);
      } catch (e) {
        console.error(`sync deploy ${d.id}:`, e instanceof Error ? e.message : e);
      }
    }
  }

  private async syncOne(d: Deploy) {
    const gh = this.gh!;
    const age = Date.now() - new Date(d.createdAt).getTime();
    if (d.runId == null) {
      const s = await this.ds.getSettings(d.appId);
      const claimed = await this.ds.claimedRunIds(d.appId);
      const runs = (await gh.recentRuns(d.repo, s.workflow, new Date(d.createdAt)))
        .filter((r) => !claimed.has(r.id) && Date.parse(r.created_at) >= new Date(d.createdAt).getTime() - 30_000)
        .sort((a, b) => Date.parse(a.created_at) - Date.parse(b.created_at));
      const run = runs[0];
      if (run) return this.apply(d.id, run);
      if (age > FIND_RUN_FOR_MS) await this.ds.update(d.id, { status: "lost", error: "GitHub never showed a run for this deploy." });
      return;
    }
    if (age > LOST_AFTER_MS) return this.ds.update(d.id, { status: "lost", error: "Run did not finish within 3 hours." });
    await this.apply(d.id, await gh.run(d.repo, d.runId));
  }

  private apply(id: number, run: Run) {
    return this.ds.update(id, {
      runId: run.id,
      runUrl: run.html_url,
      headSha: run.head_sha,
      status: run.status,
      conclusion: run.status === "completed" ? (run.conclusion ?? "unknown") : null,
    });
  }

  /** GitHub `workflow_run` webhook. Returns false when the signature is wrong. */
  async webhook(secret: string, signature: string | undefined, event: string | undefined, raw: string): Promise<boolean> {
    const expected = "sha256=" + createHmac("sha256", secret).update(raw).digest("hex");
    const a = Buffer.from(signature ?? ""), b = Buffer.from(expected);
    if (a.length !== b.length || !timingSafeEqual(a, b)) return false;
    if (event !== "workflow_run") return true;
    let run: Run | undefined;
    try {
      run = (JSON.parse(raw) as { workflow_run?: Run }).workflow_run;
    } catch {
      return true;
    }
    if (!run) return true;
    const d = await this.ds.findByRunId(run.id);
    if (d) await this.apply(d.id, run);
    else void this.sync(); // maybe a run we haven't matched to its deploy yet
    return true;
  }

  startPolling(everyMs = 5000) {
    this.timer ??= setInterval(() => void this.sync(), everyMs);
  }

  stopPolling() {
    if (this.timer) clearInterval(this.timer);
    this.timer = undefined;
  }
}

export const isActive = (status: string) => ACTIVE.includes(status);

function hint(msg: string): string {
  if (/ 404 /.test(msg) && /dispatches/.test(msg)) return `${msg} — check the workflow file name, and that it has "on: workflow_dispatch" on that branch.`;
  if (/ 422 /.test(msg)) return `${msg} — the workflow may not accept these inputs (tag / rollback), or the branch doesn't exist.`;
  if (/ 403 /.test(msg)) return `${msg} — the GitHub App needs "Actions: write" on this repo.`;
  return msg;
}
