-- Coin balance + first-time "seen" set follow the ACCOUNT, not the device. PROPOSED, NOT APPLIED.
-- Draft of 2026-12-11. Design: docs/ops/MAZER-COIN-AND-SEEN-SYNC-DESIGN-2026-12-11.md. Evidence: README.md in this folder.
--
-- New objects only. Nothing existing is altered, no live function body is replaced, so no md5 guard is needed
-- (mazer_reset_progression, mazer_complete_level, the username/auth SQL of 2026-11-12 and lockout v4 are untouched).
--
--   1. mazer.mazer_coin_events   append-only ledger of coin GRANTS, one row per (user, coin id). The balance is
--                                derived (sum of amounts), never stored as an absolute a device can overwrite.
--                                Coin id = `L<level>:<mazeSeed>:<cell>` (the lab's id); the level is parsed from
--                                the id, never trusted from a separate field. Spends do not exist (ECON-001 unsigned).
--   2. mazer.mazer_seen_markers  the first-time-card record as a grow-only set: `<cardId>`, `met/<cardId>`,
--                                `guide-viewed/<rowId>`, each with the highest card revision acknowledged.
--   3. mazer.mazer_coin_sync_v1(p_expected_user_id, p_events)   push grants; per-event status; returns balance.
--   4. mazer.mazer_coin_state_v1(p_expected_user_id)            pull balance + coins banked per level.
--   5. mazer.mazer_seen_sync_v1(p_expected_user_id, p_markers)  push markers (union, max revision); returns the set.
--
-- Access: clients (anon, authenticated) get NO table privilege; RLS is enabled with NO policy, so a direct read or
-- write of either table is denied twice over. The only paths are the three SECURITY DEFINER functions (search_path
-- '', lock_timeout 3s), which take the user id from auth.uid() only and refuse a mismatched p_expected_user_id
-- (28000, same contract as mazer_complete_level) so an outbox queued under account A can never credit account B.
-- service_role may SELECT (support reads). Rows go with the account (ON DELETE CASCADE).
--
-- Server-side farm guard (authoritative; the client's own guard stays as the first line):
--   * one row per (user_id, event_id): a replayed coin id is answered `duplicate` and changes nothing;
--   * per-level quota: coins banked on level L never exceed least(30, round(3 + 2.2*sqrt(L-2))) -- the envelope of
--     the 'generous' coin curve and COIN_ABSOLUTE_CAP in the lab (legacyCoinPlan.ts). Every curve the lab offers stays
--     under it, so it never takes a coin a real board shows; the board-size cap (12% of cells) stays client-side
--     because the server does not have the maze;
--   * level <= the account's mazer_progression_states.player_level (a coin on a level the account has not reached is
--     answered `level_ahead`, retryable after the progression outbox lands); coins start at level 2;
--   * 3000 accepted grants per user per rolling 24 hours (answer `rate_limited`, retryable);
--   * request size: at most 100 events / 200 markers and 16384 bytes of JSON per call; at most 512 markers per user.
-- One transaction advisory lock per user per function serialises the count-then-insert, so two devices syncing at
-- the same moment cannot both pass the same quota slot.
--
-- Privacy: no PII. Coin ids hold a level, a maze seed and a cell index; markers hold registry ids. No IP, device id,
-- user agent, email or free text. Error messages never echo the payload.
--
-- Locks: the two foreign keys take SHARE ROW EXCLUSIVE (+ ACCESS SHARE) on auth.users until COMMIT (measured on PG17
-- scratch, run-pg17-extra.txt section 2c). That blocks auth.users row writes (sign-up, sign-in last_sign_in_at, for
-- Fitness and Web too) for the length of this transaction (~milliseconds); lock_timeout 3s bounds the queue wait and
-- a blocked apply fails and changes nothing. Apply in a low-traffic window after a fresh waiting-locks read.

begin;

set local lock_timeout = '3s';
set local statement_timeout = '15s';

do $preflight$
begin
  if to_regnamespace('mazer') is null then
    raise exception 'MAZER_COINSYNC_PREIMAGE_MISSING_SCHEMA';
  end if;
  if to_regclass('auth.users') is null then
    raise exception 'MAZER_COINSYNC_PREIMAGE_MISSING_AUTH_USERS';
  end if;
  if to_regclass('mazer.mazer_progression_states') is null then
    raise exception 'MAZER_COINSYNC_PREIMAGE_MISSING_PROGRESSION';
  end if;
  -- New objects only: never adopt an existing table or function of these names (any shape), never re-run.
  if to_regclass('mazer.mazer_coin_events') is not null or to_regclass('mazer.mazer_seen_markers') is not null then
    raise exception 'MAZER_COINSYNC_PREIMAGE_TABLE_EXISTS';
  end if;
  if exists (
    select 1 from pg_catalog.pg_proc p
    where p.pronamespace = 'mazer'::regnamespace
      and p.proname in ('mazer_coin_sync_v1', 'mazer_coin_state_v1', 'mazer_seen_sync_v1')
  ) then
    raise exception 'MAZER_COINSYNC_PREIMAGE_FUNCTION_EXISTS';
  end if;
end;
$preflight$;

-- 1. Coin ledger ----------------------------------------------------------------------------------------------------

create table mazer.mazer_coin_events (
  user_id uuid not null references auth.users (id) on delete cascade,
  event_id text not null,
  kind text not null default 'grant',
  amount integer not null default 1,
  level bigint not null,
  client_seq bigint,
  created_at timestamptz not null default now(),
  constraint mazer_coin_events_pkey primary key (user_id, event_id),
  constraint mazer_coin_events_event_id_check check (event_id ~ '^L[1-9][0-9]{0,11}:(0|[1-9][0-9]{0,9}):(0|[1-9][0-9]{0,6})$'),
  constraint mazer_coin_events_level_check check (level >= 2 and event_id like ('L' || level::text || ':%')),
  constraint mazer_coin_events_kind_check check (kind = 'grant'),
  constraint mazer_coin_events_amount_check check (amount = 1),
  constraint mazer_coin_events_client_seq_check check (client_seq is null or client_seq >= 0)
);

create index mazer_coin_events_user_level_idx on mazer.mazer_coin_events (user_id, level);
create index mazer_coin_events_user_created_idx on mazer.mazer_coin_events (user_id, created_at);

comment on table mazer.mazer_coin_events is
  'Append-only coin grant ledger (MAZER-ECON-002 coin slice). Balance = sum(amount). Written only by mazer_coin_sync_v1. No spends until ECON-001 is signed.';
comment on column mazer.mazer_coin_events.event_id is
  'Client coin id L<level>:<mazeSeed>:<cell>; unique per account, so a replay never grants twice.';
comment on column mazer.mazer_coin_events.client_seq is
  'Per-account sequence the client assigned at enqueue (offline-sync contract ordering hint). Informational.';

-- 2. Seen markers ---------------------------------------------------------------------------------------------------

create table mazer.mazer_seen_markers (
  user_id uuid not null references auth.users (id) on delete cascade,
  marker_id text not null,
  revision integer not null default 1,
  first_seen_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint mazer_seen_markers_pkey primary key (user_id, marker_id),
  constraint mazer_seen_markers_marker_id_check check (marker_id ~ '^(met/|guide-viewed/)?[A-Za-z0-9][A-Za-z0-9._-]{0,63}$'),
  constraint mazer_seen_markers_revision_check check (revision between 1 and 1000)
);

comment on table mazer.mazer_seen_markers is
  'First-time cards record per account as a grow-only set (<cardId>, met/<cardId>, guide-viewed/<rowId>). Merge = union, revision = max. Written only by mazer_seen_sync_v1.';

-- Client roles: nothing. RLS on, no policy. Support reads through service_role.
-- RLS is enabled, not forced (unlike the older mazer user tables): the only writer is the owner's SECURITY DEFINER
-- code, and forcing would make these functions depend on the runner keeping BYPASSRLS. Clients are kept out by
-- having no privilege at all; RLS-with-no-policy is the second wall.
revoke all on table mazer.mazer_coin_events from public, anon, authenticated, service_role;
revoke all on table mazer.mazer_seen_markers from public, anon, authenticated, service_role;
grant select on table mazer.mazer_coin_events to service_role;
grant select on table mazer.mazer_seen_markers to service_role;
alter table mazer.mazer_coin_events enable row level security;
alter table mazer.mazer_seen_markers enable row level security;

-- 3. Push coin grants -----------------------------------------------------------------------------------------------

create function mazer.mazer_coin_sync_v1(p_expected_user_id uuid, p_events jsonb)
returns jsonb
language plpgsql
security definer
set search_path = ''
set lock_timeout = '3s'
as $$
declare
  c_max_events constant integer := 100;
  c_max_bytes constant integer := 16384;
  c_daily_cap constant integer := 3000;
  c_first_level constant bigint := 2;
  v_user_id uuid := (select auth.uid());
  v_player_level bigint;
  v_day_count integer;
  v_event jsonb;
  v_id text;
  v_seq bigint;
  v_level bigint;
  v_cap integer;
  v_used integer;
  v_status text;
  v_results jsonb := '[]'::jsonb;
  v_levels bigint[] := '{}';
  v_inserted integer;
begin
  if v_user_id is null or p_expected_user_id is distinct from v_user_id then
    raise exception 'mazer_coin_sync_v1 account mismatch' using errcode = '28000';
  end if;
  if p_events is null or pg_catalog.jsonb_typeof(p_events) <> 'array' then
    raise exception 'MAZER_COIN_BAD_PAYLOAD' using errcode = '22023';
  end if;
  if pg_catalog.octet_length(p_events::text) > c_max_bytes then
    raise exception 'MAZER_COIN_PAYLOAD_TOO_LARGE' using errcode = '22023';
  end if;
  if pg_catalog.jsonb_array_length(p_events) > c_max_events then
    raise exception 'MAZER_COIN_BATCH_TOO_LARGE' using errcode = '22023';
  end if;

  perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended('mazer_coin_sync_v1:' || v_user_id::text, 0));

  select s.player_level into v_player_level
  from mazer.mazer_progression_states s
  where s.user_id = v_user_id;
  v_player_level := coalesce(v_player_level, 1);

  select pg_catalog.count(*)::integer into v_day_count
  from mazer.mazer_coin_events e
  where e.user_id = v_user_id and e.created_at > now() - interval '24 hours';

  for v_event in select x.value from pg_catalog.jsonb_array_elements(p_events) as x(value) loop
    v_id := null;
    v_seq := null;
    v_status := null;
    if pg_catalog.jsonb_typeof(v_event) = 'object' and pg_catalog.jsonb_typeof(v_event -> 'id') = 'string' then
      v_id := v_event ->> 'id';
    end if;
    if v_id is null or v_id !~ '^L[1-9][0-9]{0,11}:(0|[1-9][0-9]{0,9}):(0|[1-9][0-9]{0,6})$' then
      v_status := 'invalid';
    elsif v_event ? 'seq' then
      if pg_catalog.jsonb_typeof(v_event -> 'seq') = 'number'
         and (v_event ->> 'seq') ~ '^[0-9]{1,15}$' then
        v_seq := (v_event ->> 'seq')::bigint;
      else
        v_status := 'invalid';
      end if;
    end if;

    if v_status is null then
      v_level := pg_catalog.split_part(pg_catalog.substr(v_id, 2), ':', 1)::bigint;
      if v_level < c_first_level then
        v_status := 'invalid';
      elsif exists (select 1 from mazer.mazer_coin_events e where e.user_id = v_user_id and e.event_id = v_id) then
        v_status := 'duplicate';
      elsif v_level > v_player_level then
        v_status := 'level_ahead';
      elsif v_day_count >= c_daily_cap then
        v_status := 'rate_limited';
      else
        v_cap := least(30, pg_catalog.round((3 + 2.2 * pg_catalog.sqrt((v_level - 2)::double precision))::numeric)::integer);
        select pg_catalog.count(*)::integer into v_used
        from mazer.mazer_coin_events e
        where e.user_id = v_user_id and e.level = v_level;
        if v_used >= v_cap then
          v_status := 'quota';
        else
          insert into mazer.mazer_coin_events (user_id, event_id, kind, amount, level, client_seq)
          values (v_user_id, v_id, 'grant', 1, v_level, v_seq)
          on conflict (user_id, event_id) do nothing;
          get diagnostics v_inserted = row_count;
          if v_inserted = 1 then
            v_status := 'applied';
            v_day_count := v_day_count + 1;
          else
            v_status := 'duplicate';
          end if;
        end if;
      end if;
      if not (v_level = any (v_levels)) then
        v_levels := v_levels || v_level;
      end if;
    end if;

    -- Results are positional (same order as p_events); an invalid entry is never echoed back.
    v_results := v_results || pg_catalog.jsonb_build_array(
      case when v_status = 'invalid' then pg_catalog.jsonb_build_object('status', v_status)
           else pg_catalog.jsonb_build_object('id', v_id, 'status', v_status) end);
  end loop;

  return pg_catalog.jsonb_build_object(
    'balance', (select coalesce(pg_catalog.sum(e.amount), 0)::bigint from mazer.mazer_coin_events e where e.user_id = v_user_id),
    'player_level', v_player_level,
    'levels', (
      select coalesce(pg_catalog.jsonb_object_agg(e.level::text, e.n), '{}'::jsonb)
      from (
        select ce.level, pg_catalog.count(*) as n
        from mazer.mazer_coin_events ce
        where ce.user_id = v_user_id and ce.level = any (v_levels)
        group by ce.level
      ) e
    ),
    'results', v_results
  );
