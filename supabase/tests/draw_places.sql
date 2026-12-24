-- Checks the drawing places. Works like draw_access.sql: the error "ALL PASSED" means success and
-- undoes everything the test made, including the changes to the settings.
do $test$
declare
  ann uuid := gen_random_uuid(); bob uuid := gen_random_uuid(); cat uuid := gen_random_uuid();
  dan uuid := gen_random_uuid();
  c uuid := gen_random_uuid(); s uuid := gen_random_uuid(); s2 uuid := gen_random_uuid();
  ok smallint[] := '{0,0,0}';
  rev bigint; was timestamptz; sql text; passed int := 0;
begin
  insert into auth.users (id, aud, role, is_anonymous) values
    (ann, 'authenticated', 'authenticated', true), (bob, 'authenticated', 'authenticated', true),
    (cat, 'authenticated', 'authenticated', true), (dan, 'authenticated', 'authenticated', true);
  insert into public.draw_profiles (id, nickname) values (ann, 'Ann'), (bob, 'Bob'), (cat, 'Cat'), (dan, 'Dan');
  insert into public.draw_canvases (id, name, created_by) values (c, 'Places', ann);
  insert into public.draw_members (canvas_id, user_id, role) values
    (c, ann, 'creator'), (c, bob, 'member'), (c, cat, 'member');
  update public.draw_settings set people_drawing_at_once = 2, place_idle_seconds = 30 where id;
  select revision into rev from public.draw_canvases where id = c;

  perform set_config('role', 'authenticated', true);

  -- Two take a place, the third is refused, a holder renews
  perform set_config('request.jwt.claims', json_build_object('sub', ann, 'role', 'authenticated')::text, true);
  if not public.draw_take_place(c) then raise exception 'FAIL the first got no place'; end if;
  perform set_config('request.jwt.claims', json_build_object('sub', bob, 'role', 'authenticated')::text, true);
  if not public.draw_take_place(c) then raise exception 'FAIL the second got no place'; end if;
  perform set_config('request.jwt.claims', json_build_object('sub', cat, 'role', 'authenticated')::text, true);
  if public.draw_take_place(c) then raise exception 'FAIL the third got a place'; end if;
  passed := passed + 3;
  perform set_config('role', 'postgres', true);
  update public.draw_places set drawn_at = drawn_at - interval '20 seconds' where canvas_id = c and user_id = ann;
  perform set_config('role', 'authenticated', true);
  perform set_config('request.jwt.claims', json_build_object('sub', ann, 'role', 'authenticated')::text, true);
  if not public.draw_take_place(c) then raise exception 'FAIL a holder was refused'; end if;
  perform set_config('role', 'postgres', true);
  if (select drawn_at from public.draw_places where canvas_id = c and user_id = ann) < clock_timestamp() - interval '5 seconds'
    then raise exception 'FAIL asking again did not renew'; end if;
  passed := passed + 2;

  -- Leaving frees the place; leaving without one does nothing
  perform set_config('role', 'authenticated', true);
  perform public.draw_leave_place(c);
  perform public.draw_leave_place(c);
  perform set_config('request.jwt.claims', json_build_object('sub', cat, 'role', 'authenticated')::text, true);
  if not public.draw_take_place(c) then raise exception 'FAIL leaving did not free the place'; end if;
  passed := passed + 1;

  -- An idle place runs out: Ann can have Bob's
  perform set_config('request.jwt.claims', json_build_object('sub', ann, 'role', 'authenticated')::text, true);
  if public.draw_take_place(c) then raise exception 'FAIL a third place'; end if;
  perform set_config('role', 'postgres', true);
  update public.draw_places set drawn_at = drawn_at - interval '31 seconds' where canvas_id = c and user_id = bob;
  perform set_config('role', 'authenticated', true);
  if not public.draw_take_place(c) then raise exception 'FAIL an idle place was not freed'; end if;
  passed := passed + 2;

  -- A saved line renews its author's place but never makes one. Ann and Cat hold places; Bob does not.
  perform set_config('role', 'postgres', true);
  update public.draw_places set drawn_at = drawn_at - interval '20 seconds' where canvas_id = c;
  perform set_config('role', 'authenticated', true);
  perform public.draw_save_stroke(c, s, s, 0, 'pen', '#000000', 100, ok);
  perform set_config('request.jwt.claims', json_build_object('sub', bob, 'role', 'authenticated')::text, true);
  -- Saving needs no place
  perform public.draw_save_stroke(c, s2, s2, 0, 'pen', '#000000', 100, ok);
  perform set_config('role', 'postgres', true);
  if (select drawn_at from public.draw_places where canvas_id = c and user_id = ann) < clock_timestamp() - interval '5 seconds'
    then raise exception 'FAIL a save did not renew'; end if;
  if (select drawn_at from public.draw_places where canvas_id = c and user_id = cat) > clock_timestamp() - interval '15 seconds'
    then raise exception 'FAIL a save renewed somebody else'; end if;
  if exists (select 1 from public.draw_places where canvas_id = c and user_id = bob)
    then raise exception 'FAIL a save made a place'; end if;
  if (select count(*) from public.draw_strokes where canvas_id = c) <> 2 then raise exception 'FAIL a line was not saved'; end if;
  passed := passed + 4;

  -- A place that ran out is not brought back by a save
  update public.draw_places set drawn_at = clock_timestamp() - interval '31 seconds' where canvas_id = c and user_id = cat;
  select drawn_at into was from public.draw_places where canvas_id = c and user_id = cat;
  perform set_config('role', 'authenticated', true);
  perform set_config('request.jwt.claims', json_build_object('sub', cat, 'role', 'authenticated')::text, true);
  s := gen_random_uuid();
  perform public.draw_save_stroke(c, s, s, 0, 'pen', '#000000', 100, ok);
  perform set_config('role', 'postgres', true);
  if (select drawn_at from public.draw_places where canvas_id = c and user_id = cat) <> was
    then raise exception 'FAIL a save renewed a place that had run out'; end if;
  passed := passed + 1;

  -- Taking and leaving places change nothing in the drawing: only the three saves raised the revision
  if (select revision from public.draw_canvases where id = c) <> rev + 3 then raise exception 'FAIL revision'; end if;
  select revision into rev from public.draw_canvases where id = c;
  perform set_config('role', 'authenticated', true);
  perform public.draw_take_place(c);
  perform public.draw_leave_place(c);
  if (select revision from public.draw_canvases where id = c) <> rev then raise exception 'FAIL a place raised the revision'; end if;
  passed := passed + 2;

  -- The number of places follows the setting, and lowering it removes nobody
  perform set_config('role', 'postgres', true);
  delete from public.draw_places where canvas_id = c;
  update public.draw_settings set people_drawing_at_once = 1 where id;
  perform set_config('role', 'authenticated', true);
  perform set_config('request.jwt.claims', json_build_object('sub', ann, 'role', 'authenticated')::text, true);
  if not public.draw_take_place(c) then raise exception 'FAIL no single place'; end if;
  perform set_config('request.jwt.claims', json_build_object('sub', bob, 'role', 'authenticated')::text, true);
  if public.draw_take_place(c) then raise exception 'FAIL a second place of one'; end if;
  perform set_config('role', 'postgres', true);
  update public.draw_settings set people_drawing_at_once = 3 where id;
  perform set_config('role', 'authenticated', true);
  if not public.draw_take_place(c) then raise exception 'FAIL no second place of three'; end if;
  perform set_config('request.jwt.claims', json_build_object('sub', cat, 'role', 'authenticated')::text, true);
  if not public.draw_take_place(c) then raise exception 'FAIL no third place of three'; end if;
  perform set_config('role', 'postgres', true);
  update public.draw_settings set people_drawing_at_once = 1 where id;
  perform set_config('role', 'authenticated', true);
  if not public.draw_take_place(c) then raise exception 'FAIL a holder lost their place to a lower setting'; end if;
  perform set_config('role', 'postgres', true);
  if (select count(*) from public.draw_places where canvas_id = c) <> 3 then raise exception 'FAIL places removed'; end if;
  passed := passed + 6;

  -- Removing a member frees their place
  delete from public.draw_members where canvas_id = c and user_id = cat;
  if exists (select 1 from public.draw_places where canvas_id = c and user_id = cat)
    then raise exception 'FAIL a removed member kept a place'; end if;
  passed := passed + 1;

  -- Nobody reads or writes the table directly
  perform set_config('role', 'authenticated', true);
  foreach sql in array array[
    'select * from public.draw_places', 'insert into public.draw_places default values',
    'update public.draw_places set drawn_at = now()', 'delete from public.draw_places', 'truncate public.draw_places'
  ] loop
    begin execute sql; raise exception 'FAIL %', sql;
    exception when insufficient_privilege then passed := passed + 1; end;
  end loop;

  -- A stranger and a removed member are refused, and a stranger's leave removes nobody else's place
  foreach sql in array array[dan::text, cat::text] loop
    perform set_config('request.jwt.claims', json_build_object('sub', sql, 'role', 'authenticated')::text, true);
    begin perform public.draw_take_place(c); raise exception 'FAIL a stranger took a place';
    exception when sqlstate 'PT404' then
      if sqlerrm <> 'not_found' then raise exception 'FAIL said %', sqlerrm; end if; passed := passed + 1; end;
    perform public.draw_leave_place(c);
  end loop;
  perform set_config('role', 'postgres', true);
  if (select count(*) from public.draw_places where canvas_id = c) <> 2 then raise exception 'FAIL a stranger freed a place'; end if;
  passed := passed + 1;

  -- Signed out
  perform set_config('request.jwt.claims', '{"role":"authenticated"}', true);
  perform set_config('role', 'authenticated', true);
  begin perform public.draw_take_place(c); raise exception 'FAIL took a place signed out';
  exception when sqlstate 'PT401' then passed := passed + 1; end;
  begin perform public.draw_leave_place(c); raise exception 'FAIL left signed out';
  exception when sqlstate 'PT401' then passed := passed + 1; end;
  perform set_config('request.jwt.claims', '{"role":"anon"}', true);
  perform set_config('role', 'anon', true);
  foreach sql in array array['select public.draw_take_place(%L)', 'select public.draw_leave_place(%L)'] loop
    begin execute format(sql, c); raise exception 'FAIL anon ran %', sql;
    exception when insufficient_privilege then passed := passed + 1; end;
  end loop;

  raise exception 'ALL PASSED (% checks)', passed;
end $test$;
