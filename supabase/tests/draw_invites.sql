-- Checks approval codes and invites. Works like draw_access.sql: the error "ALL PASSED" means
-- success and undoes everything the test made.
do $test$
declare
  u uuid[] := array(select gen_random_uuid() from generate_series(1, 8));
  c uuid := gen_random_uuid(); c2 uuid := gen_random_uuid(); s uuid := gen_random_uuid();
  approval text; invite text; old_invite text; spare text; r record; i int; passed int := 0; said text;
begin
  insert into auth.users (id, aud, role, is_anonymous) select x, 'authenticated', 'authenticated', true from unnest(u) x;
  approval := draw_private.new_creator_code(' Ann ');
  spare := draw_private.new_creator_code('Old');
  if approval !~ '^([2-9A-HJ-NP-Z]{4}-){3}[2-9A-HJ-NP-Z]{4}$' then raise exception 'FAIL code looks like %', approval; end if;
  if exists (select 1 from public.draw_creator_codes x where x.code_hash = convert_to(replace(approval, '-', ''), 'UTF8'))
  then raise exception 'FAIL code stored as it is'; end if;
  update public.draw_creator_codes set expires_at = now() where note = 'Old';
  update public.draw_settings set members_per_drawing = 3 where id;
  passed := passed + 2;

  perform set_config('role', 'authenticated', true);
  for i in 1..8 loop
    perform set_config('request.jwt.claims', json_build_object('sub', u[i], 'role', 'authenticated')::text, true);
    begin perform public.draw_join('AAAAAAAA'); raise exception 'FAIL joined without a nickname';
    exception when sqlstate 'PT403' then null; end;
    perform public.draw_set_nickname('Person ' || i);
  end loop;
  passed := passed + 1;

  -- Person 1 is approved by a code that works once, in any spelling, and not after it ran out
  perform set_config('request.jwt.claims', json_build_object('sub', u[1], 'role', 'authenticated')::text, true);
  begin perform draw_private.new_creator_code('me'); raise exception 'FAIL anyone can make approval codes';
  exception when insufficient_privilege then passed := passed + 1; end;
  if public.draw_use_creator_code(spare) <> 'wrong' then raise exception 'FAIL expired approval code worked'; end if;
  if exists (select user_id from public.draw_creators) then raise exception 'FAIL approved too early'; end if;
  if public.draw_use_creator_code(' ' || lower(replace(approval, '-', ' '))) <> 'ok' then raise exception 'FAIL approval code refused'; end if;
  if public.draw_use_creator_code('whatever') <> 'ok' then raise exception 'FAIL already approved'; end if;
  begin perform note from public.draw_creators; raise exception 'FAIL notes are readable';
  exception when insufficient_privilege then null; end;
  perform public.draw_create_canvas(c, 'Shared');
  perform public.draw_create_canvas(c2, 'Private');
  passed := passed + 5;
  select * into r from public.draw_new_invite(c);
  old_invite := r.code;
  if old_invite !~ '^[2-9A-HJ-NP-Z]{8}$' or r.expires_at <> now() + interval '7 days' then raise exception 'FAIL invite %', r; end if;
  select * into r from public.draw_new_invite(c);
  invite := r.code;
  begin perform code_hash from public.draw_invites; raise exception 'FAIL invite hashes are readable';
  exception when insufficient_privilege then null; end;
  if (select count(expires_at) from public.draw_invites) <> 1 then raise exception 'FAIL creator cannot see the invite date'; end if;
  perform public.draw_save_stroke(c, s, s, 0, 'pen', '#000000', 100, '{1,1,0}');
  passed := passed + 3;

  -- Person 2: the used approval code, the replaced invite, then joining
  perform set_config('request.jwt.claims', json_build_object('sub', u[2], 'role', 'authenticated')::text, true);
  if public.draw_use_creator_code(approval) <> 'wrong' then raise exception 'FAIL approval code worked twice'; end if;
  if (select result from public.draw_join(old_invite)) <> 'wrong' then raise exception 'FAIL replaced invite worked'; end if;
  if (select count(*) from public.draw_profiles) <> 1 then raise exception 'FAIL strangers see nicknames'; end if;
  select * into r from public.draw_join(lower(substr(invite, 1, 4) || '-' || substr(invite, 5)));
  if r.result <> 'ok' or r.canvas <> c then raise exception 'FAIL join said %', r; end if;
  if (select result from public.draw_join(invite)) <> 'ok' then raise exception 'FAIL joining again'; end if;
  if (select string_agg(p.nickname || ' ' || m.role, ', ' order by p.nickname) from public.draw_members m
      join public.draw_profiles p on p.id = m.user_id) <> 'Person 1 creator, Person 2 member' then raise exception 'FAIL member list'; end if;
  if (select string_agg(name, ',') from public.draw_canvases) <> 'Shared' then raise exception 'FAIL sees other drawings'; end if;
  if (select count(*) from public.draw_strokes) <> 1 then raise exception 'FAIL cannot see the strokes'; end if;
  s := gen_random_uuid();
  perform public.draw_save_stroke(c, s, s, 0, 'pen', '#000000', 100, '{1,1,0}');
  passed := passed + 8;
  -- A member who is not the creator cannot invite, see the invite or create drawings
  begin perform public.draw_new_invite(c); raise exception 'FAIL a member made an invite';
  exception when sqlstate 'PT404' then passed := passed + 1; end;
  if (select count(expires_at) from public.draw_invites) <> 0 then raise exception 'FAIL a member sees the invite'; end if;
  begin perform public.draw_create_canvas(gen_random_uuid(), 'x'); raise exception 'FAIL an invite gave approval';
  exception when sqlstate 'PT403' then
    if sqlerrm <> 'not_approved' then raise exception 'FAIL said %', sqlerrm; end if; passed := passed + 2; end;

  -- Person 3 fills the last place, 4 finds it full. Lowering the limit removes nobody
  perform set_config('request.jwt.claims', json_build_object('sub', u[3], 'role', 'authenticated')::text, true);
  if (select result from public.draw_join(invite)) <> 'ok' then raise exception 'FAIL third member'; end if;
  perform set_config('request.jwt.claims', json_build_object('sub', u[4], 'role', 'authenticated')::text, true);
  if (select result from public.draw_join(invite)) <> 'full' then raise exception 'FAIL not full'; end if;
  perform set_config('role', 'postgres', true);
  update public.draw_settings set members_per_drawing = 2 where id;
  if (select count(*) from public.draw_members where canvas_id = c) <> 3 then raise exception 'FAIL lowering removed someone'; end if;
  update public.draw_settings set members_per_drawing = 5 where id;
  update public.draw_invites set expires_at = now() where canvas_id = c;
  perform set_config('role', 'authenticated', true);
  if (select result from public.draw_join(invite)) <> 'expired' then raise exception 'FAIL not expired'; end if;
  passed := passed + 4;

  -- Person 5 guesses: after 10 wrong codes of either kind even the right one is refused, for an hour
  perform set_config('role', 'postgres', true);
  update public.draw_invites set expires_at = now() + interval '1 day' where canvas_id = c;
  approval := draw_private.new_creator_code('Five');
  perform set_config('role', 'authenticated', true);
  perform set_config('request.jwt.claims', json_build_object('sub', u[5], 'role', 'authenticated')::text, true);
  for i in 1..5 loop
    if (select result from public.draw_join('WRONG' || i)) <> 'wrong' or public.draw_use_creator_code(null) <> 'wrong' then
      raise exception 'FAIL wrong code %', i; end if;
  end loop;
  if (select result from public.draw_join(invite)) <> 'too_many' or public.draw_use_creator_code(approval) <> 'too_many' then
    raise exception 'FAIL guessing is not limited'; end if;
  perform set_config('role', 'postgres', true);
  update public.draw_wrong_codes set tried_at = now() - interval '61 minutes' where user_id = u[5];
  perform set_config('role', 'authenticated', true);
  if (select result from public.draw_join(invite)) <> 'ok' then raise exception 'FAIL still refused after an hour'; end if;
  passed := passed + 3;

  -- Taking an approval back stops new drawings, and keeps the old ones
  perform set_config('role', 'postgres', true);
  delete from public.draw_creators where user_id = u[1];
  perform set_config('role', 'authenticated', true);
  perform set_config('request.jwt.claims', json_build_object('sub', u[1], 'role', 'authenticated')::text, true);
  begin perform public.draw_create_canvas(gen_random_uuid(), 'x'); raise exception 'FAIL created after approval was taken back';
  exception when sqlstate 'PT403' then passed := passed + 1; end;
  if (select count(*) from public.draw_canvases) <> 2 then raise exception 'FAIL lost old drawings'; end if;

  -- Not signed in
  perform set_config('request.jwt.claims', '{"role":"anon"}', true);
  perform set_config('role', 'anon', true);
  begin perform public.draw_join(invite); raise exception 'FAIL anon joined';
  exception when insufficient_privilege then passed := passed + 1; end;
  begin perform public.draw_use_creator_code(approval); raise exception 'FAIL anon used a code';
  exception when insufficient_privilege then passed := passed + 1; end;

  raise exception 'ALL PASSED (% checks)', passed;
end $test$;
