# 2026-12-09 - Wrap ladder (pick 11B): wraps and Switches climb with the level

- WHAT changed:
  - New `src/legacy-runtime/legacyWrapLadder.ts`: wraps 1/2/3/4 from levels 10/30/100/200 and a Switch cap of 1/2/3/4 from levels 20/100/200/300, shaped per board (two wraps on one axis need that axis >= 41 cells; four wraps need both axes >= 41, otherwise 3 or 2).
  - Production mazes read the ladder instead of the 100->140 wrap fade (`legacyGenerationLifecycle.ts`); a second wrap on one axis is carved directly (`legacyMaze.ts`, `legacyBleedPaths.ts` per-axis caps).
  - Several Switches per maze, Switch k on wrap k (`legacyBleedGates.ts`: `placeLegacyBleedGateSet`, `resolveLegacyBleedGateRoute`).
  - The Switch cadence and the ladder key on the player's real level past `LAST_BUDGET_LEVEL` (the profile carries `wrapLadderLevel`).
  - L283 wall (MAZER-GEN-032): the felt ceiling grows 60 steps per wrap and the gate wrap floor no longer stops at the felt saturation level; a wrapped maze is held to the wrap reverse floor (371 at the top) instead of 905. This is an ASSUMPTION for Zac.
  - The base search takes a clean landing after 4 bases even if it is short of the full shape (`LADDER_SHAPE_SEARCH_BASES`), so build time stays close to the old maze. Its last 8 wrapped bases ask for one wrap fewer (`reduceWrapLadderShape`, never below 2), so a board that cannot land 3 wraps lands 2 instead of a plain maze. When no base lands in its felt window at all, the bases tried wrapped are tried again plain with the same seeds (rescue bases), so the search never covers fewer plain bases than before the ladder.
- WHY it changed: Zac's pick 11B (2026-12-09).
- Rule: a cadence keyed on a capped level (`LAST_BUDGET_LEVEL`) gives every level past the cap the same roll; key cadences on the real level.
- Pattern: ask the board for a shape it can carry (axis length >= 41 for a doubled axis), never a fixed count.
- Failure Mode: searching every base for the most Switches the cap allows cost up to 20 bases and ~2.5 s on a phone at level 400; a search budget plus "take the clean landing so far" fixed it.
- Failure Mode: asking for 3 wraps on every wrapped base made 14 of 40 level-100 phone mazes fall back to plain (the old fade landed 2 on all 40); stepping down early instead cost the 3-wrap landings, which often come late on gate levels. Step down only on the last wrapped bases.
- Failure Mode: giving most of the base budget to wrapped bases left only the plain tail for a board too small for its shape (45x27 at level 283-288: 3 of 8 seeds shipped up to 44 felt steps under target). Rescue: retry the wrapped bases plain when nothing landed.
- Decision: no lab flags, no options page, no DEV tunnel exception; key placement untouched. Not appended to the legacy `docs/PLAYBOOK_NOTES.md`.
