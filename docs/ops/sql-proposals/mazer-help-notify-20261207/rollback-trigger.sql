-- Help notify kill switch: stop every outbound call, keep everything else.
-- PROPOSED, NOT APPLIED. Draft of 2026-12-07. See README.md (Rollback).
--
-- Unschedules the sweep job and drops the insert trigger. Help messages keep saving through v1 and v2;
-- they stay 'pending' until apply-trigger.sql runs again. Idempotent: safe to run when neither exists.
-- Undo: run apply-trigger.sql.

begin;

set local lock_timeout = '3s';
set local statement_timeout = '15s';

select cron.unschedule(j.jobid) from cron.job j where j.jobname = 'mazer-help-notify-sweep';

drop trigger if exists mazer_help_requests_notify_after_insert on mazer.mazer_help_requests;

do $postimage$
begin
  if exists (select 1 from cron.job j where j.jobname = 'mazer-help-notify-sweep')
    or exists (select 1 from pg_catalog.pg_trigger t
      where t.tgrelid = 'mazer.mazer_help_requests'::regclass and not t.tgisinternal)
  then
    raise exception 'MAZER_HELP_NOTIFY_KILL_SWITCH_INCOMPLETE';
  end if;
end;
$postimage$;

commit;
