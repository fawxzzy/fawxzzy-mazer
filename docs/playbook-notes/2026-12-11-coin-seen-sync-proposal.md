# 2026-12-11 - Coin balance + first-time seen set account sync (proposal only)

- WHAT changed:
  - New design doc `docs/ops/MAZER-COIN-AND-SEEN-SYNC-DESIGN-2026-12-11.md` and SQL proposal folder `docs/ops/sql-proposals/mazer-coin-seen-sync-20261211/` (apply, rollback, live read-only preimage, PG17 scratch evidence, SHA256SUMS). Nothing applied; no game code, UI, migration or deploy surface touched.
- WHY it changed: Zac approved (2026-12-11) that the coin balance and the first-time cards record follow the account, not the device.
- Rule: a currency balance syncs as an append-only ledger keyed by a per-account event id; the total is derived, never written as an absolute by a client.
- Pattern: every server-side farm guard (quota, daily cap) is proven by a mutant run (guard removed -> the check must fail) and a two-session race (lock removed -> both sessions must win).
- Failure Mode: Windows PowerShell 5.1 strips embedded double quotes from native arguments, so JSON passed to psql `-c` arrives broken; pass JSON through a file.
- Decision: proposals stay under `docs/ops/sql-proposals/`; `supabase/migrations/` is applied history only.
