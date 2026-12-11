-- PG17 scratch stub for the coin + seen sync proposal. Runs as the runner role (postgres) via scratch-pg.mjs
-- build --extra, so every object is owned by postgres like production. Shape from the live read-only preimage of
-- 2026-12-11 (../../preimage/pack): schema mazer owned by the runner with usage for anon, authenticated and
-- service_role; auth.users owned by supabase_auth_admin (harness template); existing mazer user tables reference
-- auth.users on delete cascade with RLS enabled and forced.
create schema if not exists mazer;
grant usage on schema mazer to anon, authenticated, service_role;

-- Reduced stand-in for mazer.mazer_progression_states: the columns and checks apply.sql depends on
-- (user_id primary key, player_level >= 1, the completion-ordinal check) plus the live `mode` column.
create table mazer.mazer_progression_states (
  user_id uuid primary key references auth.users (id) on delete cascade,
  player_level bigint not null default 1 check (player_level >= 1),
  player_completed_cycles bigint not null default 0 check (player_completed_cycles >= 0),
  mode text not null default 'endless' check (mode ~ '^[a-z][a-z0-9_]{0,31}$'),
  revision bigint not null default 0 check (revision >= 0),
  constraint mazer_progression_states_completion_ordinal_check check ((player_level - 1) = player_completed_cycles)
);
alter table mazer.mazer_progression_states enable row level security;
alter table mazer.mazer_progression_states force row level security;
