// In-memory stand-in for the parts of the GitHub API the panel uses.
// It checks the App JWT signature and installation tokens like GitHub does.
import { generateKeyPairSync } from "node:crypto";
import { importSPKI, jwtVerify } from "jose";

export type FakeRun = {
  id: number; status: string; conclusion: string | null; html_url: string; head_sha: string;
  created_at: string; event: string; workflow: string; repo: string;
};

export function fakeGithubApi(opts: { appId?: string; owners?: string[] } = {}) {
  const appId = opts.appId ?? "12345";
  const { privateKey, publicKey } = generateKeyPairSync("rsa", {
    modulusLength: 2048,
    privateKeyEncoding: { type: "pkcs1", format: "pem" }, // what GitHub hands you
    publicKeyEncoding: { type: "spki", format: "pem" },
  });
  const installs = (opts.owners ?? ["joyboy-ae"]).map((login, i) => ({ id: 100 + i, account: { login } }));
  const runs: FakeRun[] = [];
  const dispatches: { repo: string; workflow: string; ref: string; inputs: Record<string, string> }[] = [];
  const state = { mode: "details" as "details" | "204" | "404" | "422", nextRun: 9000, tokenCalls: 0 };
  let pub: CryptoKey | undefined;

  const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });

  const fetchImpl = (async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = new URL(String(input));
    const method = (init?.method ?? "GET").toUpperCase();
    const auth = new Headers(init?.headers).get("authorization") ?? "";
    const p = url.pathname;

    if (p.startsWith("/app/")) {
      pub ??= await importSPKI(publicKey, "RS256");
      try {
        const { payload } = await jwtVerify(auth.replace(/^Bearer /, ""), pub, { issuer: appId });
        if (!payload.exp || payload.exp - Math.floor(Date.now() / 1000) > 600) return json({ message: "exp too far" }, 401);
      } catch {
        return json({ message: "A JSON web token could not be decoded" }, 401);
      }
      if (p === "/app/installations" && method === "GET") return json(installs);
      const m = p.match(/^\/app\/installations\/(\d+)\/access_tokens$/);
      if (m && method === "POST") {
        state.tokenCalls++;
        return json({ token: `ghs_inst_${m[1]}`, expires_at: new Date(Date.now() + 3600_000).toISOString() }, 201);
      }
      return json({ message: "Not Found" }, 404);
    }

    const m = p.match(/^\/repos\/([^/]+)\/([^/]+)(\/.*)?$/);
    if (!m) return json({ message: "Not Found" }, 404);
    const [, owner, name, rest = ""] = m;
    const inst = installs.find((i) => i.account.login.toLowerCase() === owner!.toLowerCase());
    if (!inst || auth !== `Bearer ghs_inst_${inst.id}`) return json({ message: "Bad credentials" }, 401);
    const repo = `${owner}/${name}`;

    if (rest === "" && method === "GET") return json({ default_branch: "main" });

    let w = rest.match(/^\/actions\/workflows\/([^/]+)\/dispatches$/);
    if (w && method === "POST") {
      if (state.mode === "404") return json({ message: "Not Found" }, 404);
      if (state.mode === "422") return json({ message: "Unexpected inputs provided" }, 422);
      const body = JSON.parse(String(init?.body ?? "{}"));
      const workflow = decodeURIComponent(w[1]!);
      dispatches.push({ repo, workflow, ref: body.ref, inputs: body.inputs ?? {} });
      const id = state.nextRun++;
      runs.push({
        id, status: "queued", conclusion: null, html_url: `https://github.com/${repo}/actions/runs/${id}`,
        head_sha: `${id}`.padEnd(40, "a"), created_at: new Date().toISOString(), event: "workflow_dispatch", workflow, repo,
      });
      return state.mode === "204" ? new Response(null, { status: 204 }) : json({ workflow_run_id: id, run_url: "", html_url: "" });
    }

    w = rest.match(/^\/actions\/workflows\/([^/]+)\/runs$/);
    if (w && method === "GET") {
      const wf = decodeURIComponent(w[1]!);
      return json({ workflow_runs: runs.filter((r) => r.repo === repo && r.workflow === wf).slice().reverse() });
    }

    const r = rest.match(/^\/actions\/runs\/(\d+)$/);
    if (r && method === "GET") {
      const run = runs.find((x) => x.id === Number(r[1]));
      return run ? json(run) : json({ message: "Not Found" }, 404);
    }
    return json({ message: "Not Found" }, 404);
  }) as typeof fetch;

  return {
    appId, privateKeyPem: privateKey, fetchImpl, runs, dispatches, state,
    set(id: number, status: string, conclusion: string | null = null) {
      const run = runs.find((x) => x.id === id)!;
      run.status = status;
      run.conclusion = conclusion;
    },
  };
}
