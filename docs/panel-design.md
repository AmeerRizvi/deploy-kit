# Deploy panel — design

One place for every app: env vars, deploys, rollbacks, status. Replaces Infisical.
GitHub Actions + deploy-kit stay the engine; the panel drives them.

## How it fits

```
You (browser / `deploy` CLI)
        │
        ▼
   ┌──────────┐   workflow_dispatch    ┌────────────────┐   SSH    ┌──────────┐
   │  Panel   │ ─────────────────────▶ │ GitHub Actions │ ───────▶ │ Servers  │
   │ UI + API │ ◀── env (OIDC-checked) │  (deploy-kit)  │          │ (compose)│
   │ Postgres │ ◀── run webhooks ───── └────────────────┘          └──────────┘
   └──────────┘
```

## Stack

Bun + Hono (API and server-rendered pages, no client JS), Postgres. One Docker Compose stack on its own
small VPS, reachable only over Tailscale. A GitHub App installed on all 6 owners
gives it API access (trigger runs, read status, receive webhooks).

## Screens

1. **Dashboard** — every app: server, live version, last deploy, status. Deploy button.
2. **App** — deploy / rollback, deploy history, env editor (dev / staging / prod), link to run logs.
3. **Servers** — each server, its chip, the apps on it.
4. **Audit** — who read or changed what, when.

## Data

| Table | Holds |
|---|---|
| `servers` | name, host, port, user, arch, known_hosts |
| `apps` | name, repo, workflow, type (container/static), server, GitHub environment |
| `secrets` | app, env, key, encrypted value, version, updated_by |
| `deploys` | app, sha/tag, status, run id, who, started/finished |
| `audit` | actor, action, target, time |

## Key flows

**Deploy:** click → panel dispatches the app's workflow → deploy-kit asks the panel for
env, sending GitHub's OIDC token → panel checks the token's repo + environment matches
that app → returns its env → webhooks update status live.

**Rollback:** pick an earlier deploy → dispatch with its `tag`.

**Local dev:** `deploy env pull <app> --env dev`, or `deploy run <app> -- bun dev`.

## Secrets safety

- Each app has its own data key; data keys are encrypted with a master key kept in a
  file on the panel host, never in the database. Back the master key up offline.
- Values never appear in logs or API responses except the OIDC-checked env endpoint
  and the editor (revealed on click, audited).
- Login: GitHub OAuth limited to your account, 2FA required, Tailscale-only.
- Encrypted nightly DB backups off the box.

## Build order

1. **Secrets core** — ✅ built (`panel/`): encrypted store, env editor, audit log, OIDC env
   endpoint; deploy-kit fetches from the panel. Next: host it, pilot on wabridge.
2. **Deploys** — ✅ built: GitHub App, dashboard, servers, deploy / redeploy / rollback, live status
   (polling, optional webhooks).
3. **CLI** — `deploy` talks to the panel; local env pull/run.
4. **Import** — read existing GitHub vars and server `.env` files into the panel.
