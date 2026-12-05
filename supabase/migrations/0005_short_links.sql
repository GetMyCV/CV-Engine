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
