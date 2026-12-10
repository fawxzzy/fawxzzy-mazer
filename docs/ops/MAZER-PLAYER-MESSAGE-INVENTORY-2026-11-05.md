# Mazer player-message inventory (2026-11-05)

Board cards: `mazer-unified-player-message-system` (open, 78%) and the rank-vocabulary residual of
`mazer-player-rank-only-progression-display` (completed).

Status: READ-ONLY audit plus guard tests. No runtime behavior was changed.
Audited base: `origin/main` `1670c8af`. Line numbers below are as of that base and are for
orientation only; the guard tests key on string literals and call shapes, never on line numbers.

Update 2026-11-14 (MAZER-ACCT-043): Mazer keeps no account screen. The Welcome/sign-in screen, the Account
overlay, the in-scene password-recovery form and the credential submit path were deleted; the one account state
Mazer draws is the failure fallback of the hand-off (icon, one status line, one Try again button, see
`docs/ops/MAZER-NO-INAPP-ACCOUNT-SCREENS-2026-11-14.md`). The rows for the deleted strings are gone from section 4,
five rows for `legacyAccountStatusState.ts` replace them, and the raw-info render site no longer exists. Findings F2,
F6 (presentation helper strings) and F9 below describe code that is deleted; they are kept as history.

Guards that pin this document:

- `tests/reset/legacy-player-message-inventory.test.ts` pins the literal inventory in section 4 and the
  structural facts in section 2.
- `tests/reset/legacy-rank-vocabulary-guard.test.ts` pins the vocabulary trace in section 7.

## 1. Ownership (who may act on this)

The registry (`docs/contracts/mazer-ui-rework-decision-registry.v1.json`, `integratorWaveOwnership`)
gives exclusive active ownership of the paths this audit touches to other waves. Nothing in this packet
edits them.

| Path | Active owner | Consequence for this work |
| --- | --- | --- |
| `src/legacy-runtime/legacyPlayerMessage.ts` | Wave 3B `auth-migration-integrator` | Copy-table and resolver changes in section 8 belong to 3B. |
| `src/scenes/MenuScene.ts` | Wave 5C `shared-account-oauth-integrator` (3A completed) | Render-site changes belong to 5C. |
| `src/legacy-runtime/legacyAuth.ts`, `src/boot/bootStatus.ts` | Wave 5C | Snapshot sanitising and boot-status changes belong to 5C. |
| `src/legacy-runtime/legacyProgression.ts` | another lane (not in the registry) | Label rewording is that lane's call; the guard does not pin the wording. |
| `src/ui/dom/*` (presentation of a message surface) | Wave 3C (DOM), per `docs/ui/UI-MIGRATION-PLAN.md` | "Auth behavior and messages" is 3B; "auth form visuals" is 3C. |

## 2. Findings (facts, verified in source)

F1. **The message queue is drawn as a toast (MAZER-UI-018; was: no render surface).** `MenuScene` builds `playerMessageQueue` and exposes it as
`visibleMessages` in the visual diagnostics payload (type at `MenuScene.ts:758`, filled at `:18805`).
Nothing draws it. `resolveLegacyPlayerMessageColor` and `LEGACY_PLAYER_MESSAGE_COLORS` have no consumer
outside `legacyPlayerMessage.ts`. "Routes through `legacyPlayerMessage.ts`" therefore currently means
"resolves to a typed message that diagnostics can see", not "is shown to the player".

F2. **Auth feedback is drawn from the raw snapshot, not from the resolved message.**
`buildSharedAccountEntrySection` feeds `errorMessage: this.authSnapshot.error,` into the auth-screen view-model and draws
`this.authSnapshot.info?.trim()` as an info line, straight into `createAuthInfoText` (wired 2026-11-05). The resolved
`resolveLegacyAuthFeedbackMessage` result only feeds `latestAuthMessage` (diagnostics). So the
sanitising switch in `resolveLegacyAuthFeedbackMessage` does not protect this render path.
Snapshot `error` can hold provider text on four reachable-in-principle paths
(`legacyAuth.ts` `error?.message` at `:848`, `:902`, `:935`, `:1126`) and the literal
`'Request timed out.'` (`MenuScene.ts:16054`). Those writers run behind the legacy password form
(`handleLegacyAuthSubmit`, entered only with an active auth field via Enter at `MenuScene.ts:6212`
and `:15661`); whether that form is still reachable in the shared-account entry UI is **UNKNOWN**
(the entry section renders no input fields). The shared-account path itself only ever writes
`MAZER_OAUTH_SAFE_ERROR_MESSAGE`.

F3. **Remote sync is deliberately silent.** `publishLegacyRemoteSyncResult` stores the result and only
republishes diagnostics (`MenuScene.ts:18037`, comment: "Sync is deliberately silent for players").
`LEGACY_REMOTE_MESSAGE_COPY` copy is built (`resolveLegacyRemoteSyncMessage`) but never shown. This is a
recorded decision, not a gap; any change is a product decision (section 8, P7).

F4. **Username failures are silent.** `readLegacyAccountUsername`, `checkLegacyUsernameAvailable`, and
`saveLegacyAccountUsername` return `error` strings (`legacyAuth.ts:1400`, `:1421`, `:1449`); the callers
only set `uiDirty` (`MenuScene.ts:14236`, `:14318`, `:14335`, `:15844`). The one visible failure is the
hydration gate text `'Username unavailable. Try again.'`. Save and availability failures give the player
no feedback. `saveLegacyAccountUsername` also contains a duplicate of
`LEGACY_AUTH_MESSAGE_COPY.usernameTaken` (`legacyAuth.ts:1447`) that is never rendered.

F5. **Dormant message code (no runtime consumer in `src/`).** `resolveLegacyOverlayToggleMessage`,
`resolveLegacyOverlayMovementSpeedMessage`, `resolveLegacyOverlayFieldCommitMessage`,
and `LEGACY_OVERLAY_MESSAGE_COPY`. (The DOM `createStatusBanner` primitive, `src/ui/dom/StatusBanner.ts`, was
dormant here until 2026-11-26: H8 shards UI v1 mounts it inside the reusable in-flow notice,
`src/ui/notice/inFlowNotice.ts`, shown only while the hazard layer is on.) The
`source: 'overlay'` and `source: 'diagnostics'` members of `LegacyPlayerMessageSource` have no live
producer except `'overlay'` for `Progression reset.`.

F6. **Parallel mappers.** `legacyLeaderboard.ts` carries its own friendly-error mapper (three strings) and
`MenuScene.ts:13882` repeats one as a fallback. `legacyAuthPresentation.ts` carries three password-recovery
helper strings (`:98`, `:100`, `:102`) rendered raw via `presentation.helper` (`MenuScene.ts:14138`).
Neither goes through the message module.

F7. **Boot errors never reach the player.** `bootStatus.ts` attaches a typed `playerMessage`
(`resolveLegacyBootMessage`) to `window.__MAZER_BOOT_STATUS__`; `main.ts` then rethrows. No code renders it.
Service-worker failures are the same.

F8. **Inline copy outside the table.** Three auth sentences live inside `resolveLegacyAuthFeedbackMessage`
instead of `LEGACY_AUTH_MESSAGE_COPY` (invalid credentials, email not confirmed, rate limit), and one
routed message carries its copy inline at the call site (`'Progression reset.'`, `MenuScene.ts:17346`).

F9. **Divergence for one event.** Submit timeout writes `'Request timed out.'` to the snapshot (rendered raw,
F2) while the queued message for the same event resolves to
`LEGACY_AUTH_MESSAGE_COPY.accountUnavailable`. The two surfaces disagree.

## 3. Routed sources (go through `legacyPlayerMessage.ts`)

All are typed `LegacyPlayerMessage` (`copy`, `durationMs` default 2400 ms, `id`, `source`, `tone`,
`technicalDetail`); queue max 3 visible; expiry via `expireLegacyPlayerMessageQueue`.

