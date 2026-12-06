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
