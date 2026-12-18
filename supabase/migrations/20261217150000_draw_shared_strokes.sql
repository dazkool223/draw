-- Ticket 06: phones are told when a drawing changes, and members can see who has it open.
--
-- Realtime is shared with the other app in this project. The two policies below only ever allow
-- channels named draw:<drawing id>, and they take nothing away from any other channel.

-- The drawing a channel belongs to, or null for a channel that is not ours.
create function draw_private.channel_canvas(topic text) returns uuid
language sql immutable set search_path = ''
as $$
  select case when topic ~ '^draw:[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'
    then substr(topic, 6)::uuid end;
$$;
revoke all on function draw_private.channel_canvas(text) from public;
grant execute on function draw_private.channel_canvas(text) to authenticated;

-- Runs in the transaction that made the change, so a change is announced if and only if it was
-- saved. It carries only the number: phones read the change itself under the usual access rules.
-- realtime.send turns its own failures into warnings, so a fault there never stops a save.
create function draw_private.announce_revision() returns trigger
language plpgsql set search_path = ''
as $$
begin
  perform realtime.send(jsonb_build_object('revision', new.revision), 'changed', 'draw:' || new.id, true);
  return null;
end $$;
revoke all on function draw_private.announce_revision() from public;

-- On the revision itself, so every later function that raises it is covered too.
create trigger draw_canvases_announce after update of revision on public.draw_canvases
  for each row when (old.revision is distinct from new.revision)
  execute function draw_private.announce_revision();

create policy "draw: members listen to their drawings" on realtime.messages
  for select to authenticated using (
    extension in ('broadcast', 'presence')
    and (select draw_private.is_member(draw_private.channel_canvas((select realtime.topic()))))
  );

-- Phones may only say that they are here. Announcing changes is the database's job.
create policy "draw: members show they are here" on realtime.messages
  for insert to authenticated with check (
    extension = 'presence'
    and (select draw_private.is_member(draw_private.channel_canvas((select realtime.topic()))))
  );
