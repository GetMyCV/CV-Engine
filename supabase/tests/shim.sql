-- Minimal stand-ins for the parts of Supabase that the schema relies on, so
-- supabase/setup.sql can be run and exercised on a plain local Postgres.
-- Never run this against a real Supabase project: it already has the real ones.
create role anon nologin;
create role authenticated nologin;
create schema if not exists auth;
create table auth.users (id uuid primary key, email text);
-- Stands in for the signed-in user: one row, edited by the test.
create table auth._session (uid uuid, email text);
create or replace function auth.uid() returns uuid language sql stable as $$ select uid from auth._session limit 1 $$;
create or replace function auth.jwt() returns jsonb language sql stable as $$ select jsonb_build_object('email', email) from auth._session limit 1 $$;
grant usage on schema public, auth to anon, authenticated;
grant select on auth._session to anon, authenticated;
grant execute on function auth.uid(), auth.jwt() to anon, authenticated;
-- PostgREST grants table rights and lets row level security do the filtering.
alter default privileges in schema public grant all on tables to authenticated;
-- Supabase ships these default privileges, so every function created in the
-- public schema is executable by anon and authenticated unless it is revoked
-- from those roles by name. Revoking from PUBLIC alone does not remove them.
alter default privileges in schema public grant execute on functions to anon, authenticated;
