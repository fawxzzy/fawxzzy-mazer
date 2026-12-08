# 2026-12-08 - Mail update catalog, validator and unread marker (MAZER-MSG-001)

- WHAT changed:
  - `src/ui/mail/mailTypes.ts` (new): `MailUpdateEntry`, `MailCaseMessage`, `MailSeenState` per the Mail contract v1.
  - `src/ui/mail/mailUpdateValidator.ts` (new, pure): id/date format, headline <= 40, 1..3 lines of <= 90, no links or addresses, no markup, no line breaks, unknown keys rejected, bidirectional/zero-width/control characters stripped and counted (ranges are numbers, so the source never holds an invisible character).
  - `src/ui/mail/updateCatalog.ts` (new, pure): builds the inbox list from entry files, newest first, keeps the newest 20, throws `UpdateCatalogError` on ANY invalid entry, a file name that is not `<id>.json`, a duplicate id, or leftover invisible characters. It never drops a bad entry.
  - `src/ui/mail/bundledUpdateCatalog.ts` (new): `import.meta.glob` over `content/updates/entries/*.json` (eager). Nothing imports it statically (a test pins that); the Mail UI must `import()` it lazily.
  - `scripts/build/updateCatalogPlugin.ts` + one line in `vite.config.ts`: the same validation runs in `buildStart`, so an invalid entry fails `vite build`.
  - `src/ui/mail/mailUnread.ts`, `mailSeenStorage.ts` (new): shared unread marker selectors (first-run flood guard, newest-only unread on first run, seen-through, forward-only transitions, one-time notable pulse, no pulse with reduced motion) and a try/catch storage helper with an in-memory fallback.
  - `content/updates/entries/2026-12-08-a.json`: the first real entry.
- WHY it changed: Zac 2026-12-07 delegated the Mail picks. Update messages ship INSIDE the build so they can never describe a feature the build lacks; the catalog has to be validated before it can reach a player.
- Rule: a catalog fails closed. A bad entry stops the build; it is never skipped.
- Rule: `bundledUpdateCatalog` is never imported on the boot path (boot payload budget).
- Evidence: `tests/ui/mail/*` (validator, catalog, plugin, unread and storage tests); a real `vite build` with a deliberately empty-headline entry aborted at buildStart.
- Not verified: no UI exists yet (MAZER-MSG-003); nothing was checked on a phone.
