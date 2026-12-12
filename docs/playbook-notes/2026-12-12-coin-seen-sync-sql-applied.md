# 2026-12-12 - Coin + seen-set account sync SQL recorded as applied

- WHAT changed: docs only. New ops note `docs/ops/MAZER-COIN-SEEN-SYNC-APPLIED-2026-12-12.md`; the design doc and proposal README now say applied (2026-12-12T15:59:59Z); proposal SHA256SUMS README line updated.
- WHY it changed: the SQL went live additively; the repo must not say "NOT applied". apply.sql and rollback.sql are left byte-exact (their sha256 is the applied approval).
- Rule: a SQL file that was applied keeps its bytes; status lives in a separate note.
- Pattern: proposal header comments say NOT APPLIED forever; the applied note is the status source.
- Failure Mode: editing apply.sql after apply makes the approved sha256 no longer match the repo.
- Decision: no code, UI or deploy surface touched; no database action taken by this PR.
