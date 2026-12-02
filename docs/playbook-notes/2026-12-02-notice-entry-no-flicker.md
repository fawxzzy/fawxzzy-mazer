# 2026-12-02 - In-flow notice cards: remove the entry flicker

- WHAT changed:
  - `src/ui/notice/inFlowNotice.css`: the `.mazer-inflow-notice--open` entry no longer runs `animation: mazer-neon-flicker 320ms steps(1, end)`. The card enters by the existing 200 ms opacity and 8 px slide transition only.
  - `src/ui/dom/primitives.css`: the now-unused `@keyframes mazer-neon-flicker` is removed. `src/ui/skin/neonTextSkin.ts`: the unused `flickerMs` constant is removed. `src/ui/notice/inFlowNotice.ts`: header comment updated.
  - `tests/render/neon-text-skin.test.ts`: the motion test now pins the opposite (no keyframe animation on the open card, no flicker keyframes, no `flickerMs`). The rim spin and its reduced-motion stop are still pinned.
- WHY it changed:
  - Zac 2026-12-02: "when the goal is open message box appears why does it flicker so much in the first second of appearing". Measured with a per-frame sampler (chromium 390x844 at DPR 3, L10): the stepped keyframes (0, 0.9, 0.2, 1, 0.55, 1 at 0/20/35/55/70/100 %) ran over the opacity transition, so the card jumped between near-0 and 1 five times in about 0.35 s, then drifted for the rest of the 200 ms transition. It hit every in-flow card (Key card, goal-open notice, first-time cards), not only the goal-open one.
- Rule: a card that carries an instruction enters with one eased motion; no stepped opacity (a blink reads as a glitch and costs reading time). Any entry effect must be measured per frame (opacity direction reversals during the first second) before it ships.
- Failure Mode: the neon skin's "flicker" was specified as a look (pick B, 2026-11-27) and tested only as a CSS string, never as what the player sees in the first second.
- Evidence: see the PR description (before and after per-frame opacity timelines).
- Status: source only until merged and deployed; nothing checked on a real phone.
