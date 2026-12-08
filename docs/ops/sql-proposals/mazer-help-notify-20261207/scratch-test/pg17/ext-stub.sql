-- PG17 scratch STAND-INS for the three extensions the proposal calls, plus the REAL pgcrypto (scripts/db-scratch/
-- scratch-pg.mjs build --extra-super, so they are owned by the scratch superuser like supabase_admin owns the real ones).
-- Privileges for the runner `postgres` copy the live read-only preimage (../../preimage/c_help_notify.json and
-- c_help_notify_net.json, 2026-12-08 02:39-02:40Z): net usage + http_post execute for every API role; vault usage
-- and decrypted_secrets select for postgres and service_role only; cron usage for postgres only.
-- NOT faithful: http_post RECORDS the call in net.stub_calls instead of queueing it for the pg_net worker (and can
-- be told to fail through net.stub_mode); vault stores the value in plain text (no pgsodium); pg_cron never runs a
-- job. vault.secrets is writable by postgres here so the test can store a throwaway TEST value; production uses
-- vault.create_secret (README, Apply runbook).
-- REAL pgcrypto (the PostgreSQL 17 contrib module, not a stand-in) in schema extensions, as live (pgcrypto 1.3,
-- owner supabase_admin; the runner postgres reaches extensions.hmac through the default PUBLIC execute grant).
create schema extensions;
create extension pgcrypto schema extensions;
grant usage on schema extensions to postgres, anon, authenticated, service_role;

create schema net;
create table net.stub_calls (n bigserial primary key, c_url text, c_body jsonb, c_params jsonb, c_headers jsonb, c_timeout integer);
create table net.stub_mode (fail boolean not null);
insert into net.stub_mode values (false);
create function net.http_post(url text, body jsonb default '{}'::jsonb, params jsonb default '{}'::jsonb,
  headers jsonb default '{"Content-Type": "application/json"}'::jsonb, timeout_milliseconds integer default 5000)
returns bigint language plpgsql security definer set search_path = '' as $$
declare v bigint;
begin
  if (select m.fail from net.stub_mode m) then raise exception 'NET_STUB_DOWN'; end if;
  insert into net.stub_calls (c_url, c_body, c_params, c_headers, c_timeout)
  values (url, body, params, headers, timeout_milliseconds) returning n into v;
  return v;
end $$;
grant usage on schema net to postgres, anon, authenticated, service_role;
grant execute on function net.http_post(text, jsonb, jsonb, jsonb, integer) to postgres, anon, authenticated, service_role;
grant select, delete on net.stub_calls to postgres;
grant select, update on net.stub_mode to postgres;

create schema vault;
create table vault.secrets (id uuid primary key default gen_random_uuid(), name text, secret text);
create unique index secrets_name_idx on vault.secrets (name) where name is not null;
create view vault.decrypted_secrets as select s.id, s.name, s.secret as decrypted_secret from vault.secrets s;
revoke all on vault.secrets, vault.decrypted_secrets from public;
grant usage on schema vault to postgres, service_role;
grant select, insert, update, delete on vault.secrets to postgres;
grant select on vault.decrypted_secrets to postgres, service_role;

create schema cron;
create table cron.job (jobid bigserial primary key, jobname text unique, schedule text, command text,
  username text default current_user, active boolean default true);
create function cron.schedule(job_name text, schedule text, command text) returns bigint
language plpgsql security definer set search_path = '' as $$
declare v bigint;
begin
  insert into cron.job (jobname, schedule, command, username) values (job_name, schedule, command, session_user)
  on conflict (jobname) do update set schedule = excluded.schedule, command = excluded.command returning jobid into v;
  return v;
end $$;
create function cron.unschedule(job_id bigint) returns boolean
language plpgsql security definer set search_path = '' as $$
begin
  delete from cron.job where jobid = job_id;
  if not found then raise exception 'could not find valid entry for job %', job_id; end if;
  return true;
end $$;
create function cron.unschedule(job_name text) returns boolean
language plpgsql security definer set search_path = '' as $$
begin
  delete from cron.job where jobname = job_name;
  if not found then raise exception 'could not find valid entry for job %', job_name; end if;
  return true;
end $$;
revoke all on function cron.schedule(text, text, text), cron.unschedule(bigint), cron.unschedule(text) from public;
grant usage on schema cron to postgres;
grant select on cron.job to postgres;
grant execute on function cron.schedule(text, text, text), cron.unschedule(bigint), cron.unschedule(text) to postgres;
