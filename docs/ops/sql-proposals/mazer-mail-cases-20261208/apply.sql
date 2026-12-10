-- Mazer Mail cases v1 (MAZER-MSG-004): the database half of "Help / Feedback becomes a case with a thread".
-- PROPOSED, NOT APPLIED. Draft of 2026-12-08. See README.md in this folder and the contract (MAZER-MSG-001..007).
--
-- Shape (one transaction, NEW objects only, nothing existing is altered; mazer.mazer_help_requests and
-- mazer.mazer_submit_help_request_v1 are NOT touched):
--   Tables
--     mazer.mazer_mail_cases     one row per case (Help or Feedback). Internal uuid key; the short id the player
--                                sees (case_no, H-/F- + 6 Crockford base32 chars) is a unique column, never a key
--                                and never a credential. user_id is NULL for a guest and is deleted with the account
--                                (ON DELETE CASCADE). A signed-in case stores NO email (CHECK). A guest case stores a
--                                one-time contact email, deleted when the case is resolved/noted (CHECK) and 30 days
--                                after it was sent (owner-run scrub function).
--     mazer.mazer_mail_messages  the thread: sender player|team, body 1..600 characters, plain text, already cleaned.
--   Clients (anon, authenticated, public) get NO table privilege; RLS is on with NO policy. Everything goes through
--   SECURITY DEFINER functions (search_path '', lock_timeout 3s) that take the user from auth.uid() only.
--   Functions
--     mazer_mail_submit_case_v1   anon + authenticated   submit a case (guest needs a contact email; signed-in must not)
--     mazer_mail_inbox_v1         authenticated          own cases and their latest messages, capped
--     mazer_mail_summary_v1       authenticated          counts and the latest team activity time (for the unread marker)
--     mazer_mail_follow_up_v1     authenticated          player reply; reopens a Resolved / Noted / Replied case; brings a cleared case back
--     mazer_mail_clear_case_v1    authenticated          player "Clear": HIDE one of the caller's own cases (needs the team_seq the inbox returned)
--     mazer_mail_clear_all_v1     authenticated          player "Clear all": hide the caller's own cases listed in a case_no -> team_seq map
--     mazer_mail_owner_reply_v1   service_role only      team reply and/or status change (clears the guest email on close)
--     mazer_mail_owner_scrub_v1   service_role only      retention: guest emails older than 30 days, closed cases older than 180 days
--     mazer_mail_clean_text_v1    nobody (owner only)    text cleaner: NFC, strips control/bidi/zero-width characters
--     mazer_mail_new_case_no_v1   nobody (owner only)    random case id generator
--     mazer_mail_norm_case_no_v1  nobody (owner only)    case id normaliser (lower case, spaces, hyphen, o/i/l)
--
-- CLEAR IS A HIDE, NOT A DELETE: mazer_mail_cases.player_hidden_at (signed-in cases only) removes a case from the
-- player's own inbox and summary. The row, its thread and its status stay for the owner until normal retention; an open
-- case stays open on our side. A hidden case comes back when a TEAM message is added after the hide (a reply is never
-- missed) and when the player replies to it. The player can only hide their own cases (auth.uid()); no table access.
-- COMMIT-ORDER-SAFE GUARD (no timestamps): mazer_mail_cases.team_seq counts the team MESSAGES added to a case. It is
-- bumped inside the owner reply, in the same UPDATE of the case row that the reply holds FOR UPDATE. The inbox returns each
-- case's team_seq; Clear sends it back and takes the same row FOR UPDATE: it hides only when the case's current team_seq
-- is still <= what the client saw, otherwise it answers {status:'newer_message'} and hides nothing. The hide records the
-- team_seq it covered (player_hidden_team_seq); the case is visible when never hidden or team_seq > that value. Because
-- the row lock orders the two writers and the seq is read after the lock, a reply that commits after the player's read
-- can never be hidden, whatever its transaction start time was. A missing or malformed cursor is refused, never defaulted.
--
-- EMAIL IS PII. Stored as typed (trimmed only), NEVER echoed: no error message, notice or return value contains it.
-- Every value is validated BEFORE the insert with the same rules as the table CHECKs, so a CHECK violation (whose
-- DETAIL would echo the whole row to the caller and the server log) cannot be reached through a client function.
-- MESSAGE TEXT IS UNTRUSTED PLAIN TEXT: any viewer must escape it (HTML-escape; neutralise a leading = + - @ in a
-- spreadsheet export). Nothing here renders it.
--
-- Submit rate limits (constants in the function body; change only with a new function version). IP-free, the same
-- numbers as the live Help intake:
--   per signed-in user : 3 per rolling hour, 10 per rolling 24 hours
--   per email address  : 3 per rolling hour, 10 per rolling 24 hours (guests; lower-cased)
--   all guests together: 30 per rolling hour (cases with user_id NULL)
--   global             : 90 per rolling hour, everyone together
-- The guest pool is smaller than the global cap: a guest flood takes at most 30 of the 90 hourly slots, signed-in
-- players keep at least 60. The longest wait among the used-up limits is answered. A first count runs without a lock
-- and answers rate_limited at once; a call that passes it takes one transaction advisory lock and counts again, and
-- only that second count lets a case in, so two concurrent calls cannot both take the last slot.
-- Known trade-off (README): 30 anonymous calls with invented addresses fill the guest pool for an hour.
-- Follow-ups (signed-in only): 10 per rolling hour and 30 per rolling 24 hours per user, at most 40 messages per case.
--
-- Abuse checks before any count: honeypot parameter must be empty, minimum elapsed time 2000 ms, body cleaned and
-- 1..600 characters (raw input over 4000 characters is refused before any regex runs), email shape, client key
-- (a random 16..64 character token per compose, makes a double submit return the same case id instead of a second case).
--
-- Locks: the foreign key from the cases table to auth.users takes SHARE ROW EXCLUSIVE on auth.users, which conflicts
-- with the ROW EXCLUSIVE lock every writer of auth.users holds (sign-up, sign-in bookkeeping) and waits behind
-- autovacuum. lock_timeout 3s makes a blocked apply fail fast and change nothing.

begin;

set local lock_timeout = '3s';
set local statement_timeout = '15s';

do $preflight$
begin
  if to_regnamespace('mazer') is null then
    raise exception 'MAZER_MAIL_PREIMAGE_MISSING_SCHEMA';
  end if;
  if to_regclass('auth.users') is null then
    raise exception 'MAZER_MAIL_PREIMAGE_MISSING_AUTH_USERS';
  end if;
  if to_regprocedure('auth.uid()') is null then
    raise exception 'MAZER_MAIL_PREIMAGE_MISSING_AUTH_UID';
  end if;
  if current_setting('server_version_num')::integer < 130000 then
    raise exception 'MAZER_MAIL_PREIMAGE_SERVER_TOO_OLD';
  end if;
  if current_setting('server_encoding') <> 'UTF8' then
    raise exception 'MAZER_MAIL_PREIMAGE_NOT_UTF8';
  end if;
  -- New objects only: never adopt a table or function of these names (any shape, any signature).
  if to_regclass('mazer.mazer_mail_cases') is not null or to_regclass('mazer.mazer_mail_messages') is not null then
    raise exception 'MAZER_MAIL_PREIMAGE_TABLE_EXISTS';
  end if;
  if exists (
    select 1 from pg_catalog.pg_proc p
    where p.pronamespace = 'mazer'::regnamespace and p.proname like 'mazer\_mail\_%' escape '\'
  ) then
    raise exception 'MAZER_MAIL_PREIMAGE_FUNCTION_EXISTS';
  end if;
  -- The live Help intake must still be there and stays as it is.
  if to_regprocedure('mazer.mazer_submit_help_request_v1(text, text, text, integer, text)') is null
     or to_regclass('mazer.mazer_help_requests') is null then
    raise exception 'MAZER_MAIL_PREIMAGE_HELP_INTAKE_MISSING';
  end if;
