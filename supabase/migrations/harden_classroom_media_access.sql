-- Review and apply only after deploying the server-backed classroom routes.
-- Existing links remain valid, but older open browser tabs must reload.
begin;
-- Active slugs are bearer capabilities and must not be enumerable.
drop policy if exists "Anyone can view active classroom links" on public.project_classrooms;
do $$
begin
  if to_regprocedure('public.get_classroom_project_by_slug(text)') is not null then
    execute 'revoke all on function public.get_classroom_project_by_slug(text) from public, anon, authenticated';
  end if;
end;
$$;

-- Keep learner analytics working without granting read access to classroom rows.
create schema if not exists udeesa_media_private;
revoke all on schema udeesa_media_private from public, anon, authenticated;
grant usage on schema udeesa_media_private to anon, authenticated;

create or replace function udeesa_media_private.can_record_classroom_analytics(p_classroom_id uuid, p_project_id uuid, p_slug text)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select p_slug is not null and exists (
    select 1 from public.project_classrooms c
    join public.projects p on p.id = c.project_id and p.user_id = c.owner_user_id
    where c.id = p_classroom_id and c.project_id = p_project_id
      and c.is_active and c.share_slug = p_slug
  );
$$;
revoke all on function udeesa_media_private.can_record_classroom_analytics(uuid, uuid, text) from public, anon, authenticated;
grant execute on function udeesa_media_private.can_record_classroom_analytics(uuid, uuid, text) to anon, authenticated;

-- This older permissive policy allowed any signed-in user to insert for any project.
drop policy if exists "Authenticated users can insert analytics events" on public.project_analytics_events;

drop policy if exists "Anyone can insert analytics for active classrooms" on public.project_analytics_events;
create policy "Anyone can insert analytics for active classrooms"
on public.project_analytics_events for insert to anon, authenticated
with check (
  classroom_id is not null
  and udeesa_media_private.can_record_classroom_analytics(classroom_id, project_id, share_slug)
  and ((auth.uid() is null and user_id is null)
    or (auth.uid() is not null and (user_id is null or user_id = auth.uid())))
);

-- Permissive policies are ORed. Enforce classroom validity across all of them,
-- including owner and published-project policies, without changing those policies.
drop policy if exists "Classroom analytics context must be valid" on public.project_analytics_events;
create policy "Classroom analytics context must be valid"
on public.project_analytics_events as restrictive for insert to anon, authenticated
with check (
  (classroom_id is null and classroom_name is null and share_slug is null)
  or (classroom_id is not null
    and udeesa_media_private.can_record_classroom_analytics(classroom_id, project_id, share_slug))
);

do $$
begin
  if pg_catalog.to_regprocedure('public.can_record_classroom_analytics(uuid,uuid,text)') is not null then
    execute 'revoke all on function public.can_record_classroom_analytics(uuid, uuid, text) from public, anon, authenticated';
  end if;
end;
$$;
commit;
