# Proposal: Mail cases (Help and Feedback with a thread), database half (MAZER-MSG-004, 2026-12-08)

Status: PROPOSED, NOT APPLIED. Nothing here ran against Supabase or any real database; every test ran on throwaway local Postgres (pglite and a PostgreSQL 17.9 scratch cluster). Applying needs an owner box naming the sha256 of the exact apply file (`../../MAZER-SQL-CHANGE-PROCESS.md`). No client code is built in this lane.

Apply file: `apply.sql` (one transaction, NEW objects only). Rollback: `rollback.sql`. Hashes (LF bytes as committed; `.gitattributes` keeps `docs/ops/sql-proposals/**` LF; hash and apply only LF bytes; `SHA256SUMS.txt` holds the same two lines):

```
a91866ff600ea35c4700da1d80920bcf00cd8a840ce5a5a72d523a205ea9903e  apply.sql
e0a43c48e537641c0c72bd9be5471ff5cb7c968ee5cacfe80a143aad33021dec  rollback.sql
```
Any later edit to either file voids these hashes and the logs below; recompute and re-run everything.

**Amended 2026-12-08 (this revision, by the author)**: added player Clear (a hide, section below) and an owner needs-reply read (`ops/read-needs-reply.sql`); the alert-parity findings are in "Owner alert" below. The earlier independent review (`pr782-mail-cases-sql-review-20261208.md`) covered the PREVIOUS bytes (apply bc9687cf..., rollback c6db0191...); it does NOT cover these bytes, so **a new independent review is required** before any owner box. The earlier review's two P2 notes are carried under "Review carry-overs".

## What it creates, and what stays unchanged
- Tables: `mazer.mazer_mail_cases` (one row per case, Help or Feedback) and `mazer.mazer_mail_messages` (the thread; sender `player` or `team`; body 1..600 characters, plain text, already cleaned).
- Functions (all `SECURITY DEFINER`, `search_path = ''`, `lock_timeout = 3s`, EXECUTE revoked from `public`, `anon`, `authenticated`, `service_role` first, then granted exactly as below):

| Function | Who can run it |
|---|---|
| `mazer_mail_submit_case_v1(kind, body, client_key, elapsed_ms, website, contact_email, build_id, player_level, game_mode, tried_rule)` | `anon`, `authenticated` |
| `mazer_mail_inbox_v1(limit)` own cases and their newest 20 messages | `authenticated` |
| `mazer_mail_summary_v1()` counts and latest team activity time (unread marker) | `authenticated` |
| `mazer_mail_follow_up_v1(case_no, body, client_key)` | `authenticated` |
| `mazer_mail_clear_case_v1(case_no, as_of)` hide ONE of the caller's own cases from the caller's inbox | `authenticated` |
| `mazer_mail_clear_all_v1(as_of)` hide all of the caller's own visible cases | `authenticated` |
| `mazer_mail_owner_reply_v1(case_no, body, status)` | `service_role` |
| `mazer_mail_owner_scrub_v1(batch)` retention | `service_role` |
| `mazer_mail_clean_text_v1`, `mazer_mail_norm_case_no_v1`, `mazer_mail_new_case_no_v1` (internal helpers) | nobody (the definer functions call them as the owner) |

- Clients (`anon`, `authenticated`, `public`) get NO table privilege; RLS is on (not forced) with NO policy: two locks. `service_role` gets select and delete on both tables only; every other owner write goes through the owner functions.
- Unchanged: `mazer.mazer_help_requests` and `mazer.mazer_submit_help_request_v1` (the live Help intake) are not altered and not read by any new function; the preflight only checks that they still exist. No ALTER of any live table, no trigger, no policy, no change to `delete_account_v2`.

## Why
The Help and Feedback forms become cases with a thread the player can read and answer inside the game (Mail), without a reply email for signed-in players. Guests (the players most likely to need help: lost progress, sign-in trouble) can still ask, with a one-time contact address.

