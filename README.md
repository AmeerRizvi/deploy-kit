# deploy-kit

One way to deploy every app, plus a panel that holds every app's env.

| Part | What it does |
|---|---|
| `.github/workflows/container.yml` | Build image on a native runner → GHCR → write `app.env` from the panel → migrate → `compose up --wait` → roll back if unhealthy |
| `.github/workflows/static.yml` | Build a site (public build values from the panel) → new release folder → atomic `current` switch; `rollback: true` flips back |
| `panel/` | Web panel + API: encrypted env store, editor, audit log. CI fetches env with its GitHub OIDC token. See [panel/README.md](panel/README.md). |
| `bin/deploy` | Trigger, watch and list deploys across all repos from your Mac |

## How a deploy gets its env

```
deploy job ──(GitHub OIDC token: "I am joyboy-ae/wabridge, environment production")──▶ panel
panel: token valid? repo matches the app? subject on the env's access list? ──▶ returns that env only
deploy job ──scp──▶ server /opt/<app>/app.env (mode 600) ──▶ compose up
```

No secret for the panel is stored in GitHub. The only GitHub secret left is the SSH deploy key.

## Server setup (once per server)

```bash
adduser --disabled-password deploy && usermod -aG docker deploy
```

Then add the deploy public key to `~deploy/.ssh/authorized_keys`, and make sure Docker Compose is 2.30 or newer (`docker compose version`).

## Repo setup (once per repo)

**Production environment** (Settings → Environments → production):

| Kind | Name | Value |
|---|---|---|
| var | `DEPLOY_HOST` | server IP or hostname |
| var | `DEPLOY_USER` | `deploy` |
| var | `DEPLOY_PORT` | optional, default 22 |
| var | `DEPLOY_KNOWN_HOSTS` | `ssh-keyscan -t ed25519 <host>` |
| secret | `DEPLOY_SSH_KEY` | private deploy key. Keep it an environment secret and explicitly pass its name in the caller (see below). |

**Repo or org variable:** `PANEL_URL`, e.g. `https://panel.your-tailnet.ts.net`.

**In the panel:** add the app (name + repo). It starts with a `prod` env readable by `repo:<owner>/<repo>:environment:production`. Paste the app's current `.env`.

## Using it

```yaml
jobs:
  deploy:
    permissions: { contents: read, packages: write, id-token: write }
    uses: AmeerRizvi/deploy-kit/.github/workflows/container.yml@v1
    secrets:
      DEPLOY_SSH_KEY: ${{ secrets.DEPLOY_SSH_KEY }}
    with:
      app: myapp-api                       # also the panel app name
      platform: linux/arm64                # server chip → native build runner
      tag: ${{ inputs.tag }}               # empty = build this commit
      compose-file: deploy/compose.yml     # image: ${IMAGE}, env_file: app.env
      service: api
      migrate-command: bun run db:migrate
```

Full examples: [examples/wabridge/](examples/wabridge/).

The runner that fetches env must reach the panel. Your self-hosted Mac on the tailnet does. Static builds fetch env in the build job too, so their access list needs `repo:<owner>/<repo>:ref:refs/heads/main`.

## The `deploy` command

```bash
ln -s "$PWD/bin/deploy" /usr/local/bin/deploy
```
```bash
mkdir -p ~/.config/deploy-kit && cp bin/apps.example.tsv ~/.config/deploy-kit/apps.tsv
```

Then: `deploy status`, `deploy <app>`, `deploy <app> --tag <sha>`, `deploy <site> --rollback`.

## Versioning

Callers pin `@v1`. Test changes from a branch (`@my-branch` plus `kit-ref: my-branch`), then move the tag: `git tag -f v1 && git push -f origin v1`.

## Moving an existing app over

1. Add the app in the panel and paste its server `.env`.
2. Add the compose file and swap the workflow for the short caller.
3. First deploy only: if the app ran with `docker run`, remove the old container first (`docker rm -f <name>`). Expect a few seconds of downtime.
4. Delete the old server `.env` and the local `.env.production` / `.env.github` copies.
