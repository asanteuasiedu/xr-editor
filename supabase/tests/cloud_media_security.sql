-- ISOLATED STAGING ONLY. Run after the three cloud-media migrations.
-- The fixture rows are synthetic and the transaction is always rolled back.
-- This script tests SQL/RLS, not the Vercel route's own authorization checks.
begin;

do $$
begin
  if pg_catalog.current_setting('udeesa.allow_cloud_media_tests', true) is distinct from 'true' then
    raise exception 'Use an isolated staging database and explicitly enable udeesa.allow_cloud_media_tests.';
  end if;
  if pg_catalog.to_regprocedure('storage.allow_any_operation(text[])') is null
    or pg_catalog.to_regprocedure('udeesa_media_private.can_read_shared_project_media(text)') is null
    or pg_catalog.to_regprocedure('udeesa_media_private.can_record_classroom_analytics(uuid,uuid,text)') is null
    or pg_catalog.to_regprocedure('public.consume_classroom_access_rate_limit(text)') is null then
    raise exception 'Required Storage helpers or cloud-media migrations are missing.';
  end if;
  if not exists (select 1 from storage.buckets where id = 'scene-revisions' and not public) then
    raise exception 'The scene-revisions bucket must be private.';
  end if;
  if pg_catalog.has_schema_privilege('anon', 'udeesa_media_private', 'CREATE')
    or pg_catalog.has_schema_privilege('authenticated', 'udeesa_media_private', 'CREATE')
    or not pg_catalog.has_schema_privilege('anon', 'udeesa_media_private', 'USAGE')
    or not pg_catalog.has_schema_privilege('authenticated', 'udeesa_media_private', 'USAGE') then
    raise exception 'Private helper schema privileges are incorrect.';
  end if;
  if pg_catalog.has_function_privilege('anon', 'public.consume_classroom_access_rate_limit(text)', 'EXECUTE')
    or pg_catalog.has_function_privilege('authenticated', 'public.consume_classroom_access_rate_limit(text)', 'EXECUTE')
    or not pg_catalog.has_function_privilege('service_role', 'public.consume_classroom_access_rate_limit(text)', 'EXECUTE') then
    raise exception 'The rate-limit RPC must be service-role only.';
  end if;
  if pg_catalog.to_regprocedure('public.can_read_shared_project_media(text)') is not null
    and (pg_catalog.has_function_privilege('anon', pg_catalog.to_regprocedure('public.can_read_shared_project_media(text)'), 'EXECUTE')
      or pg_catalog.has_function_privilege('authenticated', pg_catalog.to_regprocedure('public.can_read_shared_project_media(text)'), 'EXECUTE')) then
    raise exception 'The old public media helper is executable by an API role.';
  end if;
  if pg_catalog.to_regprocedure('public.can_record_classroom_analytics(uuid,uuid,text)') is not null
    and (pg_catalog.has_function_privilege('anon', pg_catalog.to_regprocedure('public.can_record_classroom_analytics(uuid,uuid,text)'), 'EXECUTE')
      or pg_catalog.has_function_privilege('authenticated', pg_catalog.to_regprocedure('public.can_record_classroom_analytics(uuid,uuid,text)'), 'EXECUTE')) then
    raise exception 'The old public classroom helper is executable by an API role.';
  end if;
  if pg_catalog.to_regprocedure('public.get_classroom_project_by_slug(text)') is not null
    and (pg_catalog.has_function_privilege('anon', pg_catalog.to_regprocedure('public.get_classroom_project_by_slug(text)'), 'EXECUTE')
      or pg_catalog.has_function_privilege('authenticated', pg_catalog.to_regprocedure('public.get_classroom_project_by_slug(text)'), 'EXECUTE')) then
    raise exception 'The legacy classroom loader is executable by an API role.';
  end if;
end;
$$;

-- Use fixed, synthetic IDs. A collision aborts instead of changing existing rows.
insert into auth.users (id, aud, role, email) values
  ('f1010000-0000-4000-8000-000000000001', 'authenticated', 'authenticated', 'cloud-media-owner@example.invalid'),
  ('f1010000-0000-4000-8000-000000000002', 'authenticated', 'authenticated', 'cloud-media-viewer@example.invalid');

