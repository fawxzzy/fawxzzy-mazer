-- Behaviour + access checks for apply.sql, run by scratch-pg.mjs pair --check after the apply, as the runner role.
-- Every check is a DO block that raises CHECK_FAILED on a miss and NOTICE CHECK_PASS <name> on a pass.
-- The whole file runs in one transaction that is rolled back at the end, so the tables are empty again for the
-- rollback step (pair requires the catalog after rollback to equal the catalog before apply).
-- Users from seed.sql: A ..a1 (level 10), B ..b2 (level 3), C ..c3 (no progression row).
\set ON_ERROR_STOP 1
begin;

create function pg_temp.coin(p_uid text, p_events jsonb) returns jsonb language plpgsql as $$
begin
  perform set_config('request.jwt.claim.sub', p_uid, true);
  return mazer.mazer_coin_sync_v1(p_uid::uuid, p_events);
end $$;
create function pg_temp.seen(p_uid text, p_markers jsonb) returns jsonb language plpgsql as $$
begin
  perform set_config('request.jwt.claim.sub', p_uid, true);
  return mazer.mazer_seen_sync_v1(p_uid::uuid, p_markers);
end $$;
create function pg_temp.statuses(r jsonb) returns text language sql as $$
  select string_agg(coalesce(e ->> 'status', '?'), ',' order by n) from jsonb_array_elements(r -> 'results') with ordinality as t(e, n)
$$;
create function pg_temp.ok(p_name text) returns void language plpgsql as $$
begin raise notice 'CHECK_PASS %', p_name; end $$;

-- 1. Catalog shape ---------------------------------------------------------------------------------------------------
do $$
declare t text;
begin
  foreach t in array array['mazer.mazer_coin_events', 'mazer.mazer_seen_markers'] loop
    if has_table_privilege('anon', t, 'select,insert,update,delete,truncate,references,trigger')
       or has_table_privilege('authenticated', t, 'select,insert,update,delete,truncate,references,trigger') then
      raise exception 'CHECK_FAILED client role has a privilege on %', t;
    end if;
    if not has_table_privilege('service_role', t, 'select')
       or has_table_privilege('service_role', t, 'insert,update,delete,truncate,references,trigger') then
      raise exception 'CHECK_FAILED service_role privileges on % are not select-only', t;
    end if;
    if not (select c.relrowsecurity from pg_class c where c.oid = t::regclass) then
      raise exception 'CHECK_FAILED RLS not enabled on %', t;
    end if;
    if exists (select 1 from pg_policy p where p.polrelid = t::regclass) then
      raise exception 'CHECK_FAILED % has a policy (expected none)', t;
    end if;
    if (select pg_get_userbyid(c.relowner) from pg_class c where c.oid = t::regclass) <> 'postgres' then
      raise exception 'CHECK_FAILED % not owned by postgres', t;
    end if;
    if not exists (select 1 from pg_constraint k where k.conrelid = t::regclass and k.contype = 'f'
                   and k.confrelid = 'auth.users'::regclass and k.confdeltype = 'c') then
      raise exception 'CHECK_FAILED % lacks on delete cascade to auth.users', t;
    end if;
  end loop;
  perform pg_temp.ok('tables: no client privilege, service_role select-only, RLS on, no policy, owner postgres, cascade');
end $$;

do $$
declare f text;
begin
  foreach f in array array['mazer.mazer_coin_sync_v1(uuid,jsonb)', 'mazer.mazer_coin_state_v1(uuid)', 'mazer.mazer_seen_sync_v1(uuid,jsonb)'] loop
    if not has_function_privilege('authenticated', f, 'execute') then raise exception 'CHECK_FAILED authenticated cannot execute %', f; end if;
    if has_function_privilege('anon', f, 'execute') then raise exception 'CHECK_FAILED anon can execute %', f; end if;
    if has_function_privilege('service_role', f, 'execute') then raise exception 'CHECK_FAILED service_role can execute %', f; end if;
    if not exists (select 1 from pg_proc p where p.oid = f::regprocedure and p.prosecdef
                   and 'search_path=""' = any (p.proconfig) and pg_get_userbyid(p.proowner) = 'postgres') then
      raise exception 'CHECK_FAILED % not security definer with empty search_path owned by postgres', f;
    end if;
  end loop;
  perform pg_temp.ok('functions: authenticated only, security definer, search_path empty, owner postgres');
