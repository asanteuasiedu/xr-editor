-- Revision images are private. Active scene media retains the existing project format.
insert into storage.buckets (id, name, public)
values ('scene-revisions', 'scene-revisions', false)
on conflict (id) do nothing;

do $$
begin
  if exists (select 1 from storage.buckets where id = 'scene-revisions' and public) then
    raise exception 'The scene-revisions bucket must be private before applying these policies.';
  end if;
end;
$$;

drop policy if exists "Users can upload their own scene revisions" on storage.objects;
create policy "Users can upload their own scene revisions"
on storage.objects for insert to authenticated
with check (bucket_id = 'scene-revisions' and (storage.foldername(name))[1] = auth.uid()::text);

drop policy if exists "Users can read their own scene revisions" on storage.objects;
create policy "Users can read their own scene revisions"
on storage.objects for select to authenticated
using (bucket_id = 'scene-revisions' and (storage.foldername(name))[1] = auth.uid()::text);
