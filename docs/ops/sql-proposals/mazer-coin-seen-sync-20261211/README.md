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
| `apply.sql` | one transaction, lock_timeout 3s, statement_timeout 15s; preflight refuses if any object already exists |
| `rollback.sql` | drops the functions; drops each table only when empty, else keeps it and raises NOTICE `MAZER_COINSYNC_ROLLBACK_KEPT_TABLE` |
| `preimage/pack/` | fresh read-only live preimage, 2026-12-11T21:09Z, VERIFIED (EVIDENCE.txt, SHA256SUMS.txt) |
| `scratch-test/pg17/` | stub, seed, check, extra cases, run logs (each log carries `### tested_file=<path> sha256=<hash>` headers) |
| `SHA256SUMS.txt` | sha256 of every file in this folder, as committed (LF; `.gitattributes` sets `eol=lf`) |

Line endings: the preimage JSON files were captured with CRLF and git stores them as LF, so `preimage/pack/SHA256SUMS.txt`
(written at capture time) matches the original capture folder `C:\ATLAS\tmp\coinsync-preimage-20261211`, not the
committed copies; the top-level `SHA256SUMS.txt` matches the committed bytes. apply.sql and rollback.sql were LF from
the start, so their hashes are the same in the working copy, the git blob and the scratch logs.

## Evidence (PG 17.9 scratch, runner postgres non-superuser, 2026-12-11T21:17Z)

- `run-pg17-pair.txt`: 6/6 PASS (apply clean, catalog changed, check passes, re-apply refused by its guard, rollback
  clean, catalog after rollback equals before).
- `run-pg17-extra.txt`: check.sql 14/14 CHECK_PASS, 0 failed; MUTANT without quota caught; rollback with rows keeps
  both tables and rows, re-apply refused while kept, empty + rollback drops, clean re-apply works; two-session race on
  the last quota slot: LOCKED one winner, MUTANT (lock removed) two winners.
- Harness assumption (test only): `stub-super.sql` makes postgres a member of anon/authenticated/service_role so the
  check can `set role`; apply.sql does not rely on it.

## Before any apply (all still open)

- [ ] Independent review (reviewer agent, architecture mode) of apply.sql + rollback.sql at the hashes below.
- [ ] Zac's yes on the exact apply sha256 (owner box), plus the OPEN DECISIONS in the design doc.
- [ ] Fresh read-only preimage on the apply day (objects still absent, runner facts unchanged).
- [ ] Apply as `postgres`; read back: objects exist, ACLs `{postgres=X, authenticated=X}`, RLS on, tables empty.
- [ ] Client work behind a flag (design section 10); the tables stay empty until it ships.

## Hashes (sha256, Get-FileHash)

- apply.sql `d5f69bde2abcbef245a9e992eb8cb78ca971365cfd67d313650ce7eb56d3288f`
- rollback.sql `162959c3b2c767557c11981bf97f85da2726e2fb2ca7078cf3fbd975b0792b6a`

## Repeating the PG17 run (from the repo root)

```
node scripts/db-scratch/scratch-pg.mjs init --dir C:\ATLAS\tmp\scratch-pg-coinsync-<date> --port 55470
node scripts/db-scratch/scratch-pg.mjs build --dir <dir> --extra <this>/scratch-test/pg17/app-stub.sql --extra-super <this>/scratch-test/pg17/stub-super.sql
node scripts/db-scratch/scratch-pg.mjs pair --dir <dir> --apply <this>/apply.sql --rollback <this>/rollback.sql --seed <this>/scratch-test/pg17/seed.sql --check <this>/scratch-test/pg17/check.sql --reapply --schemas mazer
powershell -File <this>/scratch-test/pg17/extra-cases.ps1 -Dir <dir>
node scripts/db-scratch/scratch-pg.mjs destroy --dir <dir>
```