end $$;

-- 2. Account binding -------------------------------------------------------------------------------------------------
do $$
begin
  perform set_config('request.jwt.claim.sub', '00000000-0000-0000-0000-0000000000a1', true);
  begin
    perform mazer.mazer_coin_sync_v1('00000000-0000-0000-0000-0000000000b2', '[{"id":"L2:1:1"}]');
    raise exception 'CHECK_FAILED coin push for another account was accepted';
  exception when sqlstate '28000' then null; end;
  begin
    perform mazer.mazer_seen_sync_v1('00000000-0000-0000-0000-0000000000b2', '[{"id":"tip.trail"}]');
    raise exception 'CHECK_FAILED seen push for another account was accepted';
  exception when sqlstate '28000' then null; end;
  begin
    perform mazer.mazer_coin_state_v1('00000000-0000-0000-0000-0000000000b2');
    raise exception 'CHECK_FAILED coin state read for another account was accepted';
  exception when sqlstate '28000' then null; end;
  perform set_config('request.jwt.claim.sub', '', true);
  begin
    perform mazer.mazer_coin_sync_v1(null, '[{"id":"L2:1:1"}]');
    raise exception 'CHECK_FAILED coin push without a session was accepted';
  exception when sqlstate '28000' then null; end;
  if (select count(*) from mazer.mazer_coin_events) <> 0 or (select count(*) from mazer.mazer_seen_markers) <> 0 then
    raise exception 'CHECK_FAILED a refused call wrote a row';
  end if;
  perform pg_temp.ok('account binding: mismatched or missing session refused with 28000, nothing written');
end $$;

-- 3. Coins: apply, duplicate, quota, level_ahead, invalid ------------------------------------------------------------
do $$
declare r jsonb;
begin
  r := pg_temp.coin('00000000-0000-0000-0000-0000000000a1', '[{"id":"L2:123:4","seq":1}]');
  if pg_temp.statuses(r) <> 'applied' or (r ->> 'balance')::int <> 1 or r -> 'levels' <> '{"2":1}' then
    raise exception 'CHECK_FAILED first grant: %', r;
  end if;
  r := pg_temp.coin('00000000-0000-0000-0000-0000000000a1', '[{"id":"L2:123:4","seq":1},{"id":"L2:123:5","seq":2},{"id":"L2:123:5","seq":2}]');
  if pg_temp.statuses(r) <> 'duplicate,applied,duplicate' or (r ->> 'balance')::int <> 2 then
    raise exception 'CHECK_FAILED duplicate replay / in-batch duplicate: %', r;
  end if;
  if (select count(*) from mazer.mazer_coin_events where event_id = 'L2:123:4') <> 1 then
    raise exception 'CHECK_FAILED duplicate id stored twice';
  end if;
  perform pg_temp.ok('coin: grant applied once; replayed id and in-batch duplicate answered duplicate, balance unchanged');
end $$;

do $$
declare r jsonb;
begin
  -- Level 2 cap = 3 (3 + 2.2*sqrt(0)). Two already banked above.
  r := pg_temp.coin('00000000-0000-0000-0000-0000000000a1', '[{"id":"L2:123:6"},{"id":"L2:999:1"}]');
  if pg_temp.statuses(r) <> 'applied,quota' or (r ->> 'balance')::int <> 3 or r -> 'levels' <> '{"2":3}' then
    raise exception 'CHECK_FAILED level-2 quota: %', r;
  end if;
  -- Level 10 cap = round(3 + 2.2*sqrt(8)) = 9.
  r := pg_temp.coin('00000000-0000-0000-0000-0000000000a1', (
    select jsonb_agg(jsonb_build_object('id', 'L10:55:' || g)) from generate_series(1, 10) g));
  if pg_temp.statuses(r) <> 'applied,applied,applied,applied,applied,applied,applied,applied,applied,quota'
     or (r ->> 'balance')::int <> 12 or r -> 'levels' <> '{"10":9}' then
    raise exception 'CHECK_FAILED level-10 quota: %', r;
  end if;
  perform pg_temp.ok('coin: per-level quota enforced (L2 cap 3, L10 cap 9), extra coin answered quota');