insert into public.projects (id, user_id, title, status, project_data) values
  ('f1020000-0000-4000-8000-000000000001', 'f1010000-0000-4000-8000-000000000001', 'RLS fixture draft', 'draft',
   pg_catalog.jsonb_build_object('scenes', pg_catalog.jsonb_build_array(pg_catalog.jsonb_build_object(
     'panoramaUrl', 'supabase-storage://scene-revisions/f1010000-0000-4000-8000-000000000001/f1020000-0000-4000-8000-000000000001/' || pg_catalog.repeat('e', 64))))),
  ('f1020000-0000-4000-8000-000000000002', 'f1010000-0000-4000-8000-000000000001', 'RLS fixture published', 'published',
   pg_catalog.jsonb_build_object('scenes', pg_catalog.jsonb_build_array(pg_catalog.jsonb_build_object(
     'panoramaUrl', 'supabase-storage://scene-revisions/f1010000-0000-4000-8000-000000000001/f1020000-0000-4000-8000-000000000002/' || pg_catalog.repeat('a', 64),
     'hotspots', pg_catalog.jsonb_build_array(pg_catalog.jsonb_build_object(
       'imageUrl', 'supabase-storage://scene-revisions/f1010000-0000-4000-8000-000000000001/f1020000-0000-4000-8000-000000000002/' || pg_catalog.repeat('b', 64)),
       pg_catalog.jsonb_build_object('imageUrl', 'supabase-storage://scene-revisions/f1010000-0000-4000-8000-000000000001/f1020000-0000-4000-8000-000000000001/' || pg_catalog.repeat('e', 64)),
       pg_catalog.jsonb_build_object('imageUrl', 'supabase-storage://scene-revisions/f1010000-0000-4000-8000-000000000001/f1040000-0000-4000-8000-000000000001//bad')),
     'imageRevisions', pg_catalog.jsonb_build_array(pg_catalog.jsonb_build_object(
       'imageUrl', 'supabase-storage://scene-revisions/f1010000-0000-4000-8000-000000000001/f1040000-0000-4000-8000-000000000001',
       'selection', pg_catalog.jsonb_build_object('maskUrl', 'supabase-storage://scene-revisions/f1010000-0000-4000-8000-000000000001/f1040000-0000-4000-8000-000000000001-mask'))),
     'unrelatedField', 'supabase-storage://scene-revisions/f1010000-0000-4000-8000-000000000001/f1020000-0000-4000-8000-000000000002/' || pg_catalog.repeat('c', 64),
     'otherProjectField', 'supabase-storage://scene-revisions/f1010000-0000-4000-8000-000000000001/f1020000-0000-4000-8000-000000000001/' || pg_catalog.repeat('e', 64)))));

insert into storage.objects (bucket_id, name) values
  ('scene-revisions', 'f1010000-0000-4000-8000-000000000001/f1020000-0000-4000-8000-000000000001/' || pg_catalog.repeat('e', 64)),
  ('scene-revisions', 'f1010000-0000-4000-8000-000000000001/f1020000-0000-4000-8000-000000000002/' || pg_catalog.repeat('a', 64)),
  ('scene-revisions', 'f1010000-0000-4000-8000-000000000001/f1020000-0000-4000-8000-000000000002/' || pg_catalog.repeat('b', 64)),
  ('scene-revisions', 'f1010000-0000-4000-8000-000000000001/f1040000-0000-4000-8000-000000000001'),
  ('scene-revisions', 'f1010000-0000-4000-8000-000000000001/f1040000-0000-4000-8000-000000000001-mask'),
  ('scene-revisions', 'f1010000-0000-4000-8000-000000000001/f1020000-0000-4000-8000-000000000002/' || pg_catalog.repeat('c', 64));