end;
$preflight$;

-- ---------------------------------------------------------------------------------------------------------------
-- Tables
-- ---------------------------------------------------------------------------------------------------------------
create table mazer.mazer_mail_cases (
  id uuid primary key default gen_random_uuid(),
  case_no text not null,
  kind text not null,
  user_id uuid references auth.users (id) on delete cascade,
  status text not null default 'received',
  contact_email text,
  client_key text not null,
  build_id text,
  player_level integer,
  game_mode text,
  tried_rule text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  team_updated_at timestamptz,
  closed_at timestamptz,
  -- Player "Clear": hides the case from its owner's own inbox until a newer TEAM message (never a delete).
  player_hidden_at timestamptz,
  -- Commit-order guard for Clear: number of TEAM messages added to this case (bumped under the case row lock by the
  -- owner reply). player_hidden_team_seq = the team_seq the hide covered; visible again when team_seq exceeds it.
  team_seq bigint not null default 0,
  player_hidden_team_seq bigint,
  constraint mazer_mail_cases_case_no_key unique (case_no),
  constraint mazer_mail_cases_case_no_check check (
    case_no ~ '^[HF]-[0-9A-HJKMNP-TV-Z]{6}$'
    and left(case_no, 1) = case kind when 'help' then 'H' else 'F' end
  ),
  constraint mazer_mail_cases_kind_check check (kind in ('help', 'feedback')),
  constraint mazer_mail_cases_status_check check (status in ('received', 'replied', 'resolved', 'noted')),
  -- Noted = feedback that needs no answer.
  constraint mazer_mail_cases_noted_feedback_check check (status <> 'noted' or kind = 'feedback'),
  -- closed_at is set exactly when the case is in a closing status (resolved / noted).
  constraint mazer_mail_cases_closed_at_check check ((status in ('resolved', 'noted')) = (closed_at is not null)),
  -- The one-time contact: a signed-in case never holds an email, and a closed case never keeps one.
  constraint mazer_mail_cases_signed_in_no_email_check check (user_id is null or contact_email is null),
  constraint mazer_mail_cases_closed_no_email_check check (status not in ('resolved', 'noted') or contact_email is null),
  -- Only a case with an inbox (a signed-in one) can be hidden.
  constraint mazer_mail_cases_hidden_signed_in_check check (player_hidden_at is null or user_id is not null),
  constraint mazer_mail_cases_hidden_seq_check check (
    (player_hidden_at is null) = (player_hidden_team_seq is null)
    and team_seq >= 0 and (player_hidden_team_seq is null or (player_hidden_team_seq >= 0 and player_hidden_team_seq <= team_seq))
  ),
  -- The all-zero id (the ops templates' old placeholder) is never a real case.
  constraint mazer_mail_cases_case_no_not_zero_check check (case_no !~ '^[HF]-0+$'),
  constraint mazer_mail_cases_email_check check (
    contact_email is null
    or (
      char_length(contact_email) between 3 and 254
      and contact_email ~ '^[^[:space:][:cntrl:]@]+@[^[:space:][:cntrl:]@]+\.[^[:space:][:cntrl:]@]+$'
      and contact_email !~ '[\u0001-\u0009\u000B-\u001F\u007F- ­؜ᅟᅠ ᠎ -‏ -  -⁯　ㅤ﻿￹-￻\U000E0000-\U000E007F]'
    )
  ),
  constraint mazer_mail_cases_client_key_check check (client_key ~ '^[A-Za-z0-9_-]{16,64}$'),
  constraint mazer_mail_cases_build_id_check check (build_id is null or build_id ~ '^[A-Za-z0-9._+-]{1,64}$'),
  constraint mazer_mail_cases_player_level_check check (player_level is null or player_level between 0 and 1000000),
  constraint mazer_mail_cases_game_mode_check check (game_mode is null or game_mode ~ '^[a-z][a-z0-9_]{0,31}$'),
  constraint mazer_mail_cases_tried_rule_check check (tried_rule is null or tried_rule ~ '^[a-z0-9][a-z0-9._-]{0,47}$')
);

comment on table mazer.mazer_mail_cases is
  'Mail cases (Help / Feedback), guests and signed-in players. Clients have no table privilege and no RLS policy: write through mazer_mail_submit_case_v1 / mazer_mail_follow_up_v1, read own cases through mazer_mail_inbox_v1. user_id is NULL for guests; signed-in rows are deleted with the account (on delete cascade) and never hold an email. contact_email is a ONE-TIME guest contact (PII): cleared when the case is resolved/noted and 30 days after sending; never log or echo it. case_no (H-/F- + 6 Crockford chars) is a label, not a key and not a credential. player_hidden_at: the player cleared the case from their own inbox (a hide, not a delete; a newer team message or a player reply brings it back). team_seq: team messages added (commit-order guard for Clear; see the file header).';

-- Idempotency: one client key per actor (guests share one namespace; the key is a random 16..64 char token).
create unique index mazer_mail_cases_client_key_idx
  on mazer.mazer_mail_cases ((coalesce(user_id, '00000000-0000-0000-0000-000000000000'::uuid)), client_key);
-- (user_id, updated_at) serves the inbox, the per-user budget and the cascade from auth.users.
create index mazer_mail_cases_user_updated_idx
  on mazer.mazer_mail_cases (user_id, updated_at desc) where user_id is not null;
create index mazer_mail_cases_email_created_idx
  on mazer.mazer_mail_cases (lower(contact_email), created_at desc) where contact_email is not null;
-- (created_at) serves the guest and global budgets, the owner's newest-first read and the contact scrub.
create index mazer_mail_cases_created_idx
  on mazer.mazer_mail_cases (created_at desc);
create index mazer_mail_cases_closed_idx
  on mazer.mazer_mail_cases (closed_at) where closed_at is not null;

create table mazer.mazer_mail_messages (
  id uuid primary key default gen_random_uuid(),
  case_id uuid not null references mazer.mazer_mail_cases (id) on delete cascade,
  sender text not null,
  body text not null,
  client_key text,
  created_at timestamptz not null default now(),
  constraint mazer_mail_messages_sender_check check (sender in ('player', 'team')),
  constraint mazer_mail_messages_body_check check (
    char_length(body) between 1 and 600
    and body = btrim(body, E' \n')
    and body !~ '[\u0001-\u0009\u000B-\u001F\u007F- ­؜ᅟᅠ ᠎ -‏ -  -⁯　ㅤ﻿￹-￻\U000E0000-\U000E007F]'
  ),
  constraint mazer_mail_messages_client_key_check check (client_key is null or client_key ~ '^[A-Za-z0-9_-]{16,64}$')
);

comment on table mazer.mazer_mail_messages is
  'Mail case thread messages (player or team), plain text 1..600 characters, cleaned (NFC, no control, bidi or zero-width characters). Clients have no table privilege and no RLS policy; own threads are read through mazer_mail_inbox_v1. Rows are deleted with their case.';

create index mazer_mail_messages_case_created_idx
  on mazer.mazer_mail_messages (case_id, created_at, id);
create unique index mazer_mail_messages_case_client_key_idx
  on mazer.mazer_mail_messages (case_id, client_key) where client_key is not null;

-- RLS is enabled but deliberately NOT forced: the SECURITY DEFINER functions run as the table owner, which must be
-- able to read and write; clients have no policy and no privilege (two locks: grant AND policy).
alter table mazer.mazer_mail_cases enable row level security;
alter table mazer.mazer_mail_messages enable row level security;

revoke all on table mazer.mazer_mail_cases from public;
revoke all on table mazer.mazer_mail_cases from anon, authenticated;
revoke all on table mazer.mazer_mail_messages from public;
revoke all on table mazer.mazer_mail_messages from anon, authenticated;
-- service_role (owner scripts): read and delete only; every other write goes through mazer_mail_owner_*_v1.
revoke all on table mazer.mazer_mail_cases from service_role;
revoke all on table mazer.mazer_mail_messages from service_role;
grant select, delete on table mazer.mazer_mail_cases to service_role;
grant select, delete on table mazer.mazer_mail_messages to service_role;

-- ---------------------------------------------------------------------------------------------------------------
-- Internal helpers (no client execute)
-- ---------------------------------------------------------------------------------------------------------------
create function mazer.mazer_mail_clean_text_v1(p_text text)
returns text
language sql
immutable
security definer
set search_path = ''
set lock_timeout = '3s'
as $$
  -- NFC; CRLF and CR become LF; control, bidi, zero-width and invisible-filler characters are removed; tab and
  -- exotic spaces become one plain space; 3+ line breaks collapse to 2; trimmed. Empty result -> NULL.
  select nullif(
    pg_catalog.btrim(
      pg_catalog.regexp_replace(
        pg_catalog.regexp_replace(
          pg_catalog.regexp_replace(
            normalize(pg_catalog.replace(pg_catalog.replace(p_text, E'\r\n', E'\n'), E'\r', E'\n'), nfc),
            '[\u0001-\u0008\u000B\u000C\u000E-\u001F\u007F-\u009F­؜ᅟᅠ᠎​-‏ -‮⁠-⁯ㅤ﻿￹-￻\U000E0000-\U000E007F]',
            '', 'g'),
          '[\u0009   -   　]', ' ', 'g'),
        E'\n{3,}', E'\n\n', 'g'),
      E' \n'),
    '');
$$;

create function mazer.mazer_mail_norm_case_no_v1(p_case_no text)
returns text
language sql
immutable
security definer
set search_path = ''
set lock_timeout = '3s'
as $$
  -- 'h4k7q2m', 'H-4K7-Q2M ', 'h-4k7q2m' -> 'H-4K7Q2M'; o -> 0, i and l -> 1 (Crockford); anything else -> NULL.
  select case
    when pg_catalog.char_length(p_case_no) <= 20
     and pg_catalog.translate(pg_catalog.regexp_replace(pg_catalog.upper(p_case_no), '[\s-]', '', 'g'), 'OIL', '011')
         ~ '^[HF][0-9A-HJKMNP-TV-Z]{6}$'
     and pg_catalog.translate(pg_catalog.regexp_replace(pg_catalog.upper(p_case_no), '[\s-]', '', 'g'), 'OIL', '011') !~ '^[HF]0{6}$'
    then pg_catalog.substr(pg_catalog.translate(pg_catalog.regexp_replace(pg_catalog.upper(p_case_no), '[\s-]', '', 'g'), 'OIL', '011'), 1, 1)
         || '-' || pg_catalog.substr(pg_catalog.translate(pg_catalog.regexp_replace(pg_catalog.upper(p_case_no), '[\s-]', '', 'g'), 'OIL', '011'), 2)
    else null
  end;
$$;

create function mazer.mazer_mail_new_case_no_v1(p_kind text)
returns text
language plpgsql
volatile
security definer
set search_path = ''
set lock_timeout = '3s'
as $$
declare
  c_alphabet constant text := '0123456789ABCDEFGHJKMNPQRSTVWXYZ';  -- Crockford base32: no I, L, O, U
  v_bytes bytea;
  v_code text;
begin
  if p_kind is null or p_kind not in ('help', 'feedback') then
    raise exception 'MAZER_MAIL_BAD_KIND' using errcode = '22023';
  end if;
  for v_try in 1..20 loop
    -- 6 of the 16 random bytes of a version-4 uuid (bytes 0..5 are fully random); 5 bits each = 30 bits, unbiased.
    v_bytes := pg_catalog.uuid_send(pg_catalog.gen_random_uuid());
    v_code := '';
    for v_i in 0..5 loop
      v_code := v_code || pg_catalog.substr(c_alphabet, (pg_catalog.get_byte(v_bytes, v_i) & 31) + 1, 1);
    end loop;
    -- Tiny reject list for ids a child could read aloud (I, O, U are already impossible).
    if v_code !~ 'ASS|SEX|KKK|WTF|HOE|TWAT|DYKE' and v_code <> '000000' then
      return (case p_kind when 'help' then 'H-' else 'F-' end) || v_code;
    end if;
  end loop;
  raise exception 'MAZER_MAIL_CASE_NO_EXHAUSTED' using errcode = '55000';
end;
$$;

-- ---------------------------------------------------------------------------------------------------------------
-- Player functions
-- ---------------------------------------------------------------------------------------------------------------
create function mazer.mazer_mail_submit_case_v1(
  p_kind text,
  p_body text,
  p_client_key text,
  p_elapsed_ms integer,
  p_website text default null,
  p_contact_email text default null,
  p_build_id text default null,
  p_player_level integer default null,
  p_game_mode text default null,
  p_tried_rule text default null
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
  v_body text;
  v_email text;
  v_email_key text;
  v_build text;
  v_level integer;
  v_mode text;
  v_tried text;
  v_case_id uuid;
  v_case_no text;
  v_constraint text;
  v_dup text;
  v_dup_email text;
  c_min_elapsed_ms constant integer := 2000;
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
  -- Honeypot and minimum elapsed time first: a bot is refused with a generic code and nothing is counted or stored.
  if p_website is not null and pg_catalog.btrim(p_website, E' \t\r\n') <> '' then
    raise exception 'MAZER_MAIL_REJECTED' using errcode = '22023';
  end if;
  if p_elapsed_ms is null or p_elapsed_ms < c_min_elapsed_ms then
    raise exception 'MAZER_MAIL_TOO_FAST' using errcode = '22023';
  end if;
  if p_kind is null or p_kind not in ('help', 'feedback') then
    raise exception 'MAZER_MAIL_BAD_KIND' using errcode = '22023';
  end if;
  if p_client_key is null or p_client_key !~ '^[A-Za-z0-9_-]{16,64}$' then
    raise exception 'MAZER_MAIL_BAD_CLIENT_KEY' using errcode = '22023';
  end if;

  -- Body: raw size gate before any regex, then cleaned (NFC, no control / bidi / zero-width), 1..600 characters.
  if p_body is null or pg_catalog.char_length(p_body) > 4000 then
    raise exception 'MAZER_MAIL_BODY_TOO_LONG' using errcode = '22001';
  end if;
  v_body := mazer.mazer_mail_clean_text_v1(p_body);
  if v_body is null then
    raise exception 'MAZER_MAIL_BODY_EMPTY' using errcode = '22023';
  end if;
  if pg_catalog.char_length(v_body) > 600 then
    raise exception 'MAZER_MAIL_BODY_TOO_LONG' using errcode = '22001';
  end if;

  -- Contact email: a guest MUST give one (it is the only way to reply); a signed-in caller's email parameter is
  -- ignored completely (never validated, never stored): replies reach signed-in players only through Mail.
  if v_uid is null then
    if p_contact_email is null or pg_catalog.char_length(p_contact_email) > 400 then
      raise exception 'MAZER_MAIL_BAD_EMAIL' using errcode = '22023';
    end if;
    v_email := pg_catalog.btrim(p_contact_email, E' \t\r\n');
    if pg_catalog.char_length(v_email) < 3 or pg_catalog.char_length(v_email) > 254
       or v_email !~ '^[^[:space:][:cntrl:]@]+@[^[:space:][:cntrl:]@]+\.[^[:space:][:cntrl:]@]+$'
       or v_email ~ '[\u0001-\u0009\u000B-\u001F\u007F- ­؜ᅟᅠ ᠎ -‏ -  -⁯　ㅤ﻿￹-￻\U000E0000-\U000E007F]' then
      raise exception 'MAZER_MAIL_BAD_EMAIL' using errcode = '22023';
    end if;
    v_email_key := pg_catalog.lower(v_email);
  end if;

  -- Context is best effort: an unusable value becomes NULL, it never loses the message.
  v_build := case when p_build_id ~ '^[A-Za-z0-9._+-]{1,64}$' then p_build_id else null end;
  v_level := case when p_player_level between 0 and 1000000 then p_player_level else null end;
  v_mode := case when p_game_mode ~ '^[a-z][a-z0-9_]{0,31}$' then p_game_mode else null end;
  v_tried := case when p_tried_rule ~ '^[a-z0-9][a-z0-9._-]{0,47}$' then p_tried_rule else null end;

  -- Pass 1 counts without a lock (a flood is refused without queueing); pass 2 takes one transaction advisory
  -- lock and counts again in a fresh snapshot (READ COMMITTED), and only pass 2 lets a case in. The duplicate
  -- check runs first in both passes, so a retried double submit gets its receipt back even when over a limit.
  for v_pass in 1..2 loop
    if v_pass = 2 then
      perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended('mazer_mail_cases', 0));
    end if;

    select c.case_no, c.contact_email into v_dup, v_dup_email
    from mazer.mazer_mail_cases c
    where coalesce(c.user_id, '00000000-0000-0000-0000-000000000000'::uuid)
          = coalesce(v_uid, '00000000-0000-0000-0000-000000000000'::uuid)
      and c.client_key = p_client_key;
    if found then
      if v_uid is null and v_dup_email is distinct from v_email then
        raise exception 'MAZER_MAIL_BAD_CLIENT_KEY' using errcode = '22023';
      end if;
      return pg_catalog.jsonb_build_object('status', 'saved', 'case_no', v_dup, 'duplicate', true);
    end if;

    v_limited := false;
    v_retry := 0;
    select
      count(*) filter (where v_uid is not null and h.user_id = v_uid and h.created_at > pg_catalog.now() - interval '1 hour'),
      min(h.created_at) filter (where v_uid is not null and h.user_id = v_uid and h.created_at > pg_catalog.now() - interval '1 hour'),
      count(*) filter (where v_uid is not null and h.user_id = v_uid),
      min(h.created_at) filter (where v_uid is not null and h.user_id = v_uid),
      count(*) filter (where v_email_key is not null and pg_catalog.lower(h.contact_email) = v_email_key and h.created_at > pg_catalog.now() - interval '1 hour'),
      min(h.created_at) filter (where v_email_key is not null and pg_catalog.lower(h.contact_email) = v_email_key and h.created_at > pg_catalog.now() - interval '1 hour'),
      count(*) filter (where v_email_key is not null and pg_catalog.lower(h.contact_email) = v_email_key),
      min(h.created_at) filter (where v_email_key is not null and pg_catalog.lower(h.contact_email) = v_email_key),
      count(*) filter (where h.user_id is null and h.created_at > pg_catalog.now() - interval '1 hour'),
      min(h.created_at) filter (where h.user_id is null and h.created_at > pg_catalog.now() - interval '1 hour'),
      count(*) filter (where h.created_at > pg_catalog.now() - interval '1 hour'),
      min(h.created_at) filter (where h.created_at > pg_catalog.now() - interval '1 hour')
      into v_user_hour_count, v_user_hour_oldest, v_user_day_count, v_user_day_oldest,
           v_email_hour_count, v_email_hour_oldest, v_email_day_count, v_email_day_oldest,
           v_guest_hour_count, v_guest_hour_oldest, v_global_hour_count, v_global_hour_oldest
    from mazer.mazer_mail_cases h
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

  -- Insert with a random case id, retrying on a unique conflict (at most 8 tries). A conflict on the client key
  -- (a concurrent double submit that slipped past the duplicate check) answers with the existing case instead.
  v_case_id := null;
  for v_try in 1..8 loop
    v_case_no := mazer.mazer_mail_new_case_no_v1(p_kind);
    begin
      insert into mazer.mazer_mail_cases (case_no, kind, user_id, contact_email, client_key, build_id, player_level, game_mode, tried_rule)
      values (v_case_no, p_kind, v_uid, v_email, p_client_key, v_build, v_level, v_mode, v_tried)
      returning id into v_case_id;
    exception
      when unique_violation then
        get stacked diagnostics v_constraint = constraint_name;
        if v_constraint = 'mazer_mail_cases_client_key_idx' then
          select c.case_no, c.contact_email into v_dup, v_dup_email
          from mazer.mazer_mail_cases c
          where coalesce(c.user_id, '00000000-0000-0000-0000-000000000000'::uuid)
                = coalesce(v_uid, '00000000-0000-0000-0000-000000000000'::uuid)
            and c.client_key = p_client_key;
          if v_uid is null and v_dup_email is distinct from v_email then
            raise exception 'MAZER_MAIL_BAD_CLIENT_KEY' using errcode = '22023';
          end if;
          return pg_catalog.jsonb_build_object('status', 'saved', 'case_no', v_dup, 'duplicate', true);
        end if;
        v_case_id := null;
      when foreign_key_violation then
        -- A deleted account whose JWT is still valid: a bare code, not the foreign-key DETAIL.
        raise exception 'MAZER_MAIL_ACCOUNT_UNKNOWN' using errcode = '28000';
    end;
    exit when v_case_id is not null;
  end loop;
  if v_case_id is null then
    raise exception 'MAZER_MAIL_CASE_NO_EXHAUSTED' using errcode = '55000';
  end if;

  insert into mazer.mazer_mail_messages (case_id, sender, body)
  values (v_case_id, 'player', v_body);

  return pg_catalog.jsonb_build_object('status', 'saved', 'case_no', v_case_no);
end;
$$;

create function mazer.mazer_mail_inbox_v1(p_limit integer default 10)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
set lock_timeout = '3s'
as $$
declare
  v_uid uuid := auth.uid();
  v_limit integer := greatest(1, least(coalesce(p_limit, 10), 20));
  v_out jsonb;
begin
  if v_uid is null then
    raise exception 'MAZER_MAIL_SIGN_IN_REQUIRED' using errcode = '28000';
  end if;
  -- Own cases only (user_id = auth.uid()), newest activity first, at most 20; at most the newest 20 messages each.
  -- Cleared cases (hidden, and no team message added since) are left out. Each case carries team_seq: the client hands it
  -- back to Clear / Clear all, which refuse to hide a case whose team_seq has moved on (see the file header).
  select pg_catalog.jsonb_build_object(
           'cases', coalesce(pg_catalog.jsonb_agg(x.j order by x.updated_at desc, x.case_no), '[]'::jsonb))
    into v_out
  from (
    select c.updated_at, c.case_no,
      pg_catalog.jsonb_build_object(
        'case_no', c.case_no,
        'kind', c.kind,
        'status', c.status,
        'created_at', c.created_at,
        'updated_at', c.updated_at,
        'team_updated_at', c.team_updated_at,
        'team_seq', c.team_seq,
        'closed_at', c.closed_at,
        'messages', (
          select coalesce(pg_catalog.jsonb_agg(
                   pg_catalog.jsonb_build_object(
                     'at', m.created_at,
                     'from', case m.sender when 'player' then 'you' else 'team' end,
                     'body', m.body)
                   order by m.created_at, m.id), '[]'::jsonb)
          from (
            select m0.created_at, m0.id, m0.sender, m0.body
            from mazer.mazer_mail_messages m0
            where m0.case_id = c.id
            order by m0.created_at desc, m0.id desc
            limit 20
          ) m
        )
      ) as j
    from mazer.mazer_mail_cases c
    where c.user_id = v_uid
      and (c.player_hidden_at is null or c.team_seq > c.player_hidden_team_seq)
    order by c.updated_at desc, c.case_no
    limit v_limit
  ) x;
  return v_out;
end;
$$;

create function mazer.mazer_mail_summary_v1()
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
set lock_timeout = '3s'
as $$
declare
  v_uid uuid := auth.uid();
  v_out jsonb;
begin
  if v_uid is null then
    raise exception 'MAZER_MAIL_SIGN_IN_REQUIRED' using errcode = '28000';
  end if;
  select pg_catalog.jsonb_build_object(
           'case_count', count(*),
           'open_count', count(*) filter (where c.status in ('received', 'replied')),
           'latest_team_at', max(c.team_updated_at))
    into v_out
  from mazer.mazer_mail_cases c
  where c.user_id = v_uid
    and (c.player_hidden_at is null or c.team_seq > c.player_hidden_team_seq);
  return v_out;
end;
$$;

create function mazer.mazer_mail_follow_up_v1(p_case_no text, p_body text, p_client_key text)
returns jsonb
language plpgsql
security definer
set search_path = ''
set lock_timeout = '3s'
volatile
as $$
declare
  v_uid uuid := auth.uid();
  v_no text;
  v_body text;
  v_case mazer.mazer_mail_cases%rowtype;
  v_new_status text;
  v_hour_count integer;
  v_hour_oldest timestamptz;
  v_day_count integer;
  v_day_oldest timestamptz;
  v_retry integer := 0;
  v_limited boolean := false;
  c_hour_limit constant integer := 10;
  c_day_limit constant integer := 30;
  c_case_message_limit constant integer := 40;
begin
  if v_uid is null then
    raise exception 'MAZER_MAIL_SIGN_IN_REQUIRED' using errcode = '28000';
  end if;
  if p_client_key is null or p_client_key !~ '^[A-Za-z0-9_-]{16,64}$' then
    raise exception 'MAZER_MAIL_BAD_CLIENT_KEY' using errcode = '22023';
  end if;
  v_no := mazer.mazer_mail_norm_case_no_v1(p_case_no);
  if v_no is null then
    -- Same answer as a case that is not yours: no way to tell a malformed id from a missing one.
    raise exception 'MAZER_MAIL_CASE_NOT_FOUND' using errcode = 'P0002';
  end if;
  if p_body is null or pg_catalog.char_length(p_body) > 4000 then
    raise exception 'MAZER_MAIL_BODY_TOO_LONG' using errcode = '22001';
  end if;
  v_body := mazer.mazer_mail_clean_text_v1(p_body);
  if v_body is null then
    raise exception 'MAZER_MAIL_BODY_EMPTY' using errcode = '22023';
  end if;
  if pg_catalog.char_length(v_body) > 600 then
    raise exception 'MAZER_MAIL_BODY_TOO_LONG' using errcode = '22001';
  end if;

  -- One lock per player (not a global one): the counts below are exact for this player's concurrent calls.
  perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended('mazer_mail_follow_up:' || v_uid::text, 0));

  select * into v_case
  from mazer.mazer_mail_cases c
  where c.case_no = v_no and c.user_id = v_uid
  for update;
  if not found then
    raise exception 'MAZER_MAIL_CASE_NOT_FOUND' using errcode = 'P0002';
  end if;

  -- Double submit: the same client key on the same case answers with the same result and stores nothing.
  if exists (select 1 from mazer.mazer_mail_messages m where m.case_id = v_case.id and m.client_key = p_client_key) then
    return pg_catalog.jsonb_build_object('status', 'saved', 'case_no', v_case.case_no, 'case_status', v_case.status, 'duplicate', true);
  end if;

  select
    count(*) filter (where m.created_at > pg_catalog.now() - interval '1 hour'),
    min(m.created_at) filter (where m.created_at > pg_catalog.now() - interval '1 hour'),
    count(*),
    min(m.created_at)
    into v_hour_count, v_hour_oldest, v_day_count, v_day_oldest
  from mazer.mazer_mail_messages m
  join mazer.mazer_mail_cases c on c.id = m.case_id
  where c.user_id = v_uid and m.sender = 'player' and m.client_key is not null
    and m.created_at > pg_catalog.now() - interval '24 hours';
  if v_hour_count >= c_hour_limit then
    v_limited := true;
    v_retry := greatest(v_retry, ceil(extract(epoch from (v_hour_oldest + interval '1 hour' - pg_catalog.now())))::integer);
  end if;
  if v_day_count >= c_day_limit then
    v_limited := true;
    v_retry := greatest(v_retry, ceil(extract(epoch from (v_day_oldest + interval '24 hours' - pg_catalog.now())))::integer);
  end if;
  if v_limited then
    return pg_catalog.jsonb_build_object('status', 'rate_limited', 'retry_after_seconds', greatest(1, v_retry));
  end if;

  if (select count(*) from mazer.mazer_mail_messages m where m.case_id = v_case.id) >= c_case_message_limit then
    return pg_catalog.jsonb_build_object('status', 'case_full');
  end if;

  insert into mazer.mazer_mail_messages (case_id, sender, body, client_key)
  values (v_case.id, 'player', v_body, p_client_key);

  -- A player reply puts the case back in front of the team: Replied / Resolved / Noted -> Received (reopened).
  v_new_status := 'received';
  -- It also brings a cleared case back into the player's inbox (they just wrote to it).
  update mazer.mazer_mail_cases
  set status = v_new_status, closed_at = null, updated_at = pg_catalog.now(), player_hidden_at = null, player_hidden_team_seq = null
  where id = v_case.id;

  return pg_catalog.jsonb_build_object(
    'status', 'saved', 'case_no', v_case.case_no, 'case_status', v_new_status,
    'reopened', v_case.status in ('resolved', 'noted'));
