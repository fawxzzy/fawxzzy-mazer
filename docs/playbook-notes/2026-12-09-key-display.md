# 2026-12-09 - Key display: grey queued keys, two-row counter, pick-up fly, taken-key fade

- WHAT changed:
  - Board keys that are not next draw grey and still (`src/render/keyQueuedLook.ts`): no glow, sonar, ping or breath. Only the next key keeps its looks, so the keys come alive one at a time, in order.
  - The key counter keeps one row up to 4 keys and wraps to two rows above 4 (`src/render/keyCounterLook.ts`); every key now has its own slot (the old single gem plus label past the cap is gone). `resolveShardHudModel` always returns one pip per key.
  - A picked-up key flies along a curve, with a short ghost trail, to its own counter slot, then settles (`src/render/keyFlyToHud.ts` pure maths, `src/render/keyFlyPainter.ts` one screen-space Graphics). Reduced Motion never flies: the slot fills at once.
  - Taken keys in the counter draw at 25% alpha (alpha only, no extra draw ops).
  - The play notice under the counter now sits below the real counter bottom (`hudBottom`), so a two-row counter never covers it.
  - Mail entry `content/updates/entries/2026-12-09-e.json`.
- WHY it changed: Zac's final picks of 2026-12-09 (grey queued keys, counter rows, fly C, fade C) for levels that carry several keys.
- Rule: a counter must give every key its own slot at every count the engine can place; a count past a layout cap changes the layout, never hides keys behind a number.
- Pattern: pure layout and motion maths in their own modules with unit tests, one thin painter on top; `MenuScene.ts` untouched.
- Failure Mode: a fixed offset under a HUD item (`hud.top + hud.size + 4`) overlaps the moment that item grows taller; read the real bottom from the painter.
- Decision: the fly lands on the counter slot (top right, under Menu); the counter skips the landing slot while the flown key settles from full alpha to 25%, so the two never stack.
- Evidence: `tests/render/key-display.test.ts`; production build captured on chromium and webkit (390x844 DPR3, 320x568) at 1, 2, 3, 4, 6 and 7 keys; draw-op counts before and after in the PR.
- Status: source only, in review.
