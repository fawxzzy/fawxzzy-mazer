# Mazer Leaderboard sheet (redesign, 2026-11-06)

Owner direction (Zac, 2026-11-06): "leader board needs complete redesign too." This supersedes the leaderboard part of
`MAZER-LEADERBOARD-PAUSE-IDENTITY-REDESIGN-2026-11-05.md` (the ten-per-page overlay with a Previous/Next pager, a top self
card, a round rank chip and a top-right back chevron). Data and RPCs are unchanged (`mazer_leaderboard_page`,
`mazer_leaderboard_self_rank`; `fetchLegacyLeaderboardPage` / `fetchLegacyLeaderboardSelfRank`).

## Design

The Leaderboard is a sheet in the shared Settings language: the same near-black card (`drawLegacySheetCard`), card padding,
title slot, 48 px primary `Back to menu` row, masked scroll body and rail in the card padding, Space Grotesk
(`LEGACY_UI_FONT_FAMILY`) and theme colours (mint, cyan, start gold, goal red from `cyberArcadeMaterial`).
`legacyLeaderboardOverlayPlan.ts` reuses `LEGACY_SETTINGS_SIZES`, so the two sheets cannot drift apart.

```
Leaderboard                      title (shared createOverlayTitle)
[ Back to menu ]                 primary exit row, pinned (same row as Settings)
          ● 12 online            header block (corrected 2026-12-09), all centred: the one online counter row on top
 ------- ENDLESS -------        mode eyebrow centred between two hairlines
     Highest level reached       meaning line, muted, plain text (not tappable)
 #      PLAYER           LEVEL   column header, pinned
 1      nova              259    top 3: themed accent bar + tint + bold (gold / cyan / mint), not medals
 2      qa-player [YOU]   255    own row in the list: mint tint + keyline + YOU tag
 3      kestrel           252
 4      pixelpilot        248    hairline separators, 48 px rows, scrolls under the shared mask
 ...                              rail in the card padding, only when the rows overflow
[ 57   YOU / qa-player    68 ]   pinned You row, always visible under the list (even outside the top N)
```