end $$;

do $$
declare r jsonb;
begin
  r := pg_temp.coin('00000000-0000-0000-0000-0000000000a1', '[{"id":"L11:1:1"},{"id":"L2:123:4"}]');
  if pg_temp.statuses(r) <> 'level_ahead,duplicate' or (r ->> 'balance')::int <> 12 then
    raise exception 'CHECK_FAILED level ahead (A at 10): %', r;
  end if;
  r := pg_temp.coin('00000000-0000-0000-0000-0000000000c3', '[{"id":"L2:1:1"}]');
  if pg_temp.statuses(r) <> 'level_ahead' or (r ->> 'balance')::int <> 0 or (r ->> 'player_level')::int <> 1 then
    raise exception 'CHECK_FAILED level ahead (C has no progression row): %', r;
  end if;
  -- Progress lands later: the same queued coin is accepted on retry.
  update mazer.mazer_progression_states set player_level = 200, player_completed_cycles = 199
  where user_id = '00000000-0000-0000-0000-0000000000a1';
  r := pg_temp.coin('00000000-0000-0000-0000-0000000000a1', '[{"id":"L11:1:1"}]');
  if pg_temp.statuses(r) <> 'applied' then raise exception 'CHECK_FAILED level_ahead retry after progress: %', r; end if;
  -- Level 200: cap = least(30, round(3 + 2.2*sqrt(198))) = 30.
  r := pg_temp.coin('00000000-0000-0000-0000-0000000000a1', (
    select jsonb_agg(jsonb_build_object('id', 'L200:7:' || g)) from generate_series(1, 31) g));
  if r -> 'levels' <> '{"200":30}' or pg_temp.statuses(r) not like '%,quota' then
    raise exception 'CHECK_FAILED absolute cap 30: %', r -> 'levels';
  end if;
  perform pg_temp.ok('coin: level above the account''s level answered level_ahead and accepted after progress; absolute cap 30');
end $$;

do $$
declare r jsonb; n bigint;
begin
  select count(*) into n from mazer.mazer_coin_events;
  r := pg_temp.coin('00000000-0000-0000-0000-0000000000a1',
    '[{"id":"L1:1:1"},{"id":"bogus"},{"id":5},"L2:1:1",{"id":"L2:1:1","seq":-1},{"id":"L2:1:1","seq":"7"},{"id":"L2:1:1","seq":1.5},{"id":"L02:1:1"},{"id":"L2:1:1 "}]');
  if pg_temp.statuses(r) <> 'invalid,invalid,invalid,invalid,invalid,invalid,invalid,invalid,invalid' then
    raise exception 'CHECK_FAILED invalid entries: %', pg_temp.statuses(r);
  end if;
  if exists (select 1 from jsonb_array_elements(r -> 'results') e where e ? 'id') then
    raise exception 'CHECK_FAILED an invalid entry was echoed back';
  end if;
  if (select count(*) from mazer.mazer_coin_events) <> n then raise exception 'CHECK_FAILED an invalid entry wrote a row'; end if;
  perform pg_temp.ok('coin: malformed ids, level 1, bad seq answered invalid, never echoed, nothing written');
end $$;

do $$
declare r jsonb; n bigint;
begin
  -- Canonical ids only: one coin has one spelling, so leading zeros cannot mint copies of the same coin.
  select count(*) into n from mazer.mazer_coin_events;
  r := pg_temp.coin('00000000-0000-0000-0000-0000000000a1',
    '[{"id":"L9:1:1"},{"id":"L9:01:1"},{"id":"L9:001:01"},{"id":"L9:0:0"}]');
  if pg_temp.statuses(r) <> 'applied,invalid,invalid,applied' then
    raise exception 'CHECK_FAILED canonical coin ids: %', pg_temp.statuses(r);
  end if;
  if (select count(*) from mazer.mazer_coin_events) <> n + 2 then raise exception 'CHECK_FAILED canonical coin ids row count'; end if;
  -- Undo the two test coins so the exact-state checks further down keep A's earlier balance.
  delete from mazer.mazer_coin_events where user_id = '00000000-0000-0000-0000-0000000000a1' and level = 9;
  perform pg_temp.ok('coin: zero-padded seed/cell spellings refused as invalid, canonical L9:1:1 and L9:0:0 applied');
