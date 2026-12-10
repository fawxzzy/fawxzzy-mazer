-- Read-only preimage for apply.sql (Mazer Mail cases v1). ONE statement; passes the read-only wrapper screen
-- (no write words, even inside strings). The coordinator runs it FRESH at apply time (never reuse an old result):
--   powershell -NoProfile -File <skills>\atlas-supabase\sb-query.ps1 -SqlFile <this file> -OutFile <scratch>\c_mail_v1.json
-- then the generic pack (scripts/db-scratch/run-preimage-pack.ps1 -Schemas mazer,account_private) and 91/92 right before.
-- Every "expect" below is what apply.sql assumes; any difference = stop and re-review, do not apply.
--   mail_tables_any_schema / mail_functions_any_schema  expect null (new objects only; matches ONLY names starting mazer_mail_, in any schema, so e-mail columns/indexes/auth.email() no longer false-alarm)
--   help_table_exists, help_fn_exists                   expect true (the live Help intake v1 stays as it is)
--   After the Help v2 apply (mazer-help-notify-20261207, live 2026-12-08) read these as the state Mail must leave alone:
--   help_v2_fn_exists                                   expect true (mazer_submit_help_request_v2, the live Help path)
--   help_requests_triggers                              expect one row, the after-row notify trigger on mazer_help_requests (name and definition recorded, not changed by Mail)
--   help_notify_functions                               expect the claim, finish, post, on-row and sweep functions (names recorded)
--   help_requests_columns                               expect the v2 columns (ref, notify state); Mail never reads or writes them
--   mail_cases_hide_and_seq_columns_any_schema          expect null (the hide and team_seq columns live on the NEW mazer_mail_cases table; no live table is changed)
--   Mail adds no trigger and touches nothing above; the check after apply is that all four help_* values read back identical.
--   server_version_num >= 130000, server_encoding UTF8  (normalize() and the unicode regex classes need them)
--   runner_*                                            expect non-superuser postgres, not a member of supabase_auth_admin
--   references_on_auth_users                            expect true for the runner (the foreign key to auth.users)
--   mazer_schema_acl / default_acls_mazer               read for default grants that would reach the new objects
--   gen_random_uuid_ok                                  expect true (built in since PG13; no extension needed)
--   delete_account_v2.*                                 read: account deletion must remove the auth.users row (cascade does the rest)
select jsonb_pretty(jsonb_build_object(
 'now', now(),
 'session_user', session_user, 'current_user', current_user,
 'server_version', current_setting('server_version'),
 'server_version_num', current_setting('server_version_num'),
 'server_encoding', current_setting('server_encoding'),
 'standard_conforming_strings', current_setting('standard_conforming_strings'),
 'mail_tables_any_schema', (select jsonb_agg(n.nspname||'.'||c.relname order by n.nspname, c.relname) from pg_class c join pg_namespace n on n.oid=c.relnamespace where c.relname ~ '^mazer_mail_'),
 'mail_functions_any_schema', (select jsonb_agg(p.oid::regprocedure::text order by p.oid::regprocedure::text) from pg_proc p where p.proname ~ '^mazer_mail_'),
 'help_table_exists', to_regclass('mazer.mazer_help_requests') is not null,
 'help_fn_exists', to_regprocedure('mazer.mazer_submit_help_request_v1(text, text, text, integer, text)') is not null,
 'mazer_schema_owner', (select pg_get_userbyid(nspowner) from pg_namespace where nspname = 'mazer'),
 'mazer_schema_acl', (select nspacl::text from pg_namespace where nspname = 'mazer'),
 'default_acls_mazer', (select jsonb_agg(defaclrole::regrole::text||' '||defaclobjtype::text||' '||defaclacl::text) from pg_default_acl where defaclnamespace='mazer'::regnamespace),
 'mazer_relations', (select jsonb_agg(c.relname || ' owner=' || pg_get_userbyid(c.relowner) || ' rls=' || c.relrowsecurity::text || ' acl=' || coalesce(c.relacl::text, 'null') order by c.relname) from pg_class c where c.relnamespace = 'mazer'::regnamespace and c.relkind in ('r','v','p')),
 'mazer_functions_anon_can_execute', (select jsonb_agg(p.oid::regprocedure::text order by 1) from pg_proc p where p.pronamespace = 'mazer'::regnamespace and has_function_privilege('anon', p.oid, 'EXECUTE')),
 'roles_present', (select jsonb_object_agg(r, exists (select 1 from pg_roles where rolname = r)) from unnest(array['anon','authenticated','service_role','authenticator','supabase_auth_admin']) r),
 'runner_is_superuser', (select rolsuper from pg_roles where rolname = current_user),
 'runner_bypassrls', (select rolbypassrls from pg_roles where rolname = current_user),
 'runner_in_supabase_auth_admin', pg_has_role(current_user, 'supabase_auth_admin', 'member'),
 'service_role_bypassrls', (select rolbypassrls from pg_roles where rolname='service_role'),
 'references_on_auth_users', has_table_privilege(current_user, 'auth.users', 'REFERENCES'),
 'auth_users_owner', (select pg_get_userbyid(relowner) from pg_class where oid='auth.users'::regclass),
 'auth_uid_exists', to_regprocedure('auth.uid()') is not null,
 'existing_mazer_fk_to_auth_users', (select jsonb_agg(conrelid::regclass::text||' '||confdeltype::text order by 1) from pg_constraint where contype='f' and confrelid='auth.users'::regclass and connamespace='mazer'::regnamespace),
 'gen_random_uuid_ok', (select length(gen_random_uuid()::text) = 36),
 'normalize_ok', (select normalize(U&'e\0301', nfc) = U&'\00E9'),
 'delete_account_v2', jsonb_build_object(
    'inner_exists', to_regprocedure('account_private.delete_account_v2(uuid, jsonb, text)') is not null,
    'inner_md5', (select md5(prosrc) from pg_proc where oid = to_regprocedure('account_private.delete_account_v2(uuid, jsonb, text)')),
    'inner_mentions_mail', (select prosrc ilike '%mail%' from pg_proc where oid = to_regprocedure('account_private.delete_account_v2(uuid, jsonb, text)')),
    'inner_deletes_auth_users', (select prosrc ilike '%auth.users%' from pg_proc where oid = to_regprocedure('account_private.delete_account_v2(uuid, jsonb, text)'))),
 'logging_settings', (select jsonb_object_agg(name, setting) from pg_settings where name in ('log_statement', 'log_min_error_statement', 'log_min_duration_statement', 'log_parameter_max_length', 'log_parameter_max_length_on_error', 'log_min_messages')),
 'open_transactions', (select jsonb_agg(jsonb_build_object('pid', pid, 'state', state, 'xact_age_s', extract(epoch from now()-xact_start)::int, 'app', application_name)) from pg_stat_activity where xact_start is not null and pid <> pg_backend_pid() and state <> 'idle' and backend_type = 'client backend'),
 'ungranted_waits_on_auth_users', (select count(*) from pg_locks where relation = 'auth.users'::regclass and not granted),
 'auth_users_total', (select count(*) from auth.users),
 'help_v2_fn_exists', (select count(*) > 0 from pg_proc where pronamespace = 'mazer'::regnamespace and proname = 'mazer_submit_help_request_v2'),
 'help_requests_triggers', (select jsonb_agg(t.tgname || ' enabled=' || t.tgenabled::text || ' :: ' || pg_get_triggerdef(t.oid) order by t.tgname) from pg_trigger t where t.tgrelid = 'mazer.mazer_help_requests'::regclass and not t.tgisinternal),
 'help_notify_functions', (select jsonb_agg(p.oid::regprocedure::text || ' md5=' || md5(p.prosrc) order by p.proname) from pg_proc p where p.pronamespace = 'mazer'::regnamespace and p.proname like 'mazer%help%'),
 'help_requests_columns', (select jsonb_agg(a.attname || ' ' || format_type(a.atttypid, a.atttypmod) order by a.attnum) from pg_attribute a where a.attrelid = 'mazer.mazer_help_requests'::regclass and a.attnum > 0 and not a.attisdropped),
 'mail_cases_hide_and_seq_columns_any_schema', (select jsonb_agg(c.relname) from pg_attribute a join pg_class c on c.oid = a.attrelid where a.attname in ('player_hidden_at', 'team_seq', 'player_hidden_team_seq') and c.relname ~ '^mazer_mail_'),
 'help_rows_total', (select count(*) from mazer.mazer_help_requests)
)) as preimage;
