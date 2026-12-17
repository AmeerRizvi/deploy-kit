# Ops

One way to deploy every app, driven by **Ops**: a small self-hosted panel that holds each app's
settings and secrets, encrypted. GitHub keeps only the code.

**Working in an app repository?** Read the public guide at <https://ops.joyboy.work/docs>
(Markdown for agents: <https://ops.joyboy.work/docs.md>). Its source is [docs/ops.md](docs/ops.md).

| Part | What it does |
|---|---|
| `.github/workflows/ops.yml` | The reusable deploy workflow every app calls |
| `actions/ops-config` | Fetches the app's deployment settings from Ops with the job's GitHub OIDC token |
| `scripts/ops-run.ts` | Builds static sites and deploys over SSH from the runner |
| `scripts/remote-*.sh` | Run on the server: Compose rollout with health check and rollback, or atomic static release switch |
| `panel/` | Ops itself: UI, API, encrypted store, deploy buttons, audit log. See [panel/README.md](panel/README.md). |
| `docs/` | The public guide for app repositories. `./docs/publish.sh` builds it and publishes it to the Ops host. |
| `mac/` | The native Mac app. One-command signed releases and portal downloads: [mac/README.md](mac/README.md). |

## How a deploy works

```
deploy job ──OIDC token ("repo X, environment production, workflow Y on main")──▶ Ops
Ops: repo, exact subject and workflow match the app? ──▶ profile (+ public build env)
runner: build image → GHCR, or build the static site
deploy job ──OIDC token again, with the build's config hash──▶ Ops ──▶ server SSH access + runtime env
runner ──SSH──▶ server: write app.env (mode 600), compose up --wait (roll back if unhealthy)
                        or unpack a release and switch `current`
```

No deploy secrets or variables are stored in GitHub. The settings and server are pinned between
build and deploy, so an edit in Ops mid-run makes the run restart instead of mixing configurations.

## Add an app

1. **Server (once):** a `deploy` user in the `docker` group, Docker Compose 2.30+. In Ops: Servers → Add server, then SSH access (private key + pinned `known_hosts`).
2. **In Ops:** Add app (name, repo, type, server, workflow file). Fill in Deployment settings and the `prod` values.
   Access lists take the exact immutable OIDC subject, e.g. `repo:owner@<id>/repo@<id>:environment:production`.
   Static sites only get public build values (`VITE_`, `PUBLIC_`, `NEXT_PUBLIC_`).
3. **In the repo:** a workflow that calls the Ops deploy workflow, on the main branch:

```yaml
name: Deploy API
on:
  workflow_dispatch:
    inputs:
      tag: { description: Existing image tag to redeploy (empty = build this commit), default: '' }
      # static sites instead: rollback: { type: boolean, default: false }
permissions: { contents: read }
jobs:
  deploy:
    permissions: { contents: read, packages: write, id-token: write }
    uses: AmeerRizvi/ops/.github/workflows/ops.yml@v1
    with:
      app: myapp-api
      panel-url: https://ops.joyboy.work
      tag: ${{ inputs.tag }}
```

Jobs run on the self-hosted Mac runner by default (`runner` input). It must reach Ops over HTTPS.

## Versioning

Callers pin `@v1`. Test changes from a branch (`@my-branch` plus `kit-ref: my-branch`), then move the tag:
`git tag -f v1 && git push -f origin v1`.
