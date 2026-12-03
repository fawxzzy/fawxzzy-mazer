# 2026-12-03 - Board fold archives skipped duplicate-new events

- WHAT changed:
  - `scripts/board/board-events.mjs`: new reserved archive marker `skipped: "duplicate-new"` (allowed key, valid only on a `new` event, excluded from `eventId` like `by`, so the content id is unchanged). `foldEvents` now also returns `duplicateNew`: the events it skipped with the "duplicate new ... ignored" warning, each carrying the marker.
  - `scripts/board/board-sync.mjs` (`computePlan`, `formatPlan`): `apply` appends applied events plus `duplicateNew` to the archive and counts them in `provenance.boardSync.appliedEventCount`. A queue holding only duplicate-new events is now a real plan instead of "nothing to apply".
  - `docs/ops/MAZER-BOARD-SYNC-PROCESS.md`: documented.
  - `tests/board-sync.test.mjs` (already in the CI list): archived on apply, pending count drops, idempotent re-apply, registry cards unchanged, normal new-card path unchanged, marker validation.
- WHY: five `new` events for cards that already exist (MAZER-GOV-011, PERF-007, PROG-021, ACCT-020, PERF-001) were skipped but never archived, so `status` reported them pending (19+ days, DUE) while `plan` said nothing to apply, forever.
- Unchanged: registry cards and ledger content for those cards; the warning still prints on `plan` until applied; archive stays append-only; a replay is a no-op (same content id is already in the archive).
- Verified: board tests 41/41; dry `plan` against the real origin/board-events shows 5 duplicate-new events archived, no card changed. `apply` was NOT run on the real board.
- Status: source only; a later fold PR (via the board batch) writes the five archive lines.
