-- Ticket 08: only so many people draw on a drawing at once, which keeps the live messages within
-- the free limit. A place is not a security rule: saving a line never needs one.

-- Tied to the membership, so removing a member or a drawing frees the place.
create table public.draw_places (
  canvas_id uuid not null,
  user_id uuid not null,
  drawn_at timestamptz not null default now(),
  primary key (canvas_id, user_id),
  foreign key (canvas_id, user_id) references public.draw_members (canvas_id, user_id) on delete cascade
);

-- No policies: only the functions below read or change it.
alter table public.draw_places enable row level security;
revoke all on public.draw_places from anon, authenticated;

-- Answers whether this person has a place now: theirs renewed, or a free one taken.
create function public.draw_take_place(canvas uuid) returns boolean
language plpgsql security definer set search_path = ''
as $$
declare me uuid := draw_private.require_user();
begin
  if not draw_private.is_member(canvas) then
    raise exception 'not_found' using errcode = 'PT404';
  end if;
  -- The same lock as for changes, so two people cannot both take the last place.
  perform 1 from public.draw_canvases c where c.id = canvas for update;
  if not found then raise exception 'not_found' using errcode = 'PT404'; end if;

  -- The clock and not now(), which is from before any wait for the lock.
  delete from public.draw_places p
  where p.canvas_id = canvas
    and p.drawn_at < clock_timestamp() - make_interval(secs => (select s.place_idle_seconds from public.draw_settings s));
  update public.draw_places p set drawn_at = clock_timestamp() where p.canvas_id = canvas and p.user_id = me;
  if found then return true; end if;
  -- Places already held stay when the setting is lowered; only new ones are refused.
  if (select count(*) from public.draw_places p where p.canvas_id = canvas)
    >= (select s.people_drawing_at_once from public.draw_settings s) then
    return false;
  end if;
  insert into public.draw_places (canvas_id, user_id, drawn_at) values (canvas, me, clock_timestamp());
  return true;
end $$;

-- Gives up this person's own place, if they have one. Says nothing about drawings that are not theirs.
create function public.draw_leave_place(canvas uuid) returns void
language plpgsql security definer set search_path = ''
as $$
declare me uuid := draw_private.require_user();
begin
  delete from public.draw_places p where p.canvas_id = canvas and p.user_id = me;
end $$;

-- A saved line shows its author is still drawing. It never creates a place or brings back one that
-- ran out. A trigger, so the save function stays as it is.
create function draw_private.renew_place() returns trigger
language plpgsql set search_path = ''
as $$
begin
  update public.draw_places p set drawn_at = clock_timestamp()
  where p.canvas_id = new.canvas_id and p.user_id = new.author_id
    and p.drawn_at >= clock_timestamp() - make_interval(secs => (select s.place_idle_seconds from public.draw_settings s));
  return null;
end $$;
revoke all on function draw_private.renew_place() from public;

create trigger draw_strokes_renew_place after insert on public.draw_strokes
  for each row execute function draw_private.renew_place();

revoke all on function public.draw_take_place(uuid), public.draw_leave_place(uuid) from public, anon;
grant execute on function public.draw_take_place(uuid), public.draw_leave_place(uuid) to authenticated;