## Decisions and trade-offs
1. **Case id**: `H-` (help) or `F-` (feedback) plus 6 Crockford base32 characters from `gen_random_uuid()` bytes (30 bits; the id is a label, never a key and never a credential, and every read is keyed by `auth.uid()`). Unique constraint, insert retries up to 8 times on a clash (`MAZER_MAIL_CASE_NO_EXHAUSTED` after that), the generator itself redraws up to 20 times to avoid a short reject list of unfortunate words (`ASS SEX KKK WTF HOE TWAT DYKE`). Players may type the id in any case, with spaces or no hyphen, and `o`/`i`/`l` read as `0`/`1`/`1`.
2. **Enumeration**: a guest cannot read any case (no function returns guest rows), and a signed-in caller's unknown id and someone else's id answer the same `MAZER_MAIL_CASE_NOT_FOUND`, as does a malformed id. The case id space is small on purpose; it protects nothing because nothing is looked up by id alone.
3. **One-time contact rule**: a guest MUST give an email (it is the only way to reply); a signed-in caller's email parameter is ignored completely (never validated, never stored; CHECK `signed_in_no_email`). Closing a case (resolved or noted) clears the address in the same statement (CHECK `closed_no_email`). The scrub function clears any remaining guest address 30 days after the case was sent, open or not. The address is never echoed: no error, notice or return value contains it; every value is validated before the insert with the same rules as the CHECKs, so a CHECK DETAIL (which would print the row) is unreachable through a client function (tested).
4. **Rate limits** (constants in the function; change only with a new version): per signed-in user 3 per rolling hour and 10 per 24 h; per address (guests, lower-cased) 3 per hour and 10 per 24 h; all guests together 30 per hour; everyone 90 per hour. Two-pass count: an unlocked count refuses a flood at once, a transaction advisory lock then a recount lets a case in, so two concurrent calls cannot both take the last slot (PG17 race test, 5 of 5, mutant without the lock over-fills 5 of 5). The longest wait among used-up limits is answered. A retried double submit gets its receipt back even over a limit.
5. **Follow-ups (my proposal, not from the contract; the owner may change the numbers)**: 10 per hour and 30 per 24 h per user (one advisory lock per player), at most 40 messages per case (`{"status":"case_full"}` after that). A player reply puts a Replied, Resolved or Noted case back to Received and clears `closed_at` (tested).
6. **Honeypot and minimum elapsed**: the `website` parameter must be empty (`MAZER_MAIL_REJECTED`) and `elapsed_ms` at least 2000 (`MAZER_MAIL_TOO_FAST`); both are checked before anything is counted or stored. The client sends the elapsed time itself, so this stops lazy bots only, not a scripted caller.
7. **Text**: raw input over 4000 characters is refused before any regex; the cleaner applies NFC, converts CRLF/CR to LF, strips control, bidi, zero-width, invisible-filler and Unicode tag characters (U+E0000..E007F), turns tabs and exotic spaces into one space, collapses 3+ line breaks to 2, trims; the cleaned body must be 1..600 characters (counted as characters, astral emoji count once). Message text is untrusted plain text: any viewer must HTML-escape it and neutralise a leading `= + - @` in a spreadsheet export (the owner read files print it as text only).
8. **Idempotency**: a random 16..64 character client key per compose. Unique index per actor (guests share one namespace); a repeat returns the same case id with `duplicate: true` and stores nothing. For guests the repeat counts only when it carries the SAME address: a key reused with another address is refused with `MAZER_MAIL_BAD_CLIENT_KEY`, so a guessed or squatted key cannot reveal another guest's case id or silently swallow a message (found in the review pass). Follow-ups have their own key per case. The client must generate a fresh random key per compose (a constant or short key defeats this).
9. **Account deletion**: `user_id references auth.users(id) on delete cascade`, and messages cascade from their case, so a deleted account's cases and threads go with it (tested). Guest rows are not linked to any account.
10. **Retention** (owner-run, no scheduler yet): guest contact addresses 30 days after sending, closed cases (resolved or noted) 180 days after they were closed, one batch per call (default 500, max 1000), `for update skip locked`. `ops/read-retention-due.sql` shows what is due.
11. **Rollback keeps data**: with any row in either table `rollback.sql` drops only the eleven functions and raises notice `MAZER_MAIL_ROLLBACK_KEPT_TABLES cases=n messages=n`; clients still have no privilege. Answer or delete the rows, run it again, and the empty tables are dropped. After a rollback that kept rows, `apply.sql` refuses to run (`MAZER_MAIL_PREIMAGE_TABLE_EXISTS`); it never adopts an existing table.

