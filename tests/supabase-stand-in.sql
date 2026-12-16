-- The parts of Supabase that our migrations expect, so they can run on a private test database.
create role anon nologin;
create role authenticated nologin;
create role service_role nologin bypassrls;
create schema auth;
create schema extensions;
create schema vault;
create schema net;
grant usage on schema auth, public to anon, authenticated, service_role;

create table auth.users (
  id uuid primary key default gen_random_uuid(),
  email text unique,
  password text, -- made-up test passwords only
  raw_user_meta_data jsonb default '{}'
);
create function auth.uid() returns uuid language sql stable as $$
  select nullif(current_setting('request.jwt.sub', true), '')::uuid
$$;
grant execute on function auth.uid() to public;

-- Email: the database can queue one, but nothing is ever sent.
create table vault.secrets (id uuid default gen_random_uuid(), name text, secret text);
create view vault.decrypted_secrets as select name, secret as decrypted_secret from vault.secrets;
create function vault.create_secret(s text, n text, d text) returns uuid language sql as $$
  insert into vault.secrets (name, secret) values (n, s) returning id
$$;
create table net.sent (url text, body jsonb);
create function net.http_post(url text, body jsonb, headers jsonb, timeout_milliseconds int) returns bigint language sql as $$
  insert into net.sent values (url, body); select 1::bigint
$$;

-- Supabase gives these roles everything by default, so a missing "revoke" in a migration shows up here too.
alter default privileges in schema public grant all on tables to anon, authenticated, service_role;
alter default privileges in schema public grant all on functions to anon, authenticated, service_role;
alter default privileges in schema public grant all on sequences to anon, authenticated, service_role;
