-- Applied on every start; must stay idempotent.
create table if not exists apps (
  id          uuid primary key default gen_random_uuid(),
  name        text not null unique check (name ~ '^[a-z0-9][a-z0-9._-]*$'),
  repo        text not null check (repo ~ '^[A-Za-z0-9_.-]+/[A-Za-z0-9_.-]+$'),
  data_key    text not null,          -- per-app key, wrapped by the master key
  created_at  timestamptz not null default now()
);

create table if not exists app_envs (
  app_id            uuid not null references apps(id) on delete cascade,
  name              text not null check (name ~ '^[a-z0-9][a-z0-9_-]*$'),
  -- JSON array of GitHub OIDC `sub` patterns allowed to read this env, e.g.
  -- ["repo:joyboy-ae/wabridge:environment:production"]. `*` matches any run of characters.
  allowed_subjects  text not null default '[]',
  primary key (app_id, name)
);

create table if not exists secrets (
  app_id      uuid not null,
  env         text not null,
  key         text not null check (key ~ '^[A-Za-z_][A-Za-z0-9_]*$'),
  value_enc   text not null,
  version     int  not null default 1,
  updated_by  text not null,
  updated_at  timestamptz not null default now(),
  primary key (app_id, env, key),
  foreign key (app_id, env) references app_envs(app_id, name) on delete cascade
);

create table if not exists audit (
  id      bigserial primary key,
  at      timestamptz not null default now(),
  actor   text not null,              -- GitHub login, or OIDC subject for CI
  action  text not null,              -- env.fetch, secret.set, secret.delete, secret.reveal, app.create, ...
  app     text,
  env     text,
  detail  text                        -- never a secret value
);
create index if not exists audit_at on audit (at desc);

-- ---------- Step 2: servers and deploys ----------
create table if not exists servers (
  id          uuid primary key default gen_random_uuid(),
  name        text not null unique check (name ~ '^[a-z0-9][a-z0-9._-]*$'),
  host        text not null,
  arch        text not null check (arch in ('amd64', 'arm64')),
  note        text not null default '',
  created_at  timestamptz not null default now()
);

alter table apps add column if not exists server_id uuid references servers(id) on delete set null;
alter table apps add column if not exists kind text not null default 'container';
alter table apps add column if not exists workflow text not null default '';
alter table apps add column if not exists deploy_ref text not null default '';  -- empty = repo default branch
do $$ begin
  alter table apps add constraint apps_kind check (kind in ('container', 'static'));
exception when duplicate_object then null; end $$;

create table if not exists deploys (
  id            bigserial primary key,
  app_id        uuid not null references apps(id) on delete cascade,
  action        text not null check (action in ('deploy', 'redeploy', 'rollback')),
  ref           text not null,
  tag           text not null default '',          -- image tag sent for redeploy/rollback
  requested_by  text not null,
  status        text not null default 'dispatching',
                -- dispatching → queued/in_progress → completed | dispatch_failed | lost
  conclusion    text,                               -- success, failure, cancelled, ...
  run_id        bigint,
  run_url       text,
  head_sha      text,
  error         text,
  created_at    timestamptz not null default now(),
  updated_at    timestamptz not null default now()
);
create index if not exists deploys_app on deploys (app_id, id desc);
create index if not exists deploys_active on deploys (status) where status in ('dispatching', 'queued', 'in_progress', 'waiting', 'requested', 'pending');
create unique index if not exists deploys_run on deploys (run_id) where run_id is not null;

-- Shared SSH access is encrypted separately from application runtime settings.
create table if not exists server_access (
  server_id uuid primary key references servers(id) on delete cascade,
  data_key text not null,
  payload text not null,
  updated_by text not null,
  updated_at timestamptz not null default now()
);

-- ---------- Mac app ----------
-- Host keys pinned on first connection from the Mac app. Public data, so not encrypted.
alter table servers add column if not exists host_keys text not null default '';

-- Your own login to a server, used by the Mac app's terminal. Deliberately a separate table from
-- server_access: the deployment API reads only that one, so CI can never receive an admin login.
create table if not exists server_admin (
  server_id   uuid primary key references servers(id) on delete cascade,
  ssh_user    text not null,
  ssh_port    int  not null,
  auth        text not null check (auth in ('password', 'key')),
  data_key    text not null,
  payload     text not null,
  updated_by  text not null,
  updated_at  timestamptz not null default now()
);

-- Signed-in Macs. Only a hash of each token is stored.
create table if not exists devices (
  id            uuid primary key default gen_random_uuid(),
  login         text not null,
  name          text not null,
  token_hash    text not null unique,
  created_at    timestamptz not null default now(),
  last_used_at  timestamptz not null default now()
);

-- One-time sign-in codes, swapped for a device token within two minutes.
create table if not exists device_codes (
  code_hash   text primary key,
  login       text not null,
  name        text not null,
  challenge   text not null,
  expires_at  timestamptz not null
);

-- ---------- Server details (Mac app map) ----------
-- What the record points at: an SSH machine, or a PostgreSQL server opened with psql.
alter table servers add column if not exists kind text not null default 'ssh';
do $$ begin
  alter table servers add constraint servers_kind check (kind in ('ssh', 'postgres'));
exception when duplicate_object then null; end $$;
-- Long free-form notes; `note` stays the one-line description.
alter table servers add column if not exists notebook text not null default '';
-- Who pays for the server and when it renews or runs out. No cycle = not tracked.
-- The date is plain YYYY-MM-DD text so it means the same calendar day on every Mac.
alter table servers add column if not exists billing_cycle text;
alter table servers add column if not exists billing_account text not null default '';
alter table servers add column if not exists billing_amount numeric(12, 2);
alter table servers add column if not exists billing_currency text not null default '';
alter table servers add column if not exists billing_expires_on text;
do $$ begin
  alter table servers add constraint servers_billing check (
    (billing_cycle is null or billing_cycle in ('monthly', 'yearly', 'fixed'))
    and (billing_expires_on is null or billing_expires_on ~ '^\d{4}-\d{2}-\d{2}$')
    and (billing_amount is null or billing_amount >= 0));
exception when duplicate_object then null; end $$;

-- Projects documented by hand on a server: databases, older apps, anything Ops doesn't deploy.
-- Linking one to an Ops app on the same server shows the two as one project.
create table if not exists server_entries (
  id           uuid primary key default gen_random_uuid(),
  server_id    uuid not null references servers(id) on delete cascade,
  name         text not null check (length(name) between 1 and 120),
  environment  text not null default '',
  location     text not null default '',
  notes        text not null default '',
  repo         text not null default '' check (repo = '' or repo ~ '^[A-Za-z0-9_.-]+/[A-Za-z0-9_.-]+$'),
  app_id       uuid references apps(id) on delete set null,
  created_at   timestamptz not null default now()
);
create index if not exists server_entries_server on server_entries (server_id, name);
create unique index if not exists server_entries_app on server_entries (app_id) where app_id is not null;
