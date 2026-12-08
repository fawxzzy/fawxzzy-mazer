# 2026-12-08 - Release message tooling, WARN mode (MAZER-MSG-002)

- WHAT changed:
  - `scripts/release-messages/lib.mjs` (new, pure) and `cli.mjs` (new): `new` scaffolds the next update entry; `check` validates the catalog with the app's own validator (bundled in memory with esbuild, one validator), rejects `TODO` text, and compares with `--live <url>` (reads `release.json`) or `--base <ref>` (default `origin/main`).
  - `scripts/build/releaseJsonPlugin.ts` + two lines in `vite.config.ts`: every build emits `release.json` `{buildSha, newestEntryId, builtAt}`; it is in workbox `globIgnores`. The app never fetches it.
  - `docs/ops/MAZER-RELEASE-MESSAGES.md` and one pointer line in `AGENTS.md`.
- WHY it changed: entries must be merged before the deploy that builds them; a visible release with no entry should be loud, not silent. WARN mode first (exit 0); `ENFORCE_DEFAULT` in lib.mjs or `MAZER_RELEASE_MESSAGE_ENFORCE=1` blocks.
- Rule: an unreadable live url or base is UNKNOWN (exit 0, never a pass, even enforced).
- Rule: `--silent` needs a real reason and is logged to `content/updates/silent.log.jsonl`.
- Evidence: `tests/ui/mail/release-messages-lib.test.ts`; real `vite build` emitted release.json and app-sw.js does not precache it; cli run against origin/main, an unreachable url, and `--silent`.
- Not verified: `--live` against the real site (no release.json is live yet); nothing on a phone.
