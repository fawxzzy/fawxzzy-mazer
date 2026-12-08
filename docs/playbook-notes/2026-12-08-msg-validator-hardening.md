# 2026-12-08 - Update validator hardening (MAZER-MSG-001 follow-up)

- WHAT changed:
  - `src/ui/mail/mailUpdateValidator.ts`: entries containing Unicode tag characters (U+E0000-E007F), U+3164, U+180E or U+034F are rejected (not stripped); U+FF0E, U+3002 and U+FF61 are read as a dot before the link/domain checks.
  - `docs/ops/MAZER-RELEASE-MESSAGES.md`: `check` reads the local `origin/main` ref, so run `git fetch origin` first.
- WHY it changed: independent review of #779/#780 found gaps in the invisible-character list and a fullwidth-dot domain bypass.
- Evidence: new cases in `tests/ui/mail/mail-update-validator.test.ts` (11 failed against the old validator, pass now); CLI end-to-end cases in `tests/ui/mail/release-messages-lib.test.ts`.
- Not verified: nothing on a phone (no UI change).
