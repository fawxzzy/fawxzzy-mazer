# 2026-12-08 - Help sheet redesign client on the v2 send path (picks 1B-4B)

- WHAT changed:
  - `src/ui/help/helpContext.ts` (new, pure): reads and words what rides along with a Help message (level, game mode, platform word, installed app vs browser tab, screen size, version), applying the v2 RPC's own value rules first.
  - `src/ui/help/helpState.ts`, `helpPopup.ts`, `helpMount.ts`, `help.css`: Help home = four topic tiles over a collapsed `Quick fixes`; form = topic chips, message, email only for a guest (signed in: "We'll reply to your account email."); one "Sent with your message:" line above Send; after a send a receipt with the server's reference (`MZ-XXXXXX`), Copy and Done (closes the sheet). The old green "sent" banner is gone.
  - `src/legacy-runtime/legacyHelpSubmit.ts` calls `mazer_submit_help_request_v2` (nine named parameters) and reads `ref` from the answer; v1 is never called. `legacyHelpLauncher.ts` takes `isSignedIn` (the scene's real auth snapshot) and `readDevice`.
  - `src/scenes/MenuScene.ts`: two lines (passes `isSignedIn`, and `runGameModeId` instead of the menu/play screen state).
  - Guide Help row copy, message inventory rows, release entry `2026-12-08-b`.
- WHY it changed: Zac picked option B on all four Help redesign questions (2026-12-07); the server half (v2 RPC + notify) is in `docs/ops/sql-proposals/mazer-help-notify-20261207/`.
- Rule: the line above Send is built from the same normalized context as the payload, one part per non-null field, so the wording can never name a field that is not sent (pinned in `tests/ui/help-state.test.ts`).
- Rule: "menu" and "play" are screen states, never a game mode; they are dropped before sending or showing.
- Failure mode: the reference prototype used `1.125rem` (18px) for the ref code; `tests/render/type-scale-ratchet.test.ts` allows no off-scale size in `help.css`, so the client uses the heading step `1.25rem` (20px). Check a prototype's sizes against `src/render/typeScale.ts` before porting.
- Failure mode: a `node -e`/template-literal script that writes a regex into a test file eats its backslashes (`\(` becomes `(`); edit regex-bearing test lines with the Edit tool.
- Evidence: `tests/ui/help-state.test.ts` (reducer, context, payload, fake-document popup: tiles, chips, email, Copy, Done), `tests/legacy-runtime/legacy-help-submit.test.ts` (v2 contract vs apply.sql, ref parsing, v1 gone), `tests/legacy-runtime/legacy-help-launcher.test.ts` (signed-in passthrough, nine fields, no menu mode); phone-shots at 390x844 in chrome and webkit.
- Not verified: nothing on a real phone; the real v2 RPC answer is mocked in tests (deploy only after the v2 SQL is live, there is no v1 fallback).
