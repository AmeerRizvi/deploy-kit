# Deploy panel

Projects group apps by GitHub repository. Each app has its own environment values (encrypted), deployment workflow, server, deploy history, and live version.
The project page links each app workflow and the repository's full GitHub Actions list.
CI reads env with its GitHub OIDC token; the panel starts deploys through a GitHub App.

## Run it (on its own small VPS)

```bash
bun run keygen > master.key && chmod 600 master.key
```

**Back `master.key` up offline.** Without it, every stored value is unrecoverable.

```bash
cp panel.env.example panel.env
```

Fill in `panel.env`, then put `POSTGRES_PASSWORD=...` in `.env` and start it:

```bash
docker compose up -d --build
```

Expose it on your tailnet only, e.g. `tailscale serve --bg 8080`. Set `PANEL_URL` to that address. It is also the OIDC audience the deploy workflow asks GitHub for.

For public hosting, point `ops.joyboy.work` at the server and put Caddy in front of
the loopback port instead. Set `PANEL_URL=https://ops.joyboy.work`, keep
`PANEL_DEV_LOGIN` unset, and limit `ALLOWED_GITHUB_LOGINS` to your GitHub username.

Use [Caddyfile](Caddyfile) for the panel proxy and public Mac downloads. Install it
as `/etc/caddy/deploy-panel.caddy`, import it from the main Caddyfile, validate the
full configuration and reload Caddy. The downloads are served directly from
`/opt/ops-downloads`, independently of the panel container.

The sign-in page and signed-in portal offer **Download Ops for Mac** at
`/download/mac`. `/download` shows the current version and release notes.
See [the Mac release guide](../mac/README.md) for the one-command release process.

On Linux, Compose file secrets retain their host permissions. The container runs
as `bun` (UID 1000); give that user read access to mounted keys, for example
`chown 1000:1000 master.key && chmod 400 master.key` as root. Do the same for
`github-app.pem` when enabling deploys. Keep the parent directory private.

The base Compose file starts without a GitHub App key. After configuring the App,
include its optional override:

```bash
docker compose -f compose.yml -f compose.github.yml up -d --build
```

GitHub OAuth app: Settings → Developer settings → OAuth Apps, callback `$PANEL_URL/auth/callback`.

## Run it locally

```bash
docker run -d --name panel-db -e POSTGRES_PASSWORD=dev -p 55439:5432 postgres:18-alpine
```
```bash
bun run keygen > master.key
```
```bash
PANEL_URL=http://localhost:8080 PANEL_DEV_LOGIN=1 ALLOWED_GITHUB_LOGINS=you SESSION_SECRET=$(openssl rand -hex 32) DATABASE_URL=postgres://postgres:dev@localhost:55439/postgres MASTER_KEY_FILE=master.key bun run dev
```

`PANEL_DEV_LOGIN=1` skips GitHub login and only works with a localhost `PANEL_URL`.

## GitHub App (deploy buttons)

One App, installed on every account/org that owns a repo you deploy.

1. GitHub → Settings → Developer settings → **GitHub Apps → New GitHub App**.
   - Name: e.g. `ameer-deploy-panel`. Homepage: your `PANEL_URL`.
   - Webhook: **untick Active**. The panel polls GitHub for run status.
   - Repository permissions: **Actions: Read and write**, **Metadata: Read-only**. Nothing else.
   - Where can it be installed: **Any account** (needed for your orgs).
2. Create it, note the **App ID**, then **Generate a private key** and save it next to `compose.yml` as `github-app.pem` (chmod 600).
3. **Install App** on each owner: AmeerRizvi, joyboy-ae, digidoy-fr, nauticalflows, hala-saudi-internal, wasphere. "Only select repositories" is fine.
4. In `panel.env`: `GITHUB_APP_ID=<id>` and `GITHUB_APP_PRIVATE_KEY_FILE=/run/secrets/github_app_key`. Start with the `compose.github.yml` override above.

Each app's workflow needs `workflow_dispatch` (see the caller in the top-level README):
container apps take `tag` (redeploy a version), static sites take `rollback` (boolean).

**Try it without GitHub:** `bun test/harness.ts` starts a demo on http://localhost:8090 with sample
apps and a fake GitHub whose runs finish by themselves (branch `fail` fails).

## How secrets are protected

- Each app has its own data key, wrapped by the master key (a file, never in the DB).
- Values are AES-256-GCM encrypted and bound to their app/env/key, so a copied row won't decrypt.
- CI access: GitHub OIDC token → issuer, audience, repo and subject must all match the app's env access list.
- UI: GitHub login limited to `ALLOWED_GITHUB_LOGINS`. Reveals are POST-only and audited.
- Audit log records every login, fetch, denial, reveal and change. It never records values.

## API

`POST /api/v1/deployment` with `Authorization: Bearer <GitHub OIDC token>` and body `{"app","phase":"build|deploy","configHash"}`. Used by `actions/ops-config`.

## Tests

```bash
bun test
```

Tests need a Postgres at `TEST_DATABASE_URL`, default `postgres://postgres:dev@localhost:55439/postgres`.


## Ops as the deployment source of truth

Set shared SSH access under Servers → SSH access. The private key and pinned host
keys are envelope-encrypted and never rendered back in the form. Apps reference
the server rather than copying credentials. Set each app's Deployment settings;
its encrypted `deploy` environment stores the validated profile. The `prod`
environment contains runtime values for containers and public build values for
static apps. Static build keys must start with `VITE_`, `PUBLIC_`, or `NEXT_PUBLIC_`.

Call `.github/workflows/ops.yml@v1` with only the app name and Ops URL. GitHub
Actions authenticates with OIDC; no SSH secrets or deployment variables are needed
in GitHub. Deployment access additionally requires the app's exact assigned
workflow on its configured main branch. Use the exact immutable GitHub OIDC
subject, including owner and repo IDs, for both `prod` and `deploy` access lists.
The profile and assigned host are pinned between build and deployment, so edits
during a run require restarting it. Shared server access is fetched only after a
successful build. Static deployments use no GitHub artifact storage.

The Ops address, app identifier, workflow code, and runner selector are bootstrap
information in Git. GitHub-generated OIDC and registry tokens are short-lived
identities, not stored production secrets. The server's generated `app.env` is
required to run a container and must not be edited as another configuration source.
