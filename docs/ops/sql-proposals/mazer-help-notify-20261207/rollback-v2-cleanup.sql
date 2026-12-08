-- Help notify: LATER cleanup after rollback.sql. Drops mazer_submit_help_request_v2 and, when the table is
-- empty, the new columns and mazer_new_help_ref(). PROPOSED, NOT APPLIED. Draft of 2026-12-07. See README.md
-- (Rollback).
--
-- Run it ONLY after rollback.sql AND after the client cache horizon: every installed PWA must have loaded a
-- bundle that no longer calls v2 (README). A client that still calls v2 after this file gets "function does
-- not exist" and its Help message is lost.
-- Data is never deleted:
--   * table has 0 rows -> the new columns, their constraints and indexes, and mazer_new_help_ref() are
--     dropped too, so the catalog is exactly the preimage again (apply.sql can then run again);
--   * table has rows    -> the new columns (ref codes, delivery state) and mazer_new_help_ref() (the ref_code
--     default needs it) are KEPT, and a notice says so. apply.sql is then refused by its own guard.
-- mazer_submit_help_request_v1 is never touched and keeps working throughout.
--
-- Locks: ACCESS EXCLUSIVE on mazer.mazer_help_requests for the row count and the column drop, so no Help
-- submit can commit a row between the count and the decision. lock_timeout 3s.

begin;

set local lock_timeout = '3s';
set local statement_timeout = '15s';

do $preflight$
begin
  if to_regclass('mazer.mazer_help_requests') is null then
    raise exception 'MAZER_HELP_NOTIFY_CLEANUP_MISSING_TABLE';
  end if;
  -- rollback.sql must have run first: nothing that sends or claims may remain.
  if exists (select 1 from pg_catalog.pg_proc p
             where p.pronamespace = 'mazer'::regnamespace
               and p.proname in ('mazer_claim_help_notification_v1', 'mazer_finish_help_notification_v1',
                                 'mazer_help_notify_post_v1', 'mazer_help_notify_on_insert_v1',
                                 'mazer_help_notify_sweep_v1'))
    or exists (select 1 from pg_catalog.pg_trigger t
               where t.tgrelid = 'mazer.mazer_help_requests'::regclass and not t.tgisinternal)
  then
    raise exception 'MAZER_HELP_NOTIFY_CLEANUP_NEEDS_ROLLBACK';
  end if;
  if to_regprocedure('mazer.mazer_submit_help_request_v2(text, text, text, text, integer, text, text, boolean, text)') is null then
    raise exception 'MAZER_HELP_NOTIFY_CLEANUP_NOT_APPLIED';
  end if;
end;
$preflight$;

lock table mazer.mazer_help_requests in access exclusive mode;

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
    raise notice 'MAZER_HELP_NOTIFY_CLEANUP_KEPT_COLUMNS rows=%', v_rows;
  end if;
end;
$columns$;

do $postimage$
begin
  if to_regprocedure('mazer.mazer_submit_help_request_v2(text, text, text, text, integer, text, text, boolean, text)') is not null then
    raise exception 'MAZER_HELP_NOTIFY_CLEANUP_INCOMPLETE';
  end if;
  -- v1 untouched and still callable.
  if not exists (select 1 from pg_catalog.pg_proc p
                 where p.oid = to_regprocedure('mazer.mazer_submit_help_request_v1(text, text, text, integer, text)')
                   and pg_catalog.md5(p.prosrc) = 'b4573e0b182fdb1446665ae24454d4ab')
    or not has_function_privilege('anon', 'mazer.mazer_submit_help_request_v1(text, text, text, integer, text)', 'execute')
    or not has_function_privilege('authenticated', 'mazer.mazer_submit_help_request_v1(text, text, text, integer, text)', 'execute')
  then
    raise exception 'MAZER_HELP_NOTIFY_CLEANUP_V1_CHANGED';
  end if;
end;
$postimage$;

commit;