## Player Clear (hide, not delete)
**In plain words: Clear only hides a case from the player's own Mail. It does not delete anything. The owner still sees the case, its thread and any guest contact rules exactly as before, and the record stays until the normal retention in decision 10 (guest address 30 days, closed cases 180 days after closing).** The player cannot get a cleared case back by themselves and cannot erase their history; if a player wants data removed, that is account deletion (cascade, tested).
- Storage: one new nullable column `player_hidden_at timestamptz` on the NEW table `mazer_mail_cases`, with a CHECK that only signed-in cases can carry it (guest cases are never readable, so there is nothing to hide). No live table is altered.
- `mazer_mail_clear_case_v1(case_no, as_of default null)`: own row only (matched on `auth.uid()` and the case id; another player's id, an unknown id and a malformed id all answer `MAZER_MAIL_CASE_NOT_FOUND`; anon and signed-out get `MAZER_MAIL_SIGN_IN_REQUIRED`; anon has no EXECUTE at all). Idempotent: clearing again changes nothing and returns the same shape. Returns `{status:'cleared', case_no, still_visible}`.
- `mazer_mail_clear_all_v1(as_of default null)`: same, for every one of the caller's visible cases; returns `{status:'cleared', cleared:n}` (0 when nothing is visible).
- **Reappear rule**: a case is visible iff it was never hidden OR a TEAM message was created after `player_hidden_at`. So a new team reply brings the case back with its whole thread (including the older messages); the owner's status-only change (for example Resolve with no message) does not. Inbox and unread summary both use the same predicate, so a hidden case adds nothing to the unread count.
- **`as_of` guard** (my addition, closes a race): the inbox now returns `as_of` (server time). The client sends it back when clearing; the hide time is the lesser of `as_of` and now (never in the future) and never moves earlier on a repeat. A team reply that lands between the player loading the list and tapping Clear therefore is NOT swallowed: it is newer than `as_of`, the case stays or returns visible. Without the parameter the hide time is now.
- **A player reply to a hidden case still works** (follow-up takes the case number whether or not it is hidden). It clears `player_hidden_at`, so a case the player writes to is visible again; this is a decision, see Open decisions.
- Tested (pglite 176 checks, plus the PG17 check): own rows only, cross-account attempts, anon denied, direct table access still denied, idempotence, reappear on team message, no reappear on status-only change, `as_of` race, follow-up on a hidden case, guest-row CHECK, a 400-step deterministic fuzz against a model, and three mutants of the new code (each made checks fail, so the tests bite).

## Owner alert (MAZER-MSG-004 follow-up: parity with the Help email)
**What the live alert reads** (read from `docs/ops/sql-proposals/mazer-help-notify-20261207/` on origin/main; nothing live was queried): it is keyed on rows of `mazer.mazer_help_requests`. An AFTER INSERT trigger and a pg_cron sweep (every 5 minutes) call `mazer_help_notify_post_v1(id)`, which uses pg_net to POST `{"id": <uuid>}` with an HMAC from the Vault secret to the Edge Function `mazer-help-notify`. The function claims the row (`mazer_claim_help_notification_v1`), sends the Resend email, and records the result (`mazer_finish_help_notification_v1`); caps are 10 per hour and 30 per day.
**Consequence**: a Mail case is never inserted into `mazer_help_requests`, so no new Mail case, and no player reply, triggers the live email. The claim and finish functions and the function code read that table only. Parity therefore cannot be done in SQL alone without either changing the Edge Function or writing a second row into the Help table.

Options (none is applied by this proposal):
- **A. Edge Function change (recommended, SEPARATE follow-up)**: teach `mazer-help-notify` a second source (a case id), with mail-specific claim and finish functions and a trigger or sweep on `mazer_mail_messages` (player messages) that post the id. Needs an Edge Function deploy, probably a small migration, and review; same secret, same caps. **This needs its own ask and is not part of this proposal.** It also covers the player reply, which no SQL-only option covers cheaply.
- **B. Mirror row into `mazer_help_requests`** from the Mail submit function so the live alert fires unchanged: rejected. It writes into the live Help table (its shape, constraints, caps and the claim logic would then count Mail), couples the two pipelines, and changes a live write path inside this proposal. Also gives nothing for replies.
- **C. Second Edge Function and cron**: duplicates the secret handling and sender; strictly worse than A.
- **D. Interim, SQL-only, read-only (included here)**: `ops/read-needs-reply.sql`, a single read-only statement listing cases waiting for the team (status Received, oldest first, with how long each has waited and the total, no body text, no email, no username). The owner or a scheduled read checks it; it is a poll, not a push, and says nothing about player replies until the case shows Received again (a player reply puts the case back to Received, so it DOES appear).
- **E. Do nothing**: cases are only seen by reading `ops/read-open-cases.sql` by hand; the risk is a long unseen wait.

**Recommendation**: A as a separate, owner-approved follow-up, with D as the stop-gap, and **do not ship MAZER-MSG-005 (the player-facing Mail UI that creates cases from the game) until A, or an agreed polling routine on D, is in place**, otherwise cases are created that nobody is told about. No Edge Function, secret or Help v2 object is changed by this proposal; the pglite and PG17 runs also show that applying and rolling back Mail leaves the Help notify trigger, the Help v2 function and the Help columns byte-identical.

## Review carry-overs (from the earlier independent review, notes only)
- **P2-1 retention runner**: nothing schedules `mazer_mail_owner_scrub_v1`; until a runner exists the 30-day guest-address and 180-day closed-case rules are not enforced automatically. Still open (owner or a follow-up card); `ops/read-retention-due.sql` shows what is due. Clear makes this slightly more important because hidden cases are kept.
- **P2-2 locale**: scratch clusters use locale C; production is en_US.UTF-8. Unchanged; listed under NOT verified.

## Known trade-offs and residual risks (read before approving)
- **Guest pool can be filled for an hour** (same trade-off as Help): about 30 anonymous calls with invented addresses, each with a fresh client key and an elapsed time over 2 s, fill the 30-per-hour guest pool. Every guest then gets `rate_limited` until the oldest of those cases is an hour old. Signed-in players keep at least 60 of the 90 hourly slots. The real fix is a captcha or an Edge Function in front of guest submits (not part of v1). Client rule: on `rate_limited` the view must still show a way to reach the owner outside the form. See it happen with `ops/read-intake-last-hour.sql` (counts only, no PII).
- **A signed-in flood also costs the shared 90**: a script with signed-in accounts can use up the global cap for everybody for an hour. If Supabase anonymous sign-ins were ever enabled, each anonymous session would count as a signed-in user with its own 3 per hour; the guest pool and global cap still bound the total.
- **Address aliases** (`a+1@x.com`) are different addresses to the per-address limit; the 30 and 90 pools bound it. The per-address limit only counts cases whose address is still stored (open cases, under 30 days): it is a small oracle for "this address sent 3 in the last hour" and a victim's address can be typed 3 times to block it for an hour. Accepted, as in Help.
- **Email regex is permissive** (`x@y.z` with no whitespace, control or second `@`, plus the invisible-character blacklist): it does not prove the address exists or is deliverable.
- **Invisible-character list is a blacklist**, not a full Unicode category check (variation selectors and other rare format characters are kept). The explicit list is locale-independent; the `[:space:]` / `[:cntrl:]` classes were tested only in the C locale (see Not verified).
- A global advisory lock serialises submits (volume is capped at 90 rows an hour; a wait over 3 s fails with 55P03, which the client must treat as a generic failure, not `rate_limited`). The 55P03 path and the cost at production row counts were not tested.
- A deleted account whose JWT is still valid gets `MAZER_MAIL_ACCOUNT_UNKNOWN` (28000), a bare code.

## Error codes (message text is the bare code; nothing else is ever in the message)
Submit: `MAZER_MAIL_REJECTED`, `_TOO_FAST`, `_BAD_KIND`, `_BAD_CLIENT_KEY`, `_BODY_EMPTY` (22023), `_BAD_EMAIL` (22023), `_BODY_TOO_LONG` (22001), `_ACCOUNT_UNKNOWN` (28000), `_CASE_NO_EXHAUSTED` (55000). Signed-in functions: `_SIGN_IN_REQUIRED` (28000), `_CASE_NOT_FOUND` (P0002). Owner: `_BAD_CASE_NO`, `_BAD_STATUS`, `_NOTED_FEEDBACK_ONLY`. Results: `{"status":"saved","case_no":...[,"duplicate":true]}`, `{"status":"rate_limited","retry_after_seconds":n}`, `{"status":"case_full"}`. Apply-time: `MAZER_MAIL_PREIMAGE_*` (missing schema / auth.users / auth.uid, server older than 13, not UTF8, table or any `mazer_mail_*` function exists, live Help intake missing) and `MAZER_MAIL_POSTIMAGE_*` (client table privilege, service_role privilege, RLS off, unexpected policy or trigger, function ACL / shape / count, owner, foreign key). Any of them aborts the whole transaction.

## Owner reads and writes (`ops/`)
Read-only files pass the wrapper screen (`scripts/db-scratch/lib/sql-screen.mjs`): `read-open-cases.sql` (the 50 open cases, now with a `player_cleared` flag with the oldest activity first, with username for players and the guest address; PII, keep the output in the scratchpad, never commit it), `read-case-thread.sql` (now shows `player_hidden_at`), `read-intake-last-hour.sql` (counts), `read-retention-due.sql` (counts), `read-needs-reply.sql` (cases waiting for the team, oldest first, no text or address; the interim alert, see Owner alert), `lookup-account-email.sql` (ONE account's sign-in email by user id: a reply to a signed-in player goes through Mail, so look an address up only when truly needed, once, and do not store it). Write templates use the placeholder case id `H-000000` and are refused by the wrapper unless edited and approved: `reply-to-case.sql`, `close-case.sql` (clears the guest address), `scrub-retention.sql`. A write is a production write: hash the edited file and run it with the approved sha256.

## Scratch evidence (all inputs carry sha256 headers in the logs)
- pglite 0.5.13: `scratch-test/mailtest.cjs`, log `scratch-test/run-pglite.txt`: 176 passed, 0 failed. Covers player Clear (own-only, cross-account, anon denied, idempotent, reappear, `as_of`, 400-step fuzz, mutants), Help notify trigger / v2 function / columns left untouched by apply and rollback, the refreshed preimage running on a post-Help-v2 stub,  preflight aborts, apply, ACL / RLS / shape, case id format and retry on conflict (stubbed generator), guest and signed-in submit, direct table access denied for anon and authenticated, own-cases-only inbox, follow-up and reopen, rate limits (3/h, 10/day, 30 guest, 90 global, longest wait), honeypot, too-fast, body and unicode abuse, idempotency, search_path hijack, cascade delete, retention, ops files screened, hostile default privileges with a non-superuser owner, rollback and re-apply. Run: `PGLITE_SANDBOX=<dir with @electric-sql/pglite 0.5.13> node scratch-test/mailtest.cjs <repo root>`.
- PostgreSQL 17.9 (`scripts/db-scratch/scratch-pg.mjs`, non-superuser runner `postgres`): `scratch-test/pg17/run-pg17-pair.txt` 6 of 6 (apply clean, catalog changed, check passes, second apply refused by its own guard, rollback clean, catalog after rollback equals catalog before); `run-pg17-pair.txt` also runs the new Clear checks inside check.sql (cross-account refused, Clear all, hide keeps rows, reappear); `run-pg17-race.txt` 10 of 10 (two real connections racing for the last guest slot, plus the no-lock mutant); `run-pg17-rollback-with-rows.txt` (rollback with rows keeps both tables and drops the eleven functions, the read files return the rows, the templates run once edited, the refused re-apply changes nothing, an emptied table is dropped by a second rollback).

## Repeating the PG17 run
```
node scripts/db-scratch/scratch-pg.mjs init  --dir C:\ATLAS\tmp\scratch-pg-mail-new --port 55441
node scripts/db-scratch/scratch-pg.mjs build --dir C:\ATLAS\tmp\scratch-pg-mail-new --extra docs/ops/sql-proposals/mazer-mail-cases-20261208/scratch-test/pg17/app-stub.sql
node scripts/db-scratch/scratch-pg.mjs pair  --dir C:\ATLAS\tmp\scratch-pg-mail-new --apply docs/ops/sql-proposals/mazer-mail-cases-20261208/apply.sql --rollback docs/ops/sql-proposals/mazer-mail-cases-20261208/rollback.sql --seed docs/ops/sql-proposals/mazer-mail-cases-20261208/scratch-test/pg17/seed.sql --check docs/ops/sql-proposals/mazer-mail-cases-20261208/scratch-test/pg17/check.sql --reapply --schemas mazer
powershell -File docs/ops/sql-proposals/mazer-mail-cases-20261208/scratch-test/pg17/rollback-with-rows.ps1 -Dir C:\ATLAS\tmp\scratch-pg-mail-new
node docs/ops/sql-proposals/mazer-mail-cases-20261208/scratch-test/pg17/race-test.mjs --dir C:\ATLAS\tmp\scratch-pg-mail-new
node scripts/db-scratch/scratch-pg.mjs stop --dir C:\ATLAS\tmp\scratch-pg-mail-new
```
(`init` refuses a non-empty folder: use a new `--dir` for a repeat.)

## NOT verified
- **Production preimage**: no live read was made in this lane (no database access of any kind). `preimage/c_mail_v1.sql` (read-only, one statement) is ready to run before the apply and now also records the post-Help-v2 objects (v2 function, notify trigger and function bodies by md5, Help columns) the coordinator must compare fresh at apply time; the "expect" notes in it describe the state after the Help v2 apply, they are not a reading; nothing here claims the live catalog matches the scratch stub (reduced `mazer` schema, two-column `mazer_profiles`, stub `auth.users` and `auth.uid()`, stub Help intake objects).
- **Real grants and default privileges** of the live schema, real `supabase_auth_admin` ownership of `auth.users`, the live `postgres` role shape: scratch stand-ins only (hostile default privileges are simulated).
- **Collation**: the scratch clusters use locale C; production is `en_US.UTF-8`, where `[:space:]`, `[:cntrl:]` and `lower()` may differ for non-ASCII input. The explicit invisible-character list does not depend on it.
- The 3 s lock timeout firing under a real queue, cost at production row counts, behaviour through PostgREST (the harness calls the functions as SQL; JWT claims are simulated with `request.jwt.claim.sub`), anonymous sign-in settings of the live project.
- Independent review has not happened: this is the author's own attacker / reviewer pass (findings and fixes listed in the PR).

## Checklist (`../../MAZER-SQL-CHANGE-PROCESS.md`)
- [ ] Live capture (fresh read-only preimage immediately before the apply): to do at apply time.
- [x] Pin source: N/A, no hash guard (new objects only; the preflight refuses any existing table or `mazer_mail_*` function).
- [x] Apply and rollback pair on PG17 as a non-superuser runner; rollback restores the catalog.
- [x] Abort and mutation tests: preflight aborts, refused re-apply, search_path hijack, hostile default privileges with a non-superuser owner (pglite log), advisory-lock mutant (race log). Not done: post-image assertion mutants (the apply asserts its own post-image; each assertion was not individually broken on purpose).
- [ ] Independent review: pending, and REQUIRED again for the amended bytes (the first review covered bc9687cf / c6db0191 only).
- [ ] Owner box naming the sha256 of `apply.sql`, apply through the wrapper, post-image read-back: to do. Applying is a hard stop for this lane.

## Open decisions for Zac
1. Should a player reply to a hidden case bring it back (as built), or stay hidden until the team answers?
2. Should a status-only team change (Resolve with no message) resurface a hidden case (as built: no)?
3. P2-1: who or what runs the retention scrub, and when?
4. Approve the separate Edge Function alert follow-up (option A)?
5. Gate MAZER-MSG-005 until the alert follow-up or an agreed polling routine exists (recommended)?

## Also NOT verified (this revision)
- No real database and no PostgREST path (the functions are called as SQL with simulated JWT claims); the real alert pipeline was read from its proposal, not observed; the metadata race between Clear and a concurrent team reply is covered by the `as_of` design and a single-session test, not by a two-connection PG17 race.
