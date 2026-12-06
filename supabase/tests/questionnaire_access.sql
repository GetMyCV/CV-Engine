-- What the questionnaire's access rules must do, as a runnable check.
--
-- The client link depends on these: a client may open and save exactly one
-- questionnaire and nothing else, and their save must never wipe the details
-- the administrator entered. Supabase's SQL editor always runs as a superuser,
-- so this is written for a throwaway local Postgres where roles can be
-- switched:
--
--   initdb -D /tmp/pg && pg_ctl -D /tmp/pg -o "-p 5555" start
--   psql -p 5555 -f supabase/tests/shim.sql     -- stands in for Supabase auth
--   psql -p 5555 -f supabase/setup.sql
--   psql -p 5555 -f supabase/tests/questionnaire_access.sql
--
-- Each step prints what it expects; anything else is a failure.

\pset pager off
\set ON_ERROR_STOP off

insert into auth.users values ('00000000-0000-4000-8000-000000000001', 'inbox.ashen@gmail.com') on conflict do nothing;
delete from auth._session;
insert into auth._session values ('00000000-0000-4000-8000-000000000001', 'inbox.ashen@gmail.com');
delete from public.questionnaires;

\echo '>> the admin creates a questionnaire   EXPECT: no error'
set role authenticated;
select public.questionnaire_admin_save(
  '11111111-1111-4111-8111-111111111111', '0123456789abcdef0123456789abcdef',
  '{"clientName":"Ayesha Fernando","clientPhone":"+94771234567","message":"Please fill this in"}'::jsonb, 'sent');

reset role;
set role anon;

\echo '>> a client reading the table directly   EXPECT: permission denied'
select count(*) from public.questionnaires;

\echo '>> opening with a wrong secret   EXPECT: NULL'
select coalesce(public.questionnaire_open('11111111-1111-4111-8111-111111111111', 'wrongwrongwrongwrong')::text, 'NULL');

\echo '>> opening with a too-short secret   EXPECT: NULL'
select coalesce(public.questionnaire_open('11111111-1111-4111-8111-111111111111', 'short')::text, 'NULL');

\echo '>> opening an id that does not exist   EXPECT: NULL'
select coalesce(public.questionnaire_open('22222222-2222-4222-8222-222222222222', '0123456789abcdef0123456789abcdef')::text, 'NULL');

\echo '>> opening with the right secret   EXPECT: "sent"'
select public.questionnaire_open('11111111-1111-4111-8111-111111111111', '0123456789abcdef0123456789abcdef') ->> 'status';

\echo '>> saving with a wrong secret   EXPECT: invalid questionnaire link'
select public.questionnaire_save('11111111-1111-4111-8111-111111111111', 'nope-nope-nope-nope', '{"answers":{}}'::jsonb, false);

\echo '>> saving answers   EXPECT: in-progress'
select public.questionnaire_save('11111111-1111-4111-8111-111111111111', '0123456789abcdef0123456789abcdef',
  '{"answers":{"fields":{"contact.fullName":"Ayesha Fernando","target.titles":"Data Analyst"},"groups":{}}}'::jsonb, false) ->> 'status';

\echo '>> answers that are not an object   EXPECT: answers must be an object'
select public.questionnaire_save('11111111-1111-4111-8111-111111111111', '0123456789abcdef0123456789abcdef', '{"answers": "nope"}'::jsonb, false);

\echo '>> answers far too large   EXPECT: answers are too large'
select public.questionnaire_save('11111111-1111-4111-8111-111111111111', '0123456789abcdef0123456789abcdef',
  jsonb_build_object('answers', jsonb_build_object('fields', jsonb_build_object('x', repeat('x', 500000)))), false);

\echo '>> a client writing the table directly   EXPECT: permission denied (twice)'
update public.questionnaires set owner_id = '00000000-0000-4000-8000-000000000009';
delete from public.questionnaires;

\echo '>> anon may NOT execute the admin function   EXPECT: f'
reset role;
select has_function_privilege('anon', 'public.questionnaire_admin_save(uuid,text,jsonb,text,jsonb,timestamptz,timestamptz)', 'execute');
set role anon;

\echo '>> a client calling the admin function   EXPECT: permission denied'
select public.questionnaire_admin_save('11111111-1111-4111-8111-111111111111', '0123456789abcdef0123456789abcdef', '{}'::jsonb, 'sent');

reset role;
set role authenticated;

\echo '>> the admin details survived the save   EXPECT: Ayesha Fernando | +94771234567 | Please fill this in | Data Analyst'
select data ->> 'clientName', data ->> 'clientPhone', data ->> 'message', data #>> '{answers,fields,target.titles}' from public.questionnaires;

\echo '>> the admin edits the phone while the client keeps typing   EXPECT: no error'
select public.questionnaire_admin_save('11111111-1111-4111-8111-111111111111', '0123456789abcdef0123456789abcdef',
  '{"clientName":"Ayesha Fernando","clientPhone":"+94 71 000 0000","message":"Please fill this in"}'::jsonb, null);

reset role;
set role anon;
\echo '>> the client sends the finished answers   EXPECT: submitted'
select public.questionnaire_save('11111111-1111-4111-8111-111111111111', '0123456789abcdef0123456789abcdef',
  '{"answers":{"fields":{"contact.fullName":"Ayesha Fernando","target.titles":"Data Analyst","contact.city":"Colombo"},"groups":{}}}'::jsonb, true) ->> 'status';

\echo '>> a later edit keeps it submitted   EXPECT: submitted'
select public.questionnaire_save('11111111-1111-4111-8111-111111111111', '0123456789abcdef0123456789abcdef',
  '{"answers":{"fields":{"contact.fullName":"Ayesha F."},"groups":{}}}'::jsonb, false) ->> 'status';

reset role;
set role authenticated;
\echo '>> both sides kept their own part   EXPECT: +94 71 000 0000 | submitted | t'
select data ->> 'clientPhone', status, submitted_at is not null from public.questionnaires;

\echo '>> the admin marks the CV started: answers stay   EXPECT: used, with the fields still listed'
select public.questionnaire_admin_save('11111111-1111-4111-8111-111111111111', '0123456789abcdef0123456789abcdef', '{"clientName":"Ayesha Fernando"}'::jsonb, 'used');
select status, jsonb_object_keys(data -> 'answers' -> 'fields') from public.questionnaires;

reset role;
insert into auth.users values ('00000000-0000-4000-8000-000000000099', 'someone.else@gmail.com') on conflict do nothing;
update auth._session set uid = '00000000-0000-4000-8000-000000000099', email = 'someone.else@gmail.com';
set role authenticated;

\echo '>> someone else signed in sees nothing   EXPECT: 0'
select count(*) from public.questionnaires;

\echo '>> someone else writing   EXPECT: row-level security policy violation'
select public.questionnaire_admin_save('33333333-3333-4333-8333-333333333333', '0123456789abcdef0123456789abcdef', '{}'::jsonb, 'sent');

reset role;
