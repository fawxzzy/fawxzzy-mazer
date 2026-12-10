-- PG17 scratch stub for the Mazer Mail cases v1 proposal. Runs as the runner role (postgres) via scratch-pg.mjs
-- build --extra, so every object is owned by postgres like production. Shape from the live read-only Help preimage
-- of 2026-11-27 (../../../mazer-help-requests-20261126/preimage): schema mazer owned by the runner, usage for anon,
-- authenticated and service_role, no default ACLs in schema mazer, auth.users owned by supabase_auth_admin (harness
-- template), existing mazer tables reference auth.users with on delete cascade. NOT a live capture of 2026-12-08:
-- the coordinator takes a fresh preimage at apply time (preimage/c_mail_v1.sql).
create schema if not exists mazer;
grant usage on schema mazer to anon, authenticated, service_role;

-- Reduced stand-in for mazer.mazer_profiles: only the two columns ops/read-open-cases.sql reads.
create table mazer.mazer_profiles (
  user_id uuid primary key references auth.users (id) on delete cascade,
  username text
);

-- Stand-ins for the live Help intake, which apply.sql requires to exist and must leave untouched.
create table mazer.mazer_help_requests (
  id uuid primary key default gen_random_uuid(),
  message text not null
);
create function mazer.mazer_submit_help_request_v1(p_contact_email text, p_message text, p_build_id text default null, p_player_level integer default null, p_game_mode text default null)
returns jsonb language sql security definer set search_path = '' as $$ select '{"status":"stub"}'::jsonb $$;
revoke all on function mazer.mazer_submit_help_request_v1(text, text, text, integer, text) from public;
grant execute on function mazer.mazer_submit_help_request_v1(text, text, text, integer, text) to anon, authenticated;
