-- CV Engine: complete database setup.
-- Paste this whole file into Supabase -> SQL Editor -> New query -> Run.
-- Safe to run more than once.
-- (Same as supabase/migrations/0001 … 0006.)

-- CV Engine schema: one row per project, one row per document.
-- Row Level Security limits every row to the signed-in owner.

create table if not exists public.projects (
  id uuid primary key default gen_random_uuid(),
  owner_id uuid not null references auth.users (id) on delete cascade default auth.uid(),
  name text not null default 'Untitled project',
  target_role text not null default '',
  company text not null default '',
  region text not null default 'international',
  job_description text not null default '',
  notes text not null default '',
  status text not null default 'draft'
    check (status in ('draft', 'applied', 'interview', 'offer', 'rejected', 'archived')),
  color text not null default '#2563eb',
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create table if not exists public.documents (
  id uuid primary key default gen_random_uuid(),
  project_id uuid not null references public.projects (id) on delete cascade,
  owner_id uuid not null references auth.users (id) on delete cascade default auth.uid(),
  kind text not null check (kind in ('cv', 'cover', 'motivation', 'sop', 'linkedin')),
  title text not null default 'Untitled',
  data jsonb not null default '{}'::jsonb,
  versions jsonb not null default '[]'::jsonb,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create index if not exists projects_owner_idx on public.projects (owner_id, updated_at desc);
create index if not exists documents_project_idx on public.documents (project_id, updated_at desc);
create index if not exists documents_owner_idx on public.documents (owner_id);

alter table public.projects enable row level security;
alter table public.documents enable row level security;

drop policy if exists "projects: owner full access" on public.projects;
create policy "projects: owner full access" on public.projects
  for all to authenticated
  using ((select auth.uid()) = owner_id)
  with check ((select auth.uid()) = owner_id);

drop policy if exists "documents: owner full access" on public.documents;
create policy "documents: owner full access" on public.documents
  for all to authenticated
  using ((select auth.uid()) = owner_id)
  with check (
    (select auth.uid()) = owner_id
    and exists (select 1 from public.projects p where p.id = project_id and p.owner_id = (select auth.uid()))
  );


-- Admin-only access + client template requests.
--
-- 1. Only emails listed in public.admins can read or write projects, documents
--    and requests — even if someone manages to create an auth account.
--    (Also turn OFF "Allow new users to sign up" in Supabase → Authentication
--    after creating the admin account.)
-- 2. Clients never sign in. The /choose page inserts their template choice
--    into template_selections with the public anon key; only admins can read it.

create table if not exists public.admins (
  email text primary key
);
insert into public.admins (email) values ('inbox.ashen@gmail.com') on conflict do nothing;
alter table public.admins enable row level security;
-- No policies: the table is only readable through the security-definer function below.

create or replace function public.is_admin() returns boolean
language sql stable security definer set search_path = public as $$
  select exists (select 1 from public.admins where email = lower(coalesce(auth.jwt() ->> 'email', '')));
$$;

-- Projects and documents: owner AND admin.
drop policy if exists "projects: owner full access" on public.projects;
drop policy if exists "projects: admin owner full access" on public.projects;
create policy "projects: admin owner full access" on public.projects
  for all to authenticated
  using ((select auth.uid()) = owner_id and (select public.is_admin()))
  with check ((select auth.uid()) = owner_id and (select public.is_admin()));

drop policy if exists "documents: owner full access" on public.documents;
drop policy if exists "documents: admin owner full access" on public.documents;
create policy "documents: admin owner full access" on public.documents
  for all to authenticated
  using ((select auth.uid()) = owner_id and (select public.is_admin()))
  with check (
    (select auth.uid()) = owner_id
    and (select public.is_admin())
    and exists (select 1 from public.projects p where p.id = project_id and p.owner_id = (select auth.uid()))
  );

-- Requests the admin sends to clients.
create table if not exists public.template_requests (
  id uuid primary key,
  owner_id uuid not null references auth.users (id) on delete cascade default auth.uid(),
  data jsonb not null,
  updated_at timestamptz not null default now()
);
create index if not exists template_requests_owner_idx on public.template_requests (owner_id, updated_at desc);
alter table public.template_requests enable row level security;
drop policy if exists "template_requests: admin" on public.template_requests;
create policy "template_requests: admin" on public.template_requests
  for all to authenticated
  using ((select auth.uid()) = owner_id and (select public.is_admin()))
  with check ((select auth.uid()) = owner_id and (select public.is_admin()));

-- Choices submitted by clients from the /choose page.
create table if not exists public.template_selections (
  id uuid primary key default gen_random_uuid(),
  request_id text not null check (char_length(request_id) between 1 and 64),
  design_id text not null check (char_length(design_id) between 1 and 64),
  client_name text not null default '' check (char_length(client_name) <= 120),
  client_email text not null default '' check (char_length(client_email) <= 200),
  client_phone text not null default '' check (char_length(client_phone) <= 60),
  notes text not null default '' check (char_length(notes) <= 2000),
  created_at timestamptz not null default now()
);
create index if not exists template_selections_created_idx on public.template_selections (created_at desc);
alter table public.template_selections enable row level security;

drop policy if exists "template_selections: anyone can submit" on public.template_selections;
create policy "template_selections: anyone can submit" on public.template_selections
  for insert to anon, authenticated
  with check (true);

drop policy if exists "template_selections: admin reads" on public.template_selections;
create policy "template_selections: admin reads" on public.template_selections
  for select to authenticated
  using ((select public.is_admin()));

drop policy if exists "template_selections: admin deletes" on public.template_selections;
create policy "template_selections: admin deletes" on public.template_selections
  for delete to authenticated
  using ((select public.is_admin()));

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

-- Short links: getmycv.github.io/CV-Engine/<code>
--
-- A questionnaire link carries its whole payload in the URL, which runs to
-- roughly 800 characters — unusable in a WhatsApp message. A short link stores
-- that long path against a short code, so the client gets a tidy address.
--
-- The code IS the credential: whoever has it is sent to the questionnaire and
-- its secret. Codes are therefore 12 characters from a 58-character alphabet
-- (about 70 bits), generated with the browser's CSPRNG — far beyond guessing.
-- They are deliberately longer than a bit.ly code, which protects nothing.
--
-- Only the administrator can create or list them. Anyone may follow one, which
-- is the whole point, so resolving goes through a security-definer function
-- rather than read access to the table.

create table if not exists public.short_links (
  code text primary key check (code ~ '^[A-Za-z0-9]{6,32}$'),
  owner_id uuid not null references auth.users (id) on delete cascade default auth.uid(),
  -- A path inside this app, so a short link can never send someone to another
  -- site. It must start with "/" followed by something that is not "/" or
  -- "\\": a browser reads "//evil.com" (and in places "/\\evil.com") as a
  -- protocol-relative URL and would leave the site, which "starts with /"
  -- alone does not catch.
  target text not null check (target ~ '^/[^/\\]' and char_length(target) between 2 and 4000),
  kind text not null default 'link' check (kind in ('questionnaire', 'templates', 'link')),
  label text not null default '' check (char_length(label) <= 200),
  hits integer not null default 0,
  created_at timestamptz not null default now(),
  last_hit_at timestamptz
);

create index if not exists short_links_owner_idx on public.short_links (owner_id, created_at desc);

alter table public.short_links enable row level security;

drop policy if exists "short_links: admin" on public.short_links;
create policy "short_links: admin" on public.short_links
  for all to authenticated
  using ((select auth.uid()) = owner_id and (select public.is_admin()))
  with check ((select auth.uid()) = owner_id and (select public.is_admin()));

-- Follows a short link. Returns the path to go to, or null for anything that
-- is not a live code — a wrong code and a missing one look exactly the same.
create or replace function public.short_link_resolve(p_code text)
returns text
language plpgsql
volatile
security definer
set search_path = public, pg_temp
as $$
declare
  found text;
begin
  if p_code is null or p_code !~ '^[A-Za-z0-9]{6,32}$' then
    return null;
  end if;
  update public.short_links s
     set hits = s.hits + 1, last_hit_at = now()
   where s.code = p_code
  returning s.target into found;
  return found;
end;
$$;

revoke all on function public.short_link_resolve(text) from public;
grant execute on function public.short_link_resolve(text) to anon, authenticated;

-- Supabase's default privileges hand EXECUTE to anon by name for every new
-- function in this schema, so anything meant for the admin alone has to be
-- revoked from anon explicitly (see 0003 for the same point).

-- Closes unauthenticated INSERT on template_selections.
--
-- 0002 let anyone holding the public key insert any row ("with check (true)").
-- The key is in the website's JavaScript, so that is everyone: rows could be
-- added without limit, filling a free project's storage and flooding the
-- admin's inbox with choices no client ever made.
--
-- Clients now go through a security-definer function instead — the same shape
-- the questionnaire already uses. It only accepts a selection for a request
-- that actually exists, and refuses once a request has collected more than a
-- handful, so a known request id cannot be used to flood either.

create or replace function public.template_selection_submit(
  p_request_id text,
  p_design_id text,
  p_name text default '',
  p_email text default '',
  p_phone text default '',
  p_notes text default ''
)
returns void
language plpgsql
volatile
security definer
set search_path = public, pg_temp
as $$
declare
  already integer;
begin
  if p_request_id is null or char_length(p_request_id) not between 1 and 64
     or p_design_id is null or char_length(p_design_id) not between 1 and 64 then
    raise exception 'invalid selection';
  end if;

  -- The request must be one the administrator really sent. A client cannot
  -- read this table, so this check is only possible inside a definer function.
  if not exists (select 1 from public.template_requests r where r.id::text = p_request_id) then
    raise exception 'invalid selection';
  end if;

  -- A client may change their mind a few times; they may not flood.
  select count(*) into already from public.template_selections s where s.request_id = p_request_id;
  if already >= 10 then
    raise exception 'too many selections for this request';
  end if;

  insert into public.template_selections (request_id, design_id, client_name, client_email, client_phone, notes)
  values (p_request_id, p_design_id, left(coalesce(p_name, ''), 120), left(coalesce(p_email, ''), 200), left(coalesce(p_phone, ''), 60), left(coalesce(p_notes, ''), 2000));
end;
$$;

revoke all on function public.template_selection_submit(text, text, text, text, text, text) from public;
grant execute on function public.template_selection_submit(text, text, text, text, text, text) to anon, authenticated;

-- With the function in place, direct inserts are no longer needed by anyone.
drop policy if exists "template_selections: anyone can submit" on public.template_selections;
