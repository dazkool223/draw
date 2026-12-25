-- Ticket 17: the latest picture of each drawing, and the keys with which home-screen widgets read it.
--
-- The spec planned a storage bucket and three Edge Functions. A picture is one small PNG for each
-- drawing, so it is kept here instead: it goes with its drawing in the same step, and no service key
-- is needed anywhere.

create table public.draw_pictures (
  canvas_id uuid primary key references public.draw_canvases (id) on delete cascade,
  -- The drawing's revision that the picture shows.
  revision bigint not null,
  png bytea not null check (octet_length(png) <= 1048576),
  published_at timestamptz not null default clock_timestamp()
);
-- A PNG is compressed already.
alter table public.draw_pictures alter column png set storage external;
alter table public.draw_pictures enable row level security;
revoke all on public.draw_pictures from public, anon, authenticated;
-- The page only needs to know how old the picture is.
grant select (canvas_id, revision) on public.draw_pictures to authenticated;
create policy draw_pictures_read on public.draw_pictures for select to authenticated
  using (draw_private.is_member(canvas_id));

-- One for each phone with the app. Only the hash is kept. Nobody reads these through the page.
create table public.draw_widget_keys (
  key_hash bytea primary key,
  user_id uuid not null references auth.users (id) on delete cascade,
  created_at timestamptz not null default clock_timestamp()
);
create index draw_widget_keys_user on public.draw_widget_keys (user_id, created_at);
alter table public.draw_widget_keys enable row level security;
revoke all on public.draw_widget_keys from public, anon, authenticated;

-- ---------------------------------------------------------------- what the page and app do, signed in

-- True for a whole PNG of the size in the settings, going by its first and last bytes.
create function draw_private.valid_picture(png bytea) returns boolean
language sql stable set search_path = ''
as $$
  select octet_length(png) between 57 and 1048576
    and substr(png, 1, 16) = '\x89504e470d0a1a0a0000000d49484452'::bytea
    and substr(png, 17, 8) = int4send(s.picture_size::int) || int4send(s.picture_size::int)
    and substr(png, octet_length(png) - 11) = '\x0000000049454e44ae426082'::bytea
  from public.draw_settings s;
$$;
revoke all on function draw_private.valid_picture(bytea) from public;

-- Keeps a picture of the drawing at `revision`. False when the one here is as new or newer.
create function public.draw_publish_picture(canvas uuid, revision bigint, png text) returns boolean
language plpgsql security definer set search_path = ''
as $$
declare
  me uuid := draw_private.require_user();
  newest bigint;
  bytes bytea;
begin
  if not draw_private.is_member(canvas) then raise exception 'not_found' using errcode = 'PT404'; end if;
  if png is null or char_length(png) > 1400000 then raise exception 'bad_picture' using errcode = 'PT400'; end if;
  begin
    bytes := decode(png, 'base64');
  exception when data_exception then
    raise exception 'bad_picture' using errcode = 'PT400';
  end;
  if draw_private.valid_picture(bytes) is not true then raise exception 'bad_picture' using errcode = 'PT400'; end if;
  -- The lock puts two pictures sent at once one after the other. Asked again after the wait.
  select c.revision into newest from public.draw_canvases c where c.id = canvas for update;
  if not found or not draw_private.is_member(canvas) then raise exception 'not_found' using errcode = 'PT404'; end if;
  if draw_publish_picture.revision is null or draw_publish_picture.revision not between 1 and newest then
    raise exception 'bad_request' using errcode = 'PT400';
  end if;
  insert into public.draw_pictures as p (canvas_id, revision, png)
  values (canvas, draw_publish_picture.revision, bytes)
  on conflict (canvas_id) do update
    set revision = excluded.revision, png = excluded.png, published_at = excluded.published_at
    where p.revision < excluded.revision;
  return found;
end $$;

-- A key for this person's widgets, shown once. The newest five are kept, for a phone that asked twice.
create function public.draw_new_widget_key() returns text
language plpgsql security definer set search_path = ''
as $$
declare
  me uuid := draw_private.require_user();
  key text := draw_private.random_code(32);
begin
  perform 1 from public.draw_profiles p where p.id = me for update;
  if not found then raise exception 'no_profile' using errcode = 'PT403'; end if;
  insert into public.draw_widget_keys (key_hash, user_id) values (draw_private.hash_code(key), me);
  delete from public.draw_widget_keys k where k.user_id = me and k.key_hash not in (
    select n.key_hash from public.draw_widget_keys n where n.user_id = me order by n.created_at desc limit 5);
  return key;
