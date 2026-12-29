alter table public.sk_scripts enable row level security;
alter table public.sk_guild_config enable row level security;
alter table public.sk_luarmor enable row level security;
alter table public.sk_usage enable row level security;
alter table public.sk_accounts enable row level security;

drop policy if exists "sk anon all scripts" on public.sk_scripts;
drop policy if exists "sk anon all guild" on public.sk_guild_config;
drop policy if exists "sk anon all luarmor" on public.sk_luarmor;
drop policy if exists "sk anon all usage" on public.sk_usage;

do $$
declare
  p record;
begin
  for p in
    select tablename, policyname
    from pg_policies
    where schemaname = 'public'
      and tablename in ('sk_scripts', 'sk_guild_config', 'sk_luarmor', 'sk_usage', 'sk_accounts')
  loop
    execute format('drop policy if exists %I on public.%I', p.policyname, p.tablename);
  end loop;
end $$;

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

select tablename, policyname, roles, cmd, qual, with_check
from pg_policies
where schemaname = 'public'
  and tablename in ('sk_scripts', 'sk_guild_config', 'sk_luarmor', 'sk_usage', 'sk_accounts');
