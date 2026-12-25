-- Ticket 12: creators remove people, add co-creators and delete a drawing; anyone can leave; and a
-- drawing never ends up with nobody in charge.

-- When each member last opened the drawing. Members read each other's rows, and this is nobody's
-- business but the database's, so reading is now granted column by column.
alter table public.draw_members add column seen_at timestamptz not null default now();
revoke select on public.draw_members from authenticated;
grant select (canvas_id, user_id, role, joined_at) on public.draw_members to authenticated;

-- ---------------------------------------------------------------- after somebody is gone

-- However a membership ends, also when the person's sign-in is deleted: the last one out deletes the
-- drawing, and without a creator the member who joined first becomes one. When the drawing itself is
-- being deleted its row is already gone, and there is nothing to do.
create function draw_private.after_member_gone() returns trigger
language plpgsql security definer set search_path = ''
as $$
begin
  perform 1 from public.draw_canvases c where c.id = old.canvas_id for update;
  if not found then return null; end if;
  if not exists (select 1 from public.draw_members m where m.canvas_id = old.canvas_id) then
    delete from public.draw_canvases c where c.id = old.canvas_id;
    return null;
  end if;
  if not exists (select 1 from public.draw_members m where m.canvas_id = old.canvas_id and m.role = 'creator') then
    update public.draw_members m set role = 'creator'
    where m.canvas_id = old.canvas_id and m.user_id = (
      select f.user_id from public.draw_members f where f.canvas_id = old.canvas_id
      order by f.joined_at, f.user_id limit 1);
  end if;
  -- It no longer counts towards the 20 drawings of somebody who cannot see it.
  update public.draw_canvases c set created_by = null where c.id = old.canvas_id and c.created_by = old.user_id;
  return null;
end $$;

-- Tells the open canvases that who is in the drawing has changed. It carries nothing: each phone asks
-- the database, and one that gets no drawing back closes it. Realtime remembers who may listen, so the
-- person who was removed still hears this.
create function draw_private.announce_people() returns trigger
language plpgsql security definer set search_path = ''
as $$
begin
  perform realtime.send('{}'::jsonb, 'people', 'draw:' || coalesce(new.canvas_id, old.canvas_id), true);
  return null;
end $$;
revoke all on function draw_private.after_member_gone(), draw_private.announce_people() from public;

create trigger draw_members_gone after delete on public.draw_members
  for each row execute function draw_private.after_member_gone();
create trigger draw_members_announce after insert or delete or update of role on public.draw_members
  for each row execute function draw_private.announce_people();

-- ---------------------------------------------------------------- what people do

-- Takes the drawing's lock for a creator. Asked again after the wait, as two creators may be removing
-- each other.
create function draw_private.lock_as_creator(canvas uuid) returns void
language plpgsql volatile set search_path = ''
as $$
begin
  if draw_private.is_creator(canvas) then
    perform 1 from public.draw_canvases c where c.id = canvas for update;
    if found and draw_private.is_creator(canvas) then return; end if;
  end if;
  raise exception 'not_found' using errcode = 'PT404';
end $$;
revoke all on function draw_private.lock_as_creator(uuid) from public;

-- Removing somebody who is already gone changes nothing. The invite goes too, because the person who
-- was removed may still have it.
create function public.draw_remove_member(canvas uuid, person uuid) returns void
language plpgsql security definer set search_path = ''
as $$
declare me uuid := draw_private.require_user();
begin
  perform draw_private.lock_as_creator(canvas);
  if person is null or person = me then raise exception 'bad_request' using errcode = 'PT400'; end if;
  delete from public.draw_members m where m.canvas_id = canvas and m.user_id = person;
  if found then delete from public.draw_invites i where i.canvas_id = canvas; end if;
end $$;

create function public.draw_make_creator(canvas uuid, person uuid) returns void
language plpgsql security definer set search_path = ''
as $$
declare me uuid := draw_private.require_user();
begin
  perform draw_private.lock_as_creator(canvas);
  if not exists (select 1 from public.draw_members m where m.canvas_id = canvas and m.user_id = person) then
    raise exception 'not_member' using errcode = 'PT404';
  end if;
  update public.draw_members m set role = 'creator'
  where m.canvas_id = canvas and m.user_id = person and m.role <> 'creator';