end $$;

-- ---------------------------------------------------------------- what a widget does, with its key alone

create function draw_private.widget_user(key text) returns uuid
language sql stable set search_path = ''
as $$ select k.user_id from public.draw_widget_keys k where k.key_hash = draw_private.hash_code(key) $$;
revoke all on function draw_private.widget_user(text) from public;

-- The drawings to choose from.
create function public.draw_widget_drawings(key text) returns table (id uuid, name text)
language plpgsql stable security definer set search_path = ''
as $$
declare who uuid := draw_private.widget_user(key);
begin
  if who is null then raise exception 'no_key' using errcode = 'PT404'; end if;
  return query select c.id, c.name from public.draw_canvases c
    join public.draw_members m on m.canvas_id = c.id and m.user_id = who order by m.joined_at desc, c.id;
end $$;

-- What a widget shows. `have` is the revision of the picture it holds.
--   ok: a newer picture    same: nothing newer    none: lines, but no picture yet    empty: no lines
--   closed: deleted, or no longer this person's    no_key: the key is not known
-- `device` is the random ID of ticket 14 and is given only by the 30-minute check. How long the
-- picture took to get there is then noted, without the person or the drawing.
create function public.draw_widget(key text, canvas uuid, have bigint, device uuid default null, version text default null)
returns table (state text, name text, revision bigint, png text)
language plpgsql volatile security definer set search_path = ''
as $$
#variable_conflict use_column
declare
  who uuid := draw_private.widget_user(draw_widget.key);
  title text;
  picture public.draw_pictures;
begin
  if who is null then return query select 'no_key', null::text, null::bigint, null::text; return; end if;
  select c.name into title from public.draw_canvases c
    join public.draw_members m on m.canvas_id = c.id and m.user_id = who where c.id = draw_widget.canvas;
  if not found then return query select 'closed', null::text, null::bigint, null::text; return; end if;
  if not exists (select 1 from public.draw_strokes s where s.canvas_id = draw_widget.canvas and not s.deleted) then
    return query select 'empty', title, null::bigint, null::text; return;
  end if;
  select * into picture from public.draw_pictures p where p.canvas_id = draw_widget.canvas;
  if not found then return query select 'none', title, null::bigint, null::text; return; end if;
  if picture.revision <= coalesce(draw_widget.have, 0) then
    return query select 'same', title, picture.revision, null::text; return;
  end if;
  -- The first picture a widget gets may be days old, which says nothing about the check.
  if draw_widget.device is not null and draw_widget.have > 0 and draw_widget.version ~ '^[0-9A-Za-z.-]{1,40}$'
    and (select count(*) from public.draw_measurements) < 100000 then
    insert into public.draw_measurements (id, at, version, phone, device, kind, ms)
    values (gen_random_uuid(), clock_timestamp(), draw_widget.version, 'android', draw_widget.device, 'widget',
      least(greatest(extract(epoch from clock_timestamp() - picture.published_at) * 1000, 0), 2000000000)::int);
  end if;
  return query select 'ok', title, picture.revision, replace(encode(picture.png, 'base64'), chr(10), '');
end $$;

-- widget: from publishing a picture to a widget fetching it, which can be days on a phone that is off.
alter table public.draw_measurements
  drop constraint draw_measurements_kind_check,
  drop constraint draw_measurements_ms_check,
  drop constraint draw_measurements_check,
  add constraint draw_measurements_kind_check check (kind in ('line', 'open', 'error', 'widget')),
  add constraint draw_measurements_ms_check check (ms between 0 and case kind when 'widget' then 2000000000 else 600000 end),
  add constraint draw_measurements_check check (case kind
    when 'line' then ms is not null and give_ms is not null and what is null
    when 'error' then ms is null and give_ms is null and what is not null
    else ms is not null and give_ms is null and what is null end);

revoke all on function public.draw_publish_picture(uuid, bigint, text), public.draw_new_widget_key(),
  public.draw_widget_drawings(text), public.draw_widget(text, uuid, bigint, uuid, text) from public, anon;
grant execute on function public.draw_publish_picture(uuid, bigint, text), public.draw_new_widget_key() to authenticated;
-- A widget has no sign-in. Its key has 32 random characters, so it cannot be guessed.
grant execute on function public.draw_widget_drawings(text), public.draw_widget(text, uuid, bigint, uuid, text) to anon, authenticated;
