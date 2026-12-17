# How Ops deploys your app

Ops deploys every Joyboy app the same way. The **Ops panel** at <https://ops.joyboy.work> keeps each app's settings and secrets,
encrypted. The **reusable workflow** `AmeerRizvi/ops/.github/workflows/ops.yml@v1` builds the app on our Mac runner and ships it to
its server over SSH. GitHub holds only code: no deploy secrets, no deploy variables.

This page is for anyone, person or coding agent, working in an app repository that deploys through Ops. It says what Ops does, what
your repository must provide, and what to leave alone. An agent-readable copy is at <https://ops.joyboy.work/docs.md>. The source is in
the public repository [AmeerRizvi/ops](https://github.com/AmeerRizvi/ops).

## What your repository must have

1. **One deploy workflow per app, on `main`**, calling `ops.yml@v1` (template below). Its file name must match the workflow file
   registered in Ops.
2. **For a container app:** a `Dockerfile` and a Compose file, at the paths registered in Ops. The Compose file uses
   `image: ${IMAGE}` and `env_file: app.env`, and should declare a health check.
3. **For a static site:** an install and build command that writes a folder containing `index.html`.
4. **No secrets anywhere in the repository or in GitHub.** Production values live only in Ops. The GitHub `production` environment
   stays empty.
5. **Nothing done by hand on the server.** Every deploy rewrites the app's Compose file and `app.env`; manual edits are lost.

Values your app needs at runtime go into Ops. Ask the Ops owner to add or change them; they are written to the server on the next
deploy.

## Workflow template

```yaml
name: Deploy API
on:
  workflow_dispatch:
    inputs:
      tag:
        description: Existing image tag to redeploy (empty = build this commit)
        default: ''
      # Static sites use this instead of tag:
      # rollback: { type: boolean, default: false }
permissions:
  contents: read
jobs:
  deploy:
    permissions:
      contents: read
      packages: write
      id-token: write
    uses: AmeerRizvi/ops/.github/workflows/ops.yml@v1
    with:
      app: myapp-api                      # the app's name in Ops
      panel-url: https://ops.joyboy.work
      tag: ${{ inputs.tag }}
      # rollback: ${{ inputs.rollback }}  # static sites
```

A deploy starts from the app's **Deploy** button in Ops, or from the workflow's **Run workflow** button in GitHub. You can run your own
checks first: put them in an earlier job and make `deploy` need it (with `if: inputs.tag == ''` on the checks, so redeploys skip them).

### Workflow inputs

| Input | Default | What it does |
|---|---|---|
| `app` | required | App name in Ops |
| `panel-url` | required | Always `https://ops.joyboy.work` |
| `tag` | empty | Container apps: redeploy an image already in the registry instead of building this commit |
| `rollback` | `false` | Static sites: switch back to the previous release instead of building |
| `runner` | `["self-hosted","macOS","ARM64"]` | Runner labels, as JSON |
| `kit-ref` | `v1` | Which Ops version supplies the scripts. Only for testing Ops changes |

## How a deploy works

1. **Ask Ops for the build settings.** The job sends GitHub's OIDC token for the run. Ops checks the repository, the token's subject
   (`…:environment:production`) and that the run is the registered workflow file on the registered branch (normally `main`). It
   returns the app's deployment settings and, for static sites, the public build values.
2. **Build.** A container app is built from the Dockerfile and pushed to `ghcr.io/<owner>/<app>:<commit>`. A static site runs its
   install and build commands.
3. **Ask Ops for deploy access.** A second OIDC request returns SSH access to the server and, for containers, the runtime values. It
   names the settings version used for the build; if the app's deployment settings or server changed in Ops meanwhile, Ops refuses
   and the run must be started again, so one run never mixes two configurations.
4. **Ship over SSH.** A container app gets its Compose file and a mode-600 `app.env`, runs its migration command if it has one, then
   `docker compose up --wait`; if the new version doesn't become healthy, the previous image is restored. A static site is unpacked
   into a new release folder and the `current` link is switched to it in one step.
5. **Clean up.** Temporary credentials and files are removed from the runner, even when a step fails.

## Container apps

### The Compose file

```yaml
services:
  app:                         # must match the service name in Ops
    image: ${IMAGE:?IMAGE is set by Ops}
    env_file: app.env          # written by Ops on every deploy, mode 600
    restart: unless-stopped
    ports: ["127.0.0.1:3000:3000"]
    healthcheck:
      test: ["CMD", "wget", "-qO-", "http://127.0.0.1:3000/health"]
      interval: 10s
      timeout: 3s
      retries: 5
```

- **No `build:` section.** Images are built by the workflow. The deploy copies the image to the server first, then Compose starts it
  with `--pull never`.
- **A health check is strongly recommended.** `compose up --wait` waits for it; without one, "running" counts as success. The wait is
  capped by the health timeout in Ops (default 180 seconds).
- Keep secrets out of this file. Anything set here is visible in the repository.
- A container started earlier with `docker run` under a name the Compose file claims is taken over on the first deploy, and restored if
  that deploy fails.

### The Dockerfile

- The only build argument is `GIT_SHA`. Choose any other behaviour with defaults in the Dockerfile, or with runtime values in Ops.
- Images are built for `linux/amd64` or `linux/arm64`, whichever is registered for the app.
- Build layers are cached between runs of the same app.

### Runtime values

- Every value comes from the app's `prod` settings in Ops. At least one value is required.
- Names use letters, digits and underscores, and don't start with a digit. Values must fit on one line.
- They reach the app only through `app.env`. They are never stored in GitHub, and they're masked in the job log.

### Migrations

If Ops has a migration command for the app, it runs before the new version takes traffic:
`docker compose run --rm --no-deps -T <service> sh -c "<command>"`. If it fails, the running version is left untouched.

A rollback restores the previous **image**, not the database. Every migration must keep working with the version before it.

### On the server

The app's folder (set in Ops, e.g. `/opt/myapp`) holds `compose.yml`, `app.env`, their `.prev` copies for rollback, `.current-image`
(what is live) and `releases.log` (one line per attempt). Old images are not deleted by deploys, so rollbacks stay possible.

### Redeploy and roll back

Run the workflow with `tag` set to an earlier commit's image tag (its full commit SHA). Nothing is rebuilt; the current settings and
runtime values are used.

## Static sites

- Ops runs the install command, then the build command, with `bash -euo pipefail`, using the Bun version set in Ops.
- The output folder must contain `index.html`, or the deploy stops.
- **Only public build values are allowed:** names starting with `VITE_`, `PUBLIC_` or `NEXT_PUBLIC_`. Anything else in the app's Ops
  settings makes the deploy fail, because whatever goes into a static build is readable by every visitor.
- On the server: `<folder>/releases/<release>/` and a `current` link to the live one. Point the web server's root at
  `<folder>/current`. Routing for single-page apps (falling back to `index.html`) is the web server's job.
- The newest releases are kept (5 by default). Run the workflow with `rollback` ticked to step back one release; ticking it again goes
  further back.

## Deployment settings in Ops

These live in Ops, not in your repository. If you move a file they point to, tell the Ops owner in the same change.

| Setting | Default | Used by | Meaning |
|---|---|---|---|
| Type | — | both | `container` or `static` |
| Bun version | `1.4.2` | both | Installed on the runner before building |
| Install command | `bun install --frozen-lockfile` | static | Run from the repository root |
| Build command | — | static | Required for static sites |
| Output folder | `dist` | static | Relative to the repository; must contain `index.html` |
| Server folder | `/var/www/app` or `/opt/app` | both | Absolute path on the server |
| Dockerfile | `Dockerfile` | container | Relative to the repository |
| Compose file | `deploy/compose.yml` | container | Relative to the repository |
| Service | `app` | container | The Compose service that gets migrations and health checks |
| Migration command | none | container | Runs before rollout; see Migrations |
| Platform | `linux/amd64` | container | `linux/amd64` or `linux/arm64` |
| Health timeout | 180 s | container | 10–600 seconds |
| Releases kept | 5 | static | 2–30 |

## Security

- **Who may deploy** is decided by GitHub's OIDC token for the run, checked against three things registered in Ops: the repository,
  allowed token subject (which includes GitHub's numeric owner and repository IDs, so a deleted and recreated repository doesn't
  inherit access) and the workflow file on the deploy branch. A pull request, another branch or a copied workflow gets nothing.
- The server's SSH key is pinned to a known host key. The runner never trusts a new host on first use.
- Values from Ops are masked in logs, written only to mode-600 files, and deleted when the job ends.
- Every settings read, deploy and refusal is recorded in Ops' audit log.

## The runner

- Jobs run on our self-hosted Mac (`self-hosted`, `macOS`, `ARM64`). GitHub-hosted runners are not used, so build and deploy share one
  job. If a deploy stays queued, the runner is probably offline: tell the Ops owner.
- The runner reaches Ops over HTTPS and the servers over SSH.
- Registry logins use a throwaway Docker configuration for each run, never the Mac's Keychain, so they work unattended.

## Adding an app

| Who | Does |
|---|---|
| Ops owner | Prepares the server once: a `deploy` user in the `docker` group, Docker Compose 2.30 or newer, the deploy key authorized |
| Ops owner | Adds the app in Ops: name, repository, type, server, workflow file, deployment settings, `prod` values, and the allowed OIDC subject |
| Ops owner | Installs the Joyboy Ops Deploy GitHub App on the repository, so the Deploy button works |
| Repository | Adds the deploy workflow on `main` and, for containers, the Dockerfile and Compose file |
| Repository | Adds a site to the server's web server (for example a Caddy file) that proxies to the container's port or serves `<folder>/current` |

The allowed subject looks like `repo:<owner>@<owner-id>/<repo>@<repo-id>:environment:production`. Ops shows the exact value.

## Versions

- Pin `@v1`. It moves forward only for compatible fixes, so every app gets them without changing anything. An incompatible change
  would get a new tag (`v2`).
- Don't pin a commit SHA or a branch for long. A temporary pin while an Ops fix is being tested is fine; switch back to `@v1` once it
  lands.
- To test an Ops change from a branch, set both `uses: …/ops.yml@<branch>` and `kit-ref: <branch>`.
- The repository was renamed from `AmeerRizvi/deploy-kit`. Old references still redirect, but use `AmeerRizvi/ops`.

## Troubleshooting

| You see | Cause | Fix |
|---|---|---|
| `Ops refused deployment configuration (HTTP 403): not allowed` | The run isn't the registered repository, subject, workflow file or branch | Run the registered workflow file from `main`. If you renamed the file or repository, ask the Ops owner to update the app |
| `… (HTTP 409): static build settings must use public variable prefixes` | A static site has a non-public value in Ops | Rename it with `VITE_`, `PUBLIC_` or `NEXT_PUBLIC_`, or move it to a server-side app |
| `… (HTTP 409): deployment configuration changed; restart this run` | The app's deployment settings or server changed in Ops during the run | Start the deploy again |
| `… (HTTP 409): deployment profile is not configured`, `assign a server…` or `server SSH access is not configured` | The app isn't fully set up in Ops | Ask the Ops owner to finish the app's settings |
| `Runtime environment is empty` | The container app has no `prod` values in Ops | Ask the Ops owner to add them |
| `Invalid raw runtime environment` | A value contains a line break, or a name has invalid characters | Fix the value in Ops |
| `User interaction is not allowed (-25308)` during registry login | An Ops version from before the Keychain fix | Use `@v1` |
| Workflow not found for `AmeerRizvi/deploy-kit` | The old repository name | Use `AmeerRizvi/ops/.github/workflows/ops.yml@v1` |
| `Build output has no index.html` | The output folder is wrong, or the build failed silently | Check the build command and output folder |
| Rolled back after `compose up` | The new version didn't become healthy in time | Read the "Logs from the failed release" group in the job log |
| `Migration failed; the running release was not touched` | The migration command failed | Fix the migration; nothing was changed on the server |
| The job stays queued | The Mac runner is offline | Tell the Ops owner |
| `Cannot connect to the Docker daemon` in the buildx step | Docker Desktop isn't running on the Mac runner | Tell the Ops owner, then re-run the failed job |

## Rules for coding agents

- Don't add secrets, deploy variables or environment values to the repository, GitHub, the Compose file or the Dockerfile. Say what
  value is needed and let the Ops owner add it in Ops.
- Don't SSH into servers to change files or containers an Ops deploy manages.
- Don't add `build:` to the Compose file, build arguments other than `GIT_SHA`, or extra deploy steps that bypass `ops.yml`.
- Keep the workflow file name, the Dockerfile path and the Compose path as registered in Ops. If one must change, say so clearly.
- Keep migrations compatible with the previous version.
- Keep the deploy workflow pinned to `@v1`.
- Never put SSH keys, server IP addresses or tokens in public places, including this repository.