end;
$$;

revoke all on function mazer.mazer_coin_sync_v1(uuid, jsonb) from public, anon, service_role;
grant execute on function mazer.mazer_coin_sync_v1(uuid, jsonb) to authenticated;

comment on function mazer.mazer_coin_sync_v1(uuid, jsonb) is
  'Auth-bound, idempotent coin grant push. Per event: applied | duplicate | quota | level_ahead | rate_limited | invalid. Returns the derived balance.';

-- 4. Pull coin state ------------------------------------------------------------------------------------------------

create function mazer.mazer_coin_state_v1(p_expected_user_id uuid)
returns jsonb
language plpgsql
security definer
set search_path = ''
stable
as $$
declare
  v_user_id uuid := (select auth.uid());
begin
  if v_user_id is null or p_expected_user_id is distinct from v_user_id then
    raise exception 'mazer_coin_state_v1 account mismatch' using errcode = '28000';
  end if;
  return pg_catalog.jsonb_build_object(
    'balance', (select coalesce(pg_catalog.sum(e.amount), 0)::bigint from mazer.mazer_coin_events e where e.user_id = v_user_id),
    'levels', (
      select coalesce(pg_catalog.jsonb_object_agg(e.level::text, e.n), '{}'::jsonb)
      from (
        select ce.level, pg_catalog.count(*) as n
        from mazer.mazer_coin_events ce
        where ce.user_id = v_user_id
        group by ce.level
      ) e
    )
  );
