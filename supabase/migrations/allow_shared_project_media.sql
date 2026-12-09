-- Review and test in staging before applying. Existing owner policies stay unchanged.
begin;
do $$
begin
  if not exists (select 1 from storage.buckets where id = 'scene-revisions' and not public) then
    raise exception 'The scene-revisions bucket must already exist and be private.';
  end if;
  if to_regprocedure('storage.allow_any_operation(text[])') is null then
    raise exception 'Storage operation-aware policy helpers are required before applying this migration.';
  end if;
end;
$$;

create index if not exists projects_media_owner_idx on public.projects(user_id);

-- Keep authorization helpers outside the Data API's exposed schemas.
create schema if not exists udeesa_media_private;
revoke all on schema udeesa_media_private from public, anon, authenticated;
grant usage on schema udeesa_media_private to anon, authenticated;

create or replace function udeesa_media_private.can_read_shared_project_media(object_name text)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select exists (
    select 1
    from public.projects as p
    where p.user_id = case when pg_catalog.split_part(object_name, '/', 1) ~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'
      then pg_catalog.split_part(object_name, '/', 1)::uuid else null end
      and (
        (p.id = case when pg_catalog.split_part(object_name, '/', 2) ~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'
          then pg_catalog.split_part(object_name, '/', 2)::uuid else null end
          and pg_catalog.split_part(object_name, '/', 3) ~ '^[0-9a-f]{64}$'
          and pg_catalog.array_length(pg_catalog.string_to_array(object_name, '/'), 1) = 3)
        or (pg_catalog.split_part(object_name, '/', 2) ~ '^[a-zA-Z0-9_-]{1,128}$'
          and pg_catalog.array_length(pg_catalog.string_to_array(object_name, '/'), 1) = 2)
      )
      and p.status = 'published'
      and (
        pg_catalog.jsonb_path_exists(p.project_data, '$.scenes[*] ? (@.panoramaUrl == $asset)', pg_catalog.jsonb_build_object('asset', 'supabase-storage://scene-revisions/' || object_name))
        or pg_catalog.jsonb_path_exists(p.project_data, '$.scenes[*].hotspots[*] ? (@.imageUrl == $asset)', pg_catalog.jsonb_build_object('asset', 'supabase-storage://scene-revisions/' || object_name))
        or pg_catalog.jsonb_path_exists(p.project_data, '$.scenes[*].imageRevisions[*] ? (@.imageUrl == $asset)', pg_catalog.jsonb_build_object('asset', 'supabase-storage://scene-revisions/' || object_name))
        or pg_catalog.jsonb_path_exists(p.project_data, '$.scenes[*].imageRevisions[*].selection ? (@.maskUrl == $asset)', pg_catalog.jsonb_build_object('asset', 'supabase-storage://scene-revisions/' || object_name))
      )
  );
$$;

revoke all on function udeesa_media_private.can_read_shared_project_media(text) from public, anon, authenticated;
grant execute on function udeesa_media_private.can_read_shared_project_media(text) to anon, authenticated;

drop policy if exists "Read explicitly shared project media" on storage.objects;
create policy "Read explicitly shared project media"
on storage.objects for select to anon, authenticated
using (
  bucket_id = 'scene-revisions'
  and storage.allow_any_operation(array['object.get_authenticated_info', 'object.get_authenticated'])
  and udeesa_media_private.can_read_shared_project_media(name)
);

-- An earlier staging revision may have created an exposed RPC with this name.
do $$
begin
  if pg_catalog.to_regprocedure('public.can_read_shared_project_media(text)') is not null then
    execute 'revoke all on function public.can_read_shared_project_media(text) from public, anon, authenticated';
  end if;
end;
$$;
commit;
