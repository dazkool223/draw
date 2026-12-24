-- Ticket 10: any member can clear a drawing, and restore the latest clear for 24 hours.
--
-- A cleared stroke is marked deleted like an undone one, so every phone takes it off in the usual
-- way, also a page from before this change. Two things set it apart: it keeps its points until they
-- can no longer be restored, and clear_revision says which clear hid it.

alter table public.draw_strokes
  add column clear_revision bigint,
  -- When the stroke was undone or cleared. Null while it is on the drawing.
  add column removed_at timestamptz;
update public.draw_strokes set removed_at = now() where deleted;
create index draw_strokes_removed on public.draw_strokes (removed_at) where deleted;

-- The latest clear, while nobody has restored it.
alter table public.draw_canvases
  add column clear_revision bigint,
  add column cleared_at timestamptz;

-- Hides everything saved so far. `seen` is the revision the person was looking at: if somebody else
-- cleared after it, nothing happens, so two people clearing at once cannot replace a clear worth
-- restoring with one of an almost empty drawing.
create function public.draw_clear(canvas uuid, seen bigint) returns bigint
language plpgsql security definer set search_path = ''
as $$
declare
  me uuid := draw_private.require_user();
  held public.draw_canvases;
  moment timestamptz;
begin
  if not draw_private.is_member(canvas) then
    raise exception 'not_found' using errcode = 'PT404';
  end if;
  if seen is null then raise exception 'bad_request' using errcode = 'PT400'; end if;
  select * into held from public.draw_canvases c where c.id = canvas for update;
  if not found then raise exception 'not_found' using errcode = 'PT404'; end if;
  if held.clear_revision > seen then return held.revision; end if;

  -- The clock and not now(), which is from before any wait for the lock.
  moment := clock_timestamp();
  update public.draw_strokes s
  set deleted = true, clear_revision = held.revision + 1, removed_at = moment, revision = held.revision + 1
  where s.canvas_id = canvas and not s.deleted;
  -- An empty drawing is not cleared again, so the clear before it can still be restored.
  if not found then return held.revision; end if;
  -- The count and the size stay: the space is free only once the points are gone.
  update public.draw_canvases c
  set revision = held.revision + 1, clear_revision = held.revision + 1, cleared_at = moment
  where c.id = canvas;
  return held.revision + 1;
end $$;

-- Brings back what the latest clear hid, in its old place in the order.
create function public.draw_restore(canvas uuid) returns bigint
language plpgsql security definer set search_path = ''
as $$
declare
  me uuid := draw_private.require_user();
  held public.draw_canvases;
begin
  if not draw_private.is_member(canvas) then
    raise exception 'not_found' using errcode = 'PT404';
  end if;
  select * into held from public.draw_canvases c where c.id = canvas for update;
  if not found then raise exception 'not_found' using errcode = 'PT404'; end if;
  if held.clear_revision is null or held.cleared_at <= clock_timestamp() - interval '24 hours' then
    raise exception 'cannot_restore' using errcode = 'PT403';
  end if;

  -- A line its author undid after the clear has no points left and stays away.
  update public.draw_strokes s
  set deleted = false, clear_revision = null, removed_at = null, revision = held.revision + 1
  where s.canvas_id = canvas and s.clear_revision = held.clear_revision and cardinality(s.points) > 0;
  update public.draw_canvases c
  set revision = held.revision + 1, clear_revision = null, cleared_at = null
  where c.id = canvas;
  return held.revision + 1;
end $$;

-- Takes back every part of one of this person's own lines, also when a clear has hidden it, so that
-- a restore does not bring it back. Only lines that still have points are left to take back.
create or replace function public.draw_undo_line(canvas uuid, stroke_group uuid) returns bigint
language plpgsql security definer set search_path = ''
as $$
declare
  me uuid := draw_private.require_user();
  rev bigint;
  gone int;
  freed bigint;
begin
  if not draw_private.is_member(canvas) then
    raise exception 'not_found' using errcode = 'PT404';
  end if;
  select c.revision into rev from public.draw_canvases c where c.id = canvas for update;
  if not found then raise exception 'not_found' using errcode = 'PT404'; end if;

  -- The marker row stays, so only the points are given back.
  select coalesce(sum(2 * cardinality(s.points)), 0) into freed from public.draw_strokes s
  where s.canvas_id = canvas and s.group_id = stroke_group and s.author_id = me and cardinality(s.points) > 0;
  update public.draw_strokes s
  set deleted = true, points = '{}', clear_revision = null, removed_at = clock_timestamp(), revision = rev + 1
  where s.canvas_id = canvas and s.group_id = stroke_group and s.author_id = me and cardinality(s.points) > 0;
  get diagnostics gone = row_count;
  if gone = 0 then return rev; end if;
  update public.draw_canvases c set revision = rev + 1, stroke_count = c.stroke_count - gone,
    bytes = c.bytes - freed
  where c.id = canvas;
  return rev + 1;
end $$;

-- Two changes to saving. The answer also says whether the stroke has been undone or cleared since,
-- for a phone that sends it again after a lost reply. And a later part of a line is taken when the
-- part before it was cleared, because a stroke saved after a clear stays.
-- A new column in the answer needs a new function; nothing else depends on the old one.
drop function public.draw_save_stroke(uuid, uuid, uuid, int, text, text, int, smallint[]);
create function public.draw_save_stroke(
  canvas uuid, stroke uuid, stroke_group uuid, part int, kind text, colour text, width int, points smallint[]
) returns table (saved_position bigint, saved_revision bigint, saved_deleted boolean)
language plpgsql security definer set search_path = ''
as $$
#variable_conflict use_column
declare
  me uuid := draw_private.require_user();
  held public.draw_canvases;
  old public.draw_strokes;
  size int;
