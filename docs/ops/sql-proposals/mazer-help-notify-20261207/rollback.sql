-- Help notify: full rollback of apply.sql (and apply-trigger.sql if it ran).
-- PROPOSED, NOT APPLIED. Draft of 2026-12-07. See README.md (Rollback).
--
-- Always: unschedules the sweep job, drops the insert trigger, and drops the six functions this proposal
-- added (v2, claim, finish, post, trigger body, sweep). mazer_submit_help_request_v1 is never touched and
-- keeps working throughout.
-- Data is never deleted:
--   * table has 0 rows -> the new columns, their constraints and indexes, and mazer_new_help_ref() are
--     dropped too, so the catalog is exactly the preimage again;
--   * table has rows    -> the new columns (ref codes, delivery state) and mazer_new_help_ref() (the
--     ref_code default needs it) are KEPT, and a notice says so. Re-applying apply.sql after that is
--     refused by its own guard; it would need a new proposal.
-- A client that calls v2 gets "function does not exist" after this file: ship or revert the client to
-- v1 first (README, Rollback).
--
-- Locks: ACCESS EXCLUSIVE on mazer.mazer_help_requests for the row count and the column drop, so no Help
-- submit can commit a row between the count and the decision. lock_timeout 3s.

begin;

set local lock_timeout = '3s';
set local statement_timeout = '15s';

do $preflight$
begin
  if to_regclass('mazer.mazer_help_requests') is null then
    raise exception 'MAZER_HELP_NOTIFY_ROLLBACK_MISSING_TABLE';
  end if;
  if to_regprocedure('mazer.mazer_submit_help_request_v2(text, text, text, text, integer, text, text, boolean, text)') is null then
    raise exception 'MAZER_HELP_NOTIFY_ROLLBACK_NOT_APPLIED';
  end if;
end;
$preflight$;

lock table mazer.mazer_help_requests in access exclusive mode;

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
drop function mazer.mazer_submit_help_request_v2(text, text, text, text, integer, text, text, boolean, text);

do $columns$
declare
  v_rows bigint;
begin
  select count(*) into v_rows from mazer.mazer_help_requests;
  if v_rows = 0 then
    -- Dropping the columns drops their CHECK constraints and the three indexes with them.
    alter table mazer.mazer_help_requests
      drop column ref_code,
      drop column category,
      drop column platform,
      drop column standalone,
      drop column viewport,
      drop column notify_status,
      drop column notified_at,
      drop column notify_attempts,
      drop column notify_error,
      drop column notify_claimed_at;
    drop function mazer.mazer_new_help_ref();
  else
    raise notice 'MAZER_HELP_NOTIFY_ROLLBACK_KEPT_COLUMNS rows=%', v_rows;
  end if;
end;
$columns$;

do $postimage$
begin
  if exists (select 1 from pg_catalog.pg_proc p
             where p.pronamespace = 'mazer'::regnamespace
               and p.proname in ('mazer_submit_help_request_v2', 'mazer_claim_help_notification_v1',
                                 'mazer_finish_help_notification_v1', 'mazer_help_notify_post_v1',
                                 'mazer_help_notify_on_insert_v1', 'mazer_help_notify_sweep_v1'))
    or exists (select 1 from pg_catalog.pg_trigger t
               where t.tgrelid = 'mazer.mazer_help_requests'::regclass and not t.tgisinternal)
  then
    raise exception 'MAZER_HELP_NOTIFY_ROLLBACK_INCOMPLETE';
  end if;
  if to_regclass('cron.job') is not null
     and exists (select 1 from cron.job j where j.jobname = 'mazer-help-notify-sweep') then
    raise exception 'MAZER_HELP_NOTIFY_ROLLBACK_CRON_LEFT';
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
