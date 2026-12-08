-- Help notify, step 1 of 2: everything EXCEPT the outbound trigger and the sweep job.
-- PROPOSED, NOT APPLIED. Draft of 2026-12-07. See README.md in this folder (apply runbook, risks).
--
-- Goal: a player sends a Help message, the row is saved exactly as today, and the owner gets an email
-- (sent by the Edge Function mazer-help-notify, FawxzzyWeb repo). The row stays the source of truth. The
-- email is asynchronous and retryable; a mail failure never loses or blocks a message.
--
-- This file (one transaction, additive, nothing existing is dropped or rewritten):
--   1. mazer.mazer_new_help_ref(): reference code generator, 'MZ-' + 6 characters from
--      ABCDEFGHJKMNPQRSTUVWXYZ23456789 (no 0/O, 1/I/L). Shown to the player and put in the email subject.
--   2. New columns on mazer.mazer_help_requests, all nullable or defaulted so the live v1 RPC keeps
--      inserting unchanged: ref_code (unique), category, platform, standalone, viewport, and the delivery
--      state notify_status / notified_at / notify_attempts / notify_error / notify_claimed_at.
--   3. mazer.mazer_submit_help_request_v2(): v1's validation, rate limits and error codes copied verbatim,
--      plus the new context fields, and p_email may be NULL for a signed-in caller (the server then uses
--      that account's auth.users.email; never a parameter, never echoed). Returns the ref code.
--   4. mazer.mazer_claim_help_notification_v1() / mazer.mazer_finish_help_notification_v1(): the Edge
--      Function's only door. service_role ONLY. Atomic claim, 5 attempts, stuck-sending reclaim after
--      10 minutes, HARD CAPS of 10 emails per rolling hour and 30 per rolling 24 hours.
--   5. Helper functions for step 2 (owner only, nobody else may execute them):
--      mazer.mazer_help_notify_post_v1(id)    : reads the vault secret and uses it ONLY as an HMAC key: queues
--                                               net.http_post with body {"id":"<uuid>"} and two headers,
--                                               x-mazer-notify-ts (unix seconds from clock_timestamp()) and
--                                               x-mazer-notify-sig (hex HMAC-SHA256 of '<id>.<ts>'); the
--                                               secret itself is never sent. No secret, no call.
--      mazer.mazer_help_notify_on_insert_v1() : trigger body; swallows every error so the insert never fails.
--      mazer.mazer_help_notify_sweep_v1()     : retry sweep for the pg_cron job.
--   Step 2 (apply-trigger.sql) creates the AFTER INSERT trigger and the pg_cron job, and is run LAST, after
--   the Edge Function is deployed with its secret and a signed test call succeeded (README, Apply runbook).
--
-- The mazer_submit_help_request_v1 body is NOT touched. The preflight pins md5(prosrc) of the LIVE body
-- (read-only capture 2026-12-08 02:41Z UTC, LF, cr_count 0; the repository text in
-- mazer-help-requests-20261126/apply.sql matches it byte for byte) because v2 shares its advisory lock key
-- ('mazer_help_requests') and its rate-limit counts: if v1 had changed, v2's limits would no longer be
-- shared and this file must be re-reviewed.
--
-- PII: contact_email and message are returned ONLY by the claim function, ONLY to service_role. No error
-- text, notice, log line, pg_net request (body or headers) or cron command contains an email, a message or
-- the secret. The secret value is never in this file: it lives in Vault (name mazer_help_notify_secret) and
-- in the Edge Function environment (MAZER_HELP_NOTIFY_SECRET), both set by the owner from one locally
-- generated value (README). It never leaves the database: pg_net's queue (readable by PUBLIC) holds only a
-- timestamp and a signature for one id.
--
-- Locks: ALTER TABLE takes ACCESS EXCLUSIVE on mazer.mazer_help_requests only (0 rows at capture; a running
-- Help submit holds it for milliseconds). Nothing here locks auth.users. lock_timeout 3s makes a blocked
-- apply fail fast and change nothing.

begin;

set local lock_timeout = '3s';
set local statement_timeout = '15s';

do $preflight$
declare
  c_v1_md5 constant text := 'b4573e0b182fdb1446665ae24454d4ab';
begin
  if to_regnamespace('mazer') is null then
    raise exception 'MAZER_HELP_NOTIFY_PREIMAGE_MISSING_SCHEMA';
  end if;
  if to_regclass('mazer.mazer_help_requests') is null then
    raise exception 'MAZER_HELP_NOTIFY_PREIMAGE_MISSING_TABLE';
  end if;
  if to_regclass('auth.users') is null then
    raise exception 'MAZER_HELP_NOTIFY_PREIMAGE_MISSING_AUTH_USERS';
  end if;
  -- v1 must be the live body this proposal was written against, owned by the table owner.
  if not exists (
    select 1
    from pg_catalog.pg_proc p
    where p.oid = to_regprocedure('mazer.mazer_submit_help_request_v1(text, text, text, integer, text)')
      and pg_catalog.md5(p.prosrc) = c_v1_md5
      and p.proowner = (select c.relowner from pg_catalog.pg_class c where c.oid = 'mazer.mazer_help_requests'::regclass)
  ) then
    raise exception 'MAZER_HELP_NOTIFY_PREIMAGE_V1_CHANGED';
  end if;
  -- New objects only: any function of these names (any signature) means someone already built this.
  if exists (
    select 1
    from pg_catalog.pg_proc p
    where p.pronamespace = 'mazer'::regnamespace
      and p.proname in ('mazer_new_help_ref', 'mazer_submit_help_request_v2',
                        'mazer_claim_help_notification_v1', 'mazer_finish_help_notification_v1',
                        'mazer_help_notify_post_v1', 'mazer_help_notify_on_insert_v1',
                        'mazer_help_notify_sweep_v1')
  ) then
    raise exception 'MAZER_HELP_NOTIFY_PREIMAGE_FUNCTION_EXISTS';
  end if;
  if exists (
    select 1
    from pg_catalog.pg_attribute a
    where a.attrelid = 'mazer.mazer_help_requests'::regclass
      and not a.attisdropped
      and a.attname in ('ref_code', 'category', 'platform', 'standalone', 'viewport', 'notify_status',
                        'notified_at', 'notify_attempts', 'notify_error', 'notify_claimed_at')
  ) then
    raise exception 'MAZER_HELP_NOTIFY_PREIMAGE_COLUMN_EXISTS';
  end if;
  if exists (
    select 1 from pg_catalog.pg_trigger t
    where t.tgrelid = 'mazer.mazer_help_requests'::regclass and not t.tgisinternal
  ) then
    raise exception 'MAZER_HELP_NOTIFY_PREIMAGE_TRIGGER_EXISTS';
  end if;
  -- The helpers call these; a missing extension would only show up at the first insert otherwise.
  if to_regprocedure('net.http_post(text, jsonb, jsonb, jsonb, integer)') is null then
    raise exception 'MAZER_HELP_NOTIFY_PREIMAGE_MISSING_PG_NET';
  end if;
  if to_regclass('vault.decrypted_secrets') is null then
    raise exception 'MAZER_HELP_NOTIFY_PREIMAGE_MISSING_VAULT';
  end if;
  -- The post helper signs every call with pgcrypto's hmac (live: pgcrypto 1.3 in schema extensions). The
  -- helper runs as the table owner, so the owner needs USAGE on the schema and EXECUTE on the function.
  -- Nested ifs: has_*_privilege raises on a missing object, and OR does not guarantee evaluation order.
  if to_regprocedure('extensions.hmac(bytea, bytea, text)') is null then
    raise exception 'MAZER_HELP_NOTIFY_PREIMAGE_MISSING_HMAC';
  end if;
  if not has_schema_privilege(
           (select c.relowner from pg_catalog.pg_class c where c.oid = 'mazer.mazer_help_requests'::regclass),
           'extensions', 'usage')
     or not has_function_privilege(
           (select c.relowner from pg_catalog.pg_class c where c.oid = 'mazer.mazer_help_requests'::regclass),
           'extensions.hmac(bytea, bytea, text)', 'execute') then
    raise exception 'MAZER_HELP_NOTIFY_PREIMAGE_MISSING_HMAC';
  end if;
end;
$preflight$;

-- 1. Reference code generator. Randomness from gen_random_uuid() (core, CSPRNG); the version and variant
-- bytes (6 and 8) are skipped, and bytes >= 248 (= 8 * 31) are rejected so every character is equally
-- likely. 31^6 = 887,503,681 codes. It re-draws when the code is already used (up to 5 draws); every
-- function insert holds the 'mazer_help_requests' advisory lock, so two submits cannot pick the same code
-- between the check and the insert, and the unique index is the final backstop.
create function mazer.mazer_new_help_ref()
returns text
language plpgsql
volatile
set search_path = ''
as $$
declare
  c_alphabet constant text := 'ABCDEFGHJKMNPQRSTUVWXYZ23456789';
  v_ref text;
  v_bytes bytea;
  v_byte integer;
  v_draw integer := 0;
begin
  loop
    v_draw := v_draw + 1;
    v_ref := 'MZ-';
    while pg_catalog.char_length(v_ref) < 9 loop
      v_bytes := pg_catalog.uuid_send(pg_catalog.gen_random_uuid());
      for i in 0..15 loop
        continue when i in (6, 8);
        v_byte := pg_catalog.get_byte(v_bytes, i);
        continue when v_byte >= 248;
        v_ref := v_ref || pg_catalog.substr(c_alphabet, (v_byte % 31) + 1, 1);
        exit when pg_catalog.char_length(v_ref) = 9;
      end loop;
    end loop;
    exit when v_draw >= 5
      or not exists (select 1 from mazer.mazer_help_requests h where h.ref_code = v_ref);
  end loop;
  return v_ref;
end;
$$;

revoke all on function mazer.mazer_new_help_ref() from public, anon, authenticated, service_role;

-- 2. New columns. Added without a default first and back-filled, so existing rows (0 at capture) get a
-- code without a volatile-default table rewrite; then the default and NOT NULL are set.
alter table mazer.mazer_help_requests
  add column ref_code text,
  add column category text,
  add column platform text,
  add column standalone boolean,
  add column viewport text,
  add column notify_status text not null default 'pending',
  add column notified_at timestamptz,
  add column notify_attempts smallint not null default 0,
  add column notify_error text,
  add column notify_claimed_at timestamptz;

update mazer.mazer_help_requests set ref_code = mazer.mazer_new_help_ref() where ref_code is null;

alter table mazer.mazer_help_requests
  alter column ref_code set default mazer.mazer_new_help_ref(),
  alter column ref_code set not null,
  add constraint mazer_help_requests_ref_code_check
    check (ref_code ~ '^MZ-[ABCDEFGHJKMNPQRSTUVWXYZ23456789]{6}$'),
  add constraint mazer_help_requests_category_check
    check (category is null or category in ('bug', 'question', 'idea', 'other')),
  add constraint mazer_help_requests_platform_check
    check (platform is null or platform in ('ios', 'android', 'desktop', 'other')),
  add constraint mazer_help_requests_viewport_check
    check (viewport is null or viewport ~ '^[0-9]{2,5}x[0-9]{2,5}$'),
  add constraint mazer_help_requests_notify_status_check
    check (notify_status in ('pending', 'sending', 'sent', 'failed', 'skipped')),
  add constraint mazer_help_requests_notify_attempts_check
    check (notify_attempts between 0 and 5),
  add constraint mazer_help_requests_notify_error_check
    check (notify_error is null or notify_error ~ '^[A-Z0-9_]{1,64}$'),
  add constraint mazer_help_requests_notified_at_check
    check ((notify_status = 'sent') = (notified_at is not null)),
  add constraint mazer_help_requests_notify_claimed_at_check
    check (notify_status <> 'sending' or notify_claimed_at is not null);

create unique index mazer_help_requests_ref_code_key
  on mazer.mazer_help_requests (ref_code);
-- The sweep reads undelivered rows oldest first; the caps read sent rows by notified_at.
create index mazer_help_requests_notify_queue_idx
  on mazer.mazer_help_requests (created_at)
  where notify_status in ('pending', 'sending', 'failed');
create index mazer_help_requests_notify_sent_idx
  on mazer.mazer_help_requests (notified_at)
  where notify_status = 'sent';

-- 3. Submit v2. The validation, the rate limits, the two-pass count and the advisory lock key are v1's,
-- copied unchanged (v1 and v2 share one budget because they count the same rows under the same lock).
-- New: p_email may be NULL (or blank) for a signed-in caller -> that account's email from auth.users;
-- a guest must send a valid email. Category / platform / standalone / viewport are best effort: an
-- unusable value becomes NULL, never an error. Returns {"status":"saved","ref":"MZ-XXXXXX"}.
create function mazer.mazer_submit_help_request_v2(
  p_email text,
  p_message text,
  p_category text default null,
  p_build_id text default null,
  p_player_level integer default null,
  p_game_mode text default null,
  p_platform text default null,
  p_standalone boolean default null,
  p_viewport text default null
)
returns jsonb
language plpgsql
security definer
set search_path = ''
set lock_timeout = '3s'
volatile
as $$
declare
  v_uid uuid := auth.uid();
  v_email text;
  v_email_key text;
  v_message text;
  v_build text;
  v_level integer;
  v_mode text;
  v_category text;
  v_platform text;
  v_viewport text;
  v_ref text;
  -- Limits (v1's values; change only with a new function version).
  c_user_hour_limit constant integer := 3;
  c_user_day_limit constant integer := 10;
  c_email_hour_limit constant integer := 3;
  c_email_day_limit constant integer := 10;
  c_guest_hour_limit constant integer := 30;
  c_global_hour_limit constant integer := 90;
  v_user_hour_count integer;
  v_user_hour_oldest timestamptz;
  v_user_day_count integer;
  v_user_day_oldest timestamptz;
  v_email_hour_count integer;
  v_email_hour_oldest timestamptz;
  v_email_day_count integer;
  v_email_day_oldest timestamptz;
  v_guest_hour_count integer;
  v_guest_hour_oldest timestamptz;
  v_global_hour_count integer;
  v_global_hour_oldest timestamptz;
  v_limited boolean;
  v_retry integer;
begin
  -- Email: a typed address wins; blank or NULL from a signed-in caller falls back to the account email.
  -- Either way it must pass v1's rules (same as the table CHECK). The value is never echoed.
  v_email := nullif(pg_catalog.btrim(p_email, E' \t\r\n'), '');
  if v_email is null and v_uid is not null then
    select pg_catalog.btrim(u.email, E' \t\r\n') into v_email from auth.users u where u.id = v_uid;
  end if;
  if v_email is null
     or pg_catalog.char_length(v_email) < 3
     or pg_catalog.char_length(v_email) > 254 then
    raise exception 'MAZER_HELP_BAD_EMAIL' using errcode = '22023';
  end if;
  if v_email !~ '^[^[:space:][:cntrl:]@]+@[^[:space:][:cntrl:]@]+\.[^[:space:][:cntrl:]@]+$' then
    raise exception 'MAZER_HELP_BAD_EMAIL' using errcode = '22023';
  end if;
  v_email_key := pg_catalog.lower(v_email);

  -- Message: required, trimmed, 1..2000 characters (characters, not bytes).
  v_message := nullif(pg_catalog.btrim(p_message, E' \t\r\n'), '');
  if v_message is null then
    raise exception 'MAZER_HELP_MESSAGE_EMPTY' using errcode = '22023';
  end if;
  if pg_catalog.char_length(v_message) > 2000 then
    raise exception 'MAZER_HELP_MESSAGE_TOO_LONG' using errcode = '22001';
  end if;

  -- Context is best effort: an unusable value becomes NULL, it never loses the message.
  v_build := case when p_build_id ~ '^[A-Za-z0-9._+-]{1,64}$' then p_build_id else null end;
  v_level := case when p_player_level between 0 and 1000000 then p_player_level else null end;
  v_mode := case when p_game_mode ~ '^[a-z][a-z0-9_]{0,31}$' then p_game_mode else null end;
  v_category := case when pg_catalog.lower(pg_catalog.btrim(p_category)) in ('bug', 'question', 'idea', 'other')
                     then pg_catalog.lower(pg_catalog.btrim(p_category)) else null end;
  v_platform := case when pg_catalog.lower(pg_catalog.btrim(p_platform)) in ('ios', 'android', 'desktop', 'other')
                     then pg_catalog.lower(pg_catalog.btrim(p_platform)) else null end;
  v_viewport := case when p_viewport ~ '^[0-9]{2,5}x[0-9]{2,5}$' then p_viewport else null end;

  -- Pass 1 counts without a lock: when a limit is already used up it answers at once, so a flood is
  -- refused without queueing on the lock. Pass 2 takes one transaction advisory lock for every submission
  -- and counts again (a new snapshot, so it sees every message committed before the lock was granted);
  -- only pass 2 decides, so the counts that let a message in are exact. Same key as v1.
  for v_pass in 1..2 loop
    if v_pass = 2 then
      perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended('mazer_help_requests', 0));
    end if;
    v_limited := false;
    v_retry := 0;

    select
      count(*) filter (where v_uid is not null and h.user_id = v_uid and h.created_at > pg_catalog.now() - interval '1 hour'),
      min(h.created_at) filter (where v_uid is not null and h.user_id = v_uid and h.created_at > pg_catalog.now() - interval '1 hour'),
      count(*) filter (where v_uid is not null and h.user_id = v_uid),
      min(h.created_at) filter (where v_uid is not null and h.user_id = v_uid),
      count(*) filter (where pg_catalog.lower(h.contact_email) = v_email_key and h.created_at > pg_catalog.now() - interval '1 hour'),
      min(h.created_at) filter (where pg_catalog.lower(h.contact_email) = v_email_key and h.created_at > pg_catalog.now() - interval '1 hour'),
      count(*) filter (where pg_catalog.lower(h.contact_email) = v_email_key),
      min(h.created_at) filter (where pg_catalog.lower(h.contact_email) = v_email_key),
      count(*) filter (where h.user_id is null and h.created_at > pg_catalog.now() - interval '1 hour'),
      min(h.created_at) filter (where h.user_id is null and h.created_at > pg_catalog.now() - interval '1 hour'),
      count(*) filter (where h.created_at > pg_catalog.now() - interval '1 hour'),
      min(h.created_at) filter (where h.created_at > pg_catalog.now() - interval '1 hour')
      into v_user_hour_count, v_user_hour_oldest, v_user_day_count, v_user_day_oldest,
           v_email_hour_count, v_email_hour_oldest, v_email_day_count, v_email_day_oldest,
           v_guest_hour_count, v_guest_hour_oldest, v_global_hour_count, v_global_hour_oldest
    from mazer.mazer_help_requests h
    where h.created_at > pg_catalog.now() - interval '24 hours';

    -- Over any limit: answer with the LONGEST wait among the limits that are used up.
    if v_uid is not null and v_user_hour_count >= c_user_hour_limit then
      v_limited := true;
      v_retry := greatest(v_retry,
        ceil(extract(epoch from (v_user_hour_oldest + interval '1 hour' - pg_catalog.now())))::integer);
    end if;
    if v_uid is not null and v_user_day_count >= c_user_day_limit then
      v_limited := true;
      v_retry := greatest(v_retry,
        ceil(extract(epoch from (v_user_day_oldest + interval '24 hours' - pg_catalog.now())))::integer);
    end if;
    if v_email_hour_count >= c_email_hour_limit then
      v_limited := true;
      v_retry := greatest(v_retry,
        ceil(extract(epoch from (v_email_hour_oldest + interval '1 hour' - pg_catalog.now())))::integer);
    end if;
    if v_email_day_count >= c_email_day_limit then
      v_limited := true;
      v_retry := greatest(v_retry,
        ceil(extract(epoch from (v_email_day_oldest + interval '24 hours' - pg_catalog.now())))::integer);
    end if;
    if v_uid is null and v_guest_hour_count >= c_guest_hour_limit then
      v_limited := true;
      v_retry := greatest(v_retry,
        ceil(extract(epoch from (v_guest_hour_oldest + interval '1 hour' - pg_catalog.now())))::integer);
    end if;
    if v_global_hour_count >= c_global_hour_limit then
      v_limited := true;
      v_retry := greatest(v_retry,
        ceil(extract(epoch from (v_global_hour_oldest + interval '1 hour' - pg_catalog.now())))::integer);
    end if;
    if v_limited then
      return pg_catalog.jsonb_build_object('status', 'rate_limited', 'retry_after_seconds', greatest(1, v_retry));
    end if;
  end loop;

  insert into mazer.mazer_help_requests
    (user_id, contact_email, message, build_id, player_level, game_mode, category, platform, standalone, viewport)
  values
    (v_uid, v_email, v_message, v_build, v_level, v_mode, v_category, v_platform, p_standalone, v_viewport)
  returning ref_code into v_ref;

  return pg_catalog.jsonb_build_object('status', 'saved', 'ref', v_ref);
end;
$$;

revoke all on function mazer.mazer_submit_help_request_v2(text, text, text, text, integer, text, text, boolean, text) from public, anon, authenticated, service_role;
grant execute on function mazer.mazer_submit_help_request_v2(text, text, text, text, integer, text, text, boolean, text) to anon, authenticated;

comment on function mazer.mazer_submit_help_request_v2(text, text, text, text, integer, text, text, boolean, text) is
  'Saves one Help message for a guest or the signed-in caller (user id from auth.uid() only). p_email may be NULL for a signed-in caller: the account email is used, never echoed. Errors: MAZER_HELP_BAD_EMAIL (22023), MAZER_HELP_MESSAGE_EMPTY (22023), MAZER_HELP_MESSAGE_TOO_LONG (22001). Returns {"status":"saved","ref":"MZ-XXXXXX"} or {"status":"rate_limited","retry_after_seconds":n}. Limits shared with v1: 3/hour and 10/24h per user and per email, 30/hour for all guests, 90/hour for everyone.';

-- 4a. Claim. One advisory lock ('mazer_help_notify') serialises every claim, so the cap counts are exact;
-- the row lock (FOR UPDATE) makes two claims of the same row resolve to one winner.
-- Cap counting (decided, see README): a row uses a slot when it is 'sent' with notified_at in the window,
-- or 'sending' / 'failed' with notify_claimed_at in the window (a failed attempt may still have been
-- accepted by the mail provider, and an in-flight one will be). The row being claimed is not counted (after
-- the claim it counts once). Over a cap the row is left exactly as it was.
create function mazer.mazer_claim_help_notification_v1(p_id uuid)
returns jsonb
language plpgsql
security definer
set search_path = ''
set lock_timeout = '3s'
volatile
as $$
declare
  c_max_attempts constant integer := 5;
  c_stuck_after constant interval := interval '10 minutes';
  c_hour_cap constant integer := 10;
  c_day_cap constant integer := 30;
  v_row mazer.mazer_help_requests%rowtype;
  v_hour_count integer;
  v_hour_oldest timestamptz;
  v_day_count integer;
  v_day_oldest timestamptz;
  v_retry integer := 0;
  v_capped boolean := false;
begin
  if p_id is null then
    return pg_catalog.jsonb_build_object('status', 'skip', 'reason', 'not_found');
  end if;

  perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended('mazer_help_notify', 0));

  select h.* into v_row from mazer.mazer_help_requests h where h.id = p_id for update;
  if not found then
    return pg_catalog.jsonb_build_object('status', 'skip', 'reason', 'not_found');
  end if;
  if v_row.notify_status = 'sent' then
    return pg_catalog.jsonb_build_object('status', 'skip', 'reason', 'already_sent');
  end if;
  if v_row.notify_status = 'skipped' then
    return pg_catalog.jsonb_build_object('status', 'skip', 'reason', 'skipped');
  end if;
  if v_row.notify_status = 'sending' and v_row.notify_claimed_at > pg_catalog.now() - c_stuck_after then
    return pg_catalog.jsonb_build_object('status', 'skip', 'reason', 'in_progress');
  end if;
  if v_row.notify_attempts >= c_max_attempts then
    -- A row stuck in 'sending' on its last attempt is closed as failed so it stops looking in flight.
    if v_row.notify_status = 'sending' then
      update mazer.mazer_help_requests
         set notify_status = 'failed', notify_error = 'STUCK_SENDING'
       where id = p_id;
    end if;
    return pg_catalog.jsonb_build_object('status', 'skip', 'reason', 'attempts_exhausted');
  end if;

  select
    count(*) filter (where s.ts > pg_catalog.now() - interval '1 hour'),
    min(s.ts) filter (where s.ts > pg_catalog.now() - interval '1 hour'),
    count(*),
    min(s.ts)
    into v_hour_count, v_hour_oldest, v_day_count, v_day_oldest
  from (
    select case when h.notify_status = 'sent' then h.notified_at else h.notify_claimed_at end as ts
    from mazer.mazer_help_requests h
    where h.id <> p_id
      and ((h.notify_status = 'sent' and h.notified_at > pg_catalog.now() - interval '24 hours')
        or (h.notify_status in ('sending', 'failed') and h.notify_claimed_at > pg_catalog.now() - interval '24 hours'))
  ) s;

  if v_hour_count >= c_hour_cap then
    v_capped := true;
    v_retry := greatest(v_retry,
      ceil(extract(epoch from (v_hour_oldest + interval '1 hour' - pg_catalog.now())))::integer);
  end if;
  if v_day_count >= c_day_cap then
    v_capped := true;
    v_retry := greatest(v_retry,
      ceil(extract(epoch from (v_day_oldest + interval '24 hours' - pg_catalog.now())))::integer);
  end if;
  if v_capped then
    return pg_catalog.jsonb_build_object('status', 'capped', 'retry_after_seconds', greatest(1, v_retry));
  end if;

  update mazer.mazer_help_requests
     set notify_status = 'sending',
         notify_attempts = notify_attempts + 1,
         notify_claimed_at = pg_catalog.now()
   where id = p_id;

  return pg_catalog.jsonb_build_object(
    'status', 'claimed',
    'row', pg_catalog.jsonb_build_object(
      'ref_code', v_row.ref_code,
      'category', v_row.category,
      'message', v_row.message,
      'contact_email', v_row.contact_email,
      'signed_in', v_row.user_id is not null,
      'user_id', v_row.user_id,
      'player_level', v_row.player_level,
      'game_mode', v_row.game_mode,
      'build_id', v_row.build_id,
      'platform', v_row.platform,
      'standalone', v_row.standalone,
      'viewport', v_row.viewport,
      'created_at', v_row.created_at));
