-- Checks the rules in the draw_* migrations as real roles. Run the whole file in the SQL editor.
-- It ends with an error on purpose: "ALL PASSED" means every check held, and the error undoes
-- everything the test made. Any other message is a failure.
do $test$
declare
  ann uuid := gen_random_uuid(); bob uuid := gen_random_uuid();
  c uuid := gen_random_uuid(); s uuid := gen_random_uuid(); s2 uuid := gen_random_uuid();
  ok smallint[] := '{0,0,0,10000,10000,30000}';
  n int; r record; r2 record; sql text; passed int := 0; tbl text;
begin
  insert into auth.users (id, aud, role, is_anonymous) values
    (ann, 'authenticated', 'authenticated', true), (bob, 'authenticated', 'authenticated', true);

  -- Ann: names, drawing, strokes
  perform set_config('request.jwt.claims', json_build_object('sub', ann, 'role', 'authenticated')::text, true);
  perform set_config('role', 'authenticated', true);
  begin perform public.draw_create_canvas(c, 'x'); raise exception 'FAIL created without a nickname';
  exception when sqlstate 'PT403' then passed := passed + 1; end;
  foreach sql in array array['', '   ', repeat('a', 41)] loop
    begin perform public.draw_set_nickname(sql); raise exception 'FAIL accepted name [%]', sql;
    exception when sqlstate 'PT400' then passed := passed + 1; end;
  end loop;
  perform public.draw_set_nickname('<b>Ann</b>');
  perform public.draw_set_nickname(' Ann ');
  if (select nickname from public.draw_profiles) <> 'Ann' then raise exception 'FAIL nickname change'; end if;
  begin perform public.draw_create_canvas(c, 'First'); raise exception 'FAIL created without approval';
  exception when sqlstate 'PT403' then
    if sqlerrm <> 'not_approved' then raise exception 'FAIL said %', sqlerrm; end if; passed := passed + 1; end;
  perform set_config('role', 'postgres', true);
  insert into public.draw_creators (user_id, note) values (ann, 'test');
  perform set_config('role', 'authenticated', true);
  perform public.draw_create_canvas(c, 'First');
  perform public.draw_create_canvas(c, 'First');
  if (select count(*) from public.draw_canvases) <> 1 then raise exception 'FAIL create twice'; end if;

  select * into r from public.draw_save_stroke(c, s, s, 0, 'pen', '#000000', 100, ok);
  select * into r2 from public.draw_save_stroke(c, s, s, 0, 'pen', '#000000', 100, ok);
  if r is distinct from r2 or (select count(*) from public.draw_strokes) <> 1
    or (select revision from public.draw_canvases) <> 1 then raise exception 'FAIL same stroke twice'; end if;
  perform public.draw_save_stroke(c, s2, s, 1, 'pen', '#000000', 100, ok);
  if (select array_agg(position order by part) from public.draw_strokes where group_id = s) <> '{1,2}'
    or exists (select 1 from public.draw_strokes where author_id <> ann) then raise exception 'FAIL order or author'; end if;
  passed := passed + 4;

  -- Invalid strokes
  for r in select * from (values
    ('crayon', '#000000', 100, ok), ('pen', '#123456', 100, ok), ('pen', '#000000', 101, ok),
    ('eraser', '#000000', 600, ok), ('eraser', '#ffffff', 100, ok), (null, '#000000', 100, ok),
    ('pen', '#000000', 100, '{}'), ('pen', '#000000', 100, '{1,2}'), ('pen', '#000000', 100, null),
    ('pen', '#000000', 100, '{-1,0,0}'), ('pen', '#000000', 100, '{10001,0,0}'),
    ('pen', '#000000', 100, '{0,0,30001}'), ('pen', '#000000', 100, '{0,null,0}'),
    ('pen', '#000000', 100, '{{0,0,0},{0,0,0}}'), ('pen', '#000000', 100, '[2:4]={0,0,0}'),
    ('pen', '#000000', 100, array_fill(0::smallint, array[15003]))
  ) v (k, col, w, p) loop
    declare f uuid := gen_random_uuid(); begin
      perform public.draw_save_stroke(c, f, f, 0, r.k, r.col, r.w, r.p);
      raise exception 'FAIL accepted %', left(r::text, 80);
    exception when sqlstate 'PT400' then passed := passed + 1; end;
  end loop;
  begin perform public.draw_save_stroke(c, gen_random_uuid(), s, 5, 'pen', '#000000', 100, ok);
    raise exception 'FAIL accepted a part with no part before it';
  exception when sqlstate 'PT400' then passed := passed + 1; end;

  -- Nobody writes to a table directly, or changes settings
  foreach tbl in array array['draw_settings', 'draw_profiles', 'draw_canvases', 'draw_members', 'draw_strokes',
    'draw_creators', 'draw_creator_codes', 'draw_invites', 'draw_wrong_codes'] loop
    foreach sql in array array['insert into public.%I default values', 'delete from public.%I where true', 'truncate public.%I cascade'] loop
      begin execute format(sql, tbl); raise exception 'FAIL %', format(sql, tbl);
      exception when insufficient_privilege then passed := passed + 1; end;
    end loop;
  end loop;
  begin update public.draw_settings set updates_per_second = 5 where id; raise exception 'FAIL changed settings';
  exception when insufficient_privilege then passed := passed + 1; end;
  begin update public.draw_strokes set author_id = bob where id = s; raise exception 'FAIL changed author';
  exception when insufficient_privilege then passed := passed + 1; end;

  -- Bob is a stranger
  perform set_config('request.jwt.claims', json_build_object('sub', bob, 'role', 'authenticated')::text, true);
  perform public.draw_set_nickname('Bob');
  select (select count(*) from public.draw_canvases) + (select count(*) from public.draw_strokes)
    + (select count(*) from public.draw_members) + (select count(*) from public.draw_profiles where id <> bob) into n;
  if n <> 0 then raise exception 'FAIL a stranger can read % rows', n; end if;
  if (select count(*) from public.draw_settings) <> 1 then raise exception 'FAIL settings unreadable'; end if;
  begin perform public.draw_save_stroke(c, gen_random_uuid(), gen_random_uuid(), 0, 'pen', '#000000', 100, ok);
    raise exception 'FAIL a stranger saved a stroke';
  exception when sqlstate 'PT404' then passed := passed + 1; end;
  begin perform public.draw_undo_line(c, s); raise exception 'FAIL a stranger undid a line';
  exception when sqlstate 'PT404' then passed := passed + 1; end;
  begin perform public.draw_create_canvas(c, 'Mine'); raise exception 'FAIL took over a drawing id';
  exception when sqlstate 'PT400' then passed := passed + 1; end;

  -- A member still cannot undo someone else's line
  perform set_config('role', 'postgres', true);
  insert into public.draw_members (canvas_id, user_id) values (c, bob);
  perform set_config('role', 'authenticated', true);
  perform public.draw_undo_line(c, s);
  if exists (select 1 from public.draw_strokes where deleted) then raise exception 'FAIL undid another person''s line'; end if;
  begin perform public.draw_save_stroke(c, s, s, 0, 'pen', '#000000', 100, ok); raise exception 'FAIL reused a stroke id';
  exception when sqlstate 'PT400' then passed := passed + 1; end;

  -- Ann undoes both parts in one step; a late resend does not bring the line back
  perform set_config('request.jwt.claims', json_build_object('sub', ann, 'role', 'authenticated')::text, true);
  perform public.draw_undo_line(c, s);
  perform public.draw_undo_line(c, s);
  perform public.draw_save_stroke(c, s, s, 0, 'pen', '#000000', 100, ok);
  if (select count(*) from public.draw_strokes where deleted and points = '{}' and revision = 3) <> 2
    or (select (revision, stroke_count) from public.draw_canvases) is distinct from row(3::bigint, 0) then
    raise exception 'FAIL undo'; end if;
  passed := passed + 3;

  -- 300 strokes a minute (two exist already)
  for n in 1..298 loop
    s2 := gen_random_uuid();
    perform public.draw_save_stroke(c, s2, s2, 0, 'eraser', '#ffffff', 1200, '{5,5,0}');
  end loop;
  begin s2 := gen_random_uuid(); perform public.draw_save_stroke(c, s2, s2, 0, 'pen', '#000000', 40, ok);
    raise exception 'FAIL no limit per minute';
  exception when sqlstate 'PT429' then passed := passed + 1; end;

  -- A full drawing
  perform set_config('role', 'postgres', true);
  update public.draw_strokes set created_at = now() - interval '1 hour' where canvas_id = c;
  update public.draw_canvases set stroke_count = 10000 where id = c;
  perform set_config('role', 'authenticated', true);
  begin s2 := gen_random_uuid(); perform public.draw_save_stroke(c, s2, s2, 0, 'pen', '#000000', 40, ok);
    raise exception 'FAIL no limit per drawing';
  exception when sqlstate 'PT403' then passed := passed + 1; end;

  -- 20 drawings
  for n in 2..20 loop perform public.draw_create_canvas(gen_random_uuid(), 'More'); end loop;
  begin perform public.draw_create_canvas(gen_random_uuid(), 'One too many'); raise exception 'FAIL a 21st drawing';
  exception when sqlstate 'PT403' then passed := passed + 1; end;

  -- Someone who is not signed in gets nothing
  perform set_config('request.jwt.claims', '{"role":"anon"}', true);
  perform set_config('role', 'anon', true);
  foreach tbl in array array['draw_settings', 'draw_profiles', 'draw_canvases', 'draw_members', 'draw_strokes'] loop
    begin execute format('select 1 from public.%I', tbl); raise exception 'FAIL anon reads %', tbl;
    exception when insufficient_privilege then passed := passed + 1; end;
  end loop;
  begin perform public.draw_set_nickname('x'); raise exception 'FAIL anon called a function';
  exception when insufficient_privilege then passed := passed + 1; end;

  -- Settings refuse values out of range, even from the owner
  perform set_config('role', 'postgres', true);
  foreach sql in array array['updates_per_second = 0', 'updates_per_second = 31', 'smoothing_delay_ms = 501',
    'people_drawing_at_once = 6', 'members_per_drawing = 1', 'points_before_split = 199', 'place_idle_seconds = 9',
    'abandoned_line_seconds = 61', 'longest_replay_seconds = 61', 'picture_quiet_seconds = 0', 'picture_size = 1025'] loop
    begin execute 'update public.draw_settings set ' || sql || ' where id'; raise exception 'FAIL settings took %', sql;
    exception when check_violation then passed := passed + 1; end;
  end loop;

  raise exception 'ALL PASSED (% checks)', passed;
end $test$;
