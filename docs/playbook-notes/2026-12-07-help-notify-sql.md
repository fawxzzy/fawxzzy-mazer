# 2026-12-07 - Help notify SQL proposal (ref codes, submit v2, claim/finish, trigger + sweep), NOT applied

- WHAT changed:
  - New proposal folder `docs/ops/sql-proposals/mazer-help-notify-20261207/` (Lane S of the 2026-12-07 Help notify contract): `apply.sql` (ref code generator, new columns, `mazer_submit_help_request_v2`, service-role-only `mazer_claim_help_notification_v1` / `mazer_finish_help_notification_v1`, owner-only post / trigger-body / sweep helpers), `apply-trigger.sql` (AFTER INSERT trigger + pg_cron job, run LAST), `rollback-trigger.sql` (kill switch), `rollback.sql`, `SHA256SUMS.txt`, live read-only `preimage/`, and `scratch-test/` (pglite 149/0, PG17 pair, PG17 flow + claim-race test 22/0).
  - No source, test-suite or live database change. Nothing was applied.
- WHY it changed:
  - Zac wants an email for every Help message (with the player's email as Reply-To) without asking Claude; the row stays the source of truth and a mail failure must never lose or block a message. The Edge Function that sends it is FawxzzyWeb's Lane E.
- Rule: a capped sender counts in-flight and failed attempts in its window, not only confirmed sends, and serialises claims on one lock; otherwise two concurrent claims at N-1 both pass (the PG17 mutant shows 11 of 10).
- Rule: an outbound trigger that can never fail the insert is a separate step from the schema change, created last, behind a preflight that the secret exists, with its own kill switch.
- Evidence: `scratch-test/run-pglite.txt`, `scratch-test/pg17/run-pg17-pair.txt`, `scratch-test/pg17/run-pg17-flow.txt` (sha256 headers for every input).
- Status: PROPOSED, NOT APPLIED. Needs an independent review, a fresh preimage, the owner box on each file's sha256, and the secret set by the owner (README, Apply runbook).