end;
$$;

revoke all on function mazer.mazer_claim_help_notification_v1(uuid) from public, anon, authenticated, service_role;
grant execute on function mazer.mazer_claim_help_notification_v1(uuid) to service_role;

comment on function mazer.mazer_claim_help_notification_v1(uuid) is
  'Edge Function mazer-help-notify only (service_role). Claims one Help row for its notification email. Returns {"status":"claimed","row":{...}} (row holds PII: never log it), {"status":"skip","reason":"already_sent|not_found|attempts_exhausted|in_progress|skipped"} or {"status":"capped","retry_after_seconds":n}. Max 5 attempts; sending older than 10 minutes is claimable again; caps 10 per rolling hour and 30 per rolling 24 hours.';

-- 4b. Finish. Only a row that is 'sending' changes; a late or repeated call is a no-op. The error is a
-- code, never provider text: anything that is not ^[A-Z0-9_]{1,64}$ is stored as UNKNOWN.
create function mazer.mazer_finish_help_notification_v1(p_id uuid, p_ok boolean, p_error text)
returns void
language plpgsql
security definer
set search_path = ''
set lock_timeout = '3s'
volatile
as $$
begin
  if p_id is null then
    return;
  end if;
  if coalesce(p_ok, false) then
    update mazer.mazer_help_requests
       set notify_status = 'sent', notified_at = pg_catalog.now(), notify_error = null
     where id = p_id and notify_status = 'sending';
  else
    update mazer.mazer_help_requests
       set notify_status = 'failed',
           notify_error = case when p_error ~ '^[A-Z0-9_]{1,64}$' then p_error else 'UNKNOWN' end
     where id = p_id and notify_status = 'sending';
  end if;
