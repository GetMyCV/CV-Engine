-- Template selections must only be filed against a request that really exists,
-- and never without limit. Run as for the other checks:
--   psql -f supabase/tests/shim.sql -f supabase/setup.sql -f this file
\pset pager off
\set ON_ERROR_STOP off

insert into auth.users values ('00000000-0000-4000-8000-000000000001', 'inbox.ashen@gmail.com') on conflict do nothing;
delete from auth._session;
insert into auth._session values ('00000000-0000-4000-8000-000000000001', 'inbox.ashen@gmail.com');
delete from public.template_selections;
delete from public.template_requests;

\echo '>> the admin sends a request              EXPECT: INSERT 0 1'
set role authenticated;
insert into public.template_requests (id, owner_id, data) values ('11111111-1111-4111-8111-111111111111', '00000000-0000-4000-8000-000000000001', '{"clientName":"Ayesha"}');

reset role;
set role anon;

\echo '>> a client inserting straight into the table   EXPECT: permission denied'
insert into public.template_selections (request_id, design_id) values ('11111111-1111-4111-8111-111111111111', 'aurora-ocean');

\echo '>> a selection for a request that exists        EXPECT: no error'
select public.template_selection_submit('11111111-1111-4111-8111-111111111111', 'aurora-ocean', 'Ayesha', 'a@example.com', '+94 77', 'thanks');

\echo '>> a selection for a made-up request            EXPECT: invalid selection'
select public.template_selection_submit('99999999-9999-4999-8999-999999999999', 'aurora-ocean', 'Attacker');

\echo '>> an empty request id                          EXPECT: invalid selection'
select public.template_selection_submit('', 'aurora-ocean');

\echo '>> very long notes are cut to the column limit  EXPECT: no error'
select public.template_selection_submit('11111111-1111-4111-8111-111111111111', 'aurora-ocean', 'Ayesha', '', '', repeat('x', 5000));

\echo '>> flooding one real request                    EXPECT: the 11th is refused'
-- Separate statements, so each insert that succeeds really is committed.
select public.template_selection_submit('11111111-1111-4111-8111-111111111111', 'aurora-ocean', 'spam 3');
select public.template_selection_submit('11111111-1111-4111-8111-111111111111', 'aurora-ocean', 'spam 4');
select public.template_selection_submit('11111111-1111-4111-8111-111111111111', 'aurora-ocean', 'spam 5');
select public.template_selection_submit('11111111-1111-4111-8111-111111111111', 'aurora-ocean', 'spam 6');
select public.template_selection_submit('11111111-1111-4111-8111-111111111111', 'aurora-ocean', 'spam 7');
select public.template_selection_submit('11111111-1111-4111-8111-111111111111', 'aurora-ocean', 'spam 8');
select public.template_selection_submit('11111111-1111-4111-8111-111111111111', 'aurora-ocean', 'spam 9');
select public.template_selection_submit('11111111-1111-4111-8111-111111111111', 'aurora-ocean', 'spam 10');
select public.template_selection_submit('11111111-1111-4111-8111-111111111111', 'aurora-ocean', 'this one is the 11th');

\echo '>> a client reading the selections              EXPECT: permission denied'
select count(*) from public.template_selections;

reset role;
set role authenticated;
\echo '>> the admin sees only what got through         EXPECT: 10'
select count(*) from public.template_selections;

\echo '>> over-long notes were cut, not stored whole   EXPECT: 2000'
select max(length(notes)) from public.template_selections;
reset role;
