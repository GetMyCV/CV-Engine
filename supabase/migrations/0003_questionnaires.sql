-- Client intake questionnaires.
--
-- The admin creates a questionnaire and sends the client one link. The link
-- carries the row id and a 32-character secret. Clients never sign in, so the
-- browser holds only the public anon key — which is why the table itself gives
-- anon NO access at all. Instead anon may call three security-definer
-- functions that each check the secret before touching that one row:
--
--   questionnaire_open(id, secret)                 -> read my own answers back
--   questionnaire_save(id, secret, data, submit)   -> save / update / send
--
-- So a client can save, come back and change anything, and finally submit —
-- but cannot read or write anyone else's questionnaire, and cannot list them.
-- The admin reads every row directly through RLS (public.is_admin()).

create table if not exists public.questionnaires (
  id uuid primary key,
  owner_id uuid not null references auth.users (id) on delete cascade default auth.uid(),
  secret text not null check (char_length(secret) between 16 and 64),
  status text not null default 'sent' check (status in ('sent', 'in-progress', 'submitted', 'used')),
  -- The whole Intake record (client details, answers, timestamps) as JSON, so
  -- new questions never need a schema change.
  data jsonb not null default '{}'::jsonb,
  client_updated_at timestamptz,
  submitted_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create index if not exists questionnaires_owner_idx on public.questionnaires (owner_id, updated_at desc);

alter table public.questionnaires enable row level security;

-- Admin only. No anon policy: clients come in through the functions below.
drop policy if exists "questionnaires: admin" on public.questionnaires;
create policy "questionnaires: admin" on public.questionnaires
  for all to authenticated
  using ((select auth.uid()) = owner_id and (select public.is_admin()))
  with check ((select auth.uid()) = owner_id and (select public.is_admin()));

/* ------------------------------------------------------- client functions */

-- Reads one questionnaire back for the client holding its link.
create or replace function public.questionnaire_open(p_id uuid, p_secret text)
returns jsonb
language plpgsql
stable
security definer
set search_path = public, pg_temp
as $$
declare
  row public.questionnaires;
begin
  if p_secret is null or char_length(p_secret) < 16 then
    return null;
  end if;
  select * into row from public.questionnaires q where q.id = p_id;
  if not found or row.secret <> p_secret then
    return null;
  end if;
  return jsonb_build_object(
    'data', row.data,
    'status', row.status,
    'client_updated_at', row.client_updated_at,
    'submitted_at', row.submitted_at,
    'updated_at', row.updated_at
  );
end;
$$;

-- Saves the client's answers. The client owns only the `answers` key: the rest
-- of `data` (their name, phone and the admin's greeting) belongs to the admin,
-- so it is merged, never replaced. p_submit = true also marks the
-- questionnaire sent; the client may keep editing afterwards, and submitted_at
-- keeps the time of the first submission.
create or replace function public.questionnaire_save(p_id uuid, p_secret text, p_data jsonb, p_submit boolean default false)
returns jsonb
language plpgsql
volatile
security definer
set search_path = public, pg_temp
as $$
declare
  row public.questionnaires;
  answers jsonb;
  next_status text;
begin
  if p_secret is null or char_length(p_secret) < 16 then
    raise exception 'invalid questionnaire link';
  end if;
  if p_data is null or jsonb_typeof(p_data) <> 'object' then
    raise exception 'answers must be an object';
  end if;
  answers := coalesce(p_data -> 'answers', p_data);
  if jsonb_typeof(answers) <> 'object' then
    raise exception 'answers must be an object';
  end if;
  -- Keeps one client from filling the admin's database.
  if pg_column_size(answers) > 400000 then
    raise exception 'answers are too large';
  end if;

  select * into row from public.questionnaires q where q.id = p_id;
  if not found or row.secret <> p_secret then
    raise exception 'invalid questionnaire link';
  end if;

  next_status := case
    when p_submit then 'submitted'
    when row.status in ('submitted', 'used') then row.status
    else 'in-progress'
  end;

  update public.questionnaires q
     set data = coalesce(q.data, '{}'::jsonb) || jsonb_build_object('answers', answers),
         status = next_status,
         client_updated_at = now(),
         submitted_at = case when p_submit then coalesce(q.submitted_at, now()) else q.submitted_at end,
         updated_at = now()
   where q.id = p_id
  returning * into row;

  return jsonb_build_object('status', row.status, 'client_updated_at', row.client_updated_at, 'submitted_at', row.submitted_at);
end;
$$;

-- The mirror image, for the administrator. Runs as the caller, so the Row
-- Level Security policy above is what decides whether it may write at all.
-- Answers are left alone unless p_answers is given (loading an answers code),
-- so editing a client's details can never wipe what the client has typed.
create or replace function public.questionnaire_admin_save(
  p_id uuid,
  p_secret text,
  p_meta jsonb,
  p_status text default null,
  p_answers jsonb default null,
  p_submitted_at timestamptz default null,
  p_client_updated_at timestamptz default null
)
returns void
language plpgsql
volatile
security invoker
set search_path = public, pg_temp
as $$
declare
  blank constant jsonb := '{"fields": {}, "groups": {}}'::jsonb;
begin
  insert into public.questionnaires (id, secret, status, data, submitted_at, client_updated_at)
  values (
    p_id,
    p_secret,
    coalesce(p_status, 'sent'),
    coalesce(p_meta, '{}'::jsonb) - 'answers' || jsonb_build_object('answers', coalesce(p_answers, blank)),
    p_submitted_at,
    p_client_updated_at
  )
  on conflict (id) do update
     set data = (coalesce(public.questionnaires.data, '{}'::jsonb) - 'answers')
                || (coalesce(p_meta, '{}'::jsonb) - 'answers')
                || jsonb_build_object('answers', coalesce(p_answers, public.questionnaires.data -> 'answers', blank)),
         status = coalesce(p_status, public.questionnaires.status),
         submitted_at = coalesce(p_submitted_at, public.questionnaires.submitted_at),
         client_updated_at = coalesce(p_client_updated_at, public.questionnaires.client_updated_at),
         updated_at = now();
end;
$$;

-- The functions are the only door for clients; the tables stay closed.
revoke all on function public.questionnaire_open(uuid, text) from public;
revoke all on function public.questionnaire_save(uuid, text, jsonb, boolean) from public;
revoke all on function public.questionnaire_admin_save(uuid, text, jsonb, text, jsonb, timestamptz, timestamptz) from public;
-- Supabase's default privileges grant EXECUTE on every new function in this
-- schema to anon and authenticated by name, and revoking from PUBLIC does not
-- take those away. The admin function must be revoked from anon explicitly, or
-- a client holding only the public key can still call it.
revoke all on function public.questionnaire_admin_save(uuid, text, jsonb, text, jsonb, timestamptz, timestamptz) from anon;
grant execute on function public.questionnaire_open(uuid, text) to anon, authenticated;
grant execute on function public.questionnaire_save(uuid, text, jsonb, boolean) to anon, authenticated;
-- Admin only; row level security still has the final say inside it.
grant execute on function public.questionnaire_admin_save(uuid, text, jsonb, text, jsonb, timestamptz, timestamptz) to authenticated;

/* ----------------------------------------------------------- live updates */

-- Lets the admin's questionnaire inbox update as the client types (Supabase
-- Realtime still applies the RLS policy above, so only the admin receives it).
do $$
begin
  if exists (select 1 from pg_publication where pubname = 'supabase_realtime')
     and not exists (
       select 1 from pg_publication_tables
        where pubname = 'supabase_realtime' and schemaname = 'public' and tablename = 'questionnaires'
     )
  then
    alter publication supabase_realtime add table public.questionnaires;
  end if;
end
$$;

-- Realtime sends the whole row on an update, which the admin inbox needs.
alter table public.questionnaires replica identity full;