end;
$$;

revoke all on function mazer.mazer_finish_help_notification_v1(uuid, boolean, text) from public, anon, authenticated, service_role;
grant execute on function mazer.mazer_finish_help_notification_v1(uuid, boolean, text) to service_role;

comment on function mazer.mazer_finish_help_notification_v1(uuid, boolean, text) is
  'Edge Function mazer-help-notify only (service_role). Marks a sending row sent (p_ok) or failed with an error CODE (^[A-Z0-9_]{1,64}$, otherwise UNKNOWN). No-op unless the row is sending.';

-- 5a. Queue one notify call. Body is {"id":"<uuid>"} and nothing else, so the pg_net tables never hold
-- PII. The secret is read here (never passed in, never in a cron command) and used only as the HMAC key;
-- no secret, no call. Signed request (contract amendment 2026-12-07): ts = integer unix seconds at post
-- time from clock_timestamp() (NOT now(): a sweep posts several rows in one transaction, and each post
-- gets its own time), sig = lowercase hex HMAC-SHA256(key = secret as UTF-8, message = '<id>.<ts>' as
-- UTF-8), id exactly as the body serialises it (canonical lowercase uuid text). The Edge Function
-- accepts |now - ts| <= 300 s, so a queue row read by anyone yields only one id's signature, briefly.
create function mazer.mazer_help_notify_post_v1(p_id uuid)
returns bigint
language plpgsql
security definer
set search_path = ''
set lock_timeout = '3s'
volatile
as $$
declare
  v_secret text;
  v_ts text;
  v_sig text;
