-- What the short-link rules must do, as a runnable check.
--
-- Run it the same way as questionnaire_access.sql:
--   psql -p 5555 -f supabase/tests/shim.sql
--   psql -p 5555 -f supabase/setup.sql
--   psql -p 5555 -f supabase/tests/short_links_access.sql

\pset pager off
\set ON_ERROR_STOP off

insert into auth.users values ('00000000-0000-4000-8000-000000000001', 'inbox.ashen@gmail.com') on conflict do nothing;
delete from auth._session;
insert into auth._session values ('00000000-0000-4000-8000-000000000001', 'inbox.ashen@gmail.com');
delete from public.short_links;

\echo '>> the admin creates a short link   EXPECT: INSERT 0 1'
set role authenticated;
insert into public.short_links (code, target, kind, label) values ('K7fmQ2xRn9Ts', '/questionnaire/?q=abc', 'questionnaire', 'Ayesha');

\echo '>> a link to another website        EXPECT: violates check constraint "short_links_target_check"'
insert into public.short_links (code, target) values ('EvilCode1234', 'https://evil.example.com');

\echo '>> a protocol-relative link too     EXPECT: violates check constraint "short_links_target_check"'
insert into public.short_links (code, target) values ('EvilCode5678', '//evil.example.com');

\echo '>> a code with odd characters       EXPECT: violates check constraint "short_links_code_check"'
insert into public.short_links (code, target) values ('../../etc/pw', '/questionnaire/');

reset role;
set role anon;

\echo '>> anyone may follow a live code    EXPECT: /questionnaire/?q=abc'
select public.short_link_resolve('K7fmQ2xRn9Ts');

\echo '>> an unknown code                  EXPECT: NULL'
select coalesce(public.short_link_resolve('notacode1234'), 'NULL');

\echo '>> a malformed code                 EXPECT: NULL'
select coalesce(public.short_link_resolve('../../etc'), 'NULL');

\echo '>> an empty code                    EXPECT: NULL'
select coalesce(public.short_link_resolve(''), 'NULL');

\echo '>> a client listing the links       EXPECT: permission denied'
select count(*) from public.short_links;

\echo '>> a client creating one            EXPECT: permission denied'
insert into public.short_links (code, target) values ('SneakyCode12', '/questionnaire/');

reset role;
set role authenticated;

\echo '>> following was counted            EXPECT: K7fmQ2xRn9Ts | 1 | t'
select code, hits, last_hit_at is not null from public.short_links;

\echo '>> only the one link was created    EXPECT: 1'
select count(*) from public.short_links;

reset role;
insert into auth.users values ('00000000-0000-4000-8000-000000000099', 'someone.else@gmail.com') on conflict do nothing;
update auth._session set uid = '00000000-0000-4000-8000-000000000099', email = 'someone.else@gmail.com';
set role authenticated;

\echo '>> someone else sees no links       EXPECT: 0'
select count(*) from public.short_links;

\echo '>> someone else cannot create one   EXPECT: row-level security policy violation'
insert into public.short_links (code, target) values ('OtherPerson1', '/questionnaire/');

reset role;
