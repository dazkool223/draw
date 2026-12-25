-- Checks removing, co-creators, leaving, deleting and who takes over. Works like draw_access.sql: the
-- error "ALL PASSED" means success and undoes everything the test made.
do $test$
declare
  u uuid[] := array(select gen_random_uuid() from generate_series(1, 5));
  c uuid := gen_random_uuid(); d uuid := gen_random_uuid(); s uuid := gen_random_uuid();
  invite text; i int; n int; passed int := 0; fn text;
begin
  insert into auth.users (id, aud, role, is_anonymous) select x, 'authenticated', 'authenticated', true from unnest(u) x;
  for i in 1..5 loop
    insert into public.draw_profiles (id, nickname) values (u[i], 'Person ' || i);
  end loop;
  insert into public.draw_creators (user_id, note) values (u[1], 'test');

  perform set_config('role', 'authenticated', true);
  perform set_config('request.jwt.claims', json_build_object('sub', u[1], 'role', 'authenticated')::text, true);
  perform public.draw_create_canvas(c, 'Shared');
  invite := (select code from public.draw_new_invite(c));
  perform set_config('role', 'postgres', true);
  for i in 2..4 loop
    insert into public.draw_members (canvas_id, user_id, joined_at) values (c, u[i], now() + make_interval(secs => i));
  end loop;
  perform set_config('role', 'authenticated', true);

  -- A member who is not a creator, and a stranger, can do none of it
  foreach i in array array[2, 5] loop
    perform set_config('request.jwt.claims', json_build_object('sub', u[i], 'role', 'authenticated')::text, true);
    begin perform public.draw_remove_member(c, u[3]); raise exception 'FAIL % removed', i;
    exception when sqlstate 'PT404' then passed := passed + 1; end;
    begin perform public.draw_make_creator(c, u[i]); raise exception 'FAIL % promoted', i;
    exception when sqlstate 'PT404' then passed := passed + 1; end;
    begin perform public.draw_delete_canvas(c); raise exception 'FAIL % deleted', i;
    exception when sqlstate 'PT404' then passed := passed + 1; end;
  end loop;
  begin perform public.draw_opened(c); raise exception 'FAIL a stranger opened it';
  exception when sqlstate 'PT404' then passed := passed + 1; end;
  perform public.draw_leave(c);
  begin perform seen_at from public.draw_members; raise exception 'FAIL last visits are readable';
  exception when insufficient_privilege then passed := passed + 1; end;

  -- Person 3 draws and holds a place, then is removed: no access at once, and the invite is dead
  perform set_config('request.jwt.claims', json_build_object('sub', u[3], 'role', 'authenticated')::text, true);
  perform public.draw_save_stroke(c, s, s, 0, 'pen', '#000000', 100, '{1,1,0}');
  if not public.draw_take_place(c) then raise exception 'FAIL no place'; end if;
  perform set_config('request.jwt.claims', json_build_object('sub', u[1], 'role', 'authenticated')::text, true);
  begin perform public.draw_remove_member(c, u[1]); raise exception 'FAIL removed themself';
  exception when sqlstate 'PT400' then passed := passed + 1; end;
  perform public.draw_remove_member(c, u[3]);
  perform public.draw_remove_member(c, u[3]);
  if (select count(user_id) from public.draw_members where canvas_id = c) <> 3 then raise exception 'FAIL not removed'; end if;
  if (select count(*) from public.draw_strokes where canvas_id = c) <> 1 then raise exception 'FAIL their line went too'; end if;
  perform set_config('request.jwt.claims', json_build_object('sub', u[3], 'role', 'authenticated')::text, true);
  if (select count(*) from public.draw_canvases) + (select count(*) from public.draw_strokes)
    + (select count(user_id) from public.draw_members) <> 0 then raise exception 'FAIL a removed member still reads'; end if;
  s := gen_random_uuid();
  begin perform public.draw_save_stroke(c, s, s, 0, 'pen', '#000000', 100, '{1,1,0}'); raise exception 'FAIL a removed member drew';
  exception when sqlstate 'PT404' then passed := passed + 1; end;
  begin perform public.draw_take_place(c); raise exception 'FAIL a removed member took a place';
  exception when sqlstate 'PT404' then passed := passed + 1; end;
  if (select result from public.draw_join(invite)) <> 'wrong' then raise exception 'FAIL came back with the old invite'; end if;
  perform set_config('role', 'postgres', true);
  if exists (select 1 from public.draw_places where canvas_id = c) then raise exception 'FAIL place kept'; end if;
  perform set_config('role', 'authenticated', true);
  passed := passed + 5;

  -- A co-creator has the same powers. When the creators leave, the member who joined first takes over
  perform set_config('request.jwt.claims', json_build_object('sub', u[1], 'role', 'authenticated')::text, true);
  begin perform public.draw_make_creator(c, u[3]); raise exception 'FAIL promoted somebody who is not in it';
  exception when sqlstate 'PT404' then passed := passed + 1; end;
  perform public.draw_make_creator(c, u[4]);
  perform set_config('request.jwt.claims', json_build_object('sub', u[4], 'role', 'authenticated')::text, true);
  perform public.draw_new_invite(c);
  perform public.draw_remove_member(c, u[1]);
  perform set_config('role', 'postgres', true);
  if (select created_by from public.draw_canvases where id = c) is not null then raise exception 'FAIL still counts as theirs'; end if;
  insert into public.draw_members (canvas_id, user_id, joined_at) values (c, u[5], now() + interval '1 hour');
  perform set_config('role', 'authenticated', true);
  perform public.draw_leave(c);
  perform public.draw_leave(c);
  perform set_config('role', 'postgres', true);
  if (select string_agg(p.nickname || ' ' || m.role, ', ' order by p.nickname) from public.draw_members m
      join public.draw_profiles p on p.id = m.user_id where m.canvas_id = c) <> 'Person 2 creator, Person 5 member'
  then raise exception 'FAIL wrong person took over'; end if;
  passed := passed + 3;

  -- 14 days without a creator. Person 5 has to wait while person 2, who joined earlier, still comes
  insert into public.draw_members (canvas_id, user_id, role, joined_at, seen_at)
    values (c, u[1], 'creator', now() - interval '1 day', now() - interval '13 days');
  update public.draw_members set role = 'member' where canvas_id = c and user_id = u[2];
  perform set_config('role', 'authenticated', true);
  perform set_config('request.jwt.claims', json_build_object('sub', u[2], 'role', 'authenticated')::text, true);
  perform public.draw_opened(c);
  if draw_private.is_creator(c) then raise exception 'FAIL took over after 13 days'; end if;
  perform set_config('role', 'postgres', true);
  update public.draw_members set seen_at = now() - interval '15 days' where canvas_id = c and user_id = u[1];
  perform set_config('role', 'authenticated', true);
  perform set_config('request.jwt.claims', json_build_object('sub', u[5], 'role', 'authenticated')::text, true);
  perform public.draw_opened(c);
  if draw_private.is_creator(c) then raise exception 'FAIL a later member went first'; end if;
  perform set_config('request.jwt.claims', json_build_object('sub', u[2], 'role', 'authenticated')::text, true);
  perform public.draw_opened(c);
  if not draw_private.is_creator(c) then raise exception 'FAIL nobody took over'; end if;
  if (select count(user_id) from public.draw_members where canvas_id = c and role = 'creator') <> 2 then raise exception 'FAIL not a co-creator'; end if;
  passed := passed + 4;

  -- Deleting leaves nothing, and a late line is refused
  perform public.draw_new_invite(c);
  perform public.draw_take_place(c);
  perform public.draw_delete_canvas(c);
  s := gen_random_uuid();
  begin perform public.draw_save_stroke(c, s, s, 0, 'pen', '#000000', 100, '{1,1,0}'); raise exception 'FAIL a late line was saved';
  exception when sqlstate 'PT404' then passed := passed + 1; end;
  perform set_config('role', 'postgres', true);
  select (select count(*) from public.draw_canvases where id = c) + (select count(*) from public.draw_strokes where canvas_id = c)
    + (select count(*) from public.draw_members where canvas_id = c) + (select count(*) from public.draw_invites where canvas_id = c)
    + (select count(*) from public.draw_places where canvas_id = c) into n;
  if n <> 0 then raise exception 'FAIL % rows remain', n; end if;
  passed := passed + 1;

  -- The last member out deletes the drawing; so does deleting their sign-in, which also hands over
  perform set_config('role', 'authenticated', true);
  perform set_config('request.jwt.claims', json_build_object('sub', u[1], 'role', 'authenticated')::text, true);
  perform public.draw_create_canvas(d, 'Alone');
  perform public.draw_leave(d);
  perform set_config('role', 'postgres', true);
  if exists (select 1 from public.draw_canvases where id = d) then raise exception 'FAIL an empty drawing stayed'; end if;
  insert into public.draw_canvases (id, name, created_by) values (d, 'Again', u[1]);
  insert into public.draw_members (canvas_id, user_id, role) values (d, u[1], 'creator'), (d, u[2], 'member');
  delete from auth.users where id = u[1];
  if (select role from public.draw_members where canvas_id = d and user_id = u[2]) <> 'creator' then raise exception 'FAIL nobody in charge'; end if;
  delete from auth.users where id = u[2];
  if exists (select 1 from public.draw_canvases where id = d) then raise exception 'FAIL an orphan drawing stayed'; end if;
  passed := passed + 3;

  -- Not signed in
  perform set_config('request.jwt.claims', '{"role":"anon"}', true);
  foreach fn in array array['draw_leave(uuid)', 'draw_delete_canvas(uuid)', 'draw_opened(uuid)', 'draw_remove_member(uuid,uuid)', 'draw_make_creator(uuid,uuid)'] loop
    if has_function_privilege('anon', 'public.' || fn, 'execute') then raise exception 'FAIL anon may call %', fn; end if;
  end loop;
  passed := passed + 1;

  raise exception 'ALL PASSED (% checks)', passed;
end $test$;