end;
$$;

-- ---------------------------------------------------------------------------------------------------------------
-- Player "Clear" (a hide: the owner keeps the case until normal retention)
-- ---------------------------------------------------------------------------------------------------------------
-- p_seen_team_seq is the team_seq the inbox returned for this case (REQUIRED: null or negative is refused with
-- MAZER_MAIL_BAD_CURSOR, so a client that forgets it fails loud instead of losing the guard). The case row is locked FOR
-- UPDATE (the owner reply takes the same lock), and team_seq is read AFTER the lock: if a team message has been added
-- since the client's read the answer is {status:'newer_message', still_visible:true} and NOTHING is hidden. This does
-- not depend on any clock, so it is safe whatever order the transactions started in. A cursor above the current team_seq
-- cannot come from the inbox and is refused (MAZER_MAIL_BAD_CURSOR). Nothing else on the case changes (status,
-- updated_at, thread, guest address). A case that is not the caller's, an unknown one and a malformed or all-zero id all
-- answer the same MAZER_MAIL_CASE_NOT_FOUND. Idempotent: clearing again answers the same.
create function mazer.mazer_mail_clear_case_v1(p_case_no text, p_seen_team_seq bigint)
returns jsonb
language plpgsql
security definer
set search_path = ''
set lock_timeout = '3s'
volatile
as $$
declare
  v_uid uuid := auth.uid();
  v_no text;
  v_case record;
