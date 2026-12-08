-- PG17 scratch stub, run as the runner `postgres` (scratch-pg.mjs build --extra) BEFORE the merged v1 proposal
-- (../../../mazer-help-requests-20261126/apply.sql, the second --extra), so the v1 table and function are built
-- by the same file and owner as production; its v1 body md5 equals the live one (preimage/c_help_notify.json).
-- Schema mazer is owned by the runner with usage for the API roles, as live.
create schema if not exists mazer;
grant usage on schema mazer to anon, authenticated, service_role;
