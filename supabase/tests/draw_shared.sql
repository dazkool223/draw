-- Checks who may use a drawing's live channel and what is announced. Works like draw_access.sql:
-- the error "ALL PASSED" means success and undoes everything the test made.
-- Needs today's realtime.messages partition, which exists once anyone has connected to Realtime.
do $test$
declare
  ann uuid := gen_random_uuid(); bob uuid := gen_random_uuid();
  c uuid := gen_random_uuid(); s uuid := gen_random_uuid(); s2 uuid := gen_random_uuid();
  topic text := 'draw:' || c; other text; kind text; n int; passed int := 0;
begin
  insert into auth.users (id, aud, role, is_anonymous) values
    (ann, 'authenticated', 'authenticated', true), (bob, 'authenticated', 'authenticated', true);
  insert into public.draw_profiles (id, nickname) values (ann, 'Ann'), (bob, 'Bob');
  insert into public.draw_creators (user_id, note) values (ann, 'test');

  perform set_config('request.jwt.claims', json_build_object('sub', ann, 'role', 'authenticated')::text, true);
  perform set_config('role', 'authenticated', true);
  perform public.draw_create_canvas(c, 'Shared');
  perform public.draw_save_stroke(c, s, s, 0, 'pen', '#000000', 100, '{1,1,0}');
  perform public.draw_save_stroke(c, s2, s, 1, 'pen', '#000000', 100, '{1,1,0}');
  -- Neither of these changes anything, so neither is announced
  perform public.draw_save_stroke(c, s, s, 0, 'pen', '#000000', 100, '{1,1,0}');
  perform public.draw_undo_line(c, gen_random_uuid());
  perform public.draw_undo_line(c, s);

  perform set_config('role', 'postgres', true);
  if (select array_agg((m.payload ->> 'revision')::int order by (m.payload ->> 'revision')::int)
      from realtime.messages m where m.topic = 'draw:' || c and m.event = 'changed' and m.private)
    is distinct from '{1,2,3}'::int[] then raise exception 'FAIL announcements'; end if;
  passed := passed + 1;

  -- Ann, a member: hears the drawing, may show she is here, may send the line she is drawing
  perform set_config('role', 'authenticated', true);
  perform set_config('realtime.topic', topic, true);
  select count(*) into n from realtime.messages m where m.topic = 'draw:' || c;
  -- The three changes, and that Ann herself became a member
  if n <> 4 then raise exception 'FAIL a member hears % of 4', n; end if;
  insert into realtime.messages (topic, extension, private) values (topic, 'presence', true);
  insert into realtime.messages (topic, extension, event, private) values (topic, 'broadcast', 'line', true);
  passed := passed + 3;

  -- Channels that are not a drawing of hers, including odd names
  foreach other in array array['draw:' || gen_random_uuid(), 'draw:', 'draw:x', c::text, topic || 'x', 'trades', ''] loop
    perform set_config('realtime.topic', other, true);
    if exists (select 1 from realtime.messages) then raise exception 'FAIL heard something on [%]', other; end if;
    foreach kind in array array['presence', 'broadcast'] loop
      begin insert into realtime.messages (topic, extension, private) values (other, kind, true);
        raise exception 'FAIL sent % on [%]', kind, other;
      exception when insufficient_privilege then passed := passed + 1; end;
    end loop;
  end loop;

  -- Bob, a stranger; then a member; then removed
  perform set_config('realtime.topic', topic, true);
  perform set_config('request.jwt.claims', json_build_object('sub', bob, 'role', 'authenticated')::text, true);
  if exists (select 1 from realtime.messages) then raise exception 'FAIL a stranger hears the drawing'; end if;
  foreach kind in array array['presence', 'broadcast'] loop
    begin insert into realtime.messages (topic, extension, private) values (topic, kind, true);
      raise exception 'FAIL a stranger sent %', kind;
    exception when insufficient_privilege then passed := passed + 1; end;
  end loop;
  perform set_config('role', 'postgres', true);
  insert into public.draw_members (canvas_id, user_id) values (c, bob);
  perform set_config('role', 'authenticated', true);
  if not exists (select 1 from realtime.messages) then raise exception 'FAIL a new member hears nothing'; end if;
  perform set_config('role', 'postgres', true);
  delete from public.draw_members where canvas_id = c and user_id = bob;
  perform set_config('role', 'authenticated', true);
  if exists (select 1 from realtime.messages) then raise exception 'FAIL a removed member still hears'; end if;
  foreach kind in array array['presence', 'broadcast'] loop
    begin insert into realtime.messages (topic, extension, private) values (topic, kind, true);
      raise exception 'FAIL a removed member sent %', kind;
    exception when insufficient_privilege then passed := passed + 1; end;
  end loop;
  passed := passed + 3;

  -- Not signed in
  perform set_config('request.jwt.claims', '{"role":"anon"}', true);
  perform set_config('role', 'anon', true);
  if exists (select 1 from realtime.messages) then raise exception 'FAIL anon hears the drawing'; end if;
  passed := passed + 1;
  foreach kind in array array['presence', 'broadcast'] loop
    begin insert into realtime.messages (topic, extension, private) values (topic, kind, true);
      raise exception 'FAIL anon sent %', kind;
    exception when insufficient_privilege then passed := passed + 1; end;
  end loop;

  raise exception 'ALL PASSED (% checks)', passed;
end $test$;
