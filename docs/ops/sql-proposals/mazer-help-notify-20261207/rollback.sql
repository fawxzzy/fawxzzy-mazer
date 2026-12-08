-- Help notify: full rollback of the notify machinery (apply.sql's worker and helper functions, and
-- apply-trigger.sql if it ran). PROPOSED, NOT APPLIED. Draft of 2026-12-07. See README.md (Rollback).
--
-- Removes everything that can send or claim: unschedules the sweep job, drops the insert trigger, and drops
-- the five notify functions (sweep, trigger body, post, finish, claim). After it no outbound call and no
-- claim is possible.
-- KEEPS mazer_submit_help_request_v2, the new columns and mazer_new_help_ref() on purpose: installed PWA
-- clients cache the bundle that calls v2 for days, and a dropped v2 would make their Help messages fail.
-- v2 keeps saving (rows simply stay 'pending'); v1 is never touched and keeps working throughout. Dropping
-- v2 (and, with 0 rows, the columns and the generator) is a SEPARATE later step, rollback-v2-cleanup.sql,
-- run only after the client cache horizon (README, Rollback). Data is never deleted.
-- apply.sql refuses to run again after this file (its guard sees v2 and the columns); a re-apply needs the
-- cleanup first (0 rows) or a new proposal.
--
-- Locks: DROP TRIGGER takes SHARE ROW EXCLUSIVE on mazer.mazer_help_requests for milliseconds; nothing
-- here touches the table's columns or rows. lock_timeout 3s.

begin;

set local lock_timeout = '3s';
set local statement_timeout = '15s';

do $preflight$
begin
  if to_regclass('mazer.mazer_help_requests') is null then
    raise exception 'MAZER_HELP_NOTIFY_ROLLBACK_MISSING_TABLE';
  end if;
  -- The claim function is the marker that the notify machinery is installed.
  if to_regprocedure('mazer.mazer_claim_help_notification_v1(uuid)') is null then
    raise exception 'MAZER_HELP_NOTIFY_ROLLBACK_NOT_APPLIED';
  end if;
end;
$preflight$;

do $cron$
begin
  if to_regclass('cron.job') is not null then
    perform cron.unschedule(j.jobid) from cron.job j where j.jobname = 'mazer-help-notify-sweep';
  end if;
end;
$cron$;

drop trigger if exists mazer_help_requests_notify_after_insert on mazer.mazer_help_requests;

drop function mazer.mazer_help_notify_sweep_v1();
drop function mazer.mazer_help_notify_on_insert_v1();
drop function mazer.mazer_help_notify_post_v1(uuid);
drop function mazer.mazer_finish_help_notification_v1(uuid, boolean, text);
drop function mazer.mazer_claim_help_notification_v1(uuid);

do $postimage$
begin
  if exists (select 1 from pg_catalog.pg_proc p
             where p.pronamespace = 'mazer'::regnamespace
               and p.proname in ('mazer_claim_help_notification_v1', 'mazer_finish_help_notification_v1',
                                 'mazer_help_notify_post_v1', 'mazer_help_notify_on_insert_v1',
                                 'mazer_help_notify_sweep_v1'))
    or exists (select 1 from pg_catalog.pg_trigger t
               where t.tgrelid = 'mazer.mazer_help_requests'::regclass and not t.tgisinternal)
  then
    raise exception 'MAZER_HELP_NOTIFY_ROLLBACK_INCOMPLETE';
  end if;
  if to_regclass('cron.job') is not null
     and exists (select 1 from cron.job j where j.jobname = 'mazer-help-notify-sweep') then
    raise exception 'MAZER_HELP_NOTIFY_ROLLBACK_CRON_LEFT';
  end if;
  -- v2 still callable by guests and players (cached clients), and its ref code default still works.
  if to_regprocedure('mazer.mazer_submit_help_request_v2(text, text, text, text, integer, text, text, boolean, text)') is null
    or to_regprocedure('mazer.mazer_new_help_ref()') is null
    or not has_function_privilege('anon', 'mazer.mazer_submit_help_request_v2(text, text, text, text, integer, text, text, boolean, text)', 'execute')
    or not has_function_privilege('authenticated', 'mazer.mazer_submit_help_request_v2(text, text, text, text, integer, text, text, boolean, text)', 'execute')
  then
    raise exception 'MAZER_HELP_NOTIFY_ROLLBACK_V2_NOT_CALLABLE';
  end if;
  -- v1 untouched and still callable.
  if not exists (select 1 from pg_catalog.pg_proc p
                 where p.oid = to_regprocedure('mazer.mazer_submit_help_request_v1(text, text, text, integer, text)')
                   and pg_catalog.md5(p.prosrc) = 'b4573e0b182fdb1446665ae24454d4ab')
    or not has_function_privilege('anon', 'mazer.mazer_submit_help_request_v1(text, text, text, integer, text)', 'execute')
    or not has_function_privilege('authenticated', 'mazer.mazer_submit_help_request_v1(text, text, text, integer, text)', 'execute')
  then
    raise exception 'MAZER_HELP_NOTIFY_ROLLBACK_V1_CHANGED';
  end if;
end;
$postimage$;

commit;
