-- Test harness only (build --extra-super, runs as scratch_super): lets check.sql `set role authenticated` / `anon`
-- to prove a client role cannot touch the tables directly. On Supabase the postgres role is a member of anon,
-- authenticated and service_role (platform default); the live preimage did not capture memberships, so this is an
-- assumption of the harness, not a fact apply.sql relies on: apply.sql never uses these memberships.
grant anon, authenticated, service_role to postgres;
