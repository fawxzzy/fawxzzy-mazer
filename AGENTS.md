# AGENTS.md

## Core rules for this repository
- Preserve gameplay logic truth from `legacy/old-project.zip`.
- Treat files under `legacy/screenshots/` as archival visual reference unless screenshot-grade legacy parity is explicitly reopened.
- Current active direction is mechanics-first and mobile-clean: preserve old gameplay responsibilities, but allow board, tile, floor, player, trail, and HUD visuals to change when that improves top-down readability and mobile usability.
- When current prose conflicts, prefer `docs/current-truth.md`, the latest visual-gate artifacts, and `tests/scenes/menu-render-frame.test.ts` over older notes. (The old demo-build suite no longer exists; do not cite it.)
- For any visual change, follow `docs/PLAYBOOK_VISUAL_EVIDENCE.md`: capture evidence from a preview or local host (never production accounts), keep disposable artifacts under `tmp/`, and cite the evidence path in the PR template's "Visual change" line (or `N/A`).
- Do not claim production is current unless the latest local visual pass is both committed and deployed.
- Treat every Vercel production deploy, promotion, rollback/promotion, or production-alias cutover as approval-gated.
- Do not run any production-targeting Vercel mutation for Mazer unless the operator explicitly says so in the current thread with wording such as `deploy to prod`, `deploy to production`, or `promote Mazer on Vercel`.
- Generic approval such as `continue`, `proceed`, `do it`, or broad batch approval does not count as Vercel production deploy approval.
- Keep implementation board-first: core board simulation and rendering precede shell polish.
- Maintain exactly one active overlay at a time (menu/options/pause/win/etc.).
- On mechanics/mobile work, use `docs/research/MAZER_MECHANICS_MOBILE_COMPLETION_MARKER.md` as the active percent marker.
- On explicitly reopened legacy screenshot 1:1 passes only, re-evaluate the retired marker in `docs/research/MAZER_LEGACY_ONE_TO_ONE_COMPLETION_MARKER.md` before closeout. Ratchet it only when the weighted table, current truth, parity matrix, and proof evidence all agree.

## Build discipline
- Prefer small, testable commits by lane/wave.
- Keep scene wiring explicit in `src/boot/phaserConfig.ts`.
- Avoid introducing service worker behavior that can stale localhost development.
- Any SQL proposal (a file under `supabase/migrations/` or a proposal for a production database change) follows `docs/ops/MAZER-SQL-CHANGE-PROCESS.md`: tested on a faithful scratch PostgreSQL 17 (`scripts/db-scratch/`), any hash guard pins the md5 of the LIVE function body, independent review, and an owner box naming the sha256 of the exact apply file. Production database writes stay approval-gated.
- Player-visible changes get an update message for Mail: run `node scripts/release-messages/cli.mjs new` to add one (or `check --silent "<reason>"` for a silent release); the pre-deploy check and the format are in `docs/ops/MAZER-RELEASE-MESSAGES.md`.
