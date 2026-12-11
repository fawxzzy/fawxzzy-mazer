# Coin ledger + seen markers account sync (proposal, NOT applied)

Design: `docs/ops/MAZER-COIN-AND-SEEN-SYNC-DESIGN-2026-12-11.md`. Process: `docs/ops/MAZER-SQL-CHANGE-PROCESS.md`.
Target: Supabase master project, schema `mazer`. New objects only: tables `mazer_coin_events`, `mazer_seen_markers`;
functions `mazer_coin_sync_v1(uuid, jsonb)`, `mazer_coin_state_v1(uuid)`, `mazer_seen_sync_v1(uuid, jsonb)`.
No existing object is altered and no live function body is replaced, so no md5 guard is needed.

Location: the lane brief said "under supabase/"; the repo convention for unapplied SQL is this folder
(`docs/ops/sql-proposals/<name>/`, like `mazer-help-requests-20261126`). `supabase/migrations/` holds applied history,
so nothing is added there before an apply.

## Files

| File | What |
|---|---|
| `apply.sql` | one transaction, lock_timeout 3s, statement_timeout 15s; preflight refuses if any object already exists; postcondition (ACLs, RLS, no policy) aborts before commit on any miss |
| `rollback.sql` | drops the functions; drops each table only when empty, else keeps it and raises NOTICE `MAZER_COINSYNC_ROLLBACK_KEPT_TABLE` |
| `preimage/pack/` | fresh read-only live preimage, 2026-12-11T21:09Z, VERIFIED (EVIDENCE.txt, SHA256SUMS.txt) |
| `scratch-test/pg17/` | stub, seed, check, extra cases, run logs (each log carries `### tested_file=<path> sha256=<hash>` headers) |
| `SHA256SUMS.txt` | sha256 of every file in this folder, as committed (LF; `.gitattributes` sets `eol=lf`) |

Line endings: the preimage JSON files were captured with CRLF and git stores them as LF, so `preimage/pack/SHA256SUMS.txt`
(written at capture time) matches the original capture folder `C:\ATLAS\tmp\coinsync-preimage-20261211`, not the
committed copies; the top-level `SHA256SUMS.txt` matches the committed bytes. apply.sql and rollback.sql were LF from
the start, so their hashes are the same in the working copy, the git blob and the scratch logs.

## Evidence (PG 17.9 scratch, runner postgres non-superuser, locale en_US.UTF-8 as production, 2026-12-11T21:30Z)

Both logs carry `### tested_file=<path> sha256=<hash>` headers for all 7 files under test (HASH).

- `run-pg17-pair.txt`: 6/6 PASS (apply clean, catalog changed, check passes, re-apply refused by its guard, rollback
  clean, catalog after rollback equals before).
- `run-pg17-extra.txt`:
  - check.sql 14/14 CHECK_PASS, 0 failed, 0 rows left (check runs in a rolled-back transaction).
  - Mutants 12/12 caught: quota, level_ahead, daily cap, account binding (x3 functions), 512-marker cap, max-revision
    merge, batch size (by check.sql); anon execute, client table grant, RLS off (by the apply's own in-transaction
    postcondition, which aborts the apply).
  - Preflight aborts 5/5 with nothing created: missing schema, missing auth.users, missing progression table, table
    exists, function exists.
  - Locks on `auth.users` (pg_locks in the open transaction): apply takes AccessShare + ShareRowExclusive (the two
    foreign keys) until commit; rollback takes AccessExclusive (dropping a table drops its foreign key). Rollback +
    apply on the stub: ~0.6 s wall time including process starts. Production plan: low-traffic window, fresh
    waiting-locks read first; lock_timeout 3s makes a queued apply/rollback give up and change nothing.
  - Rollback with rows keeps both tables and rows, re-apply refused while kept, empty + rollback drops, clean re-apply.
  - Two-session race on the last quota slot: LOCKED one winner; MUTANT (advisory lock removed) two winners.