end $$;

do $$
declare caught int := 0;
begin
  begin perform pg_temp.coin('00000000-0000-0000-0000-0000000000a1', (select jsonb_agg(jsonb_build_object('id', 'L2:5:' || g)) from generate_series(1, 101) g));
  exception when sqlstate '22023' then caught := caught + 1; end;
  begin perform pg_temp.coin('00000000-0000-0000-0000-0000000000a1', jsonb_build_array(jsonb_build_object('id', 'L2:5:1', 'pad', repeat('x', 17000))));
  exception when sqlstate '22023' then caught := caught + 1; end;
  begin perform pg_temp.coin('00000000-0000-0000-0000-0000000000a1', '{"id":"L2:5:1"}');
  exception when sqlstate '22023' then caught := caught + 1; end;
  begin perform pg_temp.coin('00000000-0000-0000-0000-0000000000a1', null);
  exception when sqlstate '22023' then caught := caught + 1; end;
  if caught <> 4 then raise exception 'CHECK_FAILED payload limits: % of 4 refused', caught; end if;
  if exists (select 1 from mazer.mazer_coin_events where event_id like 'L2:5:%') then raise exception 'CHECK_FAILED refused batch wrote rows'; end if;
  perform pg_temp.ok('coin: >100 events, >16384 bytes, non-array and null refused with 22023, nothing written');
end $$;

-- 4. Coins: cross-account isolation + rolling daily cap -------------------------------------------------------------
do $$
declare r jsonb;
begin
  r := pg_temp.coin('00000000-0000-0000-0000-0000000000b2', '[{"id":"L2:123:4"}]');
  if pg_temp.statuses(r) <> 'applied' or (r ->> 'balance')::int <> 1 then
    raise exception 'CHECK_FAILED same coin id on another account must be its own coin: %', r;
  end if;
  perform set_config('request.jwt.claim.sub', '00000000-0000-0000-0000-0000000000a1', true);
  r := mazer.mazer_coin_state_v1('00000000-0000-0000-0000-0000000000a1');
  if (r ->> 'balance')::int <> 43 or r -> 'levels' <> '{"2":3,"10":9,"11":1,"200":30}' then
    raise exception 'CHECK_FAILED A state after B''s grant: %', r;
  end if;
  perform set_config('request.jwt.claim.sub', '00000000-0000-0000-0000-0000000000b2', true);
  r := mazer.mazer_coin_state_v1('00000000-0000-0000-0000-0000000000b2');
  if (r ->> 'balance')::int <> 1 or r -> 'levels' <> '{"2":1}' then raise exception 'CHECK_FAILED B state: %', r; end if;
  perform pg_temp.ok('coin: accounts isolated (same id is separate per account; state shows only the caller)');
end $$;

do $$
declare r jsonb;
begin
  insert into mazer.mazer_coin_events (user_id, event_id, level)
  select '00000000-0000-0000-0000-0000000000b2', 'L3:' || g || ':1', 3 from generate_series(1, 2999) g;
  r := pg_temp.coin('00000000-0000-0000-0000-0000000000b2', '[{"id":"L2:7:7"},{"id":"L2:123:4"}]');
  if pg_temp.statuses(r) <> 'rate_limited,duplicate' then raise exception 'CHECK_FAILED daily cap 3000: %', pg_temp.statuses(r); end if;
  update mazer.mazer_coin_events set created_at = now() - interval '25 hours' where user_id = '00000000-0000-0000-0000-0000000000b2';
  r := pg_temp.coin('00000000-0000-0000-0000-0000000000b2', '[{"id":"L2:7:7"}]');
  if pg_temp.statuses(r) <> 'applied' then raise exception 'CHECK_FAILED daily cap must roll after 24 h: %', pg_temp.statuses(r); end if;
  perform pg_temp.ok('coin: 3000 grants per rolling 24 h, next answered rate_limited, accepted once the window rolls');
