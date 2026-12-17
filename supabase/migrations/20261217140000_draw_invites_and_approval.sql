-- Ticket 05: invites, and only people the owner approved may create drawings.
--
-- The owner makes an approval code in the SQL editor:
--   select draw_private.new_creator_code('Sam, phone');
-- To take an approval back, delete that person's row from draw_creators.

-- ---------------------------------------------------------------- tables

create table public.draw_creators (
  user_id uuid primary key references public.draw_profiles (id) on delete cascade,
  note text not null,
  approved_at timestamptz not null default now()
);

create table public.draw_creator_codes (
  code_hash bytea primary key,
  note text not null,
  expires_at timestamptz not null default now() + interval '7 days'
);

-- One invite per drawing, so replacing it is what stops the old one working.
create table public.draw_invites (
  canvas_id uuid primary key references public.draw_canvases (id) on delete cascade,
  code_hash bytea not null unique,
  created_at timestamptz not null default now(),
  expires_at timestamptz not null default now() + interval '7 days'
);

create table public.draw_wrong_codes (
  user_id uuid not null references public.draw_profiles (id) on delete cascade,
  tried_at timestamptz not null default now()
);
create index draw_wrong_codes_user on public.draw_wrong_codes (user_id, tried_at);

alter table public.draw_creators enable row level security;
alter table public.draw_creator_codes enable row level security;
alter table public.draw_invites enable row level security;
alter table public.draw_wrong_codes enable row level security;
revoke all on public.draw_creators, public.draw_creator_codes, public.draw_invites, public.draw_wrong_codes
  from anon, authenticated;

-- Whoever made a drawing before this rule keeps being able to.
insert into public.draw_creators (user_id, note)
select distinct c.created_by, 'made a drawing before approval was needed'
from public.draw_canvases c where c.created_by is not null;

-- ---------------------------------------------------------------- reading

create function draw_private.is_creator(canvas uuid) returns boolean
language sql stable security definer set search_path = ''
as $$
  select exists (
    select 1 from public.draw_members m
    where m.canvas_id = canvas and m.user_id = (select auth.uid()) and m.role = 'creator'
  );
$$;
create function draw_private.shares_drawing(person uuid) returns boolean
language sql stable security definer set search_path = ''
as $$
  select exists (
    select 1 from public.draw_members mine
    join public.draw_members theirs on theirs.canvas_id = mine.canvas_id
    where mine.user_id = (select auth.uid()) and theirs.user_id = person
  );
$$;
revoke all on function draw_private.is_creator(uuid), draw_private.shares_drawing(uuid) from public;
grant execute on function draw_private.is_creator(uuid), draw_private.shares_drawing(uuid) to authenticated;

grant select (user_id) on public.draw_creators to authenticated;
create policy "people read their own approval" on public.draw_creators
  for select to authenticated using (user_id = (select auth.uid()));

grant select (canvas_id, created_at, expires_at) on public.draw_invites to authenticated;
create policy "creators read when their invite runs out" on public.draw_invites
  for select to authenticated using (draw_private.is_creator(canvas_id));

drop policy "people read their own memberships" on public.draw_members;
create policy "members read who is in their drawings" on public.draw_members
  for select to authenticated using (user_id = (select auth.uid()) or draw_private.is_member(canvas_id));

drop policy "people read their own profile" on public.draw_profiles;
create policy "people read their own profile and those they draw with" on public.draw_profiles
  for select to authenticated using (id = (select auth.uid()) or draw_private.shares_drawing(id));

-- ---------------------------------------------------------------- codes

-- 32 letters and digits that cannot be mistaken for each other: five random bits each.
create function draw_private.random_code(length int) returns text
language plpgsql volatile set search_path = ''
as $$
declare
  letters constant text := '23456789ABCDEFGHJKLMNPQRSTUVWXYZ';
  bytes bytea;
  code text := '';
begin
  while char_length(code) < length loop
    -- Byte 15 of a random uuid is fully random; bytes 6 and 8 are partly fixed.
    bytes := uuid_send(gen_random_uuid());
    code := code || substr(letters, (get_byte(bytes, 15) & 31) + 1, 1);
  end loop;
  return code;
end $$;

create function draw_private.hash_code(code text) returns bytea
language sql immutable set search_path = ''
as $$
  select sha256(convert_to(regexp_replace(upper(coalesce(left(code, 100), '')), '[^0-9A-Z]', '', 'g'), 'UTF8'));