- Harness assumption (test only): `stub-super.sql` makes postgres a member of anon/authenticated/service_role so the
  check can `set role`; apply.sql does not rely on it.

## SQL proposal checklist (copied from MAZER-SQL-CHANGE-PROCESS.md)

- [x] **Live capture**: `preimage/pack/` (EVIDENCE.txt, SHA256SUMS.txt), read-only, 2026-12-11T21:09Z, VERIFIED. Default
  ACLs (`pg_default_acl`) were not captured; the apply postcondition now aborts on any unexpected table/function grant,
  so a default ACL cannot slip through silently.
- [x] **Pin source**: N/A. No live function body is replaced or guarded; the preflight checks absence of every new
  object and presence of the schema, `auth.users` and `mazer_progression_states`.
- [x] **Faithful scratch stub**: `scratch-pg.mjs` PG 17.9, auth.users owned by stub supabase_auth_admin, runner postgres
  non-superuser and not a member of supabase_auth_admin; `app-stub.sql` reproduces the columns/RLS of
  `mazer_progression_states` the functions read (from the preimage); locale en_US.UTF-8.
- [x] **Apply and rollback pair**: `run-pg17-pair.txt`, 6/6.
- [x] **Rollback works for the runner role**: no trigger on `auth.users` is created or dropped; rollback drops only
  objects apply.sql created, run as postgres on scratch.
- [x] **Mutation and abort tests**: `run-pg17-extra.txt` sections 2 (12 mutants) and 2b (5 preflight aborts).
- [x] **Concurrency and cost**: section 4 (race, lock on/off) and 2c (auth.users lock modes, timing) above.
- [x] **Evidence logs carry sha256 headers**: both run logs (HASH); `preimage/pack` logs carry its own SHA256SUMS.
- [ ] **Independent review**: first pass HOLD at b2b0f0c2 (SQL sound; evidence/doc gaps); all 12 findings fixed or
  recorded as accepted (design doc section 10b). Re-review at the hashes below still to do.
- [ ] **Fresh read-only preimage** immediately before the apply, with `-IncludeVolatile` (waiting locks, long
  transactions; objects still absent).
- [ ] **Boxes**: Zac's yes on the exact apply sha256 (plus the OPEN DECISIONS in the design doc); apply through
  `sb-query.ps1 -Write -ApprovedSha256`; postimage read-back (objects exist, function ACLs `{postgres=X,
  authenticated=X}`, RLS on, no policy, tables empty); rollback.sql and its hash on hand.

After the apply (same PR as the client work): copy apply.sql into `supabase/migrations/` as applied history and update
the schema-parity tests that list mazer objects. Client work ships behind a flag (design section 10); the tables stay
empty until it does.

## Hashes (sha256, Get-FileHash)

- apply.sql `4baf2a81757fcfe6ecc1ce0da86c72af897f03ea6dd930f8866c555dd2b65630`
- rollback.sql `54dab161b5ad89628fbac72d7adbba8e5076ed817193694dbfa989b6d75f11a4`

## Repeating the PG17 run (from the repo root)

```
node scripts/db-scratch/scratch-pg.mjs init --dir C:\ATLAS\tmp\scratch-pg-coinsync-<date> --port 55470 --locale en_US.UTF-8
node scripts/db-scratch/scratch-pg.mjs build --dir <dir> --extra <this>/scratch-test/pg17/app-stub.sql --extra-super <this>/scratch-test/pg17/stub-super.sql
node scripts/db-scratch/scratch-pg.mjs pair --dir <dir> --apply <this>/apply.sql --rollback <this>/rollback.sql --seed <this>/scratch-test/pg17/seed.sql --check <this>/scratch-test/pg17/check.sql --reapply --schemas mazer
powershell -File <this>/scratch-test/pg17/extra-cases.ps1 -Dir <dir>
node scripts/db-scratch/scratch-pg.mjs destroy --dir <dir>
```