begin
  if p_id is null then
    return null;
  end if;
  select s.decrypted_secret into v_secret
  from vault.decrypted_secrets s
  where s.name = 'mazer_help_notify_secret';
  if v_secret is null or v_secret = '' then
    return null;
  end if;
  v_ts := pg_catalog.floor(extract(epoch from pg_catalog.clock_timestamp()))::bigint::text;
  v_sig := pg_catalog.encode(
    extensions.hmac(
      pg_catalog.convert_to(p_id::text || '.' || v_ts, 'UTF8'),
      pg_catalog.convert_to(v_secret, 'UTF8'),
      'sha256'),
    'hex');
  return net.http_post(
    url := 'https://bxtcuhkotumitoqtrcej.supabase.co/functions/v1/mazer-help-notify',
    body := pg_catalog.jsonb_build_object('id', p_id),
    params := '{}'::jsonb,
    headers := pg_catalog.jsonb_build_object(
      'Content-Type', 'application/json',
      'x-mazer-notify-ts', v_ts,
      'x-mazer-notify-sig', v_sig),
    timeout_milliseconds := 10000);
end;
$$;

revoke all on function mazer.mazer_help_notify_post_v1(uuid) from public, anon, authenticated, service_role;

-- 5b. Trigger body (the trigger itself is created by apply-trigger.sql). Every error is swallowed, so a
-- pg_net or vault problem can never fail or roll back the insert: the row stays 'pending' and the sweep
-- retries it. The log line carries the SQLSTATE only.
create function mazer.mazer_help_notify_on_insert_v1()
returns trigger
language plpgsql
security definer
set search_path = ''
volatile
as $$
begin
  begin
    perform mazer.mazer_help_notify_post_v1(new.id);
  exception when others then
    raise log 'MAZER_HELP_NOTIFY_ENQUEUE_FAILED sqlstate=%', sqlstate;
  end;
  return null;