begin
  if v_uid is null then
    raise exception 'MAZER_MAIL_SIGN_IN_REQUIRED' using errcode = '28000';
  end if;
  if p_seen_team_seq is null or p_seen_team_seq < 0 then
    raise exception 'MAZER_MAIL_BAD_CURSOR' using errcode = '22023';
  end if;
  v_no := mazer.mazer_mail_norm_case_no_v1(p_case_no);
  if v_no is null then
    raise exception 'MAZER_MAIL_CASE_NOT_FOUND' using errcode = 'P0002';
  end if;
  select c.id, c.team_seq, c.player_hidden_at, c.player_hidden_team_seq into v_case
  from mazer.mazer_mail_cases c
  where c.case_no = v_no and c.user_id = v_uid
  for update;
  if not found then
    raise exception 'MAZER_MAIL_CASE_NOT_FOUND' using errcode = 'P0002';
  end if;
  if v_case.team_seq > p_seen_team_seq then
    return pg_catalog.jsonb_build_object('status', 'newer_message', 'case_no', v_no, 'still_visible', true, 'team_seq', v_case.team_seq);
  end if;
  if p_seen_team_seq > v_case.team_seq then
    raise exception 'MAZER_MAIL_BAD_CURSOR' using errcode = '22023';
  end if;
  -- Already hidden and nothing newer since: nothing to do (idempotent, the hide time never moves).
  if v_case.player_hidden_at is null or v_case.player_hidden_team_seq < v_case.team_seq then
    update mazer.mazer_mail_cases
    set player_hidden_at = pg_catalog.now(), player_hidden_team_seq = v_case.team_seq
    where id = v_case.id;
  end if;
  return pg_catalog.jsonb_build_object('status', 'cleared', 'case_no', v_no, 'still_visible', false);
