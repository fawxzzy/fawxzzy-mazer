# 2026-12-09 - Dropdown header icon buttons (Guide and Sound chips), Help under Settings, ghosted title and Tap to Play, X-only in-game bar

- WHAT changed:
  - While the dropdown is open, two 44 px touch-target chips (40 px drawn) sit in the header left of the toggle: Guide "?" then Sound speaker, 8 px gap, 10 px slide-in fade. The Sound chip is lit when sound is on and dim when off. Guide and Sound are no longer rows. Applies to the main-menu dropdown and the in-game pause dropdown.
  - Rows: main = Mail, Profile, Leaderboard, hairline, Settings, Help. In-game = Reset level, Main menu, hairline, Settings, Help. Help now sits directly under Settings.
  - On the main menu the MAZER wordmark and the Tap to Play button ghost to alpha 0.16 while the dropdown is open (the in-game screen has neither), on the same panel-progress driver and easing (`resolveLegacyMenuHeaderGhostAlpha`). Tapping Tap to Play while the menu is open only closes the menu (scrim behaviour, unchanged).
  - In a game the OPEN toggle shows the X only; the word "Resume" is gone (it still publishes the 'Resume' action name for QA). The closed in-game button is still the three-line burger.
  - New pure module `src/legacy-runtime/legacyMenuQuickButtons.ts` (layout, alpha, slide, ghost maths); drawing in `src/render/menuQuickButtonArt.ts`; input in `src/render/menuQuickButtonInput.ts`; MenuScene gets only small hooks (Wave-5C guard).
  - In-app Guide Menu/Help row copy and the player-message inventory updated; release message `content/updates/entries/2026-12-09-a.json`.
- WHY it changed: Zac's final picks from the live options page (2026-12-09): chips with sound tint, ghost wordmark (plus the same for Tap to Play), X only, hairline above Settings. The lab prototype (lab flags, options page, DEV tunnel exception) was reference only and none of it is in this change.
- Rule: a control that appears only while a panel is open is driven from the panel progress value, never from its own timer, so open, close and interruption stay in step. Layout maths are whole CSS px (Phaser CANVAS roundPixels).
- Pins: `tests/legacy-runtime/legacy-menu-quick-buttons.test.ts` (layout, alpha, slide, ghost floor and easing, no lab names), `tests/render/menu-quick-buttons.test.ts`, row-order and play-menu tests, hit-target and Guide drift tests, capture-script test.
- Evidence (Visual change): emulated phone (touch, DPR), headless Chromium and WebKit, every PNG read, under `tmp/dropdown-icons-captures-r2` (main menu closed/open, sound on/off, in-game open, Tap to Play ghosted while open; 320x568@2, 390x844@3, 412x915@2.625). Behaviour read from the live scene: Tap to Play and the scrim while open only close the menu and stay in menu mode; the Sound chip toggles without closing the menu; the Guide chip opens the Guide.
- Not verified: a real phone or iPhone home-screen mode, motion feel at real frame rates.
- Status: Proposed.
