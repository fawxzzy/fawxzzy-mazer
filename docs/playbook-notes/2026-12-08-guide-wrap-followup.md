# 2026-12-08 - Wrap icon follow-up (review of #796)

- WHAT changed:
  - `src/render/boardTileStyle.ts`: new pure `planBoardDockSlices`, the board's dock slice rule (count, length, gap, alphas).
  - `src/render/boardTileBake.ts`: `paintChipDocks` uses it (same draw order, same pixels; boardTileBake and boardTileStyle tests unchanged and green).
  - `src/render/mechanicIcons.ts`: the Wrap icon's dock uses `resolveBoardTileStyle` (rim clamp 1.25..2.4), the board's dock colours (chip rim/chip on every skin) and `planBoardDockSlices`; the glyph now fits inside the badge (the old Math.max floors grew it on the 14 px coach slot).
  - `src/legacy-runtime/legacyGuideContent.ts`: the Wrap row's `boardDraw` names `planBoardDockSlices`.
  - Tests: `tests/render/mechanic-icons.test.ts` pins the icon dock against a real `bakeBoardTiles` log (slice count, alphas, colours, rim inset, radii, lintel) for every skin and dpr 1/2/3, plus a fit-inside-the-badge pin; the Guide glossary test title is computed from the real row counts. Docs: double period in the first-time cards spec.
- WHY it changed: independent review of #796 (P2 self-comparing pin, P2 hand-copied painter, P3 growth on small badges, P3 doc/test nits).
- Not verified: nothing on a real device; the wrap coach pill has an empty label so it never shows in play (pill size checked in a harness only).