end;
$$;

revoke all on function mazer.mazer_coin_state_v1(uuid) from public, anon, service_role;
grant execute on function mazer.mazer_coin_state_v1(uuid) to authenticated;

comment on function mazer.mazer_coin_state_v1(uuid) is
  'Auth-bound read of the caller''s derived coin balance and coins banked per level (the quota the client applies).';

-- 5. Push/pull seen markers -----------------------------------------------------------------------------------------

create function mazer.mazer_seen_sync_v1(p_expected_user_id uuid, p_markers jsonb)
returns jsonb
language plpgsql
security definer
set search_path = ''
set lock_timeout = '3s'
as $$
declare
  c_max_markers constant integer := 200;
  c_max_bytes constant integer := 16384;
  c_max_per_user constant integer := 512;
  v_user_id uuid := (select auth.uid());
  v_total integer;
  v_marker jsonb;
  v_id text;
  v_rev integer;
  v_old integer;
  v_status text;
  v_results jsonb := '[]'::jsonb;
begin
  if v_user_id is null or p_expected_user_id is distinct from v_user_id then
    raise exception 'mazer_seen_sync_v1 account mismatch' using errcode = '28000';
  end if;
  if p_markers is null or pg_catalog.jsonb_typeof(p_markers) <> 'array' then
    raise exception 'MAZER_SEEN_BAD_PAYLOAD' using errcode = '22023';
  end if;
  if pg_catalog.octet_length(p_markers::text) > c_max_bytes then
    raise exception 'MAZER_SEEN_PAYLOAD_TOO_LARGE' using errcode = '22023';
  end if;
  if pg_catalog.jsonb_array_length(p_markers) > c_max_markers then
    raise exception 'MAZER_SEEN_BATCH_TOO_LARGE' using errcode = '22023';
  end if;

  perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended('mazer_seen_sync_v1:' || v_user_id::text, 0));

  select pg_catalog.count(*)::integer into v_total from mazer.mazer_seen_markers m where m.user_id = v_user_id;

  for v_marker in select x.value from pg_catalog.jsonb_array_elements(p_markers) as x(value) loop
    v_id := null;
    v_rev := null;
    v_status := null;
    if pg_catalog.jsonb_typeof(v_marker) = 'object' and pg_catalog.jsonb_typeof(v_marker -> 'id') = 'string' then
      v_id := v_marker ->> 'id';
    end if;
    if v_id is null or v_id !~ '^(met/|guide-viewed/)?[A-Za-z0-9][A-Za-z0-9._-]{0,63}$' then
      v_status := 'invalid';
    elsif not (v_marker ? 'revision') then
      v_rev := 1;
    elsif pg_catalog.jsonb_typeof(v_marker -> 'revision') = 'number' and (v_marker ->> 'revision') ~ '^[0-9]{1,4}$'
          and (v_marker ->> 'revision')::integer between 1 and 1000 then
      v_rev := (v_marker ->> 'revision')::integer;
    else
      v_status := 'invalid';
    end if;

    if v_status is null then
      select m.revision into v_old from mazer.mazer_seen_markers m where m.user_id = v_user_id and m.marker_id = v_id;
      if not found then
        if v_total >= c_max_per_user then
          v_status := 'limit';
        else
          insert into mazer.mazer_seen_markers (user_id, marker_id, revision) values (v_user_id, v_id, v_rev)
          on conflict (user_id, marker_id) do update
            set revision = greatest(mazer.mazer_seen_markers.revision, excluded.revision), updated_at = now();
          v_total := v_total + 1;
          v_status := 'added';
        end if;
      elsif v_rev > v_old then
        update mazer.mazer_seen_markers m set revision = v_rev, updated_at = now()
        where m.user_id = v_user_id and m.marker_id = v_id;
        v_status := 'raised';
      else
        v_status := 'unchanged';
      end if;
    end if;

    v_results := v_results || pg_catalog.jsonb_build_array(
      case when v_status = 'invalid' then pg_catalog.jsonb_build_object('status', v_status)
           else pg_catalog.jsonb_build_object('id', v_id, 'status', v_status) end);
  end loop;

  return pg_catalog.jsonb_build_object(
    'markers', (
      select coalesce(pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object('id', m.marker_id, 'revision', m.revision, 'first_seen_at', m.first_seen_at) order by m.marker_id), '[]'::jsonb)
      from mazer.mazer_seen_markers m
      where m.user_id = v_user_id
    ),
    'results', v_results
  );
