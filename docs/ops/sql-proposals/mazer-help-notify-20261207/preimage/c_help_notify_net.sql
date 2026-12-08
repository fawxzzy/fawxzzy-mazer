select jsonb_pretty(jsonb_build_object(
 'now', now(),
 'net_schema_owner', (select pg_get_userbyid(nspowner) from pg_namespace where nspname = 'net'),
 'net_schema_acl', (select nspacl::text from pg_namespace where nspname = 'net'),
 'net_schema_usage', (select jsonb_object_agg(r, has_schema_privilege(r, 'net', 'USAGE')) from unnest(array['anon', 'authenticated', 'service_role', 'postgres']) r),
 'net_http_post_exec', (select jsonb_object_agg(r, has_function_privilege(r, 'net.http_post(text,jsonb,jsonb,jsonb,integer)', 'EXECUTE')) from unnest(array['anon', 'authenticated', 'service_role', 'postgres']) r),
 'net_queue_select', (select jsonb_object_agg(r, has_table_privilege(r, 'net.http_request_queue', 'SELECT')) from unnest(array['anon', 'authenticated', 'service_role', 'postgres']) r),
 'net_queue_columns', (select jsonb_agg(a.attname || ' ' || format_type(a.atttypid, a.atttypmod) order by a.attnum) from pg_attribute a where a.attrelid = to_regclass('net.http_request_queue') and a.attnum > 0 and not a.attisdropped),
 'net_response_columns', (select jsonb_agg(a.attname || ' ' || format_type(a.atttypid, a.atttypmod) order by a.attnum) from pg_attribute a where a.attrelid = to_regclass('net._http_response') and a.attnum > 0 and not a.attisdropped),
 'net_queue_rows', (select count(*) from net.http_request_queue),
 'net_response_rows', (select count(*) from net._http_response),
 'vault_decrypted_select', (select jsonb_object_agg(r, has_table_privilege(r, 'vault.decrypted_secrets', 'SELECT')) from unnest(array['anon', 'authenticated', 'service_role', 'postgres']) r),
 'vault_schema_usage', (select jsonb_object_agg(r, has_schema_privilege(r, 'vault', 'USAGE')) from unnest(array['anon', 'authenticated', 'service_role', 'postgres']) r),
 'cron_schema_usage', (select jsonb_object_agg(r, has_schema_privilege(r, 'cron', 'USAGE')) from unnest(array['anon', 'authenticated', 'service_role', 'postgres']) r),
 'cron_job_run_details_rows', (select count(*) from cron.job_run_details),
 'authenticator_rolconfig', (select rolconfig::text from pg_roles where rolname = 'authenticator'),
 'pgrst_settings', (select jsonb_object_agg(name, setting) from pg_settings where name like 'pgrst.%'),
 'auth_users_email_shape_fail_reasons', (select jsonb_build_object(
    'too_long', count(*) filter (where char_length(email) > 254),
    'too_short', count(*) filter (where char_length(email) < 3),
    'has_space_or_cntrl', count(*) filter (where email ~ '[[:space:][:cntrl:]]'),
    'at_count_not_1', count(*) filter (where char_length(email) - char_length(replace(email, '@', '')) <> 1),
    'no_dot_after_at', count(*) filter (where split_part(email, '@', 2) !~ '\.'),
    'uppercase_present', count(*) filter (where email <> lower(email)))
   from auth.users where not (char_length(email) between 3 and 254 and email ~ '^[^[:space:][:cntrl:]@]+@[^[:space:][:cntrl:]@]+\.[^[:space:][:cntrl:]@]+$'))
)) as preimage;
