# 2026-12-01 - Shard placement contract v2: the dead-end key

- WHAT changed:
  - New pure module `src/mazer-core/hazards/shardPlacementRules.ts` (`mazer-shard-placement-v2`). It decides WHICH cells hold a key, as a function of the maze graph only:
    1. a dead end (exactly one exit), off every shortest start -> star route;
    2. below saturation (L288) a detour in `[max(4, min(d/4, deepest branch/2)), 0.6 d]`;
    3. at least `max(8, 0.2 d)` steps and 4 tiles (Chebyshev) from the start and the star;
    4. keys at least `max(12, d / (2(k+1)))` steps apart, each farther from the start than the last (no doubling back);
    5. off a top-left HUD zone (play profile: a quarter of the board width, 3-8 tiles, by a sixteenth of the height, 2-6 tiles), dropped when it would remove every candidate;
    6. from L288 the strict band is unchanged; the rule only breaks ties inside it (the dead end farthest from the star);
    7. fallback tiers: Switch-flavour dead end, dead end, qualifying corridor cell, then the 2026-11-27 pick. The rule never makes placement fail;
    8. L20-L140 mazes with Switches prefer a dead end whose way out passes the Switch, where lighting it makes the way home at least 15% shorter (`resolveLegacyShardSwitchFlavourCells` in `src/legacy-runtime/legacyShardRun.ts`, the only input the core cannot see).
  - `src/mazer-core/hazards/shards.ts`: `placeShards` takes the bound rules and steers every pick through the tiers; `computeShardLayer` gains `placementRule` (`'v2'` default, `'v1'` = the old pick, cell for cell), `profile` and `preferredCells`. Same seed stream (`resolveShardSeed`); the layer contract is `mazer-shard-layer-v2` and the digest names the rule and profile.
  - Profiles: `play` (default; strict from saturation, allocator count, HUD zone) and `menu` (never strict, count capped at one key per 700 cells, 1-3, no HUD zone). `legacyShardRun` accepts `placementProfile`, `hudKeepOut` and `placementRule`, but still returns `off` outside play: wiring the menu is the menu lane's job.
  - Sweep: `scripts/analysis/lib/shardPlacementQuality.ts` measures each shipped key (dead end, on route, detour, distance to both ends, HUD chip overlap from the real play layout, pair spacing). `shard-placement-sweep.ts` prints the summary and takes `--rule=v1|v2`.
- WHY: the 2026-12-01 research measured the v1 keys on the shipped boards. Only 6% were in a dead end, 20% sat on the main route (a free pickup), and the single-key median detour was 16% of d, with 36% below 10%. Keys also hugged the start or star, sat under the HUD chip, and clustered in pairs. The owner approved the dead-end rule with these thresholds.
- Rule: keep "which cell" a pure function of the graph, with tiers and a never-fail fallback. Then the maze pathing can be redesigned and the rule swapped (`placementRule`) without touching generation, and a before/after sweep is one flag.
- Evidence:
  - Sweep `npx vite-node --script scripts/analysis/shard-placement-sweep.ts -- --from=10 --to=500 --seeds=3 --workers=2` on the shipped play boards (59x131 phone, 117x65 desktop): 2880 runs, 4992 keys. Before = origin/main code (`--rule=v1` reproduces it cell for cell); after = v2.
    - Keys in a dead end: 6.0% -> 79.0%. Before L288: 6.4% -> 99.1% (the rest is the rule-7 fallback).
    - Keys on the main route: 19.9% -> 3.5%. From L288, 29.3% -> 5.2%; the strict band leaves no other cell there.
    - Single-key median detour: 0.157 d -> 0.373 d. Below 10% of d: 570 of 1602 -> 0.
    - Runs with two keys within 5 tiles: 124 -> 21. Keys within 6 tiles of the star: 84 -> 27. Within 4 tiles of the start: 68 -> 6.
    - Keys under the measured (old, wider) HUD chip: 44 -> 31.
    - Several-key runs whose keys double back: 898 of 978 -> 345 of 978.
    - Strict band (L288+): 1222 of 1278 in band before and after (56 nearest-route runs in both).
    - Install ms: median 5 -> 5, p95 10 -> 96, worst 19 -> 135. The cost comes from rule 4: an in-band attempt that doubles back is held while the remaining attempts (12 at most) look for one that walks outward. That attempt search halves doubling back (225 -> 112 of 326 on a 1-seed L288-500 probe).
  - Tests:
    - `tests/core/hazards/shard-placement-rules.test.ts` (new) covers the formulas, the profiles, the tiers and fallbacks, and the rule-8 preference on real mazes. It also checks that the layer is deterministic and that the digest names the rule, that `'v1'` reproduces the cells read from origin/main, that fail-open is unchanged, and that the menu profile is never strict and caps the key count.
    - `tests/reset/legacy-shard-run.test.ts` covers L30/L100/L200 on both shipped boards (dead end, off route, detour band, end clearance, not under the HUD chip). It also covers the Switch flavour at L24 phone, the menu profile hook (still `off` in menu mode) and the HUD override.
- Status: source only until merged and deployed. Hazards are on by default since 2026-11-28, so after a deploy players see new key positions from L10. Generation, `HAZARD_INTRO_SCHEDULE`, key count and the strict rung are untouched.
- NOT checked:
  - Nothing was checked on a real phone and no screen was rendered for this change.
  - The play HUD zone is grid-proportional, not read from css px. The sweep's real chip rectangle reports 0 keys under it, but a redesigned chip needs `hudKeepOut` passed from its layout.
  - Rule 2's band is in steps; on a level with timed gates the route includes waits, so a key can read slightly deeper than its static detour.