end;
$$;

revoke all on function mazer.mazer_seen_sync_v1(uuid, jsonb) from public, anon, service_role;
grant execute on function mazer.mazer_seen_sync_v1(uuid, jsonb) to authenticated;

comment on function mazer.mazer_seen_sync_v1(uuid, jsonb) is
  'Auth-bound first-time-card marker push/pull. Union by id, revision = max, never removes. Empty array = pull. Per marker: added | raised | unchanged | limit | invalid.';

-- Postcondition, inside the transaction: any miss (for example a default ACL in schema mazer that the preimage did
-- not capture) aborts the whole apply and nothing is created.
do $postcondition$
declare
  v_table text;
  v_fn text;
begin
  foreach v_table in array array['mazer.mazer_coin_events', 'mazer.mazer_seen_markers'] loop
    if has_table_privilege('anon', v_table, 'select,insert,update,delete,truncate,references,trigger')
       or has_table_privilege('authenticated', v_table, 'select,insert,update,delete,truncate,references,trigger') then
      raise exception 'MAZER_COINSYNC_POSTCONDITION_CLIENT_TABLE_PRIVILEGE %', v_table;
    end if;
    if not has_table_privilege('service_role', v_table, 'select')
       or has_table_privilege('service_role', v_table, 'insert,update,delete,truncate,references,trigger') then
      raise exception 'MAZER_COINSYNC_POSTCONDITION_SERVICE_ROLE %', v_table;
    end if;
    if not (select c.relrowsecurity from pg_catalog.pg_class c where c.oid = v_table::regclass)
       or exists (select 1 from pg_catalog.pg_policy p where p.polrelid = v_table::regclass) then
      raise exception 'MAZER_COINSYNC_POSTCONDITION_RLS %', v_table;
    end if;
  end loop;
  foreach v_fn in array array['mazer.mazer_coin_sync_v1(uuid,jsonb)', 'mazer.mazer_coin_state_v1(uuid)', 'mazer.mazer_seen_sync_v1(uuid,jsonb)'] loop
    if not has_function_privilege('authenticated', v_fn, 'execute')
       or has_function_privilege('anon', v_fn, 'execute')
       or has_function_privilege('service_role', v_fn, 'execute') then
      raise exception 'MAZER_COINSYNC_POSTCONDITION_FUNCTION_ACL %', v_fn;
    end if;
  end loop;
end;
$postcondition$;

commit;
