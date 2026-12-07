-- Temporary inputs and previews are private and can be removed by their owner.
insert into storage.buckets (id, name, public, file_size_limit)
values ('scene-improve-temporary', 'scene-improve-temporary', false, 26214400)
on conflict (id) do nothing;

do $$
begin
  if exists (select 1 from storage.buckets where id = 'scene-improve-temporary' and public) then
    raise exception 'The scene-improve-temporary bucket must be private.';
  end if;
end;
$$;

drop policy if exists "Users can upload their own improve files" on storage.objects;
create policy "Users can upload their own improve files" on storage.objects for insert to authenticated
with check (bucket_id = 'scene-improve-temporary' and (storage.foldername(name))[1] = auth.uid()::text);

drop policy if exists "Users can read their own improve files" on storage.objects;
create policy "Users can read their own improve files" on storage.objects for select to authenticated
using (bucket_id = 'scene-improve-temporary' and (storage.foldername(name))[1] = auth.uid()::text);

drop policy if exists "Users can delete their own improve files" on storage.objects;
create policy "Users can delete their own improve files" on storage.objects for delete to authenticated
using (bucket_id = 'scene-improve-temporary' and (storage.foldername(name))[1] = auth.uid()::text);
