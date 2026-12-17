-- Limits on space. This project is shared, and a full database stops the other app too.
-- Counting strokes was not enough: 10,000 strokes of the largest size are about 300 MB.

alter table public.draw_settings
  add column storage_limit_mb smallint not null default 100 check (storage_limit_mb between 10 and 400);

alter table public.draw_canvases add column bytes bigint not null default 0;

-- 400 covers the row itself and its index entries; points take two bytes a number.
create function draw_private.stroke_bytes(points smallint[]) returns int
language sql immutable set search_path = ''
as $$ select 400 + 2 * cardinality(points); $$;
revoke all on function draw_private.stroke_bytes(smallint[]) from public;

update public.draw_canvases c set bytes = coalesce(
  (select sum(draw_private.stroke_bytes(s.points)) from public.draw_strokes s where s.canvas_id = c.id), 0);

create function draw_private.space_used_up() returns boolean
language sql stable set search_path = ''
as $$
  select coalesce((select sum(c.bytes) from public.draw_canvases c), 0)
    >= (select s.storage_limit_mb from public.draw_settings s) * 1024::bigint * 1024;
$$;
revoke all on function draw_private.space_used_up() from public;

create or replace function public.draw_create_canvas(canvas uuid, name text) returns void
language plpgsql security definer set search_path = ''
as $$
declare
  me uuid := draw_private.require_user();
  cleaned text := draw_private.clean_name(draw_create_canvas.name);
  owner uuid;
begin
  if canvas is null then raise exception 'bad_request' using errcode = 'PT400'; end if;
  -- Locking the profile makes two creates at once count each other.
  perform 1 from public.draw_profiles p where p.id = me for update;
  if not found then raise exception 'no_profile' using errcode = 'PT403'; end if;

  select c.created_by into owner from public.draw_canvases c where c.id = canvas;
  if found then
    if owner is distinct from me then raise exception 'bad_request' using errcode = 'PT400'; end if;
    return;
  end if;
  if (select count(*) from public.draw_canvases c where c.created_by = me) >= 20 then
    raise exception 'too_many_drawings' using errcode = 'PT403';
  end if;
  -- Someone can sign in again to get another 20, so there is also a limit for everybody together.
  if (select count(*) from public.draw_canvases) >= 1000 or draw_private.space_used_up() then
    raise exception 'storage_full' using errcode = 'PT403';
  end if;
  insert into public.draw_canvases (id, name, created_by) values (canvas, cleaned, me);
  insert into public.draw_members (canvas_id, user_id, role) values (canvas, me, 'creator');
end $$;

create or replace function public.draw_save_stroke(
  canvas uuid, stroke uuid, stroke_group uuid, part int, kind text, colour text, width int, points smallint[]
) returns table (saved_position bigint, saved_revision bigint)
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
    return query select old.position, old.revision;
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
  -- A later part must follow a saved part of this person's own line.
  if draw_save_stroke.part > 0 and not exists (
    select 1 from public.draw_strokes s
    where s.canvas_id = canvas and s.group_id = stroke_group
      and s.part = draw_save_stroke.part - 1 and s.author_id = me and not s.deleted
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
  return query select held.last_position, held.revision;
end $$;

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

  -- The marker row stays, so only the points are given back. Saving and undoing over and over still adds up.
  select coalesce(sum(2 * cardinality(s.points)), 0) into freed from public.draw_strokes s
  where s.canvas_id = canvas and s.group_id = stroke_group and s.author_id = me and not s.deleted;
  update public.draw_strokes s set deleted = true, points = '{}', revision = rev + 1
  where s.canvas_id = canvas and s.group_id = stroke_group and s.author_id = me and not s.deleted;
  get diagnostics gone = row_count;
  if gone = 0 then return rev; end if;
  update public.draw_canvases c set revision = rev + 1, stroke_count = c.stroke_count - gone,
    bytes = c.bytes - freed
  where c.id = canvas;
  return rev + 1;
end $$;
