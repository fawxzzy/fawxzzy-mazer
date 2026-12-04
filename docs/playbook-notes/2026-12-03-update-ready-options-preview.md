# 2026-12-03 - Update-ready menu row + Menu badge: options page and throwaway preview (MAZER-PWA-008, not for merge)

- WHAT changed (branch `claude/update-ready-options-20261203`, no PR):
  - `src/render/updateReadyPreview.ts` (new, THROWAWAY): `?updateReadyPreview=<gold|neon|green>.<dot|ring|chip>.<arm|hide>` paints an "Update ready" row at the top of the dropdown (tone tint, refresh icon in the menu-row icon style), a "!" badge on the Menu button, and the in-run choice (two-tap "Tap again to restart" or row hidden until the next menu). Without the flag the host is returned unchanged.
  - `src/render/menuDropdownButtons.ts`: two optional host hooks, `rowTone` and `toggleBadge`; graphics are only created when a hook exists.
  - `src/scenes/MenuScene.ts`: wraps the two dropdown hosts and their row lists, and draws the play-screen badge, all behind the flag.
  - `docs/ops/update-ready-options-20261203/`: static options page (index.html + real captures, relative paths) for Zac to pick A (row colour), B (badge), C (in-run behaviour).
- WHY: Zac picks UI from a live options page before any build. The real feature will hook `updatePending` in `src/boot/serviceWorkerLifecycle.ts`; none of that is wired here.
- Neutral proof: flag off, 390x844@3, frozen frame 420, background star layer hidden in both builds: pixel-identical to origin/main 7effa7fa in Chrome and WebKit, menu closed and open.
- Rule: a preview hook that is absent must create no game objects, so the neutral frame cannot move; prove it with a frozen-frame pixel diff against main, with random layers hidden in both captures.
- Status: options page only. Preview code is not to be merged; the real build follows Zac's picks. Not covered: a real phone, the real service-worker update and reload.

## Follow-up: tap-through options page (same preview branch)
- `update-ready-options.html` (repo root, served by Vite) is the options-page shell with the three decisions as rows; the real app runs in the frame.
- `src/boot/main.ts` carries the DEV-only quick-tunnel install-gate exception copied from the menu-order prototype (`import.meta.env.DEV` and a `*.trycloudflare.com` host only). PREVIEW-ONLY, never merge.
- Pattern: the dropdown's row stagger `progress * 2.2 - index * 0.3` leaves rows past the fifth below full alpha at rest (6th = 0.7, 7th = 0.4); any build that adds a dropdown row must fix the stagger.