| Resolver / site | id | source | tone | Producer (file) | Shown to player? |
| --- | --- | --- | --- | --- | --- |
| `resolveLegacyAuthFeedbackMessage` (error) | `auth.feedback.error` | auth | error | MenuScene `armLegacyAuthFeedbackMessage`, presentation | diagnostics only; render uses raw snapshot (F2) |
| `resolveLegacyAuthFeedbackMessage` (info) | `auth.feedback.info` | auth | success | same | diagnostics only |
| `resolveLegacyBootMessage` | `boot.error` | boot | error | `bootStatus.ts` | no, stays on the splash (F7; decision 2026-11-14) |
| `resolveLegacyBootMessage` | `boot.service-worker-error` | boot | warning | `bootStatus.ts`, `serviceWorkerCacheWarning.ts` (MAZER-UI-030) | yes: the message toast, once per page load, online only; the only service worker message that is a toast. Remote sync (F3) stays silent |
| `resolveLegacyRemoteSyncMessage` | `remote.<ctx>.failed` / `.guest` / `.missing-client` | progression | warning / info / warning | `legacyRemoteProgression.ts` | no (F3) |
| `publishLegacyRemoteSyncException` inline | `remote.<ctx>.exception` | progression | warning | MenuScene | no (F3) |
| `createLegacyPlayerMessage` inline | `progression.player.reset` | progression | success | MenuScene `resetLegacyPlayerProgression` | diagnostics only |
| `resolveLegacyOverlay*Message` (3 resolvers) | `overlay.*` | overlay | success / info | none | dormant (F5) |

Copy tables in `legacyPlayerMessage.ts`: `LEGACY_AUTH_MESSAGE_COPY` (25 strings),
`LEGACY_BOOT_MESSAGE_COPY` (2), `LEGACY_REMOTE_MESSAGE_COPY` (5), `LEGACY_OFFLINE_MESSAGE_COPY` (2, MAZER-UI-022),
`LEGACY_OVERLAY_MESSAGE_COPY` (3) = 37 routed strings, plus 3 inline in the resolver and 1 inline at a call site (F8) = 41 routed strings.
The two offline notices (`remote.outbox.offline-saved`, `remote.outbox.synced`) moved from `legacyOfflineCompletionFlush.ts` into
`LEGACY_OFFLINE_MESSAGE_COPY` with `resolveLegacyOfflineSavedMessage` / `resolveLegacyOfflineSyncedMessage` (MAZER-UI-022); copy unchanged.
Section 5 counts are the audit-base snapshot and are not recomputed.
Guard: every table value must be a sentence with no provider or internal wording.

Shared-account sign-in failures (2026-11-11): `LEGACY_OAUTH_FAILURE_MESSAGE_COPY` (8 class rows: `timedOut`, `contextLost`,
`cancelled`, `connection`, `session`, `storage`, `providerUnreachable` (MAZER-ACCT-036, account service down before leaving for sign-in), `generic`) is a sixth routed table, resolved by
`resolveLegacyOAuthFailureMessage(code)` (id `auth.oauth-failure.<class>`, tone error). The internal failure code is recorded only in
`technicalDetail` (`oauth-failure:<code>`, diagnostics) and never in player copy. `resolveLegacyAuthFeedbackMessage` passes this copy
through unchanged. The `generic` row equals `MAZER_OAUTH_SAFE_ERROR_MESSAGE`, which since the Auth Surface v2 Wave 5C follow-up (2026-11-15) is no longer a literal in `legacyAccountPortal.ts`: it is `AUTH_SURFACE_MESSAGES['signin.unavailable']` from `src/brand/authSurfaceCopy.ts` (its section 4 row was removed). The host return notices `?notice=expired|unavailable` (`legacyAuthReturnNotice.ts`) are recorded as the boot failure codes `expired_or_missing_state` / `provider_unreachable` and so reach the player through this same table.

## 4. Pinned literal inventory (player-facing strings outside the message module)

Columns: "Via module" is whether the string flows through `legacyPlayerMessage.ts`. "Tone / source" is the
tone and source it would carry under the module (implied for raw strings). Kinds are defined in the test.

| file:line | String (or key) | Via module | Tone / source | Kind | Recommended routing |
| --- | --- | --- | --- | --- | --- |
| `src/scenes/MenuScene.ts:2703` | `Signing you in…` | no | info / auth | raw-status | Copy key in auth table; render on the message surface |
| `src/scenes/MenuScene.ts:17346` | `Progression reset.` | yes (inline copy) | success / progression | routed-inline | Move copy into a progression copy table; add a render surface |
| `src/scenes/MenuScene.ts:17547` | `Runtime diagnostics authenticated fixture.` | no | n/a | fixture | None (QA fixture) |
| `src/boot/accessibilitySurface.ts:100` | `Touch and drag anywhere to move through the maze. With a keyboard, use Arrow keys or WASD to move, Enter to start, O for settings, P to pause or resume, and Escape to close a dialog.` | no | n/a | static | None (a11y description) |
| `src/boot/accessibilitySurface.ts:109` | `Mazer is ready.` | no | info | static | Live region never updated; candidate sink for the message surface announcements |
| `src/legacy-runtime/legacyAuth.ts:763` | `Account connected.` | no | success / auth | raw-status | Auth table key `accountConnected`; no render site today (info on the snapshot) |
| `src/legacy-runtime/legacyLeaderboard.ts:49` | `The leaderboard is not available right now.` | no | error / system | parallel-mapper | Fold into the message module |
| `src/legacy-runtime/legacyLeaderboard.ts:68` | `Could not reach the leaderboard. Check your connection and try again.` | no | error / system | parallel-mapper | Fold into the message module |
| `src/legacy-runtime/legacyLeaderboard.ts:71` | `The leaderboard is not set up yet.` | no | warning / system | parallel-mapper | Fold into the message module |
| `src/legacy-runtime/legacyOAuthRefresh.ts:45` | `Account session refresh unavailable.` | no | n/a | technical | Synthetic HTTP body for the auth client; never rendered |
| `src/ui/dom/MazerSwitch.ts:45` | `On` / `Off` | no | n/a | static | Primitive state label |
| `src/ui/dom/StatusBanner.ts:16` | `Info` | no | n/a | static | Primitive tone label (mounted by the in-flow notice since H8 shards UI v1; was dormant, F5) |
| `src/ui/dom/StatusBanner.ts:19` | `Error` | no | n/a | static | Primitive tone label |

`On` and `Off` share one row (the two branches of one ternary), so the table has 39 rows for 40 pinned literals.

### 4a. Non-literal raw render sites

These show text that is not a literal, so the literal scan cannot see them. They are pinned structurally
(F2) or listed here for the routing work.

| Site | What it draws | Risk |
| --- | --- | --- |
| `MenuScene.ts` `errorMessage: this.authSnapshot.error,` + `this.authSnapshot.info?.trim()` (Welcome screen) | Raw snapshot text (F2) | Provider text or ad-hoc strings can reach the screen |
| `MenuScene.ts` `leaderboardErrorMessage` (view-state input) | Friendly string from `legacyLeaderboard.ts` (F6) | Parallel mapper, not the message module |
| `MenuScene.ts:14138` `passwordRecoveryFeedback ?? presentation.helper` | Routed recovery copy plus raw presentation helpers | Mixed |
| `MenuScene.ts:17128` `add.text(..., MAZER_OAUTH_SAFE_ERROR_MESSAGE)` | Safe OAuth failure drawn directly on the menu | Bypasses the queue and tone colour |
| `MenuScene.ts:14169` `accountLabel` | Display name or email | Identity text, not a message |

### 4c. Literals added by merged lanes (integration 1)

