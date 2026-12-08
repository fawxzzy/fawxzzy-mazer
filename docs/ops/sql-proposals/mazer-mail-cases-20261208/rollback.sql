-- Rollback for apply.sql (Mazer Mail cases v1, MAZER-MSG-004). PROPOSED, NOT APPLIED.
--
-- Stops intake first: drops all eleven mazer_mail_* functions (including the two player Clear functions), so nobody can send, read or reply through the API.
-- The tables are dropped ONLY when the cases table holds no rows (messages cannot exist without a case): saved
-- cases are data (guest rows hold a contact email) and are never deleted by a rollback (this includes the player_hidden_at, team_seq and player_hidden_team_seq columns: they stay with the kept table). If rows exist both
-- tables stay in place (clients still have no privilege, RLS stays on) and notice MAZER_MAIL_ROLLBACK_KEPT_TABLES
-- is raised; the owner answers or exports the cases and removes them with a separate, deliberate statement.
-- Dropping the cases table drops its foreign key to auth.users, which takes a lock on auth.users: the timeouts
-- below make a blocked rollback fail fast and change nothing instead of queueing sign-ins.
-- mazer.mazer_help_requests and mazer.mazer_submit_help_request_v1 are not touched (apply.sql did not touch them).

begin;

set local lock_timeout = '3s';
set local statement_timeout = '15s';

drop function if exists mazer.mazer_mail_submit_case_v1(text, text, text, integer, text, text, text, integer, text, text);
drop function if exists mazer.mazer_mail_inbox_v1(integer);
drop function if exists mazer.mazer_mail_summary_v1();
drop function if exists mazer.mazer_mail_follow_up_v1(text, text, text);
drop function if exists mazer.mazer_mail_clear_case_v1(text, bigint);
drop function if exists mazer.mazer_mail_clear_all_v1(jsonb);
drop function if exists mazer.mazer_mail_owner_reply_v1(text, text, text);
drop function if exists mazer.mazer_mail_owner_scrub_v1(integer);
drop function if exists mazer.mazer_mail_new_case_no_v1(text);
drop function if exists mazer.mazer_mail_norm_case_no_v1(text);
drop function if exists mazer.mazer_mail_clean_text_v1(text);

do $rollback$
declare
  v_rows bigint;
  v_msgs bigint;
begin
  if to_regclass('mazer.mazer_mail_cases') is null then
    if to_regclass('mazer.mazer_mail_messages') is not null then
      raise exception 'MAZER_MAIL_ROLLBACK_ORPHAN_MESSAGES_TABLE';
    end if;
    return;
  end if;
  -- Lock first (cases, then messages: the same order the functions use) so an insert cannot commit between the
  -- count and the drop.
  lock table mazer.mazer_mail_cases in access exclusive mode;
  if to_regclass('mazer.mazer_mail_messages') is not null then
    lock table mazer.mazer_mail_messages in access exclusive mode;
    execute 'select count(*) from mazer.mazer_mail_messages' into v_msgs;
  else
    v_msgs := 0;
  end if;
  execute 'select count(*) from mazer.mazer_mail_cases' into v_rows;
  if v_rows = 0 and v_msgs = 0 then
    if to_regclass('mazer.mazer_mail_messages') is not null then
      drop table mazer.mazer_mail_messages;
    end if;
    drop table mazer.mazer_mail_cases;
  else
    raise notice 'MAZER_MAIL_ROLLBACK_KEPT_TABLES cases=% messages=%', v_rows, v_msgs;
  end if;
end;
$rollback$;

commit;