end;
$$;

-- p_seen is a JSON object {"<case_no>": <team_seq the inbox returned>, ...} (REQUIRED, at most 50 entries; not an
-- object, a non-integer value, a duplicate case id or too many entries is refused with MAZER_MAIL_BAD_CURSOR). Each
-- listed case of the caller is locked FOR UPDATE (in id order) and hidden only if its current team_seq is still <= the
-- listed value; a case with a newer team message is kept (counted in kept_newer). Cases the caller owns that are not in
-- the map (a case created after the read) and ids that are unknown or not the caller's are left alone and not reported.
create function mazer.mazer_mail_clear_all_v1(p_seen jsonb)
returns jsonb
language plpgsql
security definer
set search_path = ''
set lock_timeout = '3s'
volatile
as $$
declare
  v_uid uuid := auth.uid();
  v_row record;
  v_entry record;
  v_cleared integer := 0;
  v_kept integer := 0;
begin
  if v_uid is null then
    raise exception 'MAZER_MAIL_SIGN_IN_REQUIRED' using errcode = '28000';
  end if;
  if p_seen is null or pg_catalog.jsonb_typeof(p_seen) <> 'object' then
    raise exception 'MAZER_MAIL_BAD_CURSOR' using errcode = '22023';
  end if;
  if (select count(*) from pg_catalog.jsonb_object_keys(p_seen)) > 50 then
    raise exception 'MAZER_MAIL_BAD_CURSOR' using errcode = '22023';
  end if;
  for v_entry in select e.key, e.value from pg_catalog.jsonb_each(p_seen) e loop
    if pg_catalog.jsonb_typeof(v_entry.value) <> 'number' or (v_entry.value #>> '{}') !~ '^[0-9]{1,15}$' then
      raise exception 'MAZER_MAIL_BAD_CURSOR' using errcode = '22023';
    end if;
  end loop;
  if (select count(distinct mazer.mazer_mail_norm_case_no_v1(e.key)) <> count(mazer.mazer_mail_norm_case_no_v1(e.key))
      from pg_catalog.jsonb_each(p_seen) e) then
    raise exception 'MAZER_MAIL_BAD_CURSOR' using errcode = '22023';
  end if;
  for v_row in
    select c.id, c.team_seq, c.player_hidden_at, c.player_hidden_team_seq, (e.value #>> '{}')::bigint as seen
    from pg_catalog.jsonb_each(p_seen) e
    join mazer.mazer_mail_cases c on c.case_no = mazer.mazer_mail_norm_case_no_v1(e.key) and c.user_id = v_uid
    order by c.id
    for update of c
  loop
    -- Already hidden and nothing newer since: not a visible case, nothing to do.
    continue when v_row.player_hidden_at is not null and v_row.player_hidden_team_seq >= v_row.team_seq;
    if v_row.team_seq > v_row.seen then
      v_kept := v_kept + 1;
    elsif v_row.seen > v_row.team_seq then
      raise exception 'MAZER_MAIL_BAD_CURSOR' using errcode = '22023';
    else
      update mazer.mazer_mail_cases
      set player_hidden_at = pg_catalog.now(), player_hidden_team_seq = v_row.team_seq
      where id = v_row.id;
      v_cleared := v_cleared + 1;
    end if;
  end loop;
  return pg_catalog.jsonb_build_object('status', 'cleared', 'cleared', v_cleared, 'kept_newer', v_kept);
end;
$$;

-- ---------------------------------------------------------------------------------------------------------------
-- Owner functions (service_role only; the owner's SQL runner is the table owner and may call them too)
-- ---------------------------------------------------------------------------------------------------------------
create function mazer.mazer_mail_owner_reply_v1(
  p_case_no text,
  p_body text default null,
  p_status text default 'replied'
)
returns jsonb
language plpgsql
security definer
set search_path = ''
set lock_timeout = '3s'
volatile
as $$
declare
  v_no text := mazer.mazer_mail_norm_case_no_v1(p_case_no);
  v_body text;
  v_case mazer.mazer_mail_cases%rowtype;
  v_closing boolean;
begin
  if v_no is null then
    raise exception 'MAZER_MAIL_BAD_CASE_NO' using errcode = '22023';
  end if;
  if p_status is null or p_status not in ('replied', 'resolved', 'noted') then
    raise exception 'MAZER_MAIL_BAD_STATUS' using errcode = '22023';
  end if;
  if p_body is not null and pg_catalog.char_length(p_body) > 4000 then
    raise exception 'MAZER_MAIL_BODY_TOO_LONG' using errcode = '22001';
  end if;
  v_body := mazer.mazer_mail_clean_text_v1(p_body);
  if v_body is null and p_status = 'replied' then
    raise exception 'MAZER_MAIL_BODY_EMPTY' using errcode = '22023';
  end if;
  if pg_catalog.char_length(v_body) > 600 then
    raise exception 'MAZER_MAIL_BODY_TOO_LONG' using errcode = '22001';
  end if;

  select * into v_case from mazer.mazer_mail_cases c where c.case_no = v_no for update;
  if not found then
    raise exception 'MAZER_MAIL_CASE_NOT_FOUND' using errcode = 'P0002';
  end if;
  if p_status = 'noted' and v_case.kind <> 'feedback' then
    raise exception 'MAZER_MAIL_NOTED_FEEDBACK_ONLY' using errcode = '22023';
  end if;

  v_closing := p_status in ('resolved', 'noted');
  if v_body is not null then
    insert into mazer.mazer_mail_messages (case_id, sender, body) values (v_case.id, 'team', v_body);
  end if;
  -- Closing clears the one-time guest contact in the same statement (the table CHECK also demands it).
  update mazer.mazer_mail_cases
  set status = p_status,
      updated_at = pg_catalog.now(),
      team_updated_at = pg_catalog.now(),
      -- Commit-order guard for the player's Clear: counted only when a team MESSAGE was added (a status change alone does
      -- not bring a cleared case back). Same UPDATE, same row lock as the Clear functions take.
      team_seq = team_seq + case when v_body is not null then 1 else 0 end,
      closed_at = case when v_closing then pg_catalog.now() else null end,
      contact_email = case when v_closing then null else contact_email end
  where id = v_case.id;

  return pg_catalog.jsonb_build_object(
    'case_no', v_case.case_no, 'status', p_status, 'message_saved', v_body is not null,
    'contact_email_cleared', v_closing and v_case.contact_email is not null);
end;
$$;

create function mazer.mazer_mail_owner_scrub_v1(p_batch integer default 500)
returns jsonb
language plpgsql
security definer
set search_path = ''
set lock_timeout = '3s'
volatile
as $$
declare
  v_batch integer := greatest(1, least(coalesce(p_batch, 500), 1000));
  v_cleared integer;
  v_deleted integer;
begin
  -- 1. One-time guest contacts: gone 30 days after the case was sent (open or not). One batch per call.
  with due as (
    select c.id from mazer.mazer_mail_cases c
    where c.contact_email is not null and c.created_at < pg_catalog.now() - interval '30 days'
    order by c.created_at
    limit v_batch
    for update skip locked
  )
  update mazer.mazer_mail_cases c set contact_email = null from due where c.id = due.id;
  get diagnostics v_cleared = row_count;

  -- 2. Closed cases (resolved / noted): deleted 180 days after they were closed; their messages go with them.
  with due as (
    select c.id from mazer.mazer_mail_cases c
    where c.closed_at is not null and c.closed_at < pg_catalog.now() - interval '180 days'
    order by c.closed_at
    limit v_batch
    for update skip locked
  )
  delete from mazer.mazer_mail_cases c using due where c.id = due.id;
  get diagnostics v_deleted = row_count;

  return pg_catalog.jsonb_build_object('contacts_cleared', v_cleared, 'cases_deleted', v_deleted, 'batch', v_batch);
end;
$$;

comment on function mazer.mazer_mail_submit_case_v1(text, text, text, integer, text, text, text, integer, text, text) is
  'Saves one Mail case (Help or Feedback) for a guest (contact email required) or the signed-in caller (user id from auth.uid() only; any email parameter is ignored and never stored). Errors, all bare codes: MAZER_MAIL_REJECTED, MAZER_MAIL_TOO_FAST, MAZER_MAIL_BAD_KIND, MAZER_MAIL_BAD_CLIENT_KEY (22023), MAZER_MAIL_BODY_EMPTY (22023), MAZER_MAIL_BAD_EMAIL (22023), MAZER_MAIL_BODY_TOO_LONG (22001), MAZER_MAIL_ACCOUNT_UNKNOWN (28000). Returns {"status":"saved","case_no":...[,"duplicate":true]} or {"status":"rate_limited","retry_after_seconds":n}. Limits: 3/hour and 10/24h per user and per address, 30/hour for all guests, 90/hour for everyone.';
comment on function mazer.mazer_mail_inbox_v1(integer) is
  'Own Mail cases (at most 20, newest activity first) with their newest 20 messages each; user from auth.uid() only. authenticated only.';
comment on function mazer.mazer_mail_summary_v1() is
  'Own Mail counts and the latest team activity time, for the unread marker. authenticated only.';
comment on function mazer.mazer_mail_follow_up_v1(text, text, text) is
  'Player reply on an OWN case; a Replied / Resolved / Noted case goes back to Received. 10/hour and 30/24h per user, 40 messages per case. Unknown and not-yours answer the same (MAZER_MAIL_CASE_NOT_FOUND). authenticated only.';
comment on function mazer.mazer_mail_clear_case_v1(text, bigint) is
  'Signed-in player "Clear": hides ONE of the caller''s own cases from the caller''s own inbox (player_hidden_at; a hide, not a delete). A newer team message or a player reply brings it back. p_seen_team_seq (required) = the team_seq the inbox returned for the case; if a team message was added since, nothing is hidden and the answer is newer_message.';
comment on function mazer.mazer_mail_clear_all_v1(jsonb) is
  'Signed-in player "Clear all": hides the caller''s own cases listed in p_seen ({case_no: team_seq the inbox returned}, required); a case with a newer team message is kept. Returns {status:cleared, cleared:n, kept_newer:m}.';
comment on function mazer.mazer_mail_owner_reply_v1(text, text, text) is
  'Owner only (service_role / table owner): team reply and/or status change (replied, resolved, noted). Closing clears the guest contact email.';
comment on function mazer.mazer_mail_owner_scrub_v1(integer) is
  'Owner only (service_role / table owner): retention. Clears guest contact emails older than 30 days and deletes cases closed more than 180 days ago, one batch per call.';

-- ---------------------------------------------------------------------------------------------------------------
-- Grants: exactly what the contract says
-- ---------------------------------------------------------------------------------------------------------------
revoke all on function mazer.mazer_mail_clean_text_v1(text) from public, anon, authenticated, service_role;
revoke all on function mazer.mazer_mail_norm_case_no_v1(text) from public, anon, authenticated, service_role;
revoke all on function mazer.mazer_mail_new_case_no_v1(text) from public, anon, authenticated, service_role;
revoke all on function mazer.mazer_mail_submit_case_v1(text, text, text, integer, text, text, text, integer, text, text) from public, anon, authenticated, service_role;
revoke all on function mazer.mazer_mail_inbox_v1(integer) from public, anon, authenticated, service_role;
revoke all on function mazer.mazer_mail_summary_v1() from public, anon, authenticated, service_role;
revoke all on function mazer.mazer_mail_follow_up_v1(text, text, text) from public, anon, authenticated, service_role;
revoke all on function mazer.mazer_mail_clear_case_v1(text, bigint) from public, anon, authenticated, service_role;
revoke all on function mazer.mazer_mail_clear_all_v1(jsonb) from public, anon, authenticated, service_role;
revoke all on function mazer.mazer_mail_owner_reply_v1(text, text, text) from public, anon, authenticated, service_role;
revoke all on function mazer.mazer_mail_owner_scrub_v1(integer) from public, anon, authenticated, service_role;

grant execute on function mazer.mazer_mail_submit_case_v1(text, text, text, integer, text, text, text, integer, text, text) to anon, authenticated;
grant execute on function mazer.mazer_mail_inbox_v1(integer) to authenticated;
grant execute on function mazer.mazer_mail_summary_v1() to authenticated;
grant execute on function mazer.mazer_mail_follow_up_v1(text, text, text) to authenticated;
grant execute on function mazer.mazer_mail_clear_case_v1(text, bigint) to authenticated;
grant execute on function mazer.mazer_mail_clear_all_v1(jsonb) to authenticated;
grant execute on function mazer.mazer_mail_owner_reply_v1(text, text, text) to service_role;
grant execute on function mazer.mazer_mail_owner_scrub_v1(integer) to service_role;

-- ---------------------------------------------------------------------------------------------------------------
-- Post-image assertions: abort the whole transaction if the result is not what the proposal says.
-- ---------------------------------------------------------------------------------------------------------------
do $postimage$
declare
  v_tbl text;
  v_fn record;
  v_owner oid := (select c.relowner from pg_catalog.pg_class c where c.oid = 'mazer.mazer_mail_cases'::regclass);
begin
  foreach v_tbl in array array['mazer.mazer_mail_cases', 'mazer.mazer_mail_messages'] loop
    if has_table_privilege('anon', v_tbl, 'select,insert,update,delete,truncate,references,trigger')
       or has_table_privilege('authenticated', v_tbl, 'select,insert,update,delete,truncate,references,trigger')
       or has_any_column_privilege('anon', v_tbl, 'select,insert,update,references')
       or has_any_column_privilege('authenticated', v_tbl, 'select,insert,update,references')
       or exists (select 1 from pg_catalog.pg_class c, pg_catalog.aclexplode(c.relacl) a
                  where c.oid = v_tbl::regclass and a.grantee = 0)
    then
      raise exception 'MAZER_MAIL_POSTIMAGE_CLIENT_TABLE_PRIVILEGE';
    end if;
    -- service_role: select + delete only.
    if not has_table_privilege('service_role', v_tbl, 'select')
       or not has_table_privilege('service_role', v_tbl, 'delete')
       or has_table_privilege('service_role', v_tbl, 'insert,update,truncate,references,trigger')
       or has_any_column_privilege('service_role', v_tbl, 'insert,update')
    then
      raise exception 'MAZER_MAIL_POSTIMAGE_SERVICE_ROLE_PRIVILEGE';
    end if;
    if not (select c.relrowsecurity from pg_catalog.pg_class c where c.oid = v_tbl::regclass) then
      raise exception 'MAZER_MAIL_POSTIMAGE_RLS_OFF';
    end if;
    if exists (select 1 from pg_catalog.pg_policy where polrelid = v_tbl::regclass) then
      raise exception 'MAZER_MAIL_POSTIMAGE_UNEXPECTED_POLICY';
    end if;
    if exists (select 1 from pg_catalog.pg_trigger t where t.tgrelid = v_tbl::regclass and not t.tgisinternal) then
      raise exception 'MAZER_MAIL_POSTIMAGE_UNEXPECTED_TRIGGER';
    end if;
    if (select c.relowner from pg_catalog.pg_class c where c.oid = v_tbl::regclass) <> v_owner then
      raise exception 'MAZER_MAIL_POSTIMAGE_OWNER';
    end if;
  end loop;

  -- Function shape and ACL matrix: every mazer_mail_* function is DEFINER, search_path '', lock_timeout 3s, owned
  -- like the tables, never executable by public; the EXECUTE grants are exactly the contract's.
  if (select count(*) from pg_catalog.pg_proc p
      where p.pronamespace = 'mazer'::regnamespace and p.proname like 'mazer\_mail\_%' escape '\') <> 11 then
    raise exception 'MAZER_MAIL_POSTIMAGE_FUNCTION_COUNT';
  end if;
  for v_fn in
    select p.oid, p.proname, p.prosecdef, p.proconfig, p.proowner
    from pg_catalog.pg_proc p
    where p.pronamespace = 'mazer'::regnamespace and p.proname like 'mazer\_mail\_%' escape '\'
  loop
    if not v_fn.prosecdef
       or not (v_fn.proconfig @> array['search_path=""', 'lock_timeout=3s'])
       or v_fn.proowner <> v_owner then
      raise exception 'MAZER_MAIL_POSTIMAGE_FUNCTION_SHAPE %', v_fn.proname;
    end if;
    if has_function_privilege('public', v_fn.oid, 'execute')
       or has_function_privilege('anon', v_fn.oid, 'execute') is distinct from (v_fn.proname = 'mazer_mail_submit_case_v1')
       or has_function_privilege('authenticated', v_fn.oid, 'execute')
          is distinct from (v_fn.proname in ('mazer_mail_submit_case_v1', 'mazer_mail_inbox_v1', 'mazer_mail_summary_v1', 'mazer_mail_follow_up_v1',
                              'mazer_mail_clear_case_v1', 'mazer_mail_clear_all_v1'))
       or has_function_privilege('service_role', v_fn.oid, 'execute')
          is distinct from (v_fn.proname in ('mazer_mail_owner_reply_v1', 'mazer_mail_owner_scrub_v1'))
       or exists (select 1 from pg_catalog.pg_proc p, pg_catalog.aclexplode(p.proacl) a where p.oid = v_fn.oid and a.grantee = 0)
    then
      raise exception 'MAZER_MAIL_POSTIMAGE_FUNCTION_ACL %', v_fn.proname;
    end if;
  end loop;

  -- Foreign keys: cases.user_id -> auth.users (cascade, nullable) is the only one on cases; messages.case_id ->
  -- cases (cascade, not null) is the only one on messages.
  if not exists (
    select 1
    from pg_catalog.pg_constraint k
    join pg_catalog.pg_attribute a on a.attrelid = k.conrelid and a.attnum = k.conkey[1]
    where k.conrelid = 'mazer.mazer_mail_cases'::regclass and k.contype = 'f'
      and k.confrelid = 'auth.users'::regclass and k.confdeltype = 'c'
      and array_length(k.conkey, 1) = 1 and a.attname = 'user_id' and not a.attnotnull
  ) or (select count(*) from pg_catalog.pg_constraint k where k.conrelid = 'mazer.mazer_mail_cases'::regclass and k.contype = 'f') <> 1
  or not exists (
    select 1
    from pg_catalog.pg_constraint k
    join pg_catalog.pg_attribute a on a.attrelid = k.conrelid and a.attnum = k.conkey[1]
    where k.conrelid = 'mazer.mazer_mail_messages'::regclass and k.contype = 'f'
      and k.confrelid = 'mazer.mazer_mail_cases'::regclass and k.confdeltype = 'c'
      and array_length(k.conkey, 1) = 1 and a.attname = 'case_id' and a.attnotnull
  ) or (select count(*) from pg_catalog.pg_constraint k where k.conrelid = 'mazer.mazer_mail_messages'::regclass and k.contype = 'f') <> 1
  then
    raise exception 'MAZER_MAIL_POSTIMAGE_FOREIGN_KEY';
  end if;
end;
$postimage$;

commit;
