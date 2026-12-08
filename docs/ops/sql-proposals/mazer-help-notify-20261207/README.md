# Proposal: Help message notify email, ref codes and submit v2 (2026-12-07)

Status: PROPOSED, NOT APPLIED. Nothing here ran against Supabase (the only live access was read-only preimage SQL through `sb-query.ps1`; no row data of `mazer_help_requests` beyond counts). Applying needs an owner box naming the sha256 of each exact file (`../../MAZER-SQL-CHANGE-PROCESS.md`). The Edge Function `mazer-help-notify` that sends the email is built separately in FawxzzyWeb (Lane E of the 2026-12-07 contract); the client that calls v2 is built separately in Mazer.

Files (LF bytes; `.gitattributes` keeps `docs/ops/sql-proposals/**` LF; hash and apply only LF bytes; hashes in `SHA256SUMS.txt`):

| File | Step | What |
|---|---|---|
| `apply.sql` | 1 | columns, ref generator, submit v2, claim / finish, helper functions. No outbound call possible yet. |
| `apply-trigger.sql` | 3 (LAST) | AFTER INSERT trigger and the pg_cron sweep job. Refuses to run without the Vault secret. |
| `rollback-trigger.sql` | kill switch | drops the trigger and the job only; messages keep saving and wait as `pending`. |
| `rollback.sql` | full rollback | everything above; keeps the new columns if the table holds rows. |

Scratch evidence (every log starts with `### tested_file=<path> sha256=<hash>` lines for every input):
- pglite 0.5.13: `scratch-test/helpnotifytest.cjs`, log `scratch-test/run-pglite.txt` (149 checks, 0 failed).
- PostgreSQL 17.9 with the repo harness (`scripts/db-scratch/scratch-pg.mjs`, non-superuser runner `postgres`): `scratch-test/pg17/run-pg17-pair.txt` (apply clean, check passes, second apply refused by its own guard, rollback clean, catalog after rollback equals catalog before) and `scratch-test/pg17/run-pg17-flow.txt` (claim races on two real connections, step 3 and both rollbacks as the runner; 22 checks, 0 failed).

Live read-only preimage (2026-12-08 02:39-02:41Z UTC): `preimage/c_help_notify.sql|json`, `preimage/c_help_notify_net.sql|json`, and the standard pack (`run-preimage-pack.ps1`, `-IncludeVolatile`) in `preimage/pack/` with `EVIDENCE.txt` and `SHA256SUMS.txt`. `pack/SHA256SUMS.txt` (the query files) verifies as committed; the JSON hashes in `EVIDENCE.txt` are of the bytes as captured (CRLF with a BOM), while git stores the JSON files LF (`.gitattributes`), so they match only before checkout normalisation (same as `../mazer-help-requests-20261126/`).

