# Mode selector: the scroll-snap target must not be transformed (2026-12-09)

- WHAT changed: each card of the "Choose a maze" rail now sits inside an untransformed `.mms-slot` that carries `scroll-snap-align`/`scroll-snap-stop`; the card keeps the perspective/rotateY look. Rail geometry (depth, nearest index, scroll targets) is read from the slot's exact fractional box instead of rounded `offsetLeft`/`offsetWidth`, and `--d`/`--ad` are written only when their value changed.
- WHY it changed: on a real phone the centred mode shook every frame at rest. The snap target was the card, whose transform follows the scroll position (via `--d`), so the snap target moved with the scroll position it was snapped to: WebKit flip-flopped 515 <-> 516 (about 1 css px, 3 device px, every frame), Chromium rested up to 8 px off centre.
- Rule: a scroll-snap target is plain layout. Anything that turns, scales or moves with the scroll position goes on a child, never on the element that carries `scroll-snap-align`.
- Evidence: tests/reset/mode-select-snap-stability.test.ts (rule pinned in the stylesheet and rail source, plus an app-wide scan of every stylesheet); before/after real-browser measurements in the PR body. Known remaining case: the dev-only options page `gameModeOptions` depth variant (not shipped).
- Status: source proof only; not checked on a real phone.
