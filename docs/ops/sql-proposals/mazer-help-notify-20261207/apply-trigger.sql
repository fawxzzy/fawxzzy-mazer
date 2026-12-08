-- Help notify, step 2 of 2: the AFTER INSERT trigger and the pg_cron retry sweep.
-- PROPOSED, NOT APPLIED. Draft of 2026-12-07. See README.md (Apply runbook).
--
-- Run this LAST, only after:
--   1. apply.sql is applied,
--   2. the Vault secret 'mazer_help_notify_secret' and the Edge Function secret MAZER_HELP_NOTIFY_SECRET
--      hold the same locally generated value (never printed, never committed),
--   3. the Edge Function mazer-help-notify is deployed and a signed test call succeeded.
-- Until this file runs, no Help message causes any outbound call; rows just wait as 'pending'.
--
-- Idempotent: it drops and re-creates the trigger and unschedules any job of the same name before
-- scheduling it again, so running it twice leaves exactly one trigger and one job.
-- The cron command holds no secret (the sweep function reads Vault itself), so cron.job and
-- cron.job_run_details never contain it.
--
-- Locks: CREATE / DROP TRIGGER take SHARE ROW EXCLUSIVE on mazer.mazer_help_requests for milliseconds.

begin;

set local lock_timeout = '3s';
set local statement_timeout = '15s';

do $preflight$
begin
  if to_regprocedure('mazer.mazer_help_notify_on_insert_v1()') is null
     or to_regprocedure('mazer.mazer_help_notify_sweep_v1()') is null
     or to_regprocedure('mazer.mazer_help_notify_post_v1(uuid)') is null
     or to_regprocedure('mazer.mazer_claim_help_notification_v1(uuid)') is null
     or to_regprocedure('mazer.mazer_finish_help_notification_v1(uuid, boolean, text)') is null then
    raise exception 'MAZER_HELP_NOTIFY_TRIGGER_NEEDS_APPLY_SQL';
  end if;
  if to_regprocedure('cron.schedule(text, text, text)') is null
     or to_regprocedure('cron.unschedule(bigint)') is null
     or to_regclass('cron.job') is null then
    raise exception 'MAZER_HELP_NOTIFY_TRIGGER_MISSING_PG_CRON';
  end if;
  -- The secret must exist and decrypt to something non-empty. Only its presence is tested here; the
  -- value is never selected out of the database.
  if not exists (
    select 1 from vault.decrypted_secrets s
    where s.name = 'mazer_help_notify_secret' and coalesce(s.decrypted_secret, '') <> ''
  ) then
    raise exception 'MAZER_HELP_NOTIFY_TRIGGER_MISSING_SECRET';
  end if;
end;
$preflight$;

drop trigger if exists mazer_help_requests_notify_after_insert on mazer.mazer_help_requests;

create trigger mazer_help_requests_notify_after_insert
  after insert on mazer.mazer_help_requests
  for each row execute function mazer.mazer_help_notify_on_insert_v1();

select cron.unschedule(j.jobid) from cron.job j where j.jobname = 'mazer-help-notify-sweep';

select cron.schedule('mazer-help-notify-sweep', '*/5 * * * *', 'select mazer.mazer_help_notify_sweep_v1()');

do $postimage$
begin
  if (select count(*) from pg_catalog.pg_trigger t
      where t.tgrelid = 'mazer.mazer_help_requests'::regclass and not t.tgisinternal) <> 1
    or not exists (select 1 from pg_catalog.pg_trigger t
      where t.tgrelid = 'mazer.mazer_help_requests'::regclass
        and t.tgname = 'mazer_help_requests_notify_after_insert'
        and t.tgfoid = 'mazer.mazer_help_notify_on_insert_v1()'::regprocedure
        and t.tgenabled = 'O')
  then
    raise exception 'MAZER_HELP_NOTIFY_TRIGGER_POSTIMAGE_TRIGGER';
  end if;
  if (select count(*) from cron.job j where j.jobname = 'mazer-help-notify-sweep') <> 1
    or not exists (select 1 from cron.job j
      where j.jobname = 'mazer-help-notify-sweep'
        and j.schedule = '*/5 * * * *'
        and j.command = 'select mazer.mazer_help_notify_sweep_v1()'
        and j.active)
  then
    raise exception 'MAZER_HELP_NOTIFY_TRIGGER_POSTIMAGE_CRON';
  end if;
end;
$postimage$;

commit;