## What it creates (step 1, `apply.sql`, one transaction, additive)
- `mazer.mazer_new_help_ref()`: `MZ-` + 6 characters from `ABCDEFGHJKMNPQRSTUVWXYZ23456789` (no 0/O, 1/I/L), 31^6 = 887,503,681 codes. Randomness from `gen_random_uuid()` bytes with the version/variant bytes skipped and bytes >= 248 rejected, so every character is equally likely (3000 draws in the pglite test use all 31 characters). Re-draws on a collision (up to 5); the unique index is the backstop. Invoker, owner-only EXECUTE.
- New columns on `mazer.mazer_help_requests` (v1 inserts unchanged, every column nullable or defaulted): `ref_code` (NOT NULL, default the generator, unique index, CHECK on the format), `category` (bug / question / idea / other), `platform` (ios / android / desktop / other), `standalone boolean`, `viewport` (`^[0-9]{2,5}x[0-9]{2,5}$`), `notify_status` (pending / sending / sent / failed / skipped, default pending), `notified_at` (set exactly when sent, CHECK), `notify_attempts smallint` (0..5), `notify_error` (code only, `^[A-Z0-9_]{1,64}$`), `notify_claimed_at` (CHECK: set whenever `sending`). Partial indexes for the sweep queue and the sent-in-window count.
- `mazer.mazer_submit_help_request_v2(p_email, p_message, p_category, p_build_id, p_player_level, p_game_mode, p_platform, p_standalone, p_viewport)`, all after `p_message` default NULL. v1's validation, error codes, six limits, two-pass count and advisory lock key (`'mazer_help_requests'`) copied verbatim, so v1 and v2 share ONE budget (tested: 2 v1 + 1 v2 for one address, the 4th call refused). New: `p_email` NULL or blank from a signed-in caller -> that account's `auth.users.email` (trimmed, same shape rules; never a parameter, never echoed; a guest still gets `MAZER_HELP_BAD_EMAIL`). Bad category / platform / viewport / build / level / mode become NULL, never an error. Returns `{"status":"saved","ref":"MZ-XXXXXX"}` or `{"status":"rate_limited","retry_after_seconds":n}`. EXECUTE: `anon`, `authenticated`.
- `mazer.mazer_claim_help_notification_v1(p_id uuid) returns jsonb` and `mazer.mazer_finish_help_notification_v1(p_id uuid, p_ok boolean, p_error text) returns void`: SECURITY DEFINER, `search_path=''`, `lock_timeout=3s`, EXECUTE for `service_role` only.
  - Claim answers `{"status":"claimed","row":{ref_code, category, message, contact_email, signed_in, user_id, player_level, game_mode, build_id, platform, standalone, viewport, created_at}}` (13 keys), `{"status":"skip","reason":"already_sent|not_found|attempts_exhausted|in_progress|skipped"}` or `{"status":"capped","retry_after_seconds":n}`. On `claimed`: status `sending`, attempts + 1, `notify_claimed_at = now()`. `sending` older than 10 minutes is claimable again; at 5 attempts it answers `attempts_exhausted` (a row stuck in `sending` on its 5th attempt is closed as `failed`, `STUCK_SENDING`).
  - Finish changes only a `sending` row (a late or repeated call is a no-op): ok -> `sent` + `notified_at`, error cleared; not ok -> `failed` + the code, anything not matching `^[A-Z0-9_]{1,64}$` (including NULL and provider text) stored as `UNKNOWN`.
- Owner-only helpers for step 3: `mazer_help_notify_post_v1(id)` (reads the Vault secret, queues `net.http_post` to `https://bxtcuhkotumitoqtrcej.supabase.co/functions/v1/mazer-help-notify`, header `x-mazer-notify-secret`, body `{"id":"<uuid>"}` only, 10 s timeout; no secret or an empty one -> no call), `mazer_help_notify_on_insert_v1()` (trigger body, every error swallowed, logs `MAZER_HELP_NOTIFY_ENQUEUE_FAILED sqlstate=<code>` only), `mazer_help_notify_sweep_v1()` (up to 5 rows oldest first: pending / failed, or sending for over 10 minutes; attempts < 5; created in the last 3 days and at least 2 minutes ago; each post in its own handler, logs `MAZER_HELP_NOTIFY_SWEEP_POST_FAILED sqlstate=<code>`).
- Nothing existing is dropped or rewritten. v1's body is pinned by md5 in the preflight and the post-image.

Step 3 (`apply-trigger.sql`): trigger `mazer_help_requests_notify_after_insert` (AFTER INSERT, FOR EACH ROW) and pg_cron job `mazer-help-notify-sweep`, `*/5 * * * *`, command `select mazer.mazer_help_notify_sweep_v1()` (no secret in `cron.job` or `cron.job_run_details`). Drops / unschedules first, so running it twice leaves exactly one of each (tested on PG17 as the runner). The trigger fires for v1 inserts too, so messages from old cached clients are emailed as well.