The lane branches that added `legacyAuthScreenView.ts`, `legacyLeaderboardView.ts` and `legacyMazeFeatureRegistry.ts` landed after the audit base, so their literals were not in the original pin. They are pinned here. The two view modules are pure view-models rendered by MenuScene since the 2026-11-05 Welcome/leaderboard wiring whose copy duplicates strings already inventoried above; the registry descriptions are developer-facing.

| file | String | Kind | Recommended routing |
| --- | --- | --- | --- |
| `src/legacy-runtime/legacyLeaderboardView.ts` | `Could not reach the leaderboard. Check your connection and try again.` | technical | source error string matched (never shown) so the leaderboard view-model can choose its designed state; the designed copy replaces it (2026-11-06 leaderboard redesign) |
| `src/legacy-runtime/legacyLeaderboardView.ts` | `The leaderboard is not set up yet.` | technical | source error string matched (never shown) so the leaderboard view-model can choose its designed state; the designed copy replaces it (2026-11-06 leaderboard redesign) |
| `src/legacy-runtime/legacyLeaderboardView.ts` | `Clear a maze to put your name on the board.` | raw-static | Leaderboard empty state body; rendered by the MenuScene leaderboard sheet (2026-11-06 redesign); fold into the message module later |
| `src/legacy-runtime/legacyLeaderboardView.ts` | `You have no position yet.` | raw-static | Pinned self row accessibility label (not painted); fold into the message module later |
| `src/legacy-runtime/legacyLeaderboardView.ts` | `You are at position {}, level {}.` | raw-static | Pinned self row accessibility label (not painted); fold into the message module later |
| `src/legacy-runtime/legacyLeaderboardView.ts` | `Something went wrong on our side. Try again in a moment.` | raw-static | Leaderboard failure state body (generic); rendered by the MenuScene leaderboard sheet (2026-11-06 redesign); fold into the message module later |
| `src/legacy-runtime/legacyLeaderboardView.ts` | `Loading the leaderboard…` | raw-static | Leaderboard loading status line; rendered by the MenuScene leaderboard sheet (2026-11-06 redesign); fold into the message module later |
| `src/legacy-runtime/legacyLeaderboardView.ts` | `Choose it on the account site: open the menu and tap Profile.` | raw-static | Leaderboard username-gate body (MAZER-ACCT-047: names change on the account site, the in-game editor is gone); rendered by the MenuScene leaderboard sheet; fold into the message module later |
| `src/legacy-runtime/legacyLeaderboardView.ts` | `To change your name, open the menu and tap Profile.` | raw-static | Leaderboard You-row hint under the pinned row (MAZER-ACCT-047); rendered by the MenuScene leaderboard sheet; fold into the message module later |
| `src/legacy-runtime/legacyLeaderboardView.ts` | `It isn’t available yet. Check back soon.` | raw-static | Leaderboard not-set-up state body; rendered by the MenuScene leaderboard sheet (2026-11-06 redesign); fold into the message module later |
| `src/legacy-runtime/legacyLeaderboardView.ts` | `Reconnect to see the leaderboard. Your progress is saved on this device.` | raw-static | Leaderboard offline state body; rendered by the MenuScene leaderboard sheet (2026-11-06 redesign); fold into the message module later |
| `src/legacy-runtime/legacyLeaderboardView.ts` | `Loading your profile…` | raw-static | Leaderboard username-gate loading status line; rendered by the MenuScene leaderboard sheet (2026-11-06 redesign); fold into the message module later |
| `src/legacy-runtime/legacyLeaderboardView.ts` | `Check your connection and try again.` | raw-static | Leaderboard unreachable / profile-unavailable state body; rendered by the MenuScene leaderboard sheet (2026-11-06 redesign); fold into the message module later |
| `src/legacy-runtime/legacyLeaderboardView.ts` | `Sign in to see where you stand among other players.` | raw-static | Leaderboard signed-out state body; rendered by the MenuScene leaderboard sheet (2026-11-06 redesign); fold into the message module later |
| `src/legacy-runtime/legacyMazeFeatureRegistry.ts` | `Checkpoint-chasing corridor carve that forms the base maze; every generated maze has it.` | technical | developer-facing feature registry description; never rendered to players |
| `src/legacy-runtime/legacyMazeFeatureRegistry.ts` | `Two or more checkpoint legs, so the route bends between waypoints instead of one straight leg.` | technical | developer-facing feature registry description; never rendered to players |
| `src/legacy-runtime/legacyMazeFeatureRegistry.ts` | `Heading-continuation bias that lengthens straight runs and reduces zig-zag.` | technical | developer-facing feature registry description; never rendered to players |
| `src/legacy-runtime/legacyMazeFeatureRegistry.ts` | `Disconnected-component pruning and goal rebasing so the playable graph is one connected component.` | technical | developer-facing feature registry description; never rendered to players |
| `src/legacy-runtime/legacyMazeFeatureRegistry.ts` | `Wall-bridge shortcuts that add loops and alternate routes.` | technical | developer-facing feature registry description; never rendered to players |
| `src/legacy-runtime/legacyMazeFeatureRegistry.ts` | `Left/right border openings paired across the board so the player can wrap horizontally.` | technical | developer-facing feature registry description; never rendered to players |
| `src/legacy-runtime/legacyMazeFeatureRegistry.ts` | `Top/bottom border openings paired across the board so the player can wrap vertically.` | technical | developer-facing feature registry description; never rendered to players |
| `src/legacy-runtime/legacyMazeFeatureRegistry.ts` | `Horizontal wrap pairing forced by a single-feeder, vertical-only wrap profile.` | technical | developer-facing feature registry description; never rendered to players |
| `src/legacy-runtime/legacyMazeFeatureRegistry.ts` | `Perimeter feeder spokes: single-tile border openings carved inward from each side.` | technical | developer-facing feature registry description; never rendered to players |
| `src/legacy-runtime/legacyMazeFeatureRegistry.ts` | `Opposite-border pairing pass that mirrors existing border openings onto the far side.` | technical | developer-facing feature registry description; never rendered to players |

### 4d. Boot splash and install gate literals (PR #372, pinned in integration 3)

PR #372 (deterministic install gate, boot splash and bounded account bootstrap) landed after the audit base and the pin was never updated: three old `installGate.ts` rows were stale and 23 new source sites were unclassified. All are player-facing and active. The install gate is a pre-game surface (DOM overlay, no skip action, see `installPolicy.ts`); the splash is the static boot markup that `bootStatus` updates. `installSurface.ts` and `installPolicy.ts` contribute no scanned literals. The first two rows are status text that bypasses the message module; the rest are static gate copy (instructions), not status events. `Open Mazer from your home screen.` appears at two source sites and is one pin.

