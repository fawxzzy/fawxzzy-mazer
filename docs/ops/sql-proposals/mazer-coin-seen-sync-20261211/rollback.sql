-- Rollback for apply.sql (coin ledger + seen markers account sync). PROPOSED, NOT APPLIED.
--
-- Stops sync first: drops the three functions, so no client can push or pull. Each table is dropped ONLY when it
-- holds no rows: banked coins and seen markers are player data and are never deleted by a rollback. A table with
-- rows is left in place (clients still have no privilege and RLS stays on, so nothing can reach it) and notice
-- MAZER_COINSYNC_ROLLBACK_KEPT_TABLE is raised; deleting kept rows is a separate, deliberate owner decision.
-- Clients built against the RPCs must treat "function does not exist" as "sync unavailable" and keep their local
-- ledger/outbox (design doc, rollback section).
-- Dropping a table drops its foreign key to auth.users, which takes ACCESS EXCLUSIVE on auth.users (measured on PG17
-- scratch, run-pg17-extra.txt section 2c): every sign-in/sign-up read of auth.users (shared with Fitness and Web) waits
-- while the lock is queued or held. The drop itself is milliseconds; lock_timeout 3s bounds the queue wait and a
-- blocked rollback fails and changes nothing. Run it in a low-traffic window after a fresh waiting-locks read.
-- Nothing outside the objects created by apply.sql is touched.

begin;

set local lock_timeout = '3s';
set local statement_timeout = '15s';

drop function if exists mazer.mazer_coin_sync_v1(uuid, jsonb);
drop function if exists mazer.mazer_coin_state_v1(uuid);
drop function if exists mazer.mazer_seen_sync_v1(uuid, jsonb);

do $rollback$
declare
  v_table text;
  v_rows bigint;
begin
  foreach v_table in array array['mazer.mazer_coin_events', 'mazer.mazer_seen_markers'] loop
    if to_regclass(v_table) is null then
      continue;
    end if;
    -- Lock first so an insert cannot commit between the count and the drop.
    execute format('lock table %s in access exclusive mode', v_table);
    execute format('select count(*) from %s', v_table) into v_rows;
    if v_rows = 0 then
      execute format('drop table %s', v_table);
    else
      -- The wrapper may not show NOTICEs: the README post-rollback read-back counts tables and rows itself.
      raise notice 'MAZER_COINSYNC_ROLLBACK_KEPT_TABLE table=% rows=%', v_table, v_rows;
    end if;
  end loop;
end;
$rollback$;

commit;
