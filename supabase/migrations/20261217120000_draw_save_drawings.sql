-- Ticket 04: nicknames, drawings, strokes and settings.
--
-- This project is shared with an unrelated app. Everything here is named draw_* or lives in the
-- draw_private schema, and nothing outside those names is read or changed.

create schema draw_private;
revoke all on schema draw_private from public;
grant usage on schema draw_private to authenticated;

-- ---------------------------------------------------------------- tables

create table public.draw_settings (
  id boolean primary key default true check (id),
  updates_per_second smallint not null default 10 check (updates_per_second between 1 and 30),
  smoothing_delay_ms smallint not null default 100 check (smoothing_delay_ms between 0 and 500),
  people_drawing_at_once smallint not null default 2 check (people_drawing_at_once between 1 and 5),
  members_per_drawing smallint not null default 5 check (members_per_drawing between 2 and 20),
  points_before_split smallint not null default 2000 check (points_before_split between 200 and 5000),
  place_idle_seconds smallint not null default 30 check (place_idle_seconds between 10 and 300),
  abandoned_line_seconds smallint not null default 10 check (abandoned_line_seconds between 3 and 60),
  longest_replay_seconds smallint not null default 15 check (longest_replay_seconds between 0 and 60),
  picture_quiet_seconds smallint not null default 5 check (picture_quiet_seconds between 1 and 60),
  picture_size smallint not null default 512 check (picture_size between 256 and 1024)
);
insert into public.draw_settings default values;

create table public.draw_profiles (
  id uuid primary key references auth.users (id) on delete cascade,
  nickname text not null check (nickname = btrim(nickname) and char_length(nickname) between 1 and 40),
  created_at timestamptz not null default now()
);

create table public.draw_canvases (
  id uuid primary key,
  name text not null check (name = btrim(name) and char_length(name) between 1 and 40),
  created_by uuid references public.draw_profiles (id) on delete set null,
  created_at timestamptz not null default now(),
  revision bigint not null default 0,
  last_position bigint not null default 0,
  stroke_count integer not null default 0
);
create index draw_canvases_created_by on public.draw_canvases (created_by);

create table public.draw_members (
  canvas_id uuid not null references public.draw_canvases (id) on delete cascade,
  user_id uuid not null references public.draw_profiles (id) on delete cascade,
  role text not null default 'member' check (role in ('creator', 'member')),
  joined_at timestamptz not null default now(),
  primary key (canvas_id, user_id)
);
create index draw_members_user on public.draw_members (user_id);

create table public.draw_strokes (
  id uuid primary key,
  canvas_id uuid not null references public.draw_canvases (id) on delete cascade,
  author_id uuid references public.draw_profiles (id) on delete set null,
  group_id uuid not null,
  part smallint not null check (part >= 0),
  -- position decides stacking and never changes; revision is when the stroke last changed.
  position bigint not null,
  revision bigint not null,
  kind text not null check (kind in ('pen', 'eraser')),
  colour text not null,
  width smallint not null,
  -- x, y, ms since the previous point. Emptied when the stroke is undone.
  points smallint[] not null,
  deleted boolean not null default false,
  created_at timestamptz not null default now(),
  check ((part = 0) = (group_id = id)),
  unique (canvas_id, position),
  unique (canvas_id, group_id, part)
);
create index draw_strokes_revision on public.draw_strokes (canvas_id, revision);
create index draw_strokes_author_recent on public.draw_strokes (author_id, created_at);

-- ---------------------------------------------------------------- reading

create function draw_private.is_member(canvas uuid) returns boolean
language sql stable security definer set search_path = ''
as $$
  select exists (
    select 1 from public.draw_members m
    where m.canvas_id = canvas and m.user_id = (select auth.uid())
  );
$$;
revoke all on function draw_private.is_member(uuid) from public;
grant execute on function draw_private.is_member(uuid) to authenticated;

alter table public.draw_settings enable row level security;
alter table public.draw_profiles enable row level security;
alter table public.draw_canvases enable row level security;
alter table public.draw_members enable row level security;
alter table public.draw_strokes enable row level security;

-- Default privileges hand out TRUNCATE and others, which row security does not cover.
revoke all on public.draw_settings, public.draw_profiles, public.draw_canvases,
  public.draw_members, public.draw_strokes from anon, authenticated;
grant select on public.draw_settings, public.draw_profiles, public.draw_canvases,
  public.draw_members, public.draw_strokes to authenticated;

create policy "signed-in people read settings" on public.draw_settings
  for select to authenticated using (true);
create policy "people read their own profile" on public.draw_profiles
  for select to authenticated using (id = (select auth.uid()));
create policy "members read their drawings" on public.draw_canvases
  for select to authenticated using ((select draw_private.is_member(id)));
create policy "people read their own memberships" on public.draw_members
  for select to authenticated using (user_id = (select auth.uid()));
-- Written as a subquery so it runs once per request, not once per stroke.
create policy "members read strokes" on public.draw_strokes
  for select to authenticated using (
    canvas_id in (select m.canvas_id from public.draw_members m where m.user_id = (select auth.uid()))
  );

-- ---------------------------------------------------------------- writing
-- PTxxx codes become the HTTP status; the message is a fixed word the page looks up.

