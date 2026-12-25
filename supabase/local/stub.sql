-- Small stand-ins for the parts of Supabase that the draw_* migrations use, for run.sh.
create role anon; create role authenticated; create role service_role;
create schema auth; create table auth.users(id uuid primary key, aud text, role text, is_anonymous boolean, created_at timestamptz default now());
create function auth.uid() returns uuid language sql stable as $$ select nullif(current_setting('request.jwt.claims',true)::json->>'sub','')::uuid $$;
create function auth.jwt() returns jsonb language sql stable as $$ select current_setting('request.jwt.claims',true)::jsonb $$;
grant usage on schema auth to public;
create schema extensions; create extension pgcrypto schema extensions; grant usage on schema extensions to public;
create schema realtime; create table realtime.messages(id uuid default gen_random_uuid(), topic text, extension text, payload jsonb, event text, private boolean, inserted_at timestamptz default now());
alter table realtime.messages enable row level security; grant select, insert on realtime.messages to anon, authenticated;
create function realtime.topic() returns text language sql stable as $$ select current_setting('realtime.topic',true) $$;
create function realtime.send(payload jsonb, event text, topic text, private boolean default true) returns void language sql security definer as $$ insert into realtime.messages(topic,extension,payload,event,private) values(topic,'broadcast',payload,event,private) $$;
grant usage on schema realtime to public;
create schema cron; create table cron.job(jobid serial, jobname text unique, schedule text, command text, active boolean default true, username text default current_user, nodename text);
create function cron.schedule(n text, s text, c text) returns bigint language sql as $$ insert into cron.job(jobname,schedule,command) values(n,s,c) on conflict (jobname) do update set schedule=s, command=c returning jobid $$;