insert into public.project_classrooms (id, project_id, owner_user_id, name, share_slug, is_active) values
  ('f1030000-0000-4000-8000-000000000001', 'f1020000-0000-4000-8000-000000000001', 'f1010000-0000-4000-8000-000000000001', 'Active', 'fixture-active-classroom', true),
  ('f1030000-0000-4000-8000-000000000002', 'f1020000-0000-4000-8000-000000000001', 'f1010000-0000-4000-8000-000000000001', 'Disabled', 'fixture-disabled-classroom', false),
  ('f1030000-0000-4000-8000-000000000003', 'f1020000-0000-4000-8000-000000000001', 'f1010000-0000-4000-8000-000000000001', 'Legacy', 'udeesa-f1020000-abc123', true),
  ('f1030000-0000-4000-8000-000000000004', 'f1020000-0000-4000-8000-000000000002', 'f1010000-0000-4000-8000-000000000001', 'Published disabled', 'fixture-published-disabled', false);

-- Anonymous object reads: exactly four serialized fields are allowed; draft,
-- unrelated JSON, wrong project paths, object signing and listing are denied.
set local role anon;
select pg_catalog.set_config('request.jwt.claim.sub', '', true);
select pg_catalog.set_config('request.jwt.claims', '{"role":"anon"}', true);
select pg_catalog.set_config('storage.operation', 'object.get_authenticated', true);
do $$
begin
  if (select pg_catalog.count(*) from storage.objects where bucket_id = 'scene-revisions'
    and name like 'f1010000-0000-4000-8000-000000000001/%') <> 4 then
    raise exception 'Anonymous published-media reads did not match the four serialized media fields.';
  end if;
  if (select pg_catalog.count(*) from storage.objects where bucket_id = 'scene-revisions' and name in (
    'f1010000-0000-4000-8000-000000000001/f1020000-0000-4000-8000-000000000002/' || pg_catalog.repeat('a', 64),
    'f1010000-0000-4000-8000-000000000001/f1020000-0000-4000-8000-000000000002/' || pg_catalog.repeat('b', 64),
    'f1010000-0000-4000-8000-000000000001/f1040000-0000-4000-8000-000000000001',
    'f1010000-0000-4000-8000-000000000001/f1040000-0000-4000-8000-000000000001-mask')) <> 4 then
    raise exception 'Panorama, hotspot, legacy revision, or legacy mask media was denied.';
  end if;
  if exists (select 1 from storage.objects where bucket_id = 'scene-revisions'
    and name = 'f1010000-0000-4000-8000-000000000001/f1020000-0000-4000-8000-000000000002/' || pg_catalog.repeat('c', 64)) then
    raise exception 'A reference outside the four serialized fields was accepted.';
  end if;
  if exists (select 1 from storage.objects where bucket_id = 'scene-revisions'
    and name like 'f1010000-0000-4000-8000-000000000001/f1020000-0000-4000-8000-000000000001/%') then
    raise exception 'Anonymous user could read a draft or mismatched project path.';
  end if;
  if exists (select 1 from public.project_classrooms where id::text like 'f1030000-%') then
    raise exception 'Anonymous user could enumerate classroom links.';
  end if;
  if udeesa_media_private.can_read_shared_project_media('f1010000-0000-4000-8000-000000000001/f1040000-0000-4000-8000-000000000001//bad') then
    raise exception 'A malformed legacy path was accepted.';
  end if;
end;
$$;
select pg_catalog.set_config('storage.operation', 'object.get_authenticated_info', true);
do $$
begin
  if not exists (select 1 from storage.objects where bucket_id = 'scene-revisions'
    and name = 'f1010000-0000-4000-8000-000000000001/f1020000-0000-4000-8000-000000000002/' || pg_catalog.repeat('a', 64)) then
    raise exception 'Published object metadata read was denied.';
  end if;
end;
$$;
select pg_catalog.set_config('storage.operation', 'object.list', true);
do $$
begin
  if exists (select 1 from storage.objects where bucket_id = 'scene-revisions'
    and name like 'f1010000-0000-4000-8000-000000000001/%') then
    raise exception 'Anonymous bucket listing exposed another owner''s media.';
  end if;
