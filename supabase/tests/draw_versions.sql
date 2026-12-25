-- Checks the version settings. Works like draw_access.sql: the error "ALL PASSED" means success and
-- undoes everything the test made.
do $test$
declare
  ann uuid := gen_random_uuid(); sql text; passed int := 0;
begin
  insert into auth.users (id, aud, role, is_anonymous) values (ann, 'authenticated', 'authenticated', true);
  update public.draw_settings set oldest_version = 3, app_link = 'https://example.com/app.apk' where id;
  perform set_config('request.jwt.claims', json_build_object('sub', ann, 'role', 'authenticated')::text, true);
  perform set_config('role', 'authenticated', true);
  if (select (oldest_version, app_link) from public.draw_settings) is distinct from row(3, 'https://example.com/app.apk'::text) then
    raise exception 'FAIL unreadable'; end if;
  passed := passed + 1;
  begin update public.draw_settings set oldest_version = 1 where id; raise exception 'FAIL a member changed it';
  exception when insufficient_privilege then passed := passed + 1; end;
  perform set_config('role', 'postgres', true);
  foreach sql in array array['oldest_version = 0', 'oldest_version = 10001', 'app_link = ''http://example.com''',
    'app_link = ''javascript:alert(1)''', 'app_link = ''https://a b''', 'app_link = '''''] loop
    begin execute 'update public.draw_settings set ' || sql || ' where id'; raise exception 'FAIL settings took %', sql;
    exception when check_violation then passed := passed + 1; end;
  end loop;
  update public.draw_settings set app_link = null where id;
  passed := passed + 1;
  raise exception 'ALL PASSED (% checks)', passed;
end $test$;