$$;

-- For the owner only, from the SQL editor. The code is shown once and cannot be read back.
create function draw_private.new_creator_code(note text) returns text
language plpgsql volatile set search_path = ''
as $$
declare code text := draw_private.random_code(16);
begin
  delete from public.draw_creator_codes c where c.expires_at < now();
  insert into public.draw_creator_codes (code_hash, note) values (draw_private.hash_code(code), btrim(new_creator_code.note));
  return regexp_replace(code, '(.{4})(?!$)', '\1-', 'g');
end $$;

-- Counted per person and shared by both kinds of code. Holds the person's row, so guesses sent at
-- the same moment cannot slip past the limit.
create function draw_private.too_many_wrong_codes(me uuid) returns boolean
language plpgsql volatile set search_path = ''
as $$
begin
  perform 1 from public.draw_profiles p where p.id = me for update;
  if not found then raise exception 'no_profile' using errcode = 'PT403'; end if;
  return (select count(*) from public.draw_wrong_codes w
    where w.user_id = me and w.tried_at > now() - interval '1 hour') >= 10;
end $$;

create function draw_private.note_wrong_code(me uuid) returns void
language sql volatile set search_path = ''
as $$
  delete from public.draw_wrong_codes w where w.user_id = me and w.tried_at < now() - interval '1 hour';
  insert into public.draw_wrong_codes (user_id) values (me);
$$;

revoke all on function draw_private.random_code(int), draw_private.hash_code(text),
  draw_private.new_creator_code(text), draw_private.too_many_wrong_codes(uuid),
  draw_private.note_wrong_code(uuid) from public;

-- Both functions below answer with a word and do not raise an error for a bad code, because an
-- error would also undo the note that a wrong code was tried.

-- Answers ok, wrong (also used or expired) or too_many.
create function public.draw_use_creator_code(code text) returns text
language plpgsql security definer set search_path = ''
as $$
declare
  me uuid := draw_private.require_user();
  found_note text;
begin
  if draw_private.too_many_wrong_codes(me) then return 'too_many'; end if;
  if exists (select 1 from public.draw_creators c where c.user_id = me) then return 'ok'; end if;
  delete from public.draw_creator_codes c
  where c.code_hash = draw_private.hash_code(draw_use_creator_code.code) and c.expires_at > now()
  returning c.note into found_note;
  if not found then
    perform draw_private.note_wrong_code(me);
    return 'wrong';
  end if;
  insert into public.draw_creators (user_id, note) values (me, found_note);
  return 'ok';
end $$;

-- Makes the drawing's invite, cancelling any earlier one. The code is shown once.
create function public.draw_new_invite(canvas uuid)
returns table (code text, created_at timestamptz, expires_at timestamptz)
language plpgsql security definer set search_path = ''
as $$
#variable_conflict use_column
declare
  me uuid := draw_private.require_user();
  fresh text := draw_private.random_code(8);
begin
  if not draw_private.is_creator(canvas) then
    raise exception 'not_found' using errcode = 'PT404';
  end if;
  return query
    insert into public.draw_invites as i (canvas_id, code_hash) values (canvas, draw_private.hash_code(fresh))
    on conflict (canvas_id) do update
      set code_hash = excluded.code_hash, created_at = now(), expires_at = now() + interval '7 days'
    returning fresh, i.created_at, i.expires_at;
end $$;

-- Answers ok with the drawing, or wrong (also replaced), expired, full or too_many.
create function public.draw_join(code text) returns table (result text, canvas uuid)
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
  if (select count(*) from public.draw_members m where m.canvas_id = invite.canvas_id)
    >= (select s.members_per_drawing from public.draw_settings s) then
    return query select 'full', null::uuid; return;
  end if;
  insert into public.draw_members (canvas_id, user_id) values (invite.canvas_id, me);
  return query select 'ok', invite.canvas_id;
end $$;

-- ---------------------------------------------------------------- creating needs approval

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
  if not exists (select 1 from public.draw_creators a where a.user_id = me) then
    raise exception 'not_approved' using errcode = 'PT403';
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

revoke all on function public.draw_use_creator_code(text), public.draw_new_invite(uuid), public.draw_join(text)
  from public, anon;
grant execute on function public.draw_use_creator_code(text), public.draw_new_invite(uuid), public.draw_join(text)
  to authenticated;
