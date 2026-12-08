# 2026-12-08 - Guide: Locked star row, Wrap icon is the board's dock

- WHAT changed:
  - `src/legacy-runtime/legacyGuideContent.ts`: new `locked-gate` row ("Locked star"), glyph `locked-star`, drawn by the board's `drawLockedPadlock` through `mechanicIcons.ts`; hidden until the `mechanic.locked-gate` first-time card is met (`legacyFirstTimeGuide.ts`, "New" pill). Wrap row glyph `edge-marker` becomes `wrap-dock` and its copy drops "Edge stars fill as beams hit."
  - `src/render/mechanicIcons.ts`: the `wrap` icon is now one corridor tile plus the board's dock (lintel and fading chip slices from `BOARD_TILE_GEOMETRY`), not `drawEdgeMarker` (the outer-edge stars). `MenuScene.drawLegacyGuideIcon` draws it through the registry (two small cases).
  - Tests/docs: guide drift, mechanic-icons call-for-call pin, first-time host/store/cards, sheet-plan, message inventory (test + doc), capture-script expected labels, first-time cards spec text. Update message `2026-12-08-f`.
- WHY: Zac 2026-12-08 asked for a Locked star Guide row and a Wrap icon that does not show the edge stars; he picked option B (tile with a dock on one side).
- Rule: a Guide row added or reworded changes four pins together: the drift test, the message-inventory test + doc, `capture-ui-surfaces.mjs` OPTIONS_GUIDE_EXPECTED_LABELS, and the sheet-plan measured-heights count.
- Failure Mode: a glyph sized with a helper that floors at a minimum (`Math.max(3, ...)`) is not linear: measure at a realistic reference size, not 1.
- Status: source only, headless 390x844 DPR3 capture, not device-checked.
