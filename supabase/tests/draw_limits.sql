-- Checks the space limits. Works like draw_access.sql: the error "ALL PASSED" means success and
-- undoes everything the test made.
do $test$
declare
  ann uuid := gen_random_uuid(); c uuid := gen_random_uuid(); s uuid := gen_random_uuid();
  big smallint[] := array_fill(0::smallint, array[15000]);
  passed int := 0;
begin
  if exists (select 1 from public.draw_canvases d where d.bytes <> coalesce(
    (select sum(400 + 2 * cardinality(x.points)) from public.draw_strokes x where x.canvas_id = d.id), 0))
  then raise exception 'FAIL an existing drawing has the wrong size'; end if;

  insert into auth.users (id, aud, role, is_anonymous) values (ann, 'authenticated', 'authenticated', true);
  perform set_config('request.jwt.claims', json_build_object('sub', ann, 'role', 'authenticated')::text, true);
  perform set_config('role', 'authenticated', true);
  perform public.draw_set_nickname('Ann');
  perform set_config('role', 'postgres', true);
  insert into public.draw_creators (user_id, note) values (ann, 'test');
  perform set_config('role', 'authenticated', true);
  perform public.draw_create_canvas(c, 'First');

  -- Counted once however often it is sent, and an undo gives back the points but not the marker
  perform public.draw_save_stroke(c, s, s, 0, 'pen', '#000000', 100, big);
  perform public.draw_save_stroke(c, s, s, 0, 'pen', '#000000', 100, big);
  if (select bytes from public.draw_canvases where id = c) <> 30400 then raise exception 'FAIL size after saving'; end if;
  perform public.draw_undo_line(c, s);
  perform public.draw_undo_line(c, s);
  if (select bytes from public.draw_canvases where id = c) <> 400 then raise exception 'FAIL size after undo'; end if;
  passed := passed + 3;

  -- 10 MB in one drawing
  perform set_config('role', 'postgres', true);
  update public.draw_canvases set bytes = 10 * 1024 * 1024 - 30399 where id = c;
  perform set_config('role', 'authenticated', true);
  s := gen_random_uuid();
  begin perform public.draw_save_stroke(c, s, s, 0, 'pen', '#000000', 100, big); raise exception 'FAIL no size limit per drawing';
  exception when sqlstate 'PT403' then
    if sqlerrm <> 'drawing_full' then raise exception 'FAIL said %', sqlerrm; end if; passed := passed + 1; end;
  perform public.draw_save_stroke(c, s, s, 0, 'pen', '#000000', 100, '{1,1,0}');

  -- The limit for everybody together, reached by someone else's drawing
  perform set_config('role', 'postgres', true);
  insert into public.draw_canvases (id, name, bytes) values (gen_random_uuid(), 'Huge', 100 * 1024 * 1024);
  update public.draw_settings set storage_limit_mb = 100 where id;
  perform set_config('role', 'authenticated', true);
  s := gen_random_uuid();
  begin perform public.draw_save_stroke(c, s, s, 0, 'pen', '#000000', 100, '{1,1,0}'); raise exception 'FAIL saved with no space left';
  exception when sqlstate 'PT403' then
    if sqlerrm <> 'storage_full' then raise exception 'FAIL said %', sqlerrm; end if; passed := passed + 1; end;
  begin perform public.draw_create_canvas(gen_random_uuid(), 'x'); raise exception 'FAIL created with no space left';
  exception when sqlstate 'PT403' then
    if sqlerrm <> 'storage_full' then raise exception 'FAIL said %', sqlerrm; end if; passed := passed + 1; end;

  -- The owner can raise it, within the range
  perform set_config('role', 'postgres', true);
  update public.draw_settings set storage_limit_mb = 200 where id;
  begin update public.draw_settings set storage_limit_mb = 401 where id; raise exception 'FAIL settings took 401';
  exception when check_violation then passed := passed + 1; end;
  perform set_config('role', 'authenticated', true);
  perform public.draw_save_stroke(c, s, s, 0, 'pen', '#000000', 100, '{1,1,0}');
  passed := passed + 1;

  -- 1,000 drawings altogether
  perform set_config('role', 'postgres', true);
  insert into public.draw_canvases (id, name) select gen_random_uuid(), 'x' from generate_series(1, 1000);
  perform set_config('role', 'authenticated', true);
  begin perform public.draw_create_canvas(gen_random_uuid(), 'x'); raise exception 'FAIL no limit on all drawings';
  exception when sqlstate 'PT403' then
    if sqlerrm <> 'storage_full' then raise exception 'FAIL said %', sqlerrm; end if; passed := passed + 1; end;

  raise exception 'ALL PASSED (% checks)', passed;
end $test$;
