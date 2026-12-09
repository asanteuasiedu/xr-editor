-- Apply before deploying the server-backed classroom routes; review in staging first.
begin;
grant usage on schema public to service_role;
grant select on public.projects, public.project_classrooms to service_role;

create table if not exists public.classroom_access_rate_limits (
  subject_hash text primary key,
  window_started_at timestamptz not null,
  request_count integer not null
);
alter table public.classroom_access_rate_limits enable row level security;
revoke all on public.classroom_access_rate_limits from public, anon, authenticated;
create index if not exists classroom_access_rate_limits_window_idx
  on public.classroom_access_rate_limits(window_started_at);

create or replace function public.consume_classroom_access_rate_limit(p_subject_hash text)
returns boolean
language plpgsql
volatile
security definer
set search_path = ''
as $$
declare
  current_count integer;
begin
  if p_subject_hash is null or p_subject_hash !~ '^[0-9a-f]{64}$' then return false; end if;
  insert into public.classroom_access_rate_limits as limits (subject_hash, window_started_at, request_count)
  values (p_subject_hash, pg_catalog.statement_timestamp(), 1)
  on conflict (subject_hash) do update set
    window_started_at = case when limits.window_started_at <= pg_catalog.statement_timestamp() - interval '5 minutes'
      then pg_catalog.statement_timestamp() else limits.window_started_at end,
    request_count = case when limits.window_started_at <= pg_catalog.statement_timestamp() - interval '5 minutes'
      then 1 else least(limits.request_count + 1, 1801) end
  returning request_count into current_count;

  if pg_catalog.random() < 0.01 then
    delete from public.classroom_access_rate_limits where subject_hash in (
      select subject_hash from public.classroom_access_rate_limits
      where window_started_at < pg_catalog.statement_timestamp() - interval '24 hours' limit 250
    );
  end if;
  return current_count <= 1800;
end;
$$;
revoke all on function public.consume_classroom_access_rate_limit(text) from public, anon, authenticated;
grant execute on function public.consume_classroom_access_rate_limit(text) to service_role;
commit;