end $$;

-- 5. Seen markers: union, max revision, never removes, limits -------------------------------------------------------
do $$
declare r jsonb;
begin
  r := pg_temp.seen('00000000-0000-0000-0000-0000000000a1',
    '[{"id":"level-1.controls","revision":1},{"id":"met/mechanic.wrap"},{"id":"guide-viewed/bleed-gate","revision":2},{"id":"guide-viewed/pulseGate"}]');
  if pg_temp.statuses(r) <> 'added,added,added,added' or jsonb_array_length(r -> 'markers') <> 4 then
    raise exception 'CHECK_FAILED first seen push: %', r;
  end if;
  -- "Second device" pushes its own set: higher revision raises, lower revision is ignored, new id is added.
  r := pg_temp.seen('00000000-0000-0000-0000-0000000000a1',
    '[{"id":"level-1.controls","revision":3},{"id":"guide-viewed/bleed-gate","revision":1},{"id":"tip.trail"}]');
  if pg_temp.statuses(r) <> 'raised,unchanged,added' then raise exception 'CHECK_FAILED merge push: %', pg_temp.statuses(r); end if;
  r := pg_temp.seen('00000000-0000-0000-0000-0000000000a1', '[]');
  -- Order of the returned set is collation-dependent (production en_US.UTF-8, scratch C): compare as a set.
  if (select string_agg((e ->> 'id') || '@' || (e ->> 'revision'), ',' order by (e ->> 'id') collate "C")
      from jsonb_array_elements(r -> 'markers') e)
     <> 'guide-viewed/bleed-gate@2,guide-viewed/pulseGate@1,level-1.controls@3,met/mechanic.wrap@1,tip.trail@1' then
    raise exception 'CHECK_FAILED pull after union: %', r -> 'markers';
  end if;
  if exists (select 1 from jsonb_array_elements(r -> 'markers') e where not (e ? 'first_seen_at')) then
    raise exception 'CHECK_FAILED pull lacks first_seen_at';
  end if;
  perform pg_temp.ok('seen: union of two devices, revision = max, lower revision ignored, nothing removed, [] pulls the set');
end $$;

do $$
declare r jsonb; caught int := 0;
begin
  r := pg_temp.seen('00000000-0000-0000-0000-0000000000a1',
    '[{"id":"bad id"},{"id":"met/"},{"id":"other/x"},{"id":"tip.trail","revision":0},{"id":"tip.trail","revision":1001},{"id":"tip.trail","revision":"2"},{"id":7},"tip.trail"]');
  if pg_temp.statuses(r) <> 'invalid,invalid,invalid,invalid,invalid,invalid,invalid,invalid'
     or exists (select 1 from jsonb_array_elements(r -> 'results') e where e ? 'id') then
    raise exception 'CHECK_FAILED invalid markers: %', r -> 'results';
  end if;
  begin perform pg_temp.seen('00000000-0000-0000-0000-0000000000a1', (select jsonb_agg(jsonb_build_object('id', 'm' || g)) from generate_series(1, 201) g));
  exception when sqlstate '22023' then caught := caught + 1; end;
  begin perform pg_temp.seen('00000000-0000-0000-0000-0000000000a1', '{"id":"tip.trail"}');
  exception when sqlstate '22023' then caught := caught + 1; end;
  if caught <> 2 then raise exception 'CHECK_FAILED seen payload limits: % of 2', caught; end if;
  insert into mazer.mazer_seen_markers (user_id, marker_id) select '00000000-0000-0000-0000-0000000000c3', 'm' || g from generate_series(1, 512) g;
  r := pg_temp.seen('00000000-0000-0000-0000-0000000000c3', '[{"id":"tip.trail"},{"id":"m1","revision":5}]');
  if pg_temp.statuses(r) <> 'limit,raised' then raise exception 'CHECK_FAILED per-user cap 512: %', pg_temp.statuses(r); end if;
  r := pg_temp.seen('00000000-0000-0000-0000-0000000000b2', '[]');
  if r -> 'markers' <> '[]'::jsonb then raise exception 'CHECK_FAILED B sees another account''s markers: %', r; end if;
  perform pg_temp.ok('seen: invalid ids/revisions refused, >200 batch and non-array refused, 512 per account, accounts isolated');
