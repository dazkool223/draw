-- Checks clearing, restoring and the hourly clean-up. Works like draw_access.sql: the error
-- "ALL PASSED" means success and undoes everything the test made.
do $test$
declare
  ann uuid := gen_random_uuid(); bob uuid := gen_random_uuid(); eve uuid := gen_random_uuid();
  c uuid := gen_random_uuid(); d uuid := gen_random_uuid();
  a uuid := gen_random_uuid(); b uuid := gen_random_uuid(); late uuid := gen_random_uuid();
  l0 uuid := gen_random_uuid(); l1 uuid := gen_random_uuid(); l2 uuid := gen_random_uuid();
  ok smallint[] := '{1,1,0,2,2,5}'; r record; rev bigint; other bigint; passed int := 0;
begin
  insert into auth.users (id, aud, role, is_anonymous)
    select x, 'authenticated', 'authenticated', true from unnest(array[ann, bob, eve]) x;
  insert into public.draw_profiles (id, nickname) values (ann, 'Ann'), (bob, 'Bob'), (eve, 'Eve');
  insert into public.draw_creators (user_id, note) values (ann, 'test');
  perform set_config('request.jwt.claims', json_build_object('sub', ann, 'role', 'authenticated')::text, true);
  perform set_config('role', 'authenticated', true);
  perform public.draw_create_canvas(c, 'Clear');
  perform set_config('role', 'postgres', true);
  insert into public.draw_members (canvas_id, user_id) values (c, bob);
  perform set_config('role', 'authenticated', true);

  -- An empty drawing: nothing to clear and nothing to restore
  if public.draw_clear(c, 0) <> 0 then raise exception 'FAIL cleared an empty drawing'; end if;
  begin perform public.draw_restore(c); raise exception 'FAIL restored nothing';
  exception when sqlstate 'PT403' then
    if sqlerrm <> 'cannot_restore' then raise exception 'FAIL said %', sqlerrm; end if; passed := passed + 2; end;

  -- Ann draws a line and the first part of another, Bob draws one: positions 1, 2, 3
  perform public.draw_save_stroke(c, a, a, 0, 'pen', '#000000', 100, ok);
  perform public.draw_save_stroke(c, l0, l0, 0, 'pen', '#000000', 100, ok);
  perform set_config('request.jwt.claims', json_build_object('sub', bob, 'role', 'authenticated')::text, true);
  perform public.draw_save_stroke(c, b, b, 0, 'eraser', '#ffffff', 600, ok);
  -- Nobody can undo another person's line
  if public.draw_undo_line(c, a) <> 3 or (select deleted from public.draw_strokes where id = a) then
    raise exception 'FAIL Bob undid a line of Ann'; end if;
  passed := passed + 1;

  -- A stranger and someone not signed in can do neither
  perform set_config('request.jwt.claims', json_build_object('sub', eve, 'role', 'authenticated')::text, true);
  begin perform public.draw_clear(c, 3); raise exception 'FAIL a stranger cleared';
  exception when sqlstate 'PT404' then passed := passed + 1; end;
  begin perform public.draw_restore(c); raise exception 'FAIL a stranger restored';
  exception when sqlstate 'PT404' then passed := passed + 1; end;
  perform set_config('request.jwt.claims', '{"role":"anon"}', true);
  perform set_config('role', 'anon', true);
  begin perform public.draw_clear(c, 3); raise exception 'FAIL anon cleared';
  exception when insufficient_privilege then passed := passed + 1; end;
  begin perform public.draw_restore(c); raise exception 'FAIL anon restored';
  exception when insufficient_privilege then passed := passed + 1; end;
  begin perform draw_private.clean_up(); raise exception 'FAIL anon cleaned up';
  exception when insufficient_privilege then passed := passed + 1; end;

  -- Bob, who is no creator, clears. The points and the size stay.
  perform set_config('role', 'authenticated', true);
  perform set_config('request.jwt.claims', json_build_object('sub', bob, 'role', 'authenticated')::text, true);
  begin perform draw_private.clean_up(); raise exception 'FAIL a member cleaned up';
  exception when insufficient_privilege then passed := passed + 1; end;
  begin perform public.draw_clear(c, null); raise exception 'FAIL cleared without a revision';
  exception when sqlstate 'PT400' then passed := passed + 1; end;
  if public.draw_clear(c, 3) <> 4 then raise exception 'FAIL clear did not raise the revision by one'; end if;
  if exists (select 1 from public.draw_strokes where canvas_id = c and (not deleted or revision <> 4 or cardinality(points) = 0))
    then raise exception 'FAIL the strokes after a clear'; end if;
  select * into r from public.draw_canvases where id = c;
  if r.revision <> 4 or r.clear_revision <> 4 or r.stroke_count <> 3 or r.bytes <> 3 * 412 then raise exception 'FAIL the drawing after a clear: %', r; end if;
  passed := passed + 3;

  -- Ann, sending again after a lost reply, hears her line is gone; it does not come back
  perform set_config('request.jwt.claims', json_build_object('sub', ann, 'role', 'authenticated')::text, true);
  select * into r from public.draw_save_stroke(c, a, a, 0, 'pen', '#000000', 100, ok);
  if r.saved_position <> 1 or not r.saved_deleted then raise exception 'FAIL a cleared stroke sent again: %', r; end if;
  -- The rest of her line, saved after the clear, stays, and so does a new line
  select * into r from public.draw_save_stroke(c, l1, l0, 1, 'pen', '#000000', 100, ok);
  if r.saved_position <> 4 or r.saved_deleted then raise exception 'FAIL a later part after a clear: %', r; end if;
  perform public.draw_save_stroke(c, late, late, 0, 'pen', '#e53935', 100, ok);
  if (select array_agg(id order by position) from public.draw_strokes where canvas_id = c and not deleted) <> array[l1, late]
    then raise exception 'FAIL what stays after a clear'; end if;
  passed := passed + 3;

  -- Somebody still looking at the drawing from before the clear cannot replace it with their own
  if public.draw_clear(c, 3) <> 6 or (select clear_revision from public.draw_canvases where id = c) <> 4
    then raise exception 'FAIL two clears at once'; end if;
  passed := passed + 1;

  -- Bob takes his cleared line back, so the restore leaves it away. Everything else returns to its place.
  perform set_config('request.jwt.claims', json_build_object('sub', bob, 'role', 'authenticated')::text, true);
  if public.draw_undo_line(c, b) <> 7 then raise exception 'FAIL undo of a cleared line'; end if;
  if public.draw_restore(c) <> 8 then raise exception 'FAIL restore did not raise the revision by one'; end if;
  if (select array_agg(id order by position) from public.draw_strokes where canvas_id = c and not deleted) <> array[a, l0, l1, late]
    then raise exception 'FAIL the order after a restore'; end if;
  if (select array_agg(revision order by position) from public.draw_strokes where canvas_id = c) <> array[8, 8, 7, 5, 6]::bigint[]
    then raise exception 'FAIL the revisions after a restore'; end if;
  select * into r from public.draw_canvases where id = c;
  if r.stroke_count <> 4 or r.bytes <> 4 * 412 + 400 or r.clear_revision is not null then raise exception 'FAIL the drawing after a restore: %', r; end if;
  begin perform public.draw_restore(c); raise exception 'FAIL restored twice';
  exception when sqlstate 'PT403' then passed := passed + 6; end;

  -- An undone line stops a later part, which a cleared one does not
  perform set_config('request.jwt.claims', json_build_object('sub', ann, 'role', 'authenticated')::text, true);
  perform public.draw_undo_line(c, l0);
  begin perform public.draw_save_stroke(c, l2, l0, 2, 'pen', '#000000', 100, ok); raise exception 'FAIL a part of an undone line';
  exception when sqlstate 'PT400' then passed := passed + 1; end;

  -- Only the latest clear is restored, and clearing nothing leaves it as it is
  rev := public.draw_clear(c, 9);
  perform public.draw_save_stroke(c, l2, l2, 0, 'pen', '#000000', 100, ok);
  rev := public.draw_clear(c, rev + 1);
  if public.draw_clear(c, rev) <> rev or (select clear_revision from public.draw_canvases where id = c) <> rev
    then raise exception 'FAIL clearing an empty drawing replaced the clear'; end if;
  perform public.draw_restore(c);
  if (select array_agg(id) from public.draw_strokes where canvas_id = c and not deleted) <> array[l2]
    then raise exception 'FAIL restored more than the latest clear'; end if;
  passed := passed + 2;

  -- Nobody can write the new columns directly
  begin update public.draw_strokes set clear_revision = null where canvas_id = c; raise exception 'FAIL wrote a stroke';
  exception when insufficient_privilege then passed := passed + 1; end;
  begin update public.draw_canvases set cleared_at = now() where id = c; raise exception 'FAIL wrote a drawing';
  exception when insufficient_privilege then passed := passed + 1; end;

  -- 24 hours. In a drawing of its own: one line cleared, one drawn since.
  perform public.draw_create_canvas(d, 'Old');
  a := gen_random_uuid(); b := gen_random_uuid(); late := gen_random_uuid();
  perform public.draw_save_stroke(d, a, a, 0, 'pen', '#000000', 100, ok);
  perform public.draw_save_stroke(d, b, b, 0, 'pen', '#000000', 100, ok);
  perform public.draw_undo_line(d, b);
  perform public.draw_clear(d, 3);
  perform public.draw_save_stroke(d, late, late, 0, 'pen', '#000000', 100, ok);
  perform set_config('role', 'postgres', true);
  update public.draw_strokes set removed_at = removed_at - interval '23 hours 59 minutes' where canvas_id = d;
  update public.draw_canvases set cleared_at = cleared_at - interval '23 hours 59 minutes' where id = d;
  perform draw_private.clean_up();
  if (select cardinality(points) from public.draw_strokes where id = a) <> 6 then raise exception 'FAIL emptied too early'; end if;
  update public.draw_strokes set removed_at = removed_at - interval '2 minutes' where canvas_id = d;
  update public.draw_canvases set cleared_at = cleared_at - interval '2 minutes' where id = d;
  perform set_config('role', 'authenticated', true);
  begin perform public.draw_restore(d); raise exception 'FAIL restored after 24 hours';
  exception when sqlstate 'PT403' then
    if sqlerrm <> 'cannot_restore' then raise exception 'FAIL said %', sqlerrm; end if; passed := passed + 2; end;

  -- The clean-up empties the cleared line, keeps the markers, and tells nobody
  perform set_config('role', 'postgres', true);
  select revision into other from public.draw_canvases where id = c;
  perform draw_private.clean_up();
  perform draw_private.clean_up();
  if (select cardinality(points) from public.draw_strokes where id = a) <> 0 then raise exception 'FAIL not emptied after 24 hours'; end if;
  select * into r from public.draw_canvases where id = d;
  if r.revision <> 5 or r.stroke_count <> 1 or r.bytes <> 412 + 2 * 400 then raise exception 'FAIL the drawing after emptying: %', r; end if;
  if (select revision from public.draw_canvases where id = c) <> other then raise exception 'FAIL another drawing changed'; end if;
  perform set_config('role', 'authenticated', true);
  if public.draw_undo_line(d, a) <> 5 then raise exception 'FAIL undo of an emptied line'; end if;
  passed := passed + 4;

  -- 7 days: the markers go, the line on the drawing stays
  perform set_config('role', 'postgres', true);
  update public.draw_strokes set removed_at = removed_at - interval '5 days 23 hours' where canvas_id = d;
  perform draw_private.clean_up();
  if (select count(*) from public.draw_strokes where canvas_id = d) <> 3 then raise exception 'FAIL markers deleted too early'; end if;
  update public.draw_strokes set removed_at = removed_at - interval '2 hours' where canvas_id = d;
  perform draw_private.clean_up();
  if (select array_agg(id) from public.draw_strokes where canvas_id = d) <> array[late] then raise exception 'FAIL markers after 7 days'; end if;
  select * into r from public.draw_canvases where id = d;
  if r.revision <> 5 or r.stroke_count <> 1 or r.bytes <> 412 then raise exception 'FAIL the drawing after forgetting: %', r; end if;
  passed := passed + 3;

  -- Every drawing's size and count agree with its strokes
  if exists (select 1 from public.draw_canvases x where x.bytes <> coalesce(
    (select sum(400 + 2 * cardinality(y.points)) from public.draw_strokes y where y.canvas_id = x.id), 0)
    or x.stroke_count <> (select count(*) from public.draw_strokes y where y.canvas_id = x.id and cardinality(y.points) > 0))
  then raise exception 'FAIL a drawing has the wrong size or count'; end if;
  if (select count(*) from cron.job where jobname = 'draw-clean-up' and schedule = '17 * * * *' and active) <> 1
    then raise exception 'FAIL the hourly job'; end if;
  passed := passed + 2;

  raise exception 'ALL PASSED (% checks)', passed;
end $test$;
