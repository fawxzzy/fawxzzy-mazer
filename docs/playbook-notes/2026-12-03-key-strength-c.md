# 2026-12-03 - Board key: stronger halo and a bigger key-shaped ping (strength C)

- WHAT changed:
  - `src/render/keyLook.ts`: `KEY_POWER_PRESETS` A to D, `parseKeyPower`, `resolveKeyPower`, `setKeyPowerOverride`, `?keyPower=` (A = the look shipped in #759, unchanged). `DEFAULT_KEY_POWER = 'C'`.
  - `src/render/shardSceneLayer.ts` (`drawKeyLooks`): glow, an optional bright rim at the key edge (white-mixed tone) and the sonar rings read their numbers from the active preset. Still drawn from the key's own silhouette (`drawShardGemOutline`), no circles.
  - C = B halo (8 steps, 24 to 4 css px, 0.2 alpha) + a 4.5 px rim (0.95 alpha, 55% toward the text colour) + one key-shaped ping 1x to 6x, 3 px stroke, alpha held (1 - t^2), with a 6 px dark casing so it reads over the walls, 2000 ms period. Next key only; none under reduced motion (unchanged).
  - Tests: `tests/render/key-look.test.ts` (parsing, each strength stronger than the one below, ping starts at 1x and fits its period, held alpha beats linear, rim after halo, casing under the ping, D draws three rings, none under reduced motion, only the NEXT key rings).
- WHY it changed:
  - Zac: "why doesnt the key object have a key shaped ping effect like i asked for before? and its glow is weak its still hard to see". Live captures of #759 showed the key-shaped ping existed but was a 2 px outline widening only to 3x over its own halo (outer halo strokes 0.11 alpha), so it read as a smudge at about 12 css px.
  - Zac compared A to D on a live options page and said "between b and c"; C was picked as the clearest ping without D's clutter.
- Draw cost: one extra outline stroke for the rim, one for the casing; the glow stays 8 strokes. Board layer only, no trail layer touched (trail cost rule unaffected).
- Not covered: a real phone, reduced motion on a device (the ping is off there by design), levels with several keys on a phone-size screen.
- Rollback: set `DEFAULT_KEY_POWER` back to `'A'`, or alias the previous build.