end $$;

-- 6. Direct table access as client roles is denied (RLS has no policy AND no privilege) ------------------------------
select set_config('request.jwt.claim.sub', '00000000-0000-0000-0000-0000000000a1', true);
set local role authenticated;
do $$
declare denied int := 0; r jsonb;
begin
  begin perform count(*) from mazer.mazer_coin_events; exception when insufficient_privilege then denied := denied + 1; end;
  begin insert into mazer.mazer_coin_events (user_id, event_id, level) values ('00000000-0000-0000-0000-0000000000a1', 'L2:42:42', 2);
  exception when insufficient_privilege then denied := denied + 1; end;
  begin update mazer.mazer_coin_events set amount = 1000 where user_id = '00000000-0000-0000-0000-0000000000b2';
  exception when insufficient_privilege then denied := denied + 1; end;
  begin delete from mazer.mazer_coin_events where user_id = '00000000-0000-0000-0000-0000000000b2';
  exception when insufficient_privilege then denied := denied + 1; end;
  begin perform count(*) from mazer.mazer_seen_markers; exception when insufficient_privilege then denied := denied + 1; end;
  begin insert into mazer.mazer_seen_markers (user_id, marker_id) values ('00000000-0000-0000-0000-0000000000b2', 'tip.trail');
  exception when insufficient_privilege then denied := denied + 1; end;
  begin delete from mazer.mazer_seen_markers; exception when insufficient_privilege then denied := denied + 1; end;
  if denied <> 7 then raise exception 'CHECK_FAILED authenticated direct table access: % of 7 denied', denied; end if;
  -- The RPC path works as authenticated, and only for the caller's own account.
  r := mazer.mazer_coin_sync_v1('00000000-0000-0000-0000-0000000000a1', '[{"id":"L3:8:8"}]');
  if r -> 'results' -> 0 ->> 'status' <> 'applied' then raise exception 'CHECK_FAILED authenticated RPC: %', r; end if;
  begin perform mazer.mazer_coin_sync_v1('00000000-0000-0000-0000-0000000000b2', '[{"id":"L2:43:43"}]');
    raise exception 'CHECK_FAILED authenticated A wrote to B';
  exception when sqlstate '28000' then null; end;
  begin perform mazer.mazer_seen_sync_v1('00000000-0000-0000-0000-0000000000b2', '[]');
    raise exception 'CHECK_FAILED authenticated A read B''s markers';
  exception when sqlstate '28000' then null; end;
end $$;
reset role;
do $$ begin perform pg_temp.ok('RLS/ACL as authenticated: 7 of 7 direct reads/writes denied; RPC works for own account; A cannot read or write B'); end $$;

set local role anon;
do $$
declare denied int := 0;
begin
  begin perform count(*) from mazer.mazer_coin_events; exception when insufficient_privilege then denied := denied + 1; end;
  begin perform count(*) from mazer.mazer_seen_markers; exception when insufficient_privilege then denied := denied + 1; end;
  begin perform mazer.mazer_coin_sync_v1('00000000-0000-0000-0000-0000000000a1', '[]'); exception when insufficient_privilege then denied := denied + 1; end;
  begin perform mazer.mazer_coin_state_v1('00000000-0000-0000-0000-0000000000a1'); exception when insufficient_privilege then denied := denied + 1; end;
  begin perform mazer.mazer_seen_sync_v1('00000000-0000-0000-0000-0000000000a1', '[]'); exception when insufficient_privilege then denied := denied + 1; end;
  if denied <> 5 then raise exception 'CHECK_FAILED anon access: % of 5 denied', denied; end if;
end $$;
reset role;
do $$ begin perform pg_temp.ok('anon: tables and all three RPCs denied'); end $$;

rollback;