| file | String | Kind | Surface / routing |
| --- | --- | --- | --- |
| `src/boot/bootSplash.ts` | `Loading…` | raw-status | boot splash neutral message (static markup in index.html, then updated by bootStatus); active pre-game surface; not routed through the message module |
| `src/boot/bootSplash.ts` | `Signing you in…` | raw-status | boot splash message shown only while an OAuth callback exchange is in progress; active pre-game surface; mirrors LEGACY_AUTH_MESSAGE_COPY wording |
| `src/boot/installGate.ts` | `Mazer only runs as an installed app, not in a browser tab.` | static | install gate subtitle (prompt-available and manual platform cards); active; gate copy, not a status event |
| `src/boot/installGate.ts` | `Press Install below.` | static | install gate step, prompt-available mode; active; none (install instructions) |
| `src/boot/installGate.ts` | `Confirm in your browser.` | static | install gate step, prompt-available mode; active; none (install instructions) |
| `src/boot/installGate.ts` | `Open Mazer from your home screen or desktop.` | static | install gate step, prompt-available mode; active; none (install instructions) |
| `src/boot/installGate.ts` | `Click the install icon at the end of the address bar, or open the browser menu and choose Install Mazer.` | static | install gate step, manual-desktop-chromium mode; active; none (install instructions) |
| `src/boot/installGate.ts` | `Confirm the install.` | static | install gate step, manual-desktop-chromium mode; active; none (install instructions) |
| `src/boot/installGate.ts` | `Open Mazer from your desktop or Start menu.` | static | install gate step, manual-desktop-chromium mode; active; none (install instructions) |
| `src/boot/installGate.ts` | `Mazer only runs as an installed app, not in a browser tab. Chrome, Edge and Safari on a Mac can install it.` | static | install gate subtitle, manual-desktop-other mode (Firefox, Safari, unknown desktop browsers); active; none (install instructions) |
| `src/boot/installGate.ts` | `Open this page in Chrome or Edge. In Safari, choose File, then Add to Dock.` | static | install gate step, manual-desktop-other mode; active; none (install instructions) |
| `src/boot/installGate.ts` | `In Chrome or Edge, click the install icon in the address bar.` | static | install gate step, manual-desktop-other mode; active; none (install instructions) |
| `src/boot/installGate.ts` | `Open Mazer from your desktop, Start menu or Dock.` | static | install gate step, manual-desktop-other mode; active; none (install instructions) |
| `src/boot/installGate.ts` | `Open this page in Chrome and tap the three-dot menu.` | static | install gate step, manual-android mode; active; none (install instructions) |
| `src/boot/installGate.ts` | `Choose Install app or Add to Home screen.` | static | install gate step, manual-android mode; active; none (install instructions) |
| `src/boot/installGate.ts` | `Open Mazer from your home screen.` | static | install gate step, manual-android and manual-ios modes (two source sites, one pin); active; none (install instructions) |
| `src/boot/installGate.ts` | `Tap the Share button in Safari.` | static | install gate step, manual-ios mode; active; none (install instructions) |
| `src/boot/installGate.ts` | `Choose Add to Home Screen.` | static | install gate step, manual-ios mode; active; none (install instructions) |
| `src/boot/installGate.ts` | `Mazer only runs as an installed app, and in-app browsers cannot install it.` | static | install gate subtitle, in-app-browser mode; active; none (install instructions) |
| `src/boot/installGate.ts` | `Copy the link below.` | static | install gate step, in-app-browser mode; active; none (install instructions) |
| `src/boot/installGate.ts` | `Paste it into Safari or Chrome.` | static | install gate step, in-app-browser mode; active; none (install instructions) |
| `src/boot/installGate.ts` | `Install Mazer from there, then open it from your home screen.` | static | install gate step, in-app-browser mode; active; none (install instructions) |
| `src/boot/installGate.ts` | `Open it from your home screen or desktop.` | static | install gate subtitle, installed-open-app mode (post-install card); active; none (install instructions) |
| `src/boot/installGate.ts` | `Race through endless mazes, straight from your home screen.` | static | install gate value line (all install cards, with a static mini-maze mark); active; none (install pitch) |
| `src/boot/installGate.ts` | `Link copied. Paste it into Safari or Chrome.` | static | install gate Copy link confirmation (role=status under the button); active; none (feedback to the Copy link click) |
| `src/boot/installGate.ts` | `Could not copy the link. Copy the address from your browser instead.` | static | install gate Copy link failure notice (role=status under the button); active; none |

### 4b. Technical-only literals

`src/legacy-runtime/legacyRemoteProgression.ts` carries 23 free-form provider and internal strings (receipt
recovery, RPC state, settings conflict). They only ever become `technicalDetail`; the player copy is replaced
by `LEGACY_REMOTE_MESSAGE_COPY` in `resolveLegacyRemoteSyncMessage` (and nothing shows it, F3). They are not
pinned one by one; the routing is pinned structurally
(`playerMessage: resolveLegacyRemoteSyncMessage(context, result)` must remain).

## 5. Counts (audit base 1670c8af)

| Bucket | Count |
| --- | --- |
| Routed strings in copy tables | 35 |
| Routed inline (3 in the auth resolver, 1 at a call site) | 4 |
| **Total routed** | **39** |
| Pinned literals outside the module | 40 |
| of which player-visible and bypassing the module (raw-status 10, raw-static 6, parallel-mapper 4) | 20 |
| of which technical / duplicate / fixture / label / static / routed-inline | 20 (technical 4, duplicate 1, fixture 1, label 1, static 12, routed-inline 1) |
| Technical-only literals pinned by rule (`legacyRemoteProgression.ts`) | 23 |
| Added by merged lanes after the audit base (section 4c): view-model duplicates 13, registry descriptions 10 | 23 |
| Non-literal raw render sites (section 4a) | 4 message-bearing |
| Routed messages with a render surface | 0 of the queue; 1 resolver (password recovery copy) is drawn |

## 6. How the guard works

`tests/reset/legacy-player-message-inventory.test.ts` parses `MenuScene.ts`, `src/boot/*`,
`src/legacy-runtime/*`, and `src/ui/dom/*` with the TypeScript AST (about 0.7 s) and collects a literal when it is
(a) an argument of a text sink (`createAuthInfoText`, `createAuthAccountSummaryCard`, `setText`), (b) the value
of an `error`/`info`/`copy`/`helper`/`message` property, (c) assigned to `textContent`/`innerText`, or (d) a
sentence (three or more words, capitalised, ending in `. ! ? …`) or a capitalised ellipsis string. It skips
`new Error(...)`, `throw`, `console.*`, colours, and enum-like tokens.

- A literal not in `PINNED_INVENTORY` fails with the file, line, and string, and an instruction to route it
  through `legacyPlayerMessage.ts` or classify it.
- A pinned row that no longer exists fails (no stale inventory).
- Every pinned literal must appear in this document.
- Structural pins: no render surface for the queue (F1), raw auth feedback site (F2), silent sync (F3),
  dormant resolvers (F5), boot messages diagnostics-only (F7), inline-sentence ratchet at 3 (F8).

Known blind spots (deliberate): strings built by concatenation or assembled from variables are not seen by
the literal scan; single lowercase words are ignored; strings written to a canvas through a path that is not a
sink call and are not sentence-like are missed. The structural pins and the doc-driven review cover the
known cases; extend `SINK_CALLS` when a new text helper is added.

When a string is added on purpose: decide its kind, add the row to `PINNED_INVENTORY` and to section 4,
and if it is a status/notice/error, prefer routing it through `legacyPlayerMessage.ts` instead.

## 7. Rank vocabulary trace

Question: does the label built at `src/legacy-runtime/legacyProgression.ts:1565`
(`${trackLabel} Lv NN Rank X Runs N`, with `trackLabel` = `Player Skill` or `AI Skill`) reach a player-facing
surface?

**Answer: No, diagnostics only.** Evidence:

1. Builder: `resolveLegacyProgressionPalette` (`legacyProgression.ts:1553`). The label is the `label` field of
   `LegacyProgressionPalette`.
2. Producers of the palette: `summarizeLegacyProgressionDiagnostics` (`:1742`) and direct calls in `MenuScene`
   (`:13518`, `:13648`, `:17777`).
3. Every `MenuScene` read of a progression palette uses colour or tier fields only (`playerHaloColor`,
   `trailColor`, `trailPulseColor`, `trailPulseEdgeColor`, `playerCoreColor`, ...). No `.label` read exists
   anywhere in `src/`.
4. The whole diagnostics object (including `palette.label`) is copied into the `progression` key of the runtime
   diagnostics payload (`MenuScene.ts:4798`, gated by the runtime diagnostics flag) and the visual diagnostics
   payload (`:18715`). The visual payload is written to `window.__MAZER_VISUAL_DIAGNOSTICS__` and the
   `data-mazer-visual-diagnostics` attribute on `<html>` (`:18822`-`:18826`). It is **not** gated by the runtime
   flag, so the label string is present in the DOM attribute for every session, but as machine-readable JSON in
   a `data-*` attribute, not as rendered text or an accessible name.
