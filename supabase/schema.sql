create table if not exists public.sk_scripts (
  script_id text primary key,
  owner_discord_id text,
  data jsonb not null,
  updated_at timestamptz not null default now()
);

create index if not exists sk_scripts_owner_idx
  on public.sk_scripts (owner_discord_id);

create table if not exists public.sk_guild_config (
  guild_id text primary key,
  data jsonb not null,
  updated_at timestamptz not null default now()
);

create table if not exists public.sk_luarmor (
  id text primary key,
  data jsonb not null,
  updated_at timestamptz not null default now()
);

create table if not exists public.sk_usage (
  id text primary key,
  data jsonb not null,
  updated_at timestamptz not null default now()
);

create table if not exists public.sk_accounts (
  id text primary key,
  data jsonb not null,
  updated_at timestamptz not null default now()
);

alter table public.sk_scripts enable row level security;
alter table public.sk_guild_config enable row level security;
alter table public.sk_luarmor enable row level security;
alter table public.sk_usage enable row level security;
alter table public.sk_accounts enable row level security;

drop policy if exists "sk anon all scripts" on public.sk_scripts;
drop policy if exists "sk anon all guild" on public.sk_guild_config;
drop policy if exists "sk anon all luarmor" on public.sk_luarmor;
drop policy if exists "sk anon all usage" on public.sk_usage;

revoke all on public.sk_scripts from anon, authenticated;
revoke all on public.sk_guild_config from anon, authenticated;
revoke all on public.sk_luarmor from anon, authenticated;
revoke all on public.sk_usage from anon, authenticated;
revoke all on public.sk_accounts from anon, authenticated;

grant all on public.sk_scripts to service_role;
grant all on public.sk_guild_config to service_role;
grant all on public.sk_luarmor to service_role;
grant all on public.sk_usage to service_role;
grant all on public.sk_accounts to service_role;
