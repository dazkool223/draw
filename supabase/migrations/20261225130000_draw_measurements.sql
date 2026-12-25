-- Ticket 14: how fast lines appear, how long drawings take to open, and what goes wrong.
--
-- A row holds a random ID that the browser made for this alone. It does not hold who sent it or which
-- drawing it was, so it cannot be joined to a person, a nickname or a picture.

create table public.draw_measurements (
  -- Made on the phone, so that a batch sent twice after a lost reply counts once.
  id uuid primary key,
  at timestamptz not null,
  version text not null check (version ~ '^[0-9A-Za-z.-]{1,40}$'),
  phone text not null check (phone in ('iphone', 'ipad', 'android', 'computer')),
  device uuid not null,
  kind text not null check (kind in ('line', 'open', 'error')),
  -- line: from the finger touching the paper to the line showing on a friend's screen.
  -- open: from asking for a drawing to seeing it.
  ms int check (ms between 0 and 600000),
  -- How far off `ms` can be, as the two phones only estimate the server's clock.
  give_ms int check (give_ms between 0 and 120000),
  -- error: fixed words and numbers, such as "draw_save_stroke 540". Never the text of an error.
  what text check (what ~ '^[0-9A-Za-z_:. ]{1,80}$'),
  check (case kind
    when 'line' then ms is not null and give_ms is not null and what is null
    when 'open' then ms is not null and give_ms is null and what is null
    else ms is null and give_ms is null and what is not null end)
);
create index draw_measurements_at on public.draw_measurements (at);

-- Nobody reads these through the page: no policy and no grant. The owner reads them in the dashboard.
alter table public.draw_measurements enable row level security;
revoke all on public.draw_measurements from public, anon, authenticated;

-- The server's clock in ms since 1970, for a phone to estimate how far off its own is.
create function public.draw_clock() returns bigint
language sql volatile set search_path = ''
as $$ select floor(extract(epoch from clock_timestamp()) * 1000)::bigint $$;

-- Takes up to 50 entries. `ago` is how many ms ago each happened, as the phone's clock may be wrong.
create function public.draw_measure(version text, phone text, device uuid, entries jsonb) returns void
language plpgsql security definer set search_path = ''
as $$
#variable_conflict use_column
declare
  me uuid := draw_private.require_user();
begin
  if entries is null or jsonb_typeof(entries) <> 'array' or jsonb_array_length(entries) > 50 then
    raise exception 'bad_request' using errcode = 'PT400';
  end if;
  -- About 20 MB. Beyond it entries are dropped without a word, since a test phone can do nothing about it.
  if (select count(*) from public.draw_measurements) >= 100000 then return; end if;
  insert into public.draw_measurements (id, at, version, phone, device, kind, ms, give_ms, what)
  select e.id, clock_timestamp() - make_interval(secs => least(greatest(coalesce(e.ago, 0), 0), 2592000000) / 1000.0),
    draw_measure.version, draw_measure.phone, draw_measure.device, e.kind, e.ms, e.give_ms, e.what
  from jsonb_to_recordset(entries) as e (id uuid, ago bigint, kind text, ms int, give_ms int, what text)
  on conflict (id) do nothing;
exception
  -- The database's own words would repeat what was sent.
  when check_violation or not_null_violation or data_exception then
    raise exception 'bad_request' using errcode = 'PT400';
end $$;

revoke all on function public.draw_clock(), public.draw_measure(text, text, uuid, jsonb) from public, anon;
grant execute on function public.draw_clock(), public.draw_measure(text, text, uuid, jsonb) to authenticated;

-- ---------------------------------------------------------------- after 30 days

create function draw_private.forget_measurements() returns void
language sql set search_path = ''
as $$ delete from public.draw_measurements where at <= clock_timestamp() - interval '30 days' $$;
revoke all on function draw_private.forget_measurements() from public;

-- The scheduler is shared with the other app. This adds one more job of our own and touches no other.
select cron.schedule('draw-forget-measurements', '37 * * * *', 'select draw_private.forget_measurements()');
