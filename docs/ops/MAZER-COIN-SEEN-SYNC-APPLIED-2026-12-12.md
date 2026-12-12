# Coin + seen-set account sync SQL: applied (2026-12-12)

- Applied to production Supabase (schema `mazer`) at 2026-12-12T15:59:59Z.
- apply.sql sha256: `c44a6c537cc179cea0d3b3c607645829074102b92f2989cd3e19ac2385253542`
- rollback.sql sha256: `0e86009288f74fe40d018e68b97f3e9265261ccd511934dde4230b353bcc0936`
- Third independent review: PASS at commit 3d46dcb7.
- Readback clean: 2 tables, 3 functions, 12 columns, 15 constraints/indexes added, 0 removed; auth.users unchanged at 137 rows. All additive.
- The `NOT APPLIED` comment on line 1 of apply.sql and rollback.sql is kept on purpose: those files are the exact applied bytes (sha above). Status is this note.
- Rollback: `sb-query.ps1 -SqlFile docs/ops/sql-proposals/mazer-coin-seen-sync-20261211/rollback.sql -Write -ApprovedSha256 0e86009288f74fe40d018e68b97f3e9265261ccd511934dde4230b353bcc0936`
- Not yet called by any client. The client PR must copy apply.sql into `supabase/migrations`.
- Post-apply evidence copy (off-repo): `D:\ATLAS-exports\coinsync-apply-20261212`.
- Proposal: `docs/ops/sql-proposals/mazer-coin-seen-sync-20261211/README.md`.