- Header block (Zac's picks 1B + 2B, 2026-12-08; replaces the display-only `Endless` chip strip; layout corrected
  2026-12-09 after a real-phone check: "title and description centred, a line on either side of the title, the online counter
  above that"): everything is horizontally centred on the card. The selected mode (from `legacyLeaderboardModeTabs.ts`) is a letter-spaced uppercase mint eyebrow (bold 12 px, letter-spacing 2) sitting in the middle
  of a 1 px rule (the pinned column header's stroke colour and alpha; equal-length lines each side, 12 px from the glyphs, both
  dropped together if the title leaves under 16 px), with `Highest level reached` centred under it (muted 12 px). On a loaded
  board the ONE `● N online` counter is centred in its own 14 px row ABOVE the eyebrow (global, never 0, repainted in place;
  hidden on signed-out, gate, loading, empty and failure bodies; see `MAZER-ONLINE-COUNTER-2026-11-13.md`). The counter row is
  part of the plan only when it can show, so the other bodies have no empty row; with it the gaps above and below the block are
  8 px (not 12) so 320x568 keeps five list rows. Geometry: `legacyLeaderboardOverlayPlan.ts`, `legacyLeaderboardHeaderRule.ts`,
  `render/leaderboardSheetHeaderView.ts`.
- Top N = 50 in one request (`LEGACY_LEADERBOARD_TOP_N`, RPC cap is 100); no pager, no offset state.
- Vocabulary: columns `#` (position, a plain number), `PLAYER`, `LEVEL` (standing = level); empty state `No scores yet`; row labels `Position N` (2026-11-26: the word rank is gone from this sheet). The letter rank (E..S)
  still has no player surface (see `legacy-rank-vocabulary-guard.test.ts`); the unresolved "Rank vs Place" naming (audit G6) is
  an owner decision, the column follows the brief.
- Exit: the primary `Back to menu` row, Escape (`handleBackAction`) and a tap on the dimmed scrim outside the card
  (`handleOverlayScrimPointerDown`, now for `options` and `leaderboard`). No X, no back arrow. Menu context only: the
  leaderboard is still not reachable from pause.
- Static apart from the online counter: loading is a static skeleton plus a status line. The counter's dot pulses and the
  counter fades in and out; both are steady/instant under Reduce Motion (2026-12-08).

## States (all designed, none shows raw error text)

| State | Copy | Action |
| --- | --- | --- |
| loading | skeleton rows + `Loading the leaderboard…` in the header slot | none |
| ready | the list, header and (when ranked) the You row | none |
| empty | `No scores yet` / `Clear a maze to put your name on the board.` | none |
| error (generic) | `Leaderboard unavailable` / `Something went wrong on our side. Try again in a moment.` | Retry |
| error (network) | `Can’t reach the leaderboard` / `Check your connection and try again.` | Retry |
| error (not set up) | `Leaderboard not ready` / `It isn’t available yet. Check back soon.` | Retry |
| offline (`navigator.onLine === false` and nothing loaded) | `You’re offline` / `Reconnect to see the leaderboard. Your progress is saved on this device.` | Retry |
| signed out | `Sign in to see the board` / `Sign in to see where you stand among other players.` | Sign in |
| username gate | `Choose a username` / `Choose it on the account site: open the menu and tap Profile.`; profile loading is a status line; profile unavailable retries | none (words only, MAZER-ACCT-047) / Retry |

The source error strings in `legacyLeaderboard.ts` are matched (never displayed) to choose the designed state.
Already-loaded rows are kept when a device goes offline later.

## Sizes

Rows 48 px (display-only, >= the 44 px floor) at every viewport; You row 56 px; column header 24 px; exit and actions
48 px (>= 44 px). At 320x568 the list keeps >= 5 rows beside the exit, header and You row. The card is centred and shrinks to
its content for state blocks and short lists; it never exceeds the panel.

## Dev/test fixture seed

A populated leaderboard could not be exercised (the diagnostics auth fixture is provider-inert and returned `[]`).
`legacyLeaderboardFixture.ts` adds deterministic seed data behind
`?runtimeDiagnostics=1&authFixture=authenticated&leaderboardFixture=<shape>` only (the same two flags as the auth fixture
route, plus the fixture identity check in the RPC wrappers). Shapes: `top3` (you at rank 2), `rank57` (you outside the top 50),
`empty`, `loading`, `error`, `offline`, `signed-out`. No network, no storage, no build flag; a plain URL cannot reach it.
`tests/reset/legacy-leaderboard-fixture.test.ts` pins the gates.

## Files

`src/legacy-runtime/legacyLeaderboardView.ts` (view-model, copy), `legacyLeaderboardOverlayPlan.ts` (layout),
`legacyLeaderboardFixture.ts` (seed), `MenuScene.buildLeaderboardOverlay` and its `paintLegacyLeaderboard*` helpers
(painting only). Tests: `legacy-leaderboard-view`, `legacy-leaderboard-overlay-plan` (9 shapes x 3 viewports),
`legacy-leaderboard-fixture`, plus pins in `menu-render-frame` and the message-inventory guard.
Guide: it does not describe the leaderboard, so no Guide copy changed (drift test unchanged).

## Username editor (MAZER-ACCT-011, 2026-11-12) - REMOVED 2026-11-19 (MAZER-ACCT-047)

Superseded: the owner decided names are changed only on the account site (account.fawxzzy.com, Profile, behind its
password check). The `Edit name` action, the empty-board offer (MAZER-ACCT-022), the gate action and the inline editor
(`legacyLeaderboardUsernameEditor.ts`, `legacyAuthInputGeometry.ts`, the MenuScene editor, `saveLegacyAccountUsername`,
`checkLegacyUsernameAvailable`) are deleted; the unused save-failure copy in `legacyPlayerMessage.ts` (Wave 3B) waits for a follow-up. The gate and the pinned You row now carry plain
words pointing to the menu's Profile item; the You row hint is one 12 px muted line under the row. The text below is
kept as history only.

Accounts created on the account host get a generated `Mazer-######` handle and Mazer has no Account-sheet editor any more,
so the Leaderboard carries a small one. The pinned You row shows an `EDIT NAME` chip (the whole 56 px row is the hit
target) and the `Choose a username` gate's action is `Edit name` (it used to say `Go to Account`, which led nowhere).
Either opens an inline editor in the same sheet (`legacyLeaderboardUsernameEditor.ts`: state machine, verdict, save
orchestration, view-model, layout): title `Edit name`, a 48 px field with a transparent shadow `<input>` over it
(autocapitalize/autocorrect/autocomplete/spellcheck off, maxlength 15, password-manager opt-out attributes), a short hint,
and `Cancel` / `Save` side by side (48 px each). The card is top-aligned on a phone so field and buttons end about 216 px from
the top and stay above the soft keyboard (320x568 included). Validation is `LEGACY_USERNAME_PATTERN` (not reimplemented);
whitespace is trimmed on Save; the same name just closes; a case-only rename skips the availability check. Save runs
`mazer_is_username_available` then `saveLegacyAccountUsername` (profile ensure + one retry). Errors are the existing
username toasts (taken / invalid / try again / generic), shown just under the card so they never cover the buttons; no
new sentence was added (labels and a non-sentence hint only, so `legacyPlayerMessage.ts` is untouched). Success closes the
editor, updates the pinned row at once and refreshes the page without the skeleton (`loadLeaderboard({ keepRows: true })`).
Cancel: Escape, Back, Cancel, or a tap outside the card. Static (no animation, caret does not blink), so reduced motion
needs no gate. Deleted as dead: `accountUsernameActive`, the unreachable canvas keydown editor, the debounced autosave.
Left in place: the `authForm.mode === 'signup'` branch (larger, with its own tests; separate cleanup).
