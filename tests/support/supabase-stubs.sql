-- The few Supabase pieces our migrations lean on, so they run on a plain, empty Postgres.
do $$ begin
  if not exists (select 1 from pg_roles where rolname = 'anon') then create role anon; end if;
  if not exists (select 1 from pg_roles where rolname = 'authenticated') then create role authenticated; end if;
  if not exists (select 1 from pg_roles where rolname = 'service_role') then create role service_role; end if;
end $$;
create schema extensions; create schema auth; create schema vault; create schema net; create schema cron;
grant usage on schema auth, public to anon, authenticated;

-- Who is signed in: the tests set this setting, where Supabase would read it from the sign-in token.
create table auth.users (id uuid primary key default gen_random_uuid(), email text, raw_user_meta_data jsonb default '{}');
create function auth.uid() returns uuid language sql stable as
  $$ select nullif(current_setting('request.jwt.claim.sub', true), '')::uuid $$;
grant execute on function auth.uid() to anon, authenticated;

-- Email: nothing is ever sent from a test. Each one is kept in net.sent instead, so a check can read it.
create table vault.secrets (name text, secret text, description text);
create view vault.decrypted_secrets as select name, secret as decrypted_secret from vault.secrets;
create function vault.create_secret(a text, b text, c text) returns uuid language sql as
  $$ insert into vault.secrets values ($2, $1, $3); select gen_random_uuid() $$;
create table net.sent (id bigint generated always as identity, body jsonb);
create function net.http_post(url text, body jsonb, headers jsonb, timeout_milliseconds int) returns bigint language sql as
  $$ insert into net.sent (body) values (body) returning id $$;

-- The daily clock (#7): a test never waits for it. It only keeps what was scheduled, so a check can read it.
create table cron.job (jobname text primary key, schedule text, command text);
create function cron.schedule(a text, b text, c text) returns bigint language sql as
  $$ insert into cron.job values (a, b, c) on conflict (jobname) do update set schedule = excluded.schedule, command = excluded.command; select 1::bigint $$;

-- Supabase opens every new table and function to these roles, so a migration that forgets to close one is caught.
alter default privileges in schema public grant all on tables to anon, authenticated, service_role;
alter default privileges in schema public grant all on functions to anon, authenticated, service_role;
