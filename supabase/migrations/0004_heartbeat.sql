-- Keeps a free Supabase project from being paused for inactivity.
--
-- Supabase pauses a free project after about a week with no activity, which is
-- what took CV Engine offline before: the site stayed up, but sign-in and every
-- saved answer stopped working. A scheduled GitHub Action
-- (.github/workflows/keep-supabase-awake.yml) calls public.ping() every couple
-- of days, which both reads and writes, so the project counts as in use.
--
-- The heartbeat is one row that is updated in place. It never grows, holds no
-- personal data, and is not readable through the API: only the function below
-- touches it.

create table if not exists public.heartbeats (
  -- A boolean primary key fixed at true: the table can only ever hold one row.
  id boolean primary key default true check (id),
  beat_at timestamptz not null default now(),
  beats bigint not null default 0
);
insert into public.heartbeats (id) values (true) on conflict (id) do nothing;

alter table public.heartbeats enable row level security;
-- No policies at all: not readable or writable through PostgREST by anyone.

create or replace function public.ping() returns timestamptz
language plpgsql
volatile
security definer
set search_path = public, pg_temp
as $$
declare
  beat timestamptz;
begin
  update public.heartbeats
     set beat_at = now(), beats = beats + 1
   where id = true
  returning beat_at into beat;
  return beat;
end;
$$;

-- Callable without signing in, so the scheduled job needs only the public key.
-- It can do nothing but bump that single row.
revoke all on function public.ping() from public;
grant execute on function public.ping() to anon, authenticated;