end $$;

-- Leaving a drawing one is not in says nothing, so that a retry after a lost reply is no error.
create function public.draw_leave(canvas uuid) returns void
language plpgsql security definer set search_path = ''
as $$
declare me uuid := draw_private.require_user();
begin
  if not draw_private.is_member(canvas) then return; end if;
  perform 1 from public.draw_canvases c where c.id = canvas for update;
  delete from public.draw_members m where m.canvas_id = canvas and m.user_id = me;
end $$;

-- Strokes, members, invites and places all go with the drawing.
create function public.draw_delete_canvas(canvas uuid) returns void
language plpgsql security definer set search_path = ''
as $$
declare me uuid := draw_private.require_user();
begin
  perform draw_private.lock_as_creator(canvas);
  delete from public.draw_canvases c where c.id = canvas;
end $$;

-- Called each time a drawing is opened. A creator who lost their sign-in never leaves, so when no
-- creator has opened the drawing for 14 days, whoever opens it becomes one, unless a member who
-- joined earlier has also been opening it.
create function public.draw_opened(canvas uuid) returns void
language plpgsql security definer set search_path = ''
as $$
declare
  me uuid := draw_private.require_user();
  mine public.draw_members;
  since timestamptz := clock_timestamp() - interval '14 days';
begin
  if not draw_private.is_member(canvas) then raise exception 'not_found' using errcode = 'PT404'; end if;
  perform 1 from public.draw_canvases c where c.id = canvas for update;
  update public.draw_members m set seen_at = clock_timestamp()
  where m.canvas_id = canvas and m.user_id = me returning * into mine;
  if not found then raise exception 'not_found' using errcode = 'PT404'; end if;
  if mine.role = 'creator' or exists (
    select 1 from public.draw_members m
    where m.canvas_id = canvas and m.seen_at > since
      and (m.role = 'creator' or (m.joined_at, m.user_id) < (mine.joined_at, mine.user_id))
  ) then return; end if;
  update public.draw_members m set role = 'creator' where m.canvas_id = canvas and m.user_id = me;
end $$;

-- As before, but the invite is looked up again once the lock is held: the drawing may have been
-- deleted, or the invite cancelled by a removal, while waiting for it.
create or replace function public.draw_join(code text) returns table (result text, canvas uuid)
language plpgsql security definer set search_path = ''
as $$
declare
  me uuid := draw_private.require_user();
  invite public.draw_invites;
begin
  if draw_private.too_many_wrong_codes(me) then
    return query select 'too_many', null::uuid; return;
  end if;
  select * into invite from public.draw_invites i where i.code_hash = draw_private.hash_code(draw_join.code);
  if not found then
    perform draw_private.note_wrong_code(me);
    return query select 'wrong', null::uuid; return;
  end if;
  -- Opening the link again later just opens the drawing.
  if exists (select 1 from public.draw_members m where m.canvas_id = invite.canvas_id and m.user_id = me) then
    return query select 'ok', invite.canvas_id; return;
  end if;
  if invite.expires_at <= now() then
    return query select 'expired', null::uuid; return;
  end if;
  -- The lock makes two people joining at once count each other.
  perform 1 from public.draw_canvases c where c.id = invite.canvas_id for update;
  if not exists (select 1 from public.draw_invites i where i.code_hash = invite.code_hash) then
    return query select 'wrong', null::uuid; return;
  end if;
  if (select count(*) from public.draw_members m where m.canvas_id = invite.canvas_id)
    >= (select s.members_per_drawing from public.draw_settings s) then
    return query select 'full', null::uuid; return;
  end if;
  insert into public.draw_members (canvas_id, user_id) values (invite.canvas_id, me);
  return query select 'ok', invite.canvas_id;
end $$;

revoke all on function public.draw_remove_member(uuid, uuid), public.draw_make_creator(uuid, uuid),
  public.draw_leave(uuid), public.draw_delete_canvas(uuid), public.draw_opened(uuid) from public, anon;
grant execute on function public.draw_remove_member(uuid, uuid), public.draw_make_creator(uuid, uuid),
  public.draw_leave(uuid), public.draw_delete_canvas(uuid), public.draw_opened(uuid) to authenticated;