end;
$$;
select pg_catalog.set_config('storage.operation', 'object.sign', true);
do $$
begin
  if exists (select 1 from storage.objects where bucket_id = 'scene-revisions'
    and name like 'f1010000-0000-4000-8000-000000000001/%') then
    raise exception 'Anonymous direct signing could read a protected object.';
  end if;
end;
$$;

-- Valid active classroom and general published analytics succeed.
insert into public.project_analytics_events (project_id, classroom_id, classroom_name, share_slug, session_id, event_type)
values ('f1020000-0000-4000-8000-000000000001', 'f1030000-0000-4000-8000-000000000001', 'Active', 'fixture-active-classroom', 'fixture-session', 'scene_view');
insert into public.project_analytics_events (project_id, session_id, event_type)
values ('f1020000-0000-4000-8000-000000000002', 'fixture-session', 'scene_view');
insert into public.project_analytics_events (project_id, classroom_id, share_slug, session_id, event_type)
values ('f1020000-0000-4000-8000-000000000001', 'f1030000-0000-4000-8000-000000000003', 'udeesa-f1020000-abc123', 'fixture-session', 'scene_view');
do $$
begin
  begin
    insert into public.project_analytics_events (project_id, classroom_id, share_slug, session_id, event_type)
    values ('f1020000-0000-4000-8000-000000000001', 'f1030000-0000-4000-8000-000000000001', 'wrong-slug', 'fixture-session', 'scene_view');
    raise exception 'Invalid classroom analytics was accepted.';
  exception when insufficient_privilege then null; end;
  begin
    insert into public.project_analytics_events (project_id, classroom_id, share_slug, session_id, event_type)
    values ('f1020000-0000-4000-8000-000000000001', 'f1030000-0000-4000-8000-000000000002', 'fixture-disabled-classroom', 'fixture-session', 'scene_view');
    raise exception 'Disabled classroom analytics was accepted.';
  exception when insufficient_privilege then null; end;
  begin
    insert into public.project_analytics_events (project_id, classroom_id, share_slug, session_id, event_type)
    values ('f1020000-0000-4000-8000-000000000002', 'f1030000-0000-4000-8000-000000000004', 'fixture-published-disabled', 'fixture-session', 'scene_view');
    raise exception 'Published-project policy bypassed disabled classroom analytics.';
  exception when insufficient_privilege then null; end;
  begin
    insert into public.project_analytics_events (project_id, classroom_id, share_slug, session_id, event_type)
    values ('f1020000-0000-4000-8000-000000000002', 'f1030000-0000-4000-8000-000000000001', 'fixture-active-classroom', 'fixture-session', 'scene_view');
    raise exception 'Cross-project classroom analytics was accepted.';
  exception when insufficient_privilege then null; end;
end;
$$;

-- A signed-in non-owner cannot read/list draft objects or inject private analytics.
reset role;
set local role authenticated;
select pg_catalog.set_config('request.jwt.claim.sub', 'f1010000-0000-4000-8000-000000000002', true);
select pg_catalog.set_config('request.jwt.claims', '{"role":"authenticated","sub":"f1010000-0000-4000-8000-000000000002"}', true);
select pg_catalog.set_config('storage.operation', 'object.get_authenticated', true);
do $$
begin
  if exists (select 1 from storage.objects where bucket_id = 'scene-revisions'
    and name like 'f1010000-0000-4000-8000-000000000001/f1020000-0000-4000-8000-000000000001/%') then
    raise exception 'Another account could read private media.';
  end if;
  if exists (select 1 from public.project_analytics_events where session_id = 'fixture-session') then
    raise exception 'Another account could read owner analytics.';
  end if;
  begin
    insert into public.project_analytics_events (project_id, user_id, session_id, event_type)
    values ('f1020000-0000-4000-8000-000000000001', 'f1010000-0000-4000-8000-000000000002', 'fixture-session', 'scene_view');
    raise exception 'Another account could insert analytics for an unshared draft.';
  exception when insufficient_privilege then null; end;
  begin
    insert into storage.objects (bucket_id, name)
    values ('scene-revisions', 'f1010000-0000-4000-8000-000000000001/fixture-foreign-upload');
    raise exception 'Another account could upload into the owner''s Storage path.';
  exception when insufficient_privilege then null; end;