end;
$$;

revoke all on function mazer.mazer_help_notify_on_insert_v1() from public, anon, authenticated, service_role;

-- 5c. Sweep for the pg_cron job: up to 5 undelivered rows, oldest first, created in the last 3 days and at
-- least 2 minutes ago (the insert trigger already queued a fresh row): pending or failed with attempts < 5,
-- or sending for over 10 minutes at ANY attempt count, so a row stuck in sending on its 5th attempt is
-- posted once more and the claim closes it as failed / STUCK_SENDING (it then has 5 attempts and is never
-- swept again). Over a cap the Edge Function answers capped and the row waits. Every post goes through
-- post_v1, which computes a fresh ts and signature for that call.
create function mazer.mazer_help_notify_sweep_v1()
returns integer
language plpgsql
security definer
set search_path = ''
set lock_timeout = '3s'
volatile
as $$
declare
  v_id uuid;
  v_posted integer := 0;
begin
  for v_id in
    select h.id
    from mazer.mazer_help_requests h
    where h.created_at > pg_catalog.now() - interval '3 days'
      and h.created_at < pg_catalog.now() - interval '2 minutes'
      and ((h.notify_status in ('pending', 'failed') and h.notify_attempts < 5)
        or (h.notify_status = 'sending' and h.notify_claimed_at < pg_catalog.now() - interval '10 minutes'))
    order by h.created_at, h.id
    limit 5
  loop
    begin
      if mazer.mazer_help_notify_post_v1(v_id) is not null then
        v_posted := v_posted + 1;
      end if;
    exception when others then
      raise log 'MAZER_HELP_NOTIFY_SWEEP_POST_FAILED sqlstate=%', sqlstate;
    end;
  end loop;
  return v_posted;