5. The in-canvas progression badge is retired: `drawLegacyProgressionBadge` (`:10439`) only clears and returns
   `null`; the badge text objects are only `setVisible`'d, never written.
6. `Skill` appears nowhere else as a string literal in `src/`, and not in entry HTML, CSS, or the manifest.
   Identifiers such as `aiSkillLevel` are internal fields (`legacyDemoWalker.ts`, `domain/ai/demoWalker.ts`).

Public rank wording today: `YOUR RANK` (`MenuScene.ts:13871`) and `rank progress` in the reset confirmation
(`:14002`).

Observation (not asserted by the guard): the leaderboard card renders `#N · Level M` (`:13869`) and a `LEVEL`
column header (`:13913`) next to Rank. Level is the maze-level measure, distinct from Rank, but it is a second
public progression number; whether that satisfies "one public progression signal" is a product call. **UNKNOWN**
until Zac decides.

Residual risk: two existing tests assert the label wording (`tests/reset/legacy-progression.test.ts:1864` and
`:2044`, `AI Skill Lv ...`). The lane that edits `legacyProgression.ts` must update them if it rewords the label;
the vocabulary guard allows any wording inside the builder and fails only if `Skill` becomes a literal elsewhere
or if anything starts reading `.label`.

The guard, `tests/reset/legacy-rank-vocabulary-guard.test.ts`, fails if: a `Skill` string literal appears
outside the builder; the palette `.label` gains a reader; `MenuScene` reads a new palette field; the
`progression` diagnostics object flows anywhere other than the two diagnostics publishers; or the retired
badge text objects are written.

## 8. Proposed routing changes (proposal only; nothing here is implemented)

Ordered by dependency. Owners per section 1. Each item names the guard row it will flip.

| # | Change | Owner | Why | Guard impact |
| --- | --- | --- | --- | --- |
| P1 | Add one render surface for the queue (reuse the dormant `createStatusBanner` DOM primitive or a Phaser equivalent; tone colours from `LEGACY_PLAYER_MESSAGE_COLORS`, placement, duration 2400 ms, max 3) | 3B behavior + 3C presentation | The card's core ask; today routing is diagnostics-only (F1) | flips `no render surface` pin; remove dormant pin for `createStatusBanner` |
| P2 | Render auth feedback from `latestAuthMessage.copy` instead of `authSnapshot.error ?? info` | 5C (MenuScene) | Makes sanitising effective; fixes F9 divergence | flips the raw-site pin; removes `Request timed out.` row |
| P3 | Sanitise at source: stop storing `error?.message` in the snapshot (`legacyAuth.ts:848`, `:902`, `:935`, `:1126`); store a stable code or the technical detail separately | 5C (legacyAuth) | Defence in depth if the legacy form is reachable (F2) | none |
| P4 | New copy keys: `requestTimedOut`, `usernameUnavailable`, `accountConnected`, `accountConnectionUnavailable`, `authGateLoading`, `loadingUsername`; move the 3 inline sentences and `Progression reset.` into tables | 3B | Removes F8 and the raw-status rows | lowers the inline-sentence ratchet; delete matching rows |
| P5 | Fold `legacyLeaderboard.ts` mapper and the `MenuScene.ts:13882` fallback into the message module (source `system`) | 3B + leaderboard owner | One mapper (F6) | delete 4 parallel-mapper rows |
| P6 | Surface username availability and save failures as messages; reuse `usernameTaken` instead of the duplicate | 5C + 3B | Silent failures (F4) | delete the duplicate row |
| P7 | Decide on remote-sync visibility. Default: keep silent (recorded decision); optionally surface only a persistent failure after retries | Zac (product) | F3 is deliberate; do not change by accident | would flip the `silent sync` pin |
| P8 | Decide a fatal boot-error fallback (a plain DOM line from `resolveLegacyBootMessage`) | 5C + Zac | F7: a failed boot shows nothing | flips the boot pin |
| P9 | Delete or wire the dormant resolvers (`resolveLegacyOverlay*Message`; `resolveLegacyAuthBottomFeedbackLabel` was deleted by MAZER-ACCT-038) | 3B | Dead surface area (F5) | flips the dormant pins |
| P10 | Visual QA per the card: failed login, failed create, fetch failure, success, logout, at phone and desktop sizes (`npm run visual:ui-surfaces`) | whoever lands P1-P2 | The card's proof plan | none |
| P11 | Rename the label builder to Rank wording (or gate the visual-diagnostics payload) and update the two label tests | legacyProgression lane | Removes the last `Skill` literal and the always-on DOM attribute | the vocabulary guard stays green |

Sequencing: P4 and P1 first (3B/3C), then P2 and P3 (5C), then P5 and P6, with P7 and P8 held for a decision.

### 4e. Auth Surface v2 copy matrix (2026-11-15, PR-A)

The status screen (`legacyAccountStatusState.ts`), loader and splash labels (`bootSplash.ts`, `index.html`), the
install gate (`installGate.ts`) and the new boot-error screen (`bootErrorScreen.ts`, `surfaceMarkup.ts`) read every
visible line from `src/brand/authSurfaceCopy.ts`, so their old pinned rows (`Loading…`, `Signing you in…`,
`Opening…`, `You are signed out.`, `Still opening. Try again.`, the install subtitles, value line and steps) are
removed from section 4d and the test pin. `tests/reset/auth-surface-copy-lint.test.ts` fails on any sentence in those
files that is not in the module and on retired phrases (`Code: `, `Choose Sign in`, `Signing you in`, ...). The
raw auth error render site now passes the snapshot error through `resolveLegacyAuthFeedbackMessage` before the
status view-model, which maps it onto a matrix line. The toast `Code:` line is removed (the code stays in
`technicalDetail`). The `legacyPlayerMessage.ts` failure rows are unchanged here (Wave 3B follow-up).

### 4f. Help sheet copy (MAZER-ONB-001 family, 2026-11-28)