begin
  if not draw_private.is_member(canvas) then
    raise exception 'not_found' using errcode = 'PT404';
  end if;
  -- Everything that changes a drawing takes this lock, so positions and revisions never clash.
  select * into held from public.draw_canvases c where c.id = canvas for update;
  if not found then raise exception 'not_found' using errcode = 'PT404'; end if;

  select * into old from public.draw_strokes s where s.id = stroke;
  if found then
    if old.canvas_id <> canvas or old.author_id is distinct from me then
      raise exception 'bad_stroke' using errcode = 'PT400';
    end if;
    return query select old.position, old.revision, old.deleted;
    return;
  end if;

  if stroke is null or stroke_group is null or draw_save_stroke.part is null
    or draw_save_stroke.part not between 0 and 1000
    or (draw_save_stroke.part = 0) <> (stroke = stroke_group)
    or not draw_private.valid_stroke(
      draw_save_stroke.kind, draw_save_stroke.colour, draw_save_stroke.width, draw_save_stroke.points)
  then
    raise exception 'bad_stroke' using errcode = 'PT400';
  end if;
  -- A later part must follow a saved part of this person's own line that they have not undone.
  if draw_save_stroke.part > 0 and not exists (
    select 1 from public.draw_strokes s
    where s.canvas_id = canvas and s.group_id = stroke_group
      and s.part = draw_save_stroke.part - 1 and s.author_id = me
      and (not s.deleted or s.clear_revision is not null)
  ) then
    raise exception 'bad_stroke' using errcode = 'PT400';
  end if;
  size := draw_private.stroke_bytes(draw_save_stroke.points);
  if held.stroke_count >= 10000 or held.bytes + size > 10 * 1024 * 1024 then
    raise exception 'drawing_full' using errcode = 'PT403';
  end if;
  if (select count(*) from public.draw_strokes s
      where s.author_id = me and s.created_at > now() - interval '1 minute') >= 300 then
    raise exception 'too_fast' using errcode = 'PT429';
  end if;

  if draw_private.space_used_up() then
    raise exception 'storage_full' using errcode = 'PT403';
  end if;

  update public.draw_canvases c
  set revision = c.revision + 1, last_position = c.last_position + 1, stroke_count = c.stroke_count + 1,
    bytes = c.bytes + size
  where c.id = canvas
  returning * into held;
  insert into public.draw_strokes
    (id, canvas_id, author_id, group_id, part, position, revision, kind, colour, width, points)
  values (stroke, canvas, me, stroke_group, draw_save_stroke.part, held.last_position, held.revision,
    draw_save_stroke.kind, draw_save_stroke.colour, draw_save_stroke.width, draw_save_stroke.points);
  return query select held.last_position, held.revision, false;
end $$;

revoke all on function
  public.draw_clear(uuid, bigint), public.draw_restore(uuid),
  public.draw_save_stroke(uuid, uuid, uuid, int, text, text, int, smallint[])
from public, anon;
grant execute on function
  public.draw_clear(uuid, bigint), public.draw_restore(uuid),
  public.draw_save_stroke(uuid, uuid, uuid, int, text, text, int, smallint[])
to authenticated;

-- ---------------------------------------------------------------- cleaning up

-- Empties strokes cleared over 24 hours ago and deletes markers over 7 days old. No revision rises,
-- because phones took these strokes off long ago. A phone away for longer reads everything again.
create function draw_private.clean_up() returns void
language plpgsql set search_path = ''
as $$
declare
  c_id uuid;
  emptied int;
  freed bigint;
  forgotten int;
begin
  for c_id in
    select distinct s.canvas_id from public.draw_strokes s
    where s.deleted and (s.removed_at <= clock_timestamp() - interval '7 days'
      or (s.removed_at <= clock_timestamp() - interval '24 hours' and cardinality(s.points) > 0))
    order by 1
  loop
    -- The same lock as for changes, so a restore never meets half-emptied strokes.
    perform 1 from public.draw_canvases c where c.id = c_id for update;
    continue when not found;

    select count(*), coalesce(sum(2 * cardinality(s.points)), 0) into emptied, freed
    from public.draw_strokes s
    where s.canvas_id = c_id and s.deleted and cardinality(s.points) > 0
      and s.removed_at <= clock_timestamp() - interval '24 hours';
    if emptied > 0 then
      update public.draw_strokes s set points = '{}'
      where s.canvas_id = c_id and s.deleted and cardinality(s.points) > 0
        and s.removed_at <= clock_timestamp() - interval '24 hours';
    end if;

    delete from public.draw_strokes s
    where s.canvas_id = c_id and s.deleted and cardinality(s.points) = 0
      and s.removed_at <= clock_timestamp() - interval '7 days';
    get diagnostics forgotten = row_count;

    update public.draw_canvases c
    set stroke_count = c.stroke_count - emptied,
      bytes = c.bytes - freed - forgotten * draw_private.stroke_bytes('{}')
    where c.id = c_id;
  end loop;
end $$;
revoke all on function draw_private.clean_up() from public;

-- The scheduler is shared with the other app. This adds one job of our own and touches no other.
select cron.schedule('draw-clean-up', '17 * * * *', 'select draw_private.clean_up()');