create function draw_private.require_user() returns uuid
language plpgsql stable set search_path = ''
as $$
declare me uuid := auth.uid();
begin
  if me is null then raise exception 'not_signed_in' using errcode = 'PT401'; end if;
  return me;
end $$;
revoke all on function draw_private.require_user() from public;

create function draw_private.clean_name(name text) returns text
language plpgsql immutable set search_path = ''
as $$
declare cleaned text := btrim(name);
begin
  if cleaned is null or char_length(cleaned) not between 1 and 40 then
    raise exception 'bad_name' using errcode = 'PT400';
  end if;
  return cleaned;
end $$;
revoke all on function draw_private.clean_name(text) from public;

create function draw_private.valid_stroke(kind text, colour text, width int, points smallint[]) returns boolean
language sql immutable set search_path = ''
as $$
  select coalesce(
    case kind
      when 'pen' then width in (40, 100, 220) and colour in
        ('#000000', '#e53935', '#fb8c00', '#fdd835', '#43a047', '#1e88e5', '#8e24aa', '#6d4c41')
      when 'eraser' then width in (250, 600, 1200) and colour = '#ffffff'
      else false
    end
    -- 5,000 points is the most the split setting allows, so lowering it never strands a queued stroke.
    and array_ndims(points) = 1
    and array_lower(points, 1) = 1
    and cardinality(points) between 3 and 15000
    and cardinality(points) % 3 = 0
    and (
      select bool_and(v is not null and v between 0 and case when n % 3 = 0 then 30000 else 10000 end)
      from unnest(points) with ordinality as p (v, n)
    ), false);
$$;
revoke all on function draw_private.valid_stroke(text, text, int, smallint[]) from public;

create function public.draw_set_nickname(nickname text) returns void
language plpgsql security definer set search_path = ''
as $$
declare
  me uuid := draw_private.require_user();
  cleaned text := draw_private.clean_name(draw_set_nickname.nickname);
begin
  insert into public.draw_profiles as p (id, nickname) values (me, cleaned)
  on conflict (id) do update set nickname = excluded.nickname;
end $$;

-- The phone picks the id, so a retry after a lost reply does not make a second drawing.
create function public.draw_create_canvas(canvas uuid, name text) returns void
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
  insert into public.draw_canvases (id, name, created_by) values (canvas, cleaned, me);
  insert into public.draw_members (canvas_id, user_id, role) values (canvas, me, 'creator');
end $$;

create function public.draw_save_stroke(
  canvas uuid, stroke uuid, stroke_group uuid, part int, kind text, colour text, width int, points smallint[]
) returns table (saved_position bigint, saved_revision bigint)
language plpgsql security definer set search_path = ''
as $$
#variable_conflict use_column
declare
  me uuid := draw_private.require_user();
  held public.draw_canvases;
  old public.draw_strokes;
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
  if held.stroke_count >= 10000 then
    raise exception 'drawing_full' using errcode = 'PT403';
  end if;
  if (select count(*) from public.draw_strokes s
      where s.author_id = me and s.created_at > now() - interval '1 minute') >= 300 then
    raise exception 'too_fast' using errcode = 'PT429';
  end if;

  update public.draw_canvases c
  set revision = c.revision + 1, last_position = c.last_position + 1, stroke_count = c.stroke_count + 1
  where c.id = canvas
  returning * into held;
  insert into public.draw_strokes
    (id, canvas_id, author_id, group_id, part, position, revision, kind, colour, width, points)
  values (stroke, canvas, me, stroke_group, draw_save_stroke.part, held.last_position, held.revision,
    draw_save_stroke.kind, draw_save_stroke.colour, draw_save_stroke.width, draw_save_stroke.points);
  return query select held.last_position, held.revision;
end $$;

-- Takes back every part of one of this person's own lines. Repeating it has no further effect.
create function public.draw_undo_line(canvas uuid, stroke_group uuid) returns bigint
language plpgsql security definer set search_path = ''
as $$
declare
  me uuid := draw_private.require_user();
  rev bigint;
  gone int;
begin
  if not draw_private.is_member(canvas) then
    raise exception 'not_found' using errcode = 'PT404';
  end if;
  select c.revision into rev from public.draw_canvases c where c.id = canvas for update;
  if not found then raise exception 'not_found' using errcode = 'PT404'; end if;

  update public.draw_strokes s set deleted = true, points = '{}', revision = rev + 1
  where s.canvas_id = canvas and s.group_id = stroke_group and s.author_id = me and not s.deleted;
  get diagnostics gone = row_count;
  if gone = 0 then return rev; end if;
  update public.draw_canvases c set revision = rev + 1, stroke_count = c.stroke_count - gone
  where c.id = canvas;
  return rev + 1;
end $$;

revoke all on function
  public.draw_set_nickname(text), public.draw_create_canvas(uuid, text),
  public.draw_save_stroke(uuid, uuid, uuid, int, text, text, int, smallint[]),
  public.draw_undo_line(uuid, uuid)
from public, anon;
grant execute on function
  public.draw_set_nickname(text), public.draw_create_canvas(uuid, text),
  public.draw_save_stroke(uuid, uuid, uuid, int, text, text, int, smallint[]),
  public.draw_undo_line(uuid, uuid)
to authenticated;