## Contract deviations (Lane E must read these; no name or shape in the contract was changed)
1. **Added column `notify_claimed_at`.** The contract asks for stuck-`sending` reclaim after 10 minutes but lists no claim timestamp; `notified_at` must stay NULL until sent (CHECK), so a separate column is needed.
2. **Two extra skip reasons, `in_progress` and `skipped`.** `in_progress`: another claim holds the row (sending, under 10 minutes). `skipped`: status set to `skipped` by hand (nothing in the SQL sets it; it is the owner's "never email this row"). **Lane E must treat every `status: "skip"` as 200 / do nothing, whatever the reason.**
3. **Caps count in-flight and failed sends too.** The contract says "counted from `notified_at`". Counting only `sent` rows lets two concurrent claims both pass at 9 of 10 (shown by the cap-race mutant: 11 in the hour), and a failed attempt may still have been accepted by the provider. A row uses a slot when it is `sent` with `notified_at` in the window, or `sending` / `failed` with `notify_claimed_at` in the window; the row being claimed is not counted. Stricter than the contract, never looser. Over a cap the row is left exactly as it was (`pending` stays `pending`).
4. **The trigger and the job are a separate file run last** (`apply-trigger.sql`), with a separate kill switch (`rollback-trigger.sql`). The contract asks for the trigger to be created LAST, after the function is deployed and a signed test call succeeded; one file cannot do that.
5. **Rollback keeps the new columns when rows exist** (the table itself is v1's and is never dropped). "Keeps the table if rows exist" in the contract maps to this.
6. **The sweep skips rows younger than 2 minutes** (the insert trigger already queued them), so a fresh row is not posted twice by the trigger and a sweep that runs in the same minute.

## Error and apply-time codes
- v2 runtime: `MAZER_HELP_BAD_EMAIL` (22023), `MAZER_HELP_MESSAGE_EMPTY` (22023), `MAZER_HELP_MESSAGE_TOO_LONG` (22001), 55P03 on a lock wait over 3 s, 23503 for a deleted account with a still-valid JWT (as v1; DETAIL holds only the caller's own user id). Message text is the bare code.
- `apply.sql` preflight: `MAZER_HELP_NOTIFY_PREIMAGE_MISSING_SCHEMA`, `_MISSING_TABLE`, `_MISSING_AUTH_USERS`, `_V1_CHANGED` (md5 or owner), `_FUNCTION_EXISTS` (any of the 7 names, any signature), `_COLUMN_EXISTS`, `_TRIGGER_EXISTS`, `_MISSING_PG_NET`, `_MISSING_VAULT`. Post-image: `MAZER_HELP_NOTIFY_POSTIMAGE_V1_CHANGED`, `_V2_ACL`, `_WORKER_ACL`, `_HELPER_ACL`, `_FUNCTION_SHAPE`, `_CLIENT_TABLE_PRIVILEGE`, `_SERVICE_ROLE_PRIVILEGE`, `_RLS`, `_COLUMNS`, `_UNEXPECTED_TRIGGER`, `_REF_FORMAT`. Each one aborts the whole transaction (6 preflight aborts and 10 post-image mutants in the pglite log).
- `apply-trigger.sql`: `MAZER_HELP_NOTIFY_TRIGGER_NEEDS_APPLY_SQL`, `_MISSING_PG_CRON`, `_MISSING_SECRET`, `_POSTIMAGE_TRIGGER`, `_POSTIMAGE_CRON`. `rollback.sql`: `MAZER_HELP_NOTIFY_ROLLBACK_MISSING_TABLE`, `_NOT_APPLIED`, `_INCOMPLETE`, `_CRON_LEFT`, `_V1_CHANGED`; notice `MAZER_HELP_NOTIFY_ROLLBACK_KEPT_COLUMNS rows=n`. `rollback-trigger.sql`: `MAZER_HELP_NOTIFY_KILL_SWITCH_INCOMPLETE`.

## PII and the secret
- Email and message leave the database only through the claim function, only to `service_role`. No error, notice or log line contains an email, a message or the secret (static check in the pglite test: every `raise` line carries a code and at most a SQLSTATE or a row count; a CHECK violation, whose DETAIL would print the row, is unreachable through v2 because v2 validates or NULLs every value first).
- The pg_net request body is `{"id":"<uuid>"}` only (tested: no email, message or ref code in the recorded call).
- The secret is never in a file, a parameter or a cron command: `post_v1` reads it from `vault.decrypted_secrets` at call time. It IS in the queued request's headers (see Risks 1).
- The signed-in fallback email (`auth.users.email`) is stored in the row like a typed one and emailed to the owner; it is never returned to the caller (tested: the v2 answer holds no part of it).
- Lane E's response body is stored by pg_net in `net._http_response` for `pg_net.ttl` = 6 hours: it must hold no PII.

## Live preimage facts (read-only, 2026-12-08 02:39-02:41Z)
- PG 17.6, `en_US.UTF-8`. pg_net 0.20.4 (functions in schema `net`), pg_cron 1.6.4 (`cron.timezone` GMT, `cron.log_run` on), supabase_vault 0.3.1 (unique partial index on secret name). No help job, no secret named `mazer_help_notify_secret`, 0 rows in the pg_net queue, its responses and `cron.job_run_details`.
- `mazer.mazer_help_requests`: 0 rows, owner `postgres`, RLS on (not forced), 0 policies, no trigger, ACL `{postgres=arwdDxtm/postgres,service_role=rd/postgres}` plus column UPDATE for `service_role` on `status` and `closed_at` (asserted by the post-image). v1: owner `postgres`, definer, `search_path=""`, `lock_timeout=3s`, EXECUTE `anon` / `authenticated`, `md5(prosrc)` `b4573e0b182fdb1446665ae24454d4ab`, `cr_count` 0, equal to the repository text in `../mazer-help-requests-20261126/apply.sql`.
- Runner `postgres`: not a superuser, bypasses RLS, SELECT on `auth.users.email`, `vault.secrets` and `vault.decrypted_secrets`, EXECUTE on `net.http_post`, `cron.schedule` / `cron.unschedule` and `vault.create_secret`. `service_role` can read `vault.decrypted_secrets` (platform default, unchanged here).
- `net.http_request_queue` and `net._http_response`: ACL grants everything to PUBLIC; `anon` and `authenticated` have USAGE on `net` (see Risks 1).
- `auth.users`: 137 rows, 0 anonymous, 0 NULL or empty emails, 136 pass the v1 email shape, 1 fails it (no dot after `@`). `log_parameter_max_length_on_error = 0`, `log_statement = ddl`, `log_min_duration_statement = -1`. No open transactions, no ungranted lock waits on the table.

## Checklist (`../../MAZER-SQL-CHANGE-PROCESS.md`)
- [x] Live capture: standard pack in `preimage/pack/` with `EVIDENCE.txt`, plus `preimage/c_help_notify*.{sql,json}`.
- [x] Pin source: v1 `md5_stored` `b4573e0b182fdb1446665ae24454d4ab` from the live capture, LF, `cr_count` 0; the repository v1 file matches it as-is (the scratch preimage is built from that file and the guard passes on it).
- [x] Faithful scratch stub: PG 17.9, runner `postgres` non-superuser, `auth.users` owned by stub `supabase_auth_admin`, v1 installed by its own merged apply file. pg_net, Vault and pg_cron are stand-ins (below).
- [x] Apply and rollback pair: passed (`run-pg17-pair.txt`).
- [x] Rollback works for the runner role: no object on `auth.users`; trigger and job removal tested as `postgres` (`run-pg17-flow.txt`).
- [x] Mutation and abort tests: 6 preflight aborts, 10 post-image mutants, 2 cap-arithmetic mutants, the trigger-handler mutant, re-apply and second-rollback aborts (pglite); lock mutants (PG17 flow).
- [x] Concurrency: claim races on PG17, numbers below. Not tested: the 3 s `lock_timeout` firing under a real queue.
- [x] Evidence logs carry sha256 headers: `run-pglite.txt`, `run-pg17-pair.txt`, `run-pg17-flow.txt`.
- [ ] Independent review: to do.
- [ ] Fresh read-only preimage immediately before the apply: to do at apply time.
- [ ] Boxes (owner approves the sha256 of `apply.sql`, then of `apply-trigger.sql`; apply through the wrapper; post-image read-back): to do.

## Locks and concurrency
- `apply.sql`: ACCESS EXCLUSIVE on `mazer.mazer_help_requests` only (0 rows at capture; a running submit holds it for milliseconds). Nothing locks `auth.users`. `lock_timeout 3s`, `statement_timeout 15s`: a blocked apply fails and changes nothing.
- `apply-trigger.sql` / `rollback-trigger.sql`: SHARE ROW EXCLUSIVE for the trigger DDL, milliseconds. `rollback.sql`: ACCESS EXCLUSIVE first, so no submit can commit between the row count and the column drop.
- Runtime: submit (v1/v2) takes the `'mazer_help_requests'` advisory lock, then inserts (the trigger only adds a pg_net queue row, which is not visible until commit, so a rolled-back insert sends nothing). Claim takes the `'mazer_help_notify'` advisory lock, then the row lock (FOR UPDATE). Finish takes the row lock only. No lock is taken in two orders, so no deadlock cycle. Every count runs after its lock in a new READ COMMITTED snapshot (the PostgREST default; under REPEATABLE READ the recount would not see the other commit).
- PG17 flow test (`scratch-test/pg17/flow-test.mjs`, two real connections as the runner, marker-lock handshake so start-up order cannot change the result; A holds its claim open 2 s):
  - Same row: as proposed, 3 of 3 trials A claims and B, waiting about 1.7 s for A's commit, answers `skip / in_progress`; attempts end at 1. Mutant with the advisory lock and FOR UPDATE removed: 3 of 3 both claim (two emails), attempts 2.
  - Hour cap at 9 of 10: as proposed, 3 of 3 A claims and B answers `capped`, 10 in the hour. Mutant with only the advisory lock removed: 3 of 3 B claims too, 11 in the hour.

## Scratch stand-ins (not live behaviour)
- pg_net: `net.http_post` is a SECURITY DEFINER stub that RECORDS the call (url, body, headers, timeout) in `net.stub_calls` and can be told to fail (`net.stub_mode`); the real one queues for a background worker and its failures are asynchronous (the row stays `pending` and the sweep retries).
- Vault: a plain table and a view, no encryption; production stores the value with `vault.create_secret`. The tests store throwaway TEST values, never a real secret.
- pg_cron: a table plus `schedule` / `unschedule` functions; no job ever runs, so the 5-minute cadence is untested (the sweep function is called directly).
- Roles and `auth.users` (id, email) are stubs; `auth.uid()` reads `request.jwt.claim.sub`. pglite's applier is a superuser (the PG17 runs use the real non-superuser runner shape). The PG17 cluster uses locale C.
- Not tested anywhere: the Edge Function itself (Lane E), real pg_net delivery and retries, Resend, the real Vault decrypt.

## Repeating the runs
```
# pglite (sandbox per memory reference-sql-sandbox-pglite, @electric-sql/pglite 0.5.13)
PGLITE_SANDBOX=<sandbox dir> node docs/ops/sql-proposals/mazer-help-notify-20261207/scratch-test/helpnotifytest.cjs <repo root>
# PostgreSQL 17 (init refuses a non-empty folder: use a new --dir for a repeat)
node scripts/db-scratch/scratch-pg.mjs init  --dir <new dir> --port 55447
node scripts/db-scratch/scratch-pg.mjs build --dir <dir> --extra-super docs/ops/sql-proposals/mazer-help-notify-20261207/scratch-test/pg17/ext-stub.sql --extra docs/ops/sql-proposals/mazer-help-notify-20261207/scratch-test/pg17/app-stub.sql --extra docs/ops/sql-proposals/mazer-help-requests-20261126/apply.sql
node scripts/db-scratch/scratch-pg.mjs pair  --dir <dir> --apply docs/ops/sql-proposals/mazer-help-notify-20261207/apply.sql --rollback docs/ops/sql-proposals/mazer-help-notify-20261207/rollback.sql --seed docs/ops/sql-proposals/mazer-help-notify-20261207/scratch-test/pg17/seed.sql --check docs/ops/sql-proposals/mazer-help-notify-20261207/scratch-test/pg17/check.sql --reapply --schemas mazer
node docs/ops/sql-proposals/mazer-help-notify-20261207/scratch-test/pg17/flow-test.mjs --dir <dir>
node scripts/db-scratch/scratch-pg.mjs stop  --dir <dir>
```
The pair's catalog snapshot covers schema `mazer` only (the stand-in `net`, `vault` and `cron` schemas are not compared); `flow-test.mjs` checks the trigger, the job and the rollbacks directly.

## Apply runbook (when approved; order matters)
1. **Fresh preimage**, minutes before: re-run `preimage/c_help_notify.sql` and `c_help_notify_net.sql` read-only and the pack with `-IncludeVolatile`. Stop if v1's md5, the table shape, the ACLs or the row count differ, if a help trigger, job or secret already exists, or if a long transaction is open.
2. **Apply `apply.sql`** through the wrapper with its approved sha256, then read the post-image back. From here v2 works and every new row gets a ref code; no outbound call can happen.
3. **One secret, generated locally, never printed.** Generate a random value in a local shell into a variable (32 random bytes, hex or base64url); never echo it, never write it to a file in a repo, a log or a chat. From that one variable:
   - store it in Vault under the name `mazer_help_notify_secret` (Supabase dashboard Vault page, or `vault.create_secret(<value>, 'mazer_help_notify_secret', ...)`), never through a wrapper, script or SQL editor that keeps query text or history (owner box: this is a credential action);
   - set the Edge Function secret `MAZER_HELP_NOTIFY_SECRET` to the same value (dashboard Edge Function secrets, or a CLI path that reads it without putting it on a logged command line).
   Then clear the variable and the clipboard. Check presence only: `select count(*) from vault.decrypted_secrets where name = 'mazer_help_notify_secret' and decrypted_secret <> ''` must be 1 (never select the value).
4. **Deploy the Edge Function** `mazer-help-notify` (FawxzzyWeb, `verify_jwt = false`) and make one signed test call with a real `id` of a test row (or a random uuid, which must answer `skip / not_found`). Confirm the email arrives (or the skip), the row ends `sent`, and nothing PII is in the function log.
5. **Apply `apply-trigger.sql` LAST** through the wrapper with its approved sha256. It refuses to run without the secret. Then send one Help message from a test account and confirm one email and `notify_status = 'sent'`.
6. Ship the client that calls v2 only after step 2 (v2 works without the trigger; rows wait as `pending` until step 5).

## Rollback
- **Stop all email, keep everything else**: `rollback-trigger.sql` (idempotent). Messages keep saving; they wait as `pending` and are swept on the next `apply-trigger.sql` if under 3 days old.
- **Full**: first ship or revert the client to v1 (after `rollback.sql`, a v2 call gets "function does not exist"). Then `rollback.sql`: unschedules the job, drops the trigger and the six functions; with 0 rows it also drops the columns and the generator (catalog equals the preimage, `run-pg17-pair.txt`); with rows it keeps the columns, the generator (the `ref_code` default needs it) and all data, and raises `MAZER_HELP_NOTIFY_ROLLBACK_KEPT_COLUMNS rows=n`. v1 keeps working throughout (tested after a rollback with rows). `apply.sql` then refuses to run again (`_FUNCTION_EXISTS` / `_COLUMN_EXISTS`); a re-apply needs a new proposal.
- Rotate the secret: `vault.update_secret` and the function secret from one new local value, function first is fine (a mismatch only makes calls fail with 401 and rows wait for the sweep).
- Rows that existed before step 5 have `pending` and, if under 3 days old, are emailed by the first sweep after it (0 rows at capture).

## Risks and limits (open)
1. **The secret sits in the pg_net queue row** (`net.http_request_queue.headers`) between the insert's commit and the worker's send (normally under a second). That table's ACL grants SELECT to PUBLIC and `anon` / `authenticated` have USAGE on `net`, so it is readable through the API only if `net` is an exposed PostgREST schema (`pgrst_settings` was NULL in the capture, so the exposed-schema list was NOT read: UNVERIFIED; check `net` is not exposed before step 5). Impact if leaked: someone can make the function process ids; random ids answer `not_found`, sent rows `already_sent`, and a real waiting row is emailed as it would have been anyway, inside the caps. Rotate the secret (Rollback) if it leaks.
2. **Resend's daily quota is shared with auth mail** (plan UNVERIFIED). The caps (10 per hour, 30 per 24 h, counted from claims) bound Help mail at 30 a day; check the plan's daily limit leaves room for auth mail above that.
3. **At-least-once delivery**: if the function sends but its `finish` call never lands, the row is reclaimed after 10 minutes and emailed again (at most 5 times in total). The caps count ROWS (a retried row holds one slot, by its latest claim), so if the provider accepts a message but the function records a failure (timeout), the real number of emails can exceed 10 an hour by those retries.
4. **Rows older than 3 days are never swept**; a row stuck in `sending` on its 5th attempt stays `sending` until claimed again (claim closes it as `failed`). Visible with a read-only count by `notify_status`.
5. **While capped, the sweep re-posts the 5 oldest waiting rows every 5 minutes** (at most 60 calls an hour, each answered `capped` without an email).
6. **One live account email fails the shape check** (no dot after `@`): that player must type an email (v2 answers `MAZER_HELP_BAD_EMAIL` for the fallback, the client shows the email field).
7. **`when others` does not catch `query_canceled`** (statement timeout, cancel) inside the trigger: such an insert fails like any cancelled statement. The trigger's own work is one Vault read and one queue insert (milliseconds).
8. **Dropping v2 in `rollback.sql` breaks a client that calls v2**: revert the client first (above).
9. The back-fill in `apply.sql` would abort (unique index) on a ref collision among existing rows, because the generator's exists-check does not see codes assigned earlier in the same UPDATE; with 0 rows at capture this cannot happen, and an abort changes nothing.
10. `log_parameter_max_length = -1` (as for v1): if duration logging is ever turned on, v2's parameters (email, message) would be logged in full. Set it to 0 first if that changes.