The Help sheet (`src/ui/help/`, opened by the Menu's Help row right after Guide, behind `?lab=help`, build default off)
keeps every visible line in one table, `HELP_COPY` and `HELP_FAQ_ROWS` in `src/ui/help/helpState.ts`; `src/ui/help` is
now a scan directory of the guard. Notices use the kit status banner with tone info or success only (no red error
text). On `rate_limited` the sheet always adds `You can also email us:` with the support address. Short labels
(`Help`, `Contact us` (the form title), `Message`, `Send`, `Sending`, `Try again`, `Back`, `Close`,
the three questions) are not sentences and are not pinned one by one; the copy table is the single source. The two
Guide rows shown while the flag is on are in section 4d.

Redesign (2026-12-07, picks 1B-4B): the Help home leads with four topic tiles (`Report a bug`, `Ask a question`,
`Share an idea`, `Something else`, each with a short sub line) above `Quick fixes`; the form has topic chips (`Bug`,
`Question`, `Idea`, `Other`); after a send a receipt (`Sent to the Mazer team`, `Reference`, `Copy`/`Copied`, `Done`)
replaces the old `Sent. Thank you...` banner, which is removed. The send path is now `mazer_submit_help_request_v2`.

Sent-line and email box removed (2026-12-08, Zac picked D and "no emailbox"): nothing sits above Send, and the form has no email
field, because nobody can reach Help without an account and every account has an email; the server reads it (`p_email` is
always null). The line `We'll reply to your account email.` stays under the message, and the receipt names the account email.
The device facts (`src/ui/help/helpContext.ts`) still travel with the message and are listed on the Privacy page.

| file | String | Kind | Recommended routing |
| --- | --- | --- | --- |
| `src/ui/help/helpState.ts` | `See every Guide tip, even the ones you have not met yet.` | static | Help "All tips" lede (the button moved from the Guide foot); shown only while the first-time Guide hides tips and the Help flag is on |
| `src/ui/help/helpState.ts` | `What do you need?` | static | Help home lede above the four topic tiles (redesign 1B); shown only while the Help flag is on |
| `src/ui/help/helpState.ts` | `We'll reply to your account email.` | static | Help form line under the message for everyone, signed in or not (2026-12-08: no email box, because an account always has an email and the server uses it); shown only while the Help flag is on |
| `src/ui/help/helpState.ts` | `We reply to your account email. Quote the reference if you write again.` | static | Help receipt line after a saved send whose answer carried a reference code (2026-12-08: always the account email; the reference is the server ref code); shown only while the Help flag is on |
| `src/ui/help/helpState.ts` | `We reply to your account email.` | static | Help receipt line after a saved send whose answer carried no reference code (2026-12-08: always the account email); shown only while the Help flag is on |
| `src/ui/help/helpState.ts` | `We could not use your account email. Your message is still here.` | raw-status | Help form notice (HELP_COPY, in-flow banner tone info, never red error text) when mazer_submit_help_request_v2 answers MAZER_HELP_BAD_EMAIL (no usable account email); the Contact us address shows with it and the message is kept; shown only while the Help flag is on |
| `src/ui/help/helpState.ts` | `Write a message first.` | raw-status | Help form notice (HELP_COPY, in-flow banner tone info/success, never red error text); mapped from the mazer_submit_help_request_v2 result by resolveHelpResultNotice; shown only while the Help flag is on |
| `src/ui/help/helpState.ts` | `Your message is too long. Keep it under 2000 characters.` | raw-status | Help form notice (HELP_COPY, in-flow banner tone info/success, never red error text); mapped from the mazer_submit_help_request_v2 result by resolveHelpResultNotice; shown only while the Help flag is on (the textarea also caps at 2000) |
| `src/ui/help/helpState.ts` | `Could not send. Check your connection and try again.` | raw-status | Help form notice (HELP_COPY, in-flow banner tone info/success, never red error text); mapped from the mazer_submit_help_request_v2 result by resolveHelpResultNotice; shown only while the Help flag is on (offline and failed; failed also shows the Contact us email) |
| `src/ui/help/helpState.ts` | `You have sent a few messages already. Try again in {}.` | raw-status | Help form notice (HELP_COPY, in-flow banner tone info/success, never red error text); mapped from the mazer_submit_help_request_v2 result by resolveHelpResultNotice; shown only while the Help flag is on (rate_limited; the Contact us email line is always shown with it) |
| `src/ui/help/helpState.ts` | `Progress saves to this device. Sign in from Profile to keep it across devices.` | static | Help sheet short answer (view A; options page copy, owner may replace); shown only while the Help flag is on (?lab=help, build default off) |
| `src/ui/help/helpState.ts` | `Take every key in order. The next one pulses; the star opens when all are taken.` | static | Help sheet short answer (view A; options page copy, owner may replace); shown only while the Help flag is on (?lab=help, build default off) (only while shards can appear, the hazard layer) |
| `src/ui/help/helpState.ts` | `Open the menu and set Sound to On. Your phone silent switch can also mute the game.` | static | Help sheet short answer (view A; options page copy, owner may replace); shown only while the Help flag is on (?lab=help, build default off) |

### 4g. Mail sheet copy (MAZER-MSG-003, 2026-12-08)

The Mail sheet (`src/ui/mail/`, opened by the Menu's Mail row and the envelope on the Menu button) keeps every visible line of its own in `MAIL_COPY` in `src/ui/mail/mailCopy.ts`. Notices use the kit status banner with tone info or success only (no red, never the word Delete: Clear hides an update on this device only). The update text itself (headline and 1-3 lines) is not here: it is catalog data under `content/updates/entries/`, validated by `src/ui/mail/mailUpdateValidator.ts` and the release-message tooling (`docs/ops/MAZER-RELEASE-MESSAGES.md`).

| file | String | Via module | Notes |
| --- | --- | --- | --- |
| `src/ui/mail/mailCopy.ts` | `Mail` | static | Mail sheet copy key `kicker` (MAZER-MSG-003) |
| `src/ui/mail/mailCopy.ts` | `Mail` | static | Mail sheet copy key `rowLabel` (MAZER-MSG-003) |
| `src/ui/mail/mailCopy.ts` | `Close` | static | Mail sheet copy key `close` (MAZER-MSG-003) |
| `src/ui/mail/mailCopy.ts` | `Back` | static | Mail sheet copy key `back` (MAZER-MSG-003) |
| `src/ui/mail/mailCopy.ts` | `Your mail` | static | Mail sheet copy key `inboxTitle` (MAZER-MSG-003) |
| `src/ui/mail/mailCopy.ts` | `Updates` | static | Mail sheet copy key `listUpdates` (MAZER-MSG-003) |
| `src/ui/mail/mailCopy.ts` | `Help` | static | Mail sheet copy key `listHelp` (MAZER-MSG-003) |
| `src/ui/mail/mailCopy.ts` | `Mail lists` | static | Mail sheet copy key `listsLabel` (MAZER-MSG-003) |
| `src/ui/mail/mailCopy.ts` | `Nothing here yet. News about each new version will show up here.` | static | Mail sheet copy key `emptyUpdates` (MAZER-MSG-003) |
| `src/ui/mail/mailCopy.ts` | `Nothing here yet. Replies to your Help messages will show up here.` | static | Mail sheet copy key `emptyHelp` (MAZER-MSG-003) |
| `src/ui/mail/mailCopy.ts` | `New in this build` | static | Mail sheet copy key `updateKicker` (MAZER-MSG-003) |
| `src/ui/mail/mailCopy.ts` | `What's new` | static | Mail sheet copy key `updateTitle` (MAZER-MSG-003) |
| `src/ui/mail/mailCopy.ts` | `Update` | static | Mail sheet copy key `updateChip` (MAZER-MSG-003) |
| `src/ui/mail/mailCopy.ts` | `Help` | static | Mail sheet copy key `helpChip` (MAZER-MSG-003) |
| `src/ui/mail/mailCopy.ts` | `New` | static | Mail sheet copy key `newTag` (MAZER-MSG-003) |
| `src/ui/mail/mailCopy.ts` | `Clear` | static | Mail sheet copy key `clear` (MAZER-MSG-003) |
| `src/ui/mail/mailCopy.ts` | `Clear all` | static | Mail sheet copy key `clearAll` (MAZER-MSG-003) |
| `src/ui/mail/mailCopy.ts` | `Keep them` | static | Mail sheet copy key `keep` (MAZER-MSG-003) |
| `src/ui/mail/mailCopy.ts` | `Clear every update from this device? They will not come back here.` | static | Mail sheet copy key `confirmUpdates` (MAZER-MSG-003) |
| `src/ui/mail/mailCopy.ts` | `Clear every Help message from your mail? Anything still open stays open with us.` | static | Mail sheet copy key `confirmHelp` (MAZER-MSG-003) |
| `src/ui/mail/mailCopy.ts` | `Cleared from this device.` | static | Mail sheet copy key `clearedOne` (MAZER-MSG-003) |
| `src/ui/mail/mailCopy.ts` | `Cleared from this device.` | static | Mail sheet copy key `clearedAll` (MAZER-MSG-003) |
| `src/ui/mail/mailCopy.ts` | `Mail could not load just now. Close it and open it again in a moment.` | static | Mail sheet copy key `loadFailed` (MAZER-MSG-003) |

## 9. Not verified (UNKNOWN)

- Whether the legacy password submit path (`handleLegacyAuthSubmit`) is reachable in the shipped
  shared-account entry UI. Source shows entry points but no field that activates them.
- Live visual behavior of any of these surfaces: this packet did not run the app or the visual harness.
- Whether `Account connected.` (snapshot info on OAuth return) is ever displayed; no render site was found.

### 4d. Guide and Reset progress copy (settings spec lane, 2026-11-06)

Pure modules, not rendered until the Settings wiring lane lands (`docs/ui/MAZER-SETTINGS-SHEET-SPEC-2026-11-06.md`).

| file | String | Kind | Recommended routing |
| --- | --- | --- | --- |
| `src/legacy-runtime/legacyAccountStatusState.ts` | `Loading…` | duplicate-unrendered | gate-cover copy table (the loader label is drawn by MenuScene from `resolveLegacyAuthLoadingCopy`); MAZER-ACCT-043 |
| `src/legacy-runtime/legacyAccountStatusState.ts` | `Opening…` | raw-status | Try again button label while the hand-off is in flight; bounded to `LEGACY_ACCOUNT_STATUS_OPENING_TIMEOUT_MS` (10 s); MAZER-ACCT-043 |
| `src/legacy-runtime/legacyAccountStatusState.ts` | `You are signed out.` | raw-status | failure-fallback status line after an explicit sign-out or a return without a session; MAZER-ACCT-043 |
| `src/legacy-runtime/legacyAccountStatusState.ts` | `Signing you in…` | duplicate-unrendered | gate-cover copy table (the loader label is drawn by MenuScene from `resolveLegacyAuthLoadingCopy`); MAZER-ACCT-043 |
| `src/legacy-runtime/legacyAccountStatusState.ts` | `Still opening. Try again.` | raw-status | failure-fallback status line once the Opening timeout elapsed; MAZER-ACCT-043 |
| `src/legacy-runtime/legacyGuideContent.ts` | `News from us lands in Mail, near the top of the Menu. An envelope marks it.` | static | Guide row copy (the Mail row, MAZER-MSG-003, Guide data module) |
| `src/legacy-runtime/legacyGuideContent.ts` | `The same menu pauses the run. Reset level restarts the maze, Main menu leaves it.` | static | Guide row copy (the In a maze row, Guide data module) |
| `src/legacy-runtime/legacyGuideContent.ts` | `Reach the spinning twin stars to clear the maze.` | static | Guide row copy; update with the game (`docs/ops/MAZER-GUIDE-UPDATE-RULE-2026-11-06.md`) |
| `src/legacy-runtime/legacyGuideContent.ts` | `The spinning pinwheel on the first tile is where you set off.` | static | Guide Start row copy (added with the Chip board wiring; pinwheel wording MAZER-VIS-065); update with the game (`docs/ops/MAZER-GUIDE-UPDATE-RULE-2026-11-06.md`) |
| `src/legacy-runtime/legacyGuideContent.ts` | `You are the colour-shifting spark. It points the way you move.` | static | Guide row copy; update with the game (`docs/ops/MAZER-GUIDE-UPDATE-RULE-2026-11-06.md`) |
| `src/legacy-runtime/legacyGuideContent.ts` | `Touch and drag anywhere to move. With a mouse, click and drag. Let go to stop.` | static | Guide row copy; update with the game (`docs/ops/MAZER-GUIDE-UPDATE-RULE-2026-11-06.md`) |
| `src/legacy-runtime/legacyGuideContent.ts` | `Star dust marks your last steps, back-steps too. {} in Settings calms it.` | static | Guide row copy; update with the game (`docs/ops/MAZER-GUIDE-UPDATE-RULE-2026-11-06.md`) |
| `src/legacy-runtime/legacyGuideContent.ts` | `Open edges wrap: walk off one to come back on the far side.` | static | Guide (How to play) Wrap row copy, also the first-time wrap card body (read from the row, spec R2; once per account in the in-flow notice behind ?lab=firsttime, default off); updated with the game per docs/ops/MAZER-GUIDE-UPDATE-RULE-2026-11-06.md |
| `src/legacy-runtime/legacyGuideContent.ts` | `The pale tile with two arrows. Walk onto it to open a hidden wrap. A key may wait past it.` | static | Guide Switch row copy (MAZER-L10 bleed gate; a key may sit behind its wrap from manifest v4, 2026-12-09; heading "Switch" per first-time cards D1), also the first-time Switch card body (behind ?lab=firsttime); update with the game (`docs/ops/MAZER-GUIDE-UPDATE-RULE-2026-11-06.md`) |
| `src/legacy-runtime/legacyGuideContent.ts` | `The glowing dot on the Leaderboard shows how many players are online right now.` | static | Guide row copy for the online count, now on the Leaderboard sheet header (Zac 2026-12-08; the Menu row of 2026-12-03 is gone); update with the game (`docs/ops/MAZER-GUIDE-UPDATE-RULE-2026-11-06.md`) |
| `src/legacy-runtime/legacyGuideContent.ts` | `A padlock sits on the twin stars until you take every key. Then they open.` | static | Guide (How to play) Locked star row copy (the locked gate); hidden until the locked-gate first-time card is met (behind ?lab=firsttime); agrees with the Key row and that card; updated with the game per docs/ops/MAZER-GUIDE-UPDATE-RULE-2026-11-06.md |
| `src/legacy-runtime/legacyGuideContent.ts` | `Top right: Guide and Sound icons, Profile, Leaderboard, Settings (Dark mode), Help.` | static | Guide Menu row copy while the Help flag is on (`?lab=help`, build default off; LEGACY_GUIDE_HELP_MENU_ROW replaces the Menu row); update with the game (`docs/ops/MAZER-GUIDE-UPDATE-RULE-2026-11-06.md`) |
| `src/legacy-runtime/legacyGuideContent.ts` | `Help in the Menu: tap a topic to write to us, or open Quick fixes for short answers.` | static | Guide Help row copy while the Help flag is on (`?lab=help`, build default off; LEGACY_GUIDE_HELP_ROW, after the In a maze row); update with the game (`docs/ops/MAZER-GUIDE-UPDATE-RULE-2026-11-06.md`) |
| `src/legacy-runtime/legacyGuideContent.ts` | `Top right: Guide and Sound icons, Profile, Leaderboard, Settings (Dark mode) last.` | static | Guide row copy for the main-menu dropdown button (L6, 2026-11-19; Feedback row named for signed-in players, MAZER-FB-001, 2026-11-24; row removed 2026-11-25, the rating offers itself on main-menu entry from level 50); update with the game (`docs/ops/MAZER-GUIDE-UPDATE-RULE-2026-11-06.md`) |
| `src/legacy-runtime/legacyGuideContent.ts` | `New version? Update ready tops the Menu and a ! marks it. Tap to restart. Never mid-run.` | static | Guide Update row copy (MAZER-PWA-009, 2026-12-04): the main menu's "Update ready" row (id `update`) and the Menu button's "!" badge, shown only when a new version waits, never in a run; update with the game (`docs/ops/MAZER-GUIDE-UPDATE-RULE-2026-11-06.md`) |
| `src/legacy-runtime/legacyGuideContent.ts` | `Play opens the maze picker. Endless is ready to enter; the rest are coming soon.` | static | Guide row copy; update with the game (`docs/ops/MAZER-GUIDE-UPDATE-RULE-2026-11-06.md`) |
| `src/legacy-runtime/legacyControlHint.ts` | `Touch and drag anywhere to move.` | static | level-1 control hint (MAZER-FLOW-001); one-time, per device, non-blocking DOM line; copy follows the input actually used (touch, mouse, keys) and starts neutral on a computer; same wording as the Guide controls rows |
| `src/legacy-runtime/legacyControlHint.ts` | `Click and drag, or use arrows / WASD.` | static | level-1 control hint (MAZER-FLOW-001); one-time, per device, non-blocking DOM line; copy follows the input actually used (touch, mouse, keys) and starts neutral on a computer; same wording as the Guide controls rows |
| `src/legacy-runtime/legacyControlHint.ts` | `Arrow keys or WASD to move.` | static | level-1 control hint (MAZER-FLOW-001); one-time, per device, non-blocking DOM line; copy follows the input actually used (touch, mouse, keys) and starts neutral on a computer; same wording as the Guide controls rows |
| `src/legacy-runtime/legacyControlHint.ts` | `Drag anywhere, or use arrows / WASD.` | static | level-1 control hint (MAZER-FLOW-001); one-time, per device, non-blocking DOM line; copy follows the input actually used (touch, mouse, keys) and starts neutral on a computer; same wording as the Guide controls rows |
| `src/legacy-runtime/legacyControlHint.ts` | `Reach the twin stars to clear the maze.` | static | First-time level-1 hint card goal line (first-time cards spec slice 9, section 8 item 1); behind ?lab=firsttime (default off) only, where the hint is a two-line card with Got it; flag off the hint keeps the star line above; delete that line when the flag ships |
| `src/legacy-runtime/legacyControlHint.ts` | `Reach the star to clear the maze.` | static | level-1 control hint (MAZER-FLOW-001); one-time, per device, non-blocking DOM line; copy follows the input actually used (touch, mouse, keys) and starts neutral on a computer; same wording as the Guide controls rows |
| `src/legacy-runtime/legacyFloatingAnchorPreference.ts` | `When you drag far, your touch point follows your finger, so turning back is short. This device only.` | static | Settings sheet description under the Floating anchor row (MAZER-L9); device-local, default on (CTRL-003 option B); every setting row must carry one |
| `src/legacy-runtime/legacyGuideContent.ts` | `Sound is on by default: soft ticks on steps, bumps and wins. Turn it off from the Menu.` | static | Guide row copy for the Sound effects setting (MAZER-AUDIO-003, default on since MAZER-AUDIO-004); instructions, guide-synced |
| `src/legacy-runtime/legacyDarkModePreference.ts` | `Dark look with neon purple accents. Your skins keep their colours. Reloads the game.` | static | Settings sheet description under the Dark mode row (MAZER-UI-102); device-local, default off; every setting row must carry one |
| `src/legacy-runtime/legacyGuideContent.ts` | `Gates open and shut on a beat. Wait for the gap, then go through.` | static | Guide hazard row copy (slice H6), also the HAZ-008 intro card text; with ?lab=firsttime too it is the first-time Pulse Gate card body instead (read from the row, spec slice 8; once per account, HAZ-008 card suppressed); shown only while the hazard layer is on; guide-synced |
| `src/legacy-runtime/legacyGuideContent.ts` | `Sentries pace a short route. A touch sends you back to your last junction.` | static | Guide hazard row copy (slice H6), also the HAZ-008 intro card text; shown only while the hazard layer is on; guide-synced |
| `src/legacy-runtime/legacyGuideContent.ts` | `A Hunter chases you, slower than you move. It gives up after three catches.` | static | Guide hazard row copy (slice H6), also the HAZ-008 intro card text; shown only while the hazard layer is on; guide-synced |
| `src/legacy-runtime/legacyShardHint.ts` | `Take the {} keys in order. The star stays locked until you do.` | static | First-time shard hint (H8 shards UI v1), shown in the reusable in-flow notice only while the hazard layer is on; once per player via the exposure record (introsShown); never shown with ?lab=firsttime too (absorbed by the first-time Shard card, spec R5) |
| `src/legacy-runtime/legacyShardHint.ts` | `Take the key first. The star stays locked until you do.` | static | First-time shard hint (H8 shards UI v1), shown in the reusable in-flow notice only while the hazard layer is on; once per player via the exposure record (introsShown); never shown with ?lab=firsttime too (absorbed by the first-time Shard card, spec R5) |
| `src/legacy-runtime/legacyShardHint.ts` | `Star unlocked. Head for the end.` | static | Shard unlock notice (H8 shards UI v1), shown in the reusable in-flow notice after the unlock burst only while the hazard layer is on; dismisses itself |
| `src/legacy-runtime/legacyFirstTimeCards.ts` | `Stepping back lays star dust too, so your trail always shows your last steps.` | static | First-time trail tip card body (first-time cards spec slices 1 and 9, MAZER-FIRST-TIME-CARDS-SPEC-2026-11-26 sections 4 and 8); live for every player (first-time cards are on by default since 2026-11-28; ?lab=off turns them off for one load); fires on the first step back, once per account, in the in-flow notice; shares the one-card-per-level cap |
| `src/legacy-runtime/legacyGuideContent.ts` | `Take the keys in order. The star stays locked until you do.` | static | Guide hazard row copy (slice H6), also the HAZ-008 intro card text; with ?lab=firsttime too it is the first-time Shard card body (read from the row, spec slice 7; once per account on the first shard pickup or locked-star step); shown only while the hazard layer is on; guide-synced |
| `src/legacy-runtime/legacySettingsSheetPlan.ts` | `Buzzes on steps, wall bumps and wins. Silent with Reduce motion, and on iPhone.` | static | Settings sheet description under the Haptics row (MAZER-UI-026); every setting row must carry one, see docs/ui/MAZER-SETTINGS-SHEET-SPEC-2026-11-06.md |
| `src/legacy-runtime/legacySettingsSheetPlan.ts` | `Sets your level back to 1. Asks you to confirm first.` | static | Settings sheet description under the Reset progress row (MAZER-UI-026); every setting row must carry one, see docs/ui/MAZER-SETTINGS-SHEET-SPEC-2026-11-06.md |
| `src/legacy-runtime/legacySettingsSheetPlan.ts` | `Signs this device out. Your progress stays on your account.` | static | Settings sheet description under the Sign out row (MAZER-UI-026); every setting row must carry one, see docs/ui/MAZER-SETTINGS-SHEET-SPEC-2026-11-06.md |
| `src/legacy-runtime/legacyProgressionResetFlow.ts` | `Your level and leaderboard standing go back to Level 1. Your account, username and settings stay as they are. This can’t be undone.` | static | Reset progress confirm/status copy; rendered by the shared Settings reset card; fold into the message module later |
| `src/legacy-runtime/legacyProgressionResetFlow.ts` | `Connect to the internet to reset your account progress.` | static | Reset progress confirm/status copy; rendered by the shared Settings reset card; fold into the message module later |
| `src/legacy-runtime/legacyProgressionResetFlow.ts` | `Your account is still loading. Try again in a moment.` | static | Reset progress confirm/status copy; rendered by the shared Settings reset card; fold into the message module later |
| `src/legacy-runtime/legacyProgressionResetFlow.ts` | `Your level on this device goes back to Level 1. Your settings stay as they are. This can’t be undone.` | static | Reset progress confirm/status copy; rendered by the shared Settings reset card; fold into the message module later |
| `src/legacy-runtime/legacyProgressionResetFlow.ts` | `Progress reset. You are back at Level 1.` | static | Reset progress confirm/status copy; rendered by the shared Settings reset card; fold into the message module later |
| `src/legacy-runtime/legacyProgressionResetFlow.ts` | `Progress changed on another device. Nothing was reset. Check your level and try again.` | static | Reset progress confirm/status copy; rendered by the shared Settings reset card; fold into the message module later |
| `src/legacy-runtime/legacyProgressionResetFlow.ts` | `Could not reset your progress. Nothing was changed.` | static | Reset progress confirm/status copy; rendered by the shared Settings reset card; fold into the message module later |
| `src/legacy-runtime/legacyProgressionResetFlow.ts` | `Resetting…` | static | Reset progress working-state button label; rendered by the shared Settings reset card |
| `src/legacy-runtime/legacyGameModes.ts` | `Highest level reached on the generated ladder.` | technical | registry metadata, never rendered (the Endless tab label is the registry label, painted by the leaderboard sheet); documented in docs/architecture/MAZER-GAME-MODES-PRODUCT-CONTRACT.md |
| `src/legacy-runtime/legacyGameModes.ts` | `Obstacles and enemies. Stay out of Endless; a separate mode with its own ladder and leaderboard tab. Nothing is built.` | technical | reserved future-mode slot note, never rendered; documented in docs/architecture/MAZER-GAME-MODES-PRODUCT-CONTRACT.md |
