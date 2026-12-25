-- Checks the measurements. Works like draw_access.sql: the error "ALL PASSED" means success and
-- undoes everything the test made. On the real project, run `vacuum public.draw_measurements` after it:
-- the 100,000 rows it adds and undoes leave 14 MB of empty space behind.
do $test$
declare
  ann uuid := gen_random_uuid(); d uuid := gen_random_uuid(); a uuid := gen_random_uuid();
  sql text; bad jsonb; n int; passed int := 0;
begin
  insert into auth.users (id, aud, role, is_anonymous) values (ann, 'authenticated', 'authenticated', true);
  perform set_config('request.jwt.claims', json_build_object('sub', ann, 'role', 'authenticated')::text, true);
  perform set_config('role', 'authenticated', true);

  if abs(public.draw_clock() - extract(epoch from clock_timestamp()) * 1000) > 1000 then raise exception 'FAIL clock'; end if;
  passed := passed + 1;

  -- One of each kind, sent twice as after a lost reply
  for n in 1..2 loop
    perform public.draw_measure('2026-12-25.abc', 'iphone', d, jsonb_build_array(
      jsonb_build_object('id', a, 'ago', 60000, 'kind', 'line', 'ms', 320, 'give_ms', 40),
      jsonb_build_object('id', md5(a::text)::uuid, 'kind', 'open', 'ms', 900),
      jsonb_build_object('id', md5(d::text)::uuid, 'ago', -5, 'kind', 'error', 'what', 'draw_save_stroke 540')));
  end loop;

  -- A member can neither read nor change them, nor call the clean-up
  foreach sql in array array['select 1 from public.draw_measurements', 'insert into public.draw_measurements default values',
    'update public.draw_measurements set ms = 1', 'delete from public.draw_measurements where true', 'truncate public.draw_measurements',
    'select draw_private.forget_measurements()'] loop
    begin execute sql; raise exception 'FAIL a member could %', sql;
    exception when insufficient_privilege then passed := passed + 1; end;
  end loop;

  -- Nothing that is not on the short list gets in
  foreach bad in array array[
    '{"kind":"line","ms":320}', '{"kind":"line","ms":-1,"give_ms":1}', '{"kind":"line","ms":600001,"give_ms":1}',
    '{"kind":"line","ms":1,"give_ms":1,"what":"x"}', '{"kind":"open"}', '{"kind":"open","ms":"soon"}', '{"kind":"other","ms":1}',
    '{"kind":"error"}', '{"kind":"error","what":"<b>Ann</b>"}', '{"kind":"error","what":""}']::jsonb[] loop
    begin perform public.draw_measure('1', 'iphone', d, jsonb_build_array(bad || jsonb_build_object('id', gen_random_uuid())));
      raise exception 'FAIL accepted %', bad;
    exception when sqlstate 'PT400' then passed := passed + 1; end;
  end loop;
  foreach bad in array array['{}', 'null', '[{"kind":"open","ms":1}]', '[{"id":"x","kind":"open","ms":1}]']::jsonb[] loop
    begin perform public.draw_measure('1', 'iphone', d, bad); raise exception 'FAIL accepted %', bad;
    exception when sqlstate 'PT400' then passed := passed + 1; end;
  end loop;
  begin perform public.draw_measure('1', 'iphone', d, (select jsonb_agg('{}'::jsonb) from generate_series(1, 51)));
    raise exception 'FAIL took 51 entries';
  exception when sqlstate 'PT400' then passed := passed + 1; end;
  bad := jsonb_build_array(jsonb_build_object('id', gen_random_uuid(), 'kind', 'open', 'ms', 1));
  begin perform public.draw_measure('Ann was here', 'iphone', d, bad); raise exception 'FAIL accepted a version';
  exception when sqlstate 'PT400' then passed := passed + 1; end;
  begin perform public.draw_measure('1', 'Ann''s phone', d, bad); raise exception 'FAIL accepted a phone';
  exception when sqlstate 'PT400' then passed := passed + 1; end;

  -- Someone who is not signed in can do nothing
  perform set_config('request.jwt.claims', '{"role":"anon"}', true);
  perform set_config('role', 'anon', true);
  foreach sql in array array['select 1 from public.draw_measurements', 'select public.draw_clock()',
    'select public.draw_measure(''1'', ''iphone'', gen_random_uuid(), ''[]'')'] loop
    begin execute sql; raise exception 'FAIL anon could %', sql;
    exception when insufficient_privilege then passed := passed + 1; end;
  end loop;

  -- What is stored: three rows, once each, at the time they happened, with nothing that says who sent them
  perform set_config('role', 'postgres', true);
  if (select count(*) from public.draw_measurements where device = d) <> 3 then raise exception 'FAIL stored twice, or a bad one'; end if;
  if (select abs(extract(epoch from clock_timestamp() - at) - 60) from public.draw_measurements where id = a) > 5 then raise exception 'FAIL time'; end if;
  if exists (select 1 from public.draw_measurements where device = d and at > clock_timestamp()) then raise exception 'FAIL in the future'; end if;
  if exists (select 1 from public.draw_measurements m where m::text like '%' || ann || '%') then raise exception 'FAIL says who'; end if;
  if (select array_agg(attname::text order by attnum) from pg_attribute where attrelid = 'public.draw_measurements'::regclass
      and attnum > 0 and not attisdropped) <> '{id,at,version,phone,device,kind,ms,give_ms,what}' then raise exception 'FAIL columns'; end if;
  passed := passed + 5;

  -- Gone after 30 days, and not before
  update public.draw_measurements set at = now() - interval '30 days 1 minute' where id = a;
  update public.draw_measurements set at = now() - interval '29 days 23 hours' where device = d and kind = 'open';
  perform draw_private.forget_measurements();
  if (select array_agg(kind order by kind) from public.draw_measurements where device = d) <> '{error,open}' then raise exception 'FAIL 30 days'; end if;
  if (select count(*) from cron.job where jobname = 'draw-forget-measurements' and active) <> 1 then raise exception 'FAIL no job'; end if;
  passed := passed + 2;

  -- Full: more are dropped without an error
  insert into public.draw_measurements (id, at, version, phone, device, kind, ms)
  select gen_random_uuid(), now(), '1', 'computer', gen_random_uuid(), 'open', 1 from generate_series(1, 100000);
  perform set_config('request.jwt.claims', json_build_object('sub', ann, 'role', 'authenticated')::text, true);
  perform set_config('role', 'authenticated', true);
  perform public.draw_measure('1', 'iphone', d, bad);
  perform set_config('role', 'postgres', true);
  if (select count(*) from public.draw_measurements where device = d) <> 2 then raise exception 'FAIL no limit'; end if;
  passed := passed + 1;

  raise exception 'ALL PASSED (% checks)', passed;
end $test$;