end;
$$;

revoke all on function mazer.mazer_help_notify_sweep_v1() from public, anon, authenticated, service_role;

-- Post-image assertions: abort the whole transaction if the result is not what the proposal says.
do $postimage$
declare
  v_owner oid := (select c.relowner from pg_catalog.pg_class c where c.oid = 'mazer.mazer_help_requests'::regclass);
  v_fn text;
  v_ref text;
begin
  -- v1 untouched and still callable by guests and players.
  if not exists (
    select 1 from pg_catalog.pg_proc p
    where p.oid = to_regprocedure('mazer.mazer_submit_help_request_v1(text, text, text, integer, text)')
      and pg_catalog.md5(p.prosrc) = 'b4573e0b182fdb1446665ae24454d4ab'
  )
    or has_function_privilege('public', 'mazer.mazer_submit_help_request_v1(text, text, text, integer, text)', 'execute')
    or not has_function_privilege('anon', 'mazer.mazer_submit_help_request_v1(text, text, text, integer, text)', 'execute')
    or not has_function_privilege('authenticated', 'mazer.mazer_submit_help_request_v1(text, text, text, integer, text)', 'execute')
  then
    raise exception 'MAZER_HELP_NOTIFY_POSTIMAGE_V1_CHANGED';
  end if;
  -- v2: guests and players, not public, not service_role.
  if has_function_privilege('public', 'mazer.mazer_submit_help_request_v2(text, text, text, text, integer, text, text, boolean, text)', 'execute')
    or has_function_privilege('service_role', 'mazer.mazer_submit_help_request_v2(text, text, text, text, integer, text, text, boolean, text)', 'execute')
    or not has_function_privilege('anon', 'mazer.mazer_submit_help_request_v2(text, text, text, text, integer, text, text, boolean, text)', 'execute')
    or not has_function_privilege('authenticated', 'mazer.mazer_submit_help_request_v2(text, text, text, text, integer, text, text, boolean, text)', 'execute')
  then
    raise exception 'MAZER_HELP_NOTIFY_POSTIMAGE_V2_ACL';
  end if;
  -- Claim and finish: service_role only.
  foreach v_fn in array array['mazer.mazer_claim_help_notification_v1(uuid)', 'mazer.mazer_finish_help_notification_v1(uuid, boolean, text)'] loop
    if has_function_privilege('public', v_fn, 'execute')
      or has_function_privilege('anon', v_fn, 'execute')
      or has_function_privilege('authenticated', v_fn, 'execute')
      or not has_function_privilege('service_role', v_fn, 'execute')
    then
      raise exception 'MAZER_HELP_NOTIFY_POSTIMAGE_WORKER_ACL';
    end if;
  end loop;
  -- Helpers: nobody but the owner.
  foreach v_fn in array array['mazer.mazer_new_help_ref()', 'mazer.mazer_help_notify_post_v1(uuid)', 'mazer.mazer_help_notify_on_insert_v1()', 'mazer.mazer_help_notify_sweep_v1()'] loop
    if has_function_privilege('public', v_fn, 'execute')
      or has_function_privilege('anon', v_fn, 'execute')
      or has_function_privilege('authenticated', v_fn, 'execute')
      or has_function_privilege('service_role', v_fn, 'execute')
    then
      raise exception 'MAZER_HELP_NOTIFY_POSTIMAGE_HELPER_ACL';
    end if;
  end loop;
  -- Shape: owner = table owner, empty search_path; every definer except the trigger body has lock_timeout;
  -- the generator is the only invoker function and is volatile.
  if (select count(*) from pg_catalog.pg_proc p
      where p.pronamespace = 'mazer'::regnamespace
        and p.proname in ('mazer_submit_help_request_v2', 'mazer_claim_help_notification_v1',
                          'mazer_finish_help_notification_v1', 'mazer_help_notify_post_v1',
                          'mazer_help_notify_sweep_v1')
        and p.prosecdef and p.proowner = v_owner and p.provolatile = 'v'
        and p.proconfig @> array['search_path=""', 'lock_timeout=3s']) <> 5
    or not exists (select 1 from pg_catalog.pg_proc p
      where p.oid = 'mazer.mazer_help_notify_on_insert_v1()'::regprocedure
        and p.prosecdef and p.proowner = v_owner and p.proconfig @> array['search_path=""'])
    or not exists (select 1 from pg_catalog.pg_proc p
      where p.oid = 'mazer.mazer_new_help_ref()'::regprocedure
        and not p.prosecdef and p.proowner = v_owner and p.provolatile = 'v'
        and p.proconfig @> array['search_path=""'])
  then
    raise exception 'MAZER_HELP_NOTIFY_POSTIMAGE_FUNCTION_SHAPE';
  end if;
  -- Table privileges unchanged: clients nothing; service_role select + delete, UPDATE on status columns only.
  if has_table_privilege('anon', 'mazer.mazer_help_requests', 'select,insert,update,delete,truncate,references,trigger')
    or has_table_privilege('authenticated', 'mazer.mazer_help_requests', 'select,insert,update,delete,truncate,references,trigger')
    or has_any_column_privilege('anon', 'mazer.mazer_help_requests', 'select,insert,update,references')
    or has_any_column_privilege('authenticated', 'mazer.mazer_help_requests', 'select,insert,update,references')
  then
    raise exception 'MAZER_HELP_NOTIFY_POSTIMAGE_CLIENT_TABLE_PRIVILEGE';
  end if;
  if not has_table_privilege('service_role', 'mazer.mazer_help_requests', 'select')
    or has_table_privilege('service_role', 'mazer.mazer_help_requests', 'insert,update,truncate,references,trigger')
    or has_column_privilege('service_role', 'mazer.mazer_help_requests', 'notify_status', 'update')
    or has_column_privilege('service_role', 'mazer.mazer_help_requests', 'notified_at', 'update')
    or has_column_privilege('service_role', 'mazer.mazer_help_requests', 'ref_code', 'update')
    or not has_column_privilege('service_role', 'mazer.mazer_help_requests', 'status', 'update')
  then
    raise exception 'MAZER_HELP_NOTIFY_POSTIMAGE_SERVICE_ROLE_PRIVILEGE';
  end if;
  if not (select c.relrowsecurity from pg_catalog.pg_class c where c.oid = 'mazer.mazer_help_requests'::regclass)
    or exists (select 1 from pg_catalog.pg_policy where polrelid = 'mazer.mazer_help_requests'::regclass)
  then
    raise exception 'MAZER_HELP_NOTIFY_POSTIMAGE_RLS';
  end if;
  -- Columns: ref_code NOT NULL with the generator default and a unique index; notify state defaulted.
  if not exists (
    select 1 from pg_catalog.pg_attribute a join pg_catalog.pg_attrdef d on d.adrelid = a.attrelid and d.adnum = a.attnum
    where a.attrelid = 'mazer.mazer_help_requests'::regclass and a.attname = 'ref_code' and a.attnotnull
      and pg_catalog.pg_get_expr(d.adbin, d.adrelid) = 'mazer.mazer_new_help_ref()'
  )
    or not exists (select 1 from pg_catalog.pg_index i
      where i.indexrelid = to_regclass('mazer.mazer_help_requests_ref_code_key') and i.indisunique)
    or (select count(*) from pg_catalog.pg_attribute a
        where a.attrelid = 'mazer.mazer_help_requests'::regclass and not a.attisdropped
          and a.attname in ('notify_status', 'notify_attempts') and a.attnotnull and a.atthasdef) <> 2
    or exists (select 1 from mazer.mazer_help_requests h where h.ref_code is null)
  then
    raise exception 'MAZER_HELP_NOTIFY_POSTIMAGE_COLUMNS';
  end if;
  -- No trigger yet: step 2 creates it.
  if exists (select 1 from pg_catalog.pg_trigger t
             where t.tgrelid = 'mazer.mazer_help_requests'::regclass and not t.tgisinternal) then
    raise exception 'MAZER_HELP_NOTIFY_POSTIMAGE_UNEXPECTED_TRIGGER';
  end if;
  -- The generator produces well-formed codes.
  for i in 1..50 loop
    v_ref := mazer.mazer_new_help_ref();
    if v_ref !~ '^MZ-[ABCDEFGHJKMNPQRSTUVWXYZ23456789]{6}$' then
      raise exception 'MAZER_HELP_NOTIFY_POSTIMAGE_REF_FORMAT';
    end if;
  end loop;
end;
$postimage$;

commit;
