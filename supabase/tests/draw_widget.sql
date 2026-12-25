-- Checks the widget's pictures and keys. Works like draw_access.sql: the error "ALL PASSED" means
-- success and undoes everything the test made.
do $test$
declare
  u uuid[] := array(select gen_random_uuid() from generate_series(1, 3));
  c uuid := gen_random_uuid(); s uuid; i int; passed int := 0; bad text; r record;
  key text; key2 text; keys text[]; size int; good text; other text; noted int;
  head constant bytea := '\x89504e470d0a1a0a0000000d49484452';
  tail constant bytea := '\x0000000049454e44ae426082';
begin
  size := (select picture_size from public.draw_settings);
  good := encode(head || int4send(size) || int4send(size) || '\x01'::bytea || decode(repeat('ab', 200), 'hex') || tail, 'base64');
  other := encode(head || int4send(size) || int4send(size) || '\x02'::bytea || decode(repeat('cd', 200), 'hex') || tail, 'base64');
  insert into auth.users (id, aud, role, is_anonymous) select x, 'authenticated', 'authenticated', true from unnest(u) x;
  for i in 1..3 loop insert into public.draw_profiles (id, nickname) values (u[i], 'Person ' || i); end loop;
  insert into public.draw_creators (user_id, note) values (u[1], 'test');
  perform set_config('role', 'authenticated', true);
  perform set_config('request.jwt.claims', json_build_object('sub', u[1], 'role', 'authenticated')::text, true);
  perform public.draw_create_canvas(c, 'Shared');
  key := public.draw_new_widget_key();
  perform set_config('role', 'postgres', true);
  insert into public.draw_members (canvas_id, user_id) values (c, u[2]);
  if key !~ '^[2-9A-HJ-NP-Z]{32}$' then raise exception 'FAIL key %', key; end if;
  if exists (select 1 from public.draw_widget_keys k where k.key_hash = convert_to(key, 'UTF8')) then raise exception 'FAIL key kept readable'; end if;
  passed := passed + 2;

  -- A drawing without lines
  perform set_config('role', 'anon', true);
  if (select w.state || w.name from public.draw_widget(key, c, 0) w) <> 'emptyShared' then raise exception 'FAIL not empty'; end if;
  perform set_config('role', 'authenticated', true);
  for i in 1..3 loop
    s := gen_random_uuid(); perform public.draw_save_stroke(c, s, s, 0, 'pen', '#000000', 100, '{1,1,0}');
  end loop;
  if (select w.state from public.draw_widget(key, c, 0) w) <> 'none' then raise exception 'FAIL a picture out of nothing'; end if;
  passed := passed + 2;

  -- Bad pictures and revisions
  foreach bad in array array['', 'not base64!', encode('GIF89a'::bytea || decode(repeat('00', 80), 'hex'), 'base64'),
    encode(head || int4send(size + 1) || int4send(size) || decode(repeat('ab', 200), 'hex') || tail, 'base64'),
    encode(head || int4send(size) || int4send(size + 1) || decode(repeat('ab', 200), 'hex') || tail, 'base64'),
    encode(head || int4send(size) || int4send(size) || decode(repeat('ab', 200), 'hex'), 'base64'),
    encode(head || int4send(size) || int4send(size) || decode(repeat('ab', 1048576), 'hex') || tail, 'base64')] loop
    begin perform public.draw_publish_picture(c, 1, bad); raise exception 'FAIL took a bad picture %', left(bad, 30);
    exception when sqlstate 'PT400' then passed := passed + 1; end;
  end loop;
  foreach i in array array[-1, 0, 4, null] loop
    begin perform public.draw_publish_picture(c, i, good); raise exception 'FAIL took revision %', i;
    exception when sqlstate 'PT400' then passed := passed + 1; end;
  end loop;
  begin perform public.draw_publish_picture(c, 1, null); raise exception 'FAIL took nothing';
  exception when sqlstate 'PT400' then passed := passed + 1; end;

  -- Newer replaces older, never the other way round, and there is only ever one
  if not public.draw_publish_picture(c, 2, good) then raise exception 'FAIL first refused'; end if;
  if public.draw_publish_picture(c, 1, other) or public.draw_publish_picture(c, 2, other) then raise exception 'FAIL an older one replaced it'; end if;
  select * into r from public.draw_widget(key, c, 0);
  if r.state <> 'ok' or r.revision <> 2 or decode(r.png, 'base64') <> decode(good, 'base64') or r.png ~ '\s' then raise exception 'FAIL picture %', r.state; end if;
  if not public.draw_publish_picture(c, 3, other) then raise exception 'FAIL newer refused'; end if;
  if (select count(canvas_id) from public.draw_pictures where canvas_id = c) <> 1 then raise exception 'FAIL not one'; end if;
  passed := passed + 4;

  -- The delay is noted for the check alone, without who or which drawing, and not for a first picture
  perform set_config('role', 'postgres', true);
  noted := (select count(*) from public.draw_measurements where kind = 'widget');
  perform set_config('role', 'anon', true);
  if (select w.state from public.draw_widget(key, c, 0, gen_random_uuid(), 'app-1') w) <> 'ok' then raise exception 'FAIL 0'; end if;
  if (select w.state from public.draw_widget(key, c, 2) w) <> 'ok' then raise exception 'FAIL 2'; end if;
  if (select w.state from public.draw_widget(key, c, 2, u[3], 'app-1') w) <> 'ok' then raise exception 'FAIL 2 again'; end if;
  if (select w.state from public.draw_widget(key, c, 2, u[3], 'no good!') w) <> 'ok' then raise exception 'FAIL a bad version stopped it'; end if;
  if (select w.state from public.draw_widget(key, c, 3, u[3], 'app-1') w) <> 'same' then raise exception 'FAIL not the same'; end if;
  perform set_config('role', 'postgres', true);
  if (select count(*) from public.draw_measurements where kind = 'widget') <> noted + 1 then raise exception 'FAIL noted wrongly'; end if;
  if (select ms from public.draw_measurements where device = u[3]) not between 0 and 60000 then raise exception 'FAIL delay'; end if;
  passed := passed + 3;

  -- A stranger, a wrong key, and reading the tables directly
  perform set_config('role', 'authenticated', true);
  perform set_config('request.jwt.claims', json_build_object('sub', u[3], 'role', 'authenticated')::text, true);
  key2 := public.draw_new_widget_key();
  begin perform public.draw_publish_picture(c, 3, good); raise exception 'FAIL a stranger published';
  exception when sqlstate 'PT404' then passed := passed + 1; end;
  if (select count(canvas_id) from public.draw_pictures) <> 0 then raise exception 'FAIL a stranger sees pictures'; end if;
  begin perform png from public.draw_pictures; raise exception 'FAIL pictures are readable';
  exception when insufficient_privilege then passed := passed + 1; end;
  begin perform 1 from public.draw_widget_keys; raise exception 'FAIL keys are readable';
  exception when insufficient_privilege then passed := passed + 1; end;
  begin insert into public.draw_pictures (canvas_id, revision, png) values (c, 9, '\x00'); raise exception 'FAIL written directly';
  exception when insufficient_privilege then passed := passed + 1; end;
  perform set_config('role', 'anon', true);
  if (select w.state from public.draw_widget(key2, c, 0) w) <> 'closed' then raise exception 'FAIL a stranger''s widget'; end if;
  if (select count(*) from public.draw_widget_drawings(key2)) <> 0 then raise exception 'FAIL a stranger''s list'; end if;
  foreach bad in array array[null, '', 'WRONG', repeat('2', 32)] loop
    if (select w.state from public.draw_widget(bad, c, 0) w) <> 'no_key' then raise exception 'FAIL key %', bad; end if;
    begin perform public.draw_widget_drawings(bad); raise exception 'FAIL listed for %', bad;
    exception when sqlstate 'PT404' then passed := passed + 1; end;
  end loop;
  begin perform public.draw_new_widget_key(); raise exception 'FAIL a key without a sign-in';
  exception when insufficient_privilege then passed := passed + 1; end;
  begin perform public.draw_publish_picture(c, 3, good); raise exception 'FAIL published without a sign-in';
  exception when insufficient_privilege then passed := passed + 1; end;
  passed := passed + 2;

  -- A member's key stops working for the drawing on removal, and altogether with the sixth new key
  perform set_config('role', 'authenticated', true);
  perform set_config('request.jwt.claims', json_build_object('sub', u[2], 'role', 'authenticated')::text, true);
  for i in 1..6 loop keys := keys || public.draw_new_widget_key(); end loop;
  perform set_config('role', 'anon', true);
  if (select w.state from public.draw_widget(keys[1], c, 0) w) <> 'no_key' then raise exception 'FAIL more than five keys'; end if;
  if (select w.state from public.draw_widget(keys[2], c, 0) w) <> 'ok' or (select w.state from public.draw_widget(keys[6], c, 0) w) <> 'ok' then raise exception 'FAIL a member''s widget'; end if;
  if (select string_agg(d.name, ',') from public.draw_widget_drawings(keys[6]) d) <> 'Shared' then raise exception 'FAIL list'; end if;
  perform set_config('role', 'authenticated', true);
  perform set_config('request.jwt.claims', json_build_object('sub', u[1], 'role', 'authenticated')::text, true);
  perform public.draw_remove_member(c, u[2]);
  if (select w.state from public.draw_widget(keys[6], c, 0) w) <> 'closed' then raise exception 'FAIL still open after removal'; end if;
  passed := passed + 4;

  -- Cleared: empty, whatever picture there is. Deleted: the picture goes too
  perform public.draw_clear(c, (select revision from public.draw_canvases where id = c));
  if (select w.state from public.draw_widget(key, c, 0) w) <> 'empty' then raise exception 'FAIL cleared'; end if;
  perform public.draw_delete_canvas(c);
  if (select w.state from public.draw_widget(key, c, 3) w) <> 'closed' then raise exception 'FAIL deleted'; end if;
  perform set_config('role', 'postgres', true);
  if exists (select 1 from public.draw_pictures where canvas_id = c) then raise exception 'FAIL the picture stayed'; end if;
  delete from auth.users where id = u[1];
  if (select w.state from public.draw_widget(key, c, 3) w) <> 'no_key' then raise exception 'FAIL key outlived its person'; end if;
  passed := passed + 4;
  raise exception 'ALL PASSED (% checks)', passed;
end $test$;