end;
$$;
select pg_catalog.set_config('storage.operation', 'object.list', true);
do $$
begin
  if exists (select 1 from storage.objects where bucket_id = 'scene-revisions'
    and name like 'f1010000-0000-4000-8000-000000000001/%') then
    raise exception 'Another account could list private media.';
  end if;
end;
$$;

-- Owner policies must still permit reads, their own listing, and draft analytics.
select pg_catalog.set_config('request.jwt.claim.sub', 'f1010000-0000-4000-8000-000000000001', true);
select pg_catalog.set_config('request.jwt.claims', '{"role":"authenticated","sub":"f1010000-0000-4000-8000-000000000001"}', true);
do $$
begin
  if (select pg_catalog.count(*) from storage.objects where bucket_id = 'scene-revisions'
    and name like 'f1010000-0000-4000-8000-000000000001/%') <> 6 then
    raise exception 'Owner Storage access was weakened.';
  end if;
  if (select pg_catalog.count(*) from public.project_classrooms where id::text like 'f1030000-%') <> 4 then
    raise exception 'Owner classroom management access was weakened.';
  end if;
  if (select pg_catalog.count(*) from public.project_analytics_events where session_id = 'fixture-session') <> 3 then
    raise exception 'Owner analytics visibility was weakened.';
  end if;
end;
$$;
insert into storage.objects (bucket_id, name)
values ('scene-revisions', 'f1010000-0000-4000-8000-000000000001/f1020000-0000-4000-8000-000000000001/' || pg_catalog.repeat('d', 64));
insert into public.project_analytics_events (project_id, user_id, session_id, event_type)
values ('f1020000-0000-4000-8000-000000000001', 'f1010000-0000-4000-8000-000000000001', 'fixture-owner', 'scene_view');

-- Mirror the server's active-slug/project match with service_role. The actual
-- HTTP handler and exact media-reference checks are covered by application tests.
reset role;
do $$
begin
  if exists (select 1 from public.classroom_access_rate_limits where subject_hash = pg_catalog.repeat('f', 64)) then
    raise exception 'Rate-limit test fixture already exists.';
  end if;
end;
$$;
set local role service_role;
do $$
declare slug text;
begin
  foreach slug in array array['fixture-active-classroom', 'udeesa-f1020000-abc123'] loop
    if not exists (select 1 from public.project_classrooms c join public.projects p on p.id = c.project_id
      where c.share_slug = slug and c.is_active and c.owner_user_id = p.user_id and p.status in ('draft', 'published')) then
      raise exception 'An active or legacy classroom could not be resolved.';
    end if;
  end loop;
  foreach slug in array array['fixture-disabled-classroom', 'fixture-missing-classroom'] loop
    if exists (select 1 from public.project_classrooms c join public.projects p on p.id = c.project_id
      where c.share_slug = slug and c.is_active and c.owner_user_id = p.user_id and p.status in ('draft', 'published')) then
      raise exception 'A disabled or invalid classroom matched the server lookup.';
    end if;
  end loop;
end;
$$;

-- A shared IP has one fixed-window budget: 53 viewers x 20 requests fit,
-- and request 1801 is denied. This does not model concurrent traffic or WAF.
do $$
declare i integer; subject text := pg_catalog.repeat('f', 64);
begin
  for i in 1..1800 loop
    if not public.consume_classroom_access_rate_limit(subject) then
      raise exception 'Shared-IP budget rejected request % before the limit.', i;
    end if;
  end loop;
  if public.consume_classroom_access_rate_limit(subject) then
    raise exception 'Shared-IP request 1801 was not rate-limited.';
  end if;
end;
$$;

reset role;
select 'Cloud-media SQL/RLS assertions passed; fixtures will be rolled back.' as result;
rollback;
