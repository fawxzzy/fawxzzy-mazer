// Felt difficulty ladder D(level) for progression levels 2..LAST_BUDGET_LEVEL.
//
// Level 1 is the straight corridor (see legacyMaze.ts, `layout: 'corridor'`).
// Every later bounded level is defined by ONE monotone target function on ONE
// frozen board -- not by hand-tuned bands:
//
//   T(N) = schedule(min(N, SATURATION))                (resolveGeometryBudgetTarget)
//
// T is the FELT difficulty: the exact step count of a deterministic pull-to-goal
// explorer on the finished maze (legacyMazeFeltDifficulty.ts). The first ladder
// (PR #395's first pass) steered on the H1 structure proxy instead, which turned
// out to be moved mostly by 1-tile dead-end nubs; its independent measures (route
// length, decoy depth, deceptiveness, solver effort) went flat after level ~25.
// The explorer pays for exactly what a player pays for: route length, and deep
// dead-end branches that point at the goal. The H1 proxy stays below as a
// secondary guard.
//
// How each level lands on T(N): ONE base maze is built from the level's style
// profile and then FELT TUNED (legacyMazeFeltTuning.ts): the route is stretched
// with switchback bumps toward a rising route-length target, then deep deceptive
// dead-end branches are added (or trimmed) until the realized felt value is in
// [T(N), T(N) + 1]. Because schedule(N+1) - schedule(N) >= 2 > the window width,
// the realized felt value of level N+1 is strictly greater than that of level N
// for ANY two seeds, by construction, up to the hard ceiling (not statistically).
// A build costs one maze plus a few hundred cheap explorer runs (no candidate
// search).
//
// HARD CEILING. A frozen board has finite capacity for deceptive structure.
// CEILING is the largest target the tuner reaches on at least CAPACITY_SHARE of
// base mazes on the sampled boards (measured by the calibration script, see the
// GENERATED block); the selection simply tries the next base maze when one falls
// short, so a build still lands. GEOMETRY_BUDGET_SATURATION_LEVEL is the last level
// whose scheduled target fits under it (the FELT saturation level). Past it the felt number
// cannot rise, but the board still has room for structure that costs the explorer nothing: the
// FRINGE (below) keeps the ladder rising, strictly, for GEOMETRY_BUDGET_FRINGE_CAP more levels.
// From the SATURATION level (felt saturation + fringe cap) the ladder is a declared plateau:
// levels beyond keep the top maze class, stay valid and deterministic (the play seed still
// advances every level, so the mazes differ), and the hazard budget (Phase 2, unsigned
// contract, dormant) is what must take over. See `resolveContinuousDifficulty` and the hazard
// hand-off module.
//
// This module is pure: it imports only TYPES, so legacyMaze.ts (profile
// normalization) and legacyProgression.ts (the hook) can both depend on it
// without an import cycle. It deliberately does not know about the 8..400
// target-complexity track, ranks, palettes, bands or the server-owned level
// ordinal -- the progression module owns the single seam that turns a track
// into a budget level (`resolveGeometryBudgetLevel`).

import type { LegacyMazeGenerationProfile } from './legacyMaze';
import { LEGACY_EMPTY_LOOP_PLAN, type LegacyLoopPlan } from './legacyMazeLoops';

// Width of the accept window above the target: the realized felt value of a level
// is in [T, T + WINDOW]. The schedule's per-level step must stay >= WINDOW + 1.
export const GEOMETRY_BUDGET_WINDOW = 1;
export const GEOMETRY_BUDGET_MIN_STEP = GEOMETRY_BUDGET_WINDOW + 1;

// Cap on base mazes tried per level (the loop stops at the first one that tunes
// into the window, which is usually the first or second).
export const GEOMETRY_BUDGET_BASE_CANDIDATES = 24;

// Target schedule (felt units = explorer steps), piecewise linear through these
// control points, then +GEOMETRY_BUDGET_TAIL_STEP per level. The points dominate
// the felt difficulty the shipped (pre-ladder) levels deliver on the frozen board,
// measured with the same explorer (40 seeds, the larger of phone and desktop per
// level: 87 at levels 2-3, 122 at 4, 152 at 6, 210 at 9, 257 at 12, 278 at 15,
// then the band plateaus 369 for 16-35 and 432 for 36-57, then 345 from 58 on),
// so no level is easier than today on either board (one measured exception: level 9
// on phone, -10), and the ladder then keeps
// rising where the shipped one falls back and goes flat. The one steep stretch
// (levels 10..16, +27 per level at most) replaces the shipped ladder's +91 band jump at 16.
const SCHEDULE_CONTROL_POINTS: readonly (readonly [number, number])[] = [
  [2, 89], [4, 123], [6, 153], [10, 215], [16, 372], [36, 435]
];
export const GEOMETRY_BUDGET_TAIL_STEP = 2;

export const resolveGeometryBudgetSchedule = (level: number): number => {
  const points = SCHEDULE_CONTROL_POINTS;
  const last = points[points.length - 1]!;
  if (level >= last[0]) {
    return last[1] + (GEOMETRY_BUDGET_TAIL_STEP * (level - last[0]));
  }
  for (let index = 1; index < points.length; index += 1) {
    const [toLevel, toValue] = points[index]!;
    if (level <= toLevel) {
      const [fromLevel, fromValue] = points[index - 1]!;
      return fromValue + Math.floor(((toValue - fromValue) * (level - fromLevel)) / (toLevel - fromLevel));
    }
  }
  return last[1];
};

// Style bands: the MOST wrap-corridor rungs the base profile of a level owns.
// Rung 1 = one wrap corridor (the profile lists the vertical one; a maze that owns exactly one puts it on a seeded
// axis, resolveGeometryBudgetLoneWrapAxis), rung 2 = both axes. A wrap corridor is a
// free shortcut for a player who knows the map, so it costs felt headroom (measured: at
// the top of the ladder a base with both wraps reaches a given target on roughly 0.3
// fewer of the base mazes than a plain one) and, since the wrap saving is priced like a
// loop saving (legacyMazeFeltTuning.ts, FELT_WRAP_PRICE_PERCENT), the raw explorer target
// rises by the saving. Wraps are therefore confined to the mid ladder, where T is far
// below capacity, and the top of the ladder uses plain bases. They do not retire at a
// level: from GEOMETRY_BUDGET_WRAP_FADE_FROM_LEVEL the number of wrap rungs a maze owns
// falls by a seeded roll (resolveGeometryBudgetWrapRungs) to none at
// GEOMETRY_BUDGET_WRAP_FADE_TO_LEVEL, so no held-out gauge steps. Feeders and extra
// checkpoint branches are not used: they only consume floor that deceptive branches need.
//
// Wrap ladder (2026-12-09, Zac's pick 11B): production mazes no longer read these bands or the fade. Their wraps come
// from legacyWrapLadder.ts (1 wrap from level 10, 2 from 30, 3 from 100, 4 from 200, shaped by the board), and the felt
// ceiling grows by GEOMETRY_BUDGET_WRAP_CEILING_ALLOWANCE_PER_WRAP per wrap so the top of the ladder can carry them.
// The bands and the profile's required axes stay for the level profile (labels, diagnostics) and cap a forced
// wrapRungs selection option (calibration, tests); the fade roll stays for the calibration scripts. The fade history
// below is kept as the record.
//
// The band of the fade is measured, not guessed (docs/research/MAZER_PROGRESSION_GAUGES_2026-11-10.md,
// fade candidates 100->130/140/150/160 dumped at 40 seeds per level and board). It starts at
// 100: the owner's start, and the last level where every maze still carries its band's wraps.
// Removing a wrap hands its saving (about 85 steps of shortest route for both wraps) back to
// the held-out gauges, and that cost is paid per level over the fade: the shortest route
// gains 3.4, 2.7, 2.3 and 2.0 steps per level for an end at 130, 140, 150 and 160 (the plain
// trend is 0.2 to 0.5), and the random walk 26, 22, 20 and 17 (plain 4 to 6), against ONE
// level of +88 and +790 at the old level-120 cliff (94 to 182, 919 to 1709). Every candidate is a ramp (its largest
// 7-level-smoothed step is 2 to 5 times the band's median step and within noise), so the end
// is chosen on cost: past 140 each 10 more levels lower the slope by 0.3 to 0.7 steps while a
// wrap keeps getting dearer (priced, a wrap maze needs T(N) + its saving explorer steps: the
// share of bases that land with one wrap on the first try is 69 percent at level 140, 64 at
// 150 and 50 at 160, for two wraps 33, 25 and 19). 140 is also the owner's "about 140".
export const GEOMETRY_BUDGET_WRAP_FADE_FROM_LEVEL = 100;
export const GEOMETRY_BUDGET_WRAP_FADE_TO_LEVEL = 140;
export const GEOMETRY_BUDGET_STYLE_BANDS: readonly { readonly fromLevel: number; readonly rungs: number }[] = [
  { fromLevel: 2, rungs: 0 },
  { fromLevel: 10, rungs: 1 },
  { fromLevel: 30, rungs: 2 },
  { fromLevel: GEOMETRY_BUDGET_WRAP_FADE_TO_LEVEL, rungs: 0 }
];
export const GEOMETRY_BUDGET_TAPE: readonly string[] = ['wrap:v', 'wrap:h'];

const BASE_PROFILE: Readonly<LegacyMazeGenerationProfile> = {
  borderFeederTargetPerSide: 0,
  checkpointCountMultiplier: 0.42,
  checkpointCountOverride: 1,
  maxDeadEndCount: 0,
  minCheckpoints: 1,
  requiredOppositeBorderConnections: { horizontal: false, vertical: false },
  routeQualityReinforcementMultiplier: 0,
  shortcutCountMultiplier: 0,
  // 0.8, not the 0.95 the first ladder used: a base maze whose route is short and
  // cheap to build (about 2 ms instead of 4.4 ms, and 71% instead of 30% of bases
  // fit under the level-2 target), because the tuner stretches the route to each
  // level's route target itself. Measured capacity at the top of the ladder is the
  // same or better (p10 763 vs 691).
  straightnessBias: 0.8,
  // MAZER-L8b (owner pick 2026-11-19): each mandatory wrap line is picked by trial so the wrap saves a modest
  // share of the shortest route (aim 15%) instead of the carve-cost pick that routinely removed 50-80% of it.
  // Measured over levels 10-120 x 20 seeds x both boards (docs/research/MAZER_BLEED_PATH_AUDIT.md): mean route
  // left with every wrap open 71% -> 87%, builds 80 -> 29 ms mean, every maze still in its felt window.
  // Ladder only: the default profile keeps its many openings. The menu demo reads this profile too (MAZER-MENU-BLEED).
  bleedPlacement: 'least-saving'
};

// The profile for a number of wrap rungs. `level` becomes the gate key; omit it
// for an UNGATED profile (calibration and tests).
export const resolveGeometryBudgetProfileForRungs = (
  rungs: number,
  level?: number
): LegacyMazeGenerationProfile => {
  const owned = Math.min(GEOMETRY_BUDGET_TAPE.length, Math.max(0, Math.trunc(rungs)));
  const profile: LegacyMazeGenerationProfile = {
    ...BASE_PROFILE,
    requiredOppositeBorderConnections: {
      horizontal: owned >= 2,
      vertical: owned >= 1
    }
  };
  return level !== undefined
    ? { ...profile, geometryBudgetLevel: level, journeyLegs: resolveGeometryBudgetJourneyLegs(level) }
    : profile;
};

// MAZER-GEN-021: legs of the planned journey a level's base route walks (legacyMaze.ts, journeyLegs). One leg is a
// straight-ish run from the start end to the goal end; each extra leg adds a zigzag across the board, which is what
// lengthens the route and hosts decisions and decoys. Measured over 8 seeds x both boards, 1/2/3 beat 2/3/4: the
// fourth leg bought no route length and cost start-to-goal span. Early levels stay on one leg because their felt
// target (T(2) = 89) leaves no room for a long route.
export const resolveGeometryBudgetJourneyLegs = (level: number): number => (
  level < 4 ? 1 : (level < 10 ? 2 : 3)
);

// ---------------------------------------------------------------------------
// Proxy for "harder": H1 = turns + len/4 + 3*splits + 2*max(0, dead-2) + 6*wraps
//
// The weights are a modelling choice, not a measured player-difficulty law.
// The proxy is kept as a SECONDARY guard (the ladder tests require its window means
// to follow the felt target); it is no longer steered. It does not saturate or
// depend on board size the way the 400-capped complexity does.
// ---------------------------------------------------------------------------

export interface GeometryBudgetProxyMaze {
  readonly width: number;
  readonly height: number;
  readonly solutionPath: ReadonlyArray<{ readonly x: number; readonly y: number }>;
}

export interface GeometryBudgetProxyComplexity {
  readonly deadEndCount: number;
  readonly splitCount: number;
  readonly edgeWrapCount: number;
}

export interface GeometryBudgetProxyBreakdown {
  readonly turns: number;
  readonly length: number;
  readonly splits: number;
  readonly deadEnds: number;
  readonly wraps: number;
  readonly total: number;
}

const wrapAwareStep = (from: { x: number; y: number }, to: { x: number; y: number }): string => {
  let dx = to.x - from.x;
  let dy = to.y - from.y;
  if (dx > 1) { dx = -1; } else if (dx < -1) { dx = 1; }
  if (dy > 1) { dy = -1; } else if (dy < -1) { dy = 1; }
  return `${dx},${dy}`;
};

export const measureGeometryBudgetProxy = (
  maze: GeometryBudgetProxyMaze,
  complexity: GeometryBudgetProxyComplexity
): GeometryBudgetProxyBreakdown => {
  const path = maze.solutionPath;
  let turns = 0;
  for (let index = 2; index < path.length; index += 1) {
    if (wrapAwareStep(path[index - 2]!, path[index - 1]!) !== wrapAwareStep(path[index - 1]!, path[index]!)) {
      turns += 1;
    }
  }
  const length = Math.max(0, path.length - 1);
  const total = turns
    + (length / 4)
    + (3 * complexity.splitCount)
    + (2 * Math.max(0, complexity.deadEndCount - 2))
    + (6 * complexity.edgeWrapCount);
  return {
    turns,
    length,
    splits: complexity.splitCount,
    deadEnds: complexity.deadEndCount,
    wraps: complexity.edgeWrapCount,
    total
  };
};

// ---------------------------------------------------------------------------
// Candidate seeds. Candidate j for a play seed and budget level is a mixed
// hash, NOT seed + j: consecutive levels step the play seed by one, so seed + j
// would hand adjacent levels near-identical candidate sets.
// ---------------------------------------------------------------------------

export const mix32 = (a: number, b: number): number => {
  let h = (a ^ Math.imul((b + 0x9e3779b9) | 0, 0x85ebca6b)) >>> 0;
  h = Math.imul(h ^ (h >>> 16), 0x45d9f3b) >>> 0;
  h = Math.imul(h ^ (h >>> 16), 0x45d9f3b) >>> 0;
  return (h ^ (h >>> 16)) >>> 0;
};

export const resolveGeometryBudgetCandidateSeed = (
  playSeed: number,
  level: number,
  candidateIndex: number
): number => mix32(mix32(playSeed >>> 0, level), candidateIndex);

// ---------------------------------------------------------------------------
// Baked calibration.
//
// GENERATED by scripts/analysis/generate-geometry-budget-targets.ts -- do not
// edit by hand. It runs the felt tuner on the frozen board (phone, desktop) with
// an unreachable target from the base profile the TOP of the ladder uses, with the
// route target and branch cap of the ceiling levels, and records the felt value
// each seed reached. CEILING = the pooled CAPACITY_SHARE quantile, rounded down
// to a multiple of 10, i.e. a target that at least that share of base mazes can
// reach (the rest fall through to the next base maze in the selection).
// tests/reset/legacy-geometry-budget.test.ts checks the schedule's structure and
// samples levels against fresh generation; `--check` on the script recomputes
// the capacity pass.
// ---------------------------------------------------------------------------

// GENERATED:GEOMETRY_BUDGET_CALIBRATION:BEGIN
export const GEOMETRY_BUDGET_CEILING = 930;
export const GEOMETRY_BUDGET_FRINGE_CAP = 5;
// GENERATED:GEOMETRY_BUDGET_CALIBRATION:END

// The last level whose scheduled target does not exceed the ceiling: the HARD
// CEILING of felt difficulty on the frozen board. Levels at or beyond it share
// the top target (the schedule value there, at most CEILING and never clipped, so
// the last ramp step is a full step too).
export const GEOMETRY_BUDGET_FELT_SATURATION_LEVEL = ((): number => {
  let level = 2;
  while (resolveGeometryBudgetSchedule(level + 1) <= GEOMETRY_BUDGET_CEILING) { level += 1; }
  return level;
})();

// The felt target every level at or past the felt saturation steers to.
export const GEOMETRY_BUDGET_TOP_TARGET = resolveGeometryBudgetSchedule(GEOMETRY_BUDGET_FELT_SATURATION_LEVEL);

// THE FRINGE (levels past the felt saturation). The felt number is route + 2 * (wrong cells the
// explorer enters), and the frozen board holds at most about half of its interior as floor, so
// at the felt saturation the generator is out of room for anything the explorer pays for
// (docs/research/MAZER_PROGRESSION_GAUGES_2026-11-10.md, "Past level 198"). But the felt
// explorer does not enter a side stub of at most FELT_VISION_CELLS cells at a junction (a person
// sees a stub for what it is), so such a stub costs it nothing and the remaining wall pockets
// (about 100 cells on a finished top maze) can be filled with them WITHOUT moving the felt value
// at all. They are not free for anyone else: every stub is a junction and a dead end, and the
// held-out walkers (human-like explorer, random walk) pay for them (measured: decision points
// 12 -> 39-51, dead ends 30 -> 96-110, random walk 2000 -> 8000-10600 for 88-113 stub cells).
// So past the felt saturation the ladder is a PAIR, compared lexicographically: the felt value
// (held at the top target, window [T, T + 1]) and the number of fringe cells, which is exactly
// GEOMETRY_BUDGET_FRINGE_STEP more per level for GEOMETRY_BUDGET_FRINGE_CAP levels. Level N + 1
// is therefore still strictly harder than level N for any two seeds, by construction: the cell
// count is exact (a base that cannot hold the count is replaced by the next base, like a base
// that cannot reach the felt target). The cap is the calibration's (GENERATED block above):
// the fringe capacity at the felt saturation, as the CAPACITY_SHARE quantile over base mazes.
//
// ONE-TILE STUB RULE (MAZER-GEN-004, legacyMazeStubs.ts): no dead-end branch of a generated maze is
// shorter than 2 cells, so the fringe carves stubs of 2 and 3 cells only (it used 1 to 3). Most pockets the
// felt levers leave are one cell deep, so the capacity fell from 70 cells (95 percent of bases, both
// boards) to 20 (phone 42, desktop 20; median 56 against 99), and with it the end of the fringe:
// level 268 became level 218. The cap is regenerated by the calibration script, not edited by hand.
//
// STRAIGHTER MAZES (MAZER-GEN-007, legacyMazeWinding.ts): the route is no longer stretched to 38 percent
// of the felt target with switchback bumps (GEOMETRY_BUDGET_ROUTE_SHARE_PERCENT is 12) and deceptive
// branches keep their heading (the tuner's `straightBranches`). The felt budget is then paid by branch
// cells (two explorer steps each) instead of route cells (one each), so a maze of the same felt number
// is smaller and the calibration finds room again: the ceiling rose from 760 to 930 (so the felt
// saturation level from 198 to 283 and the felt ladder, strictly rising, 85 levels longer) and the fringe
// capacity of the fuller top maze is 5 cells, so the end of the fringe, LAST_BUDGET_LEVEL, is 288 (it was 218).
export const GEOMETRY_BUDGET_FRINGE_STEP = 1;

// The last level of the fringe: the FELT saturation level plus the levels the fringe carries.
export const GEOMETRY_BUDGET_FRINGE_END_LEVEL = GEOMETRY_BUDGET_FELT_SATURATION_LEVEL
  + Math.floor(GEOMETRY_BUDGET_FRINGE_CAP / GEOMETRY_BUDGET_FRINGE_STEP);

// THE DOUBLE LURE AND THE REVERSE FLOOR (every maze of every level from 2). The felt number is the
// explorer pulled from the START toward the goal. The board is fully visible, so a player can as
// well work back from the goal, and a maze whose deceptive forks point toward the goal only is far
// easier that way: measured on the ladder before the lure, the same explorer run goal to start paid
// 0.3-0.6 of the forward number (118 against 416 at level 30, 188 against 564 at level 100, 475
// against 759 at level 198; a tenth of the mazes of level 268 paid under 200). The tuner's lever 4 (`doubleLure`, legacyMazeFeltTuning.ts) makes every route fork of every
// maze also look closer to the START than the way back along the route, so the same explorer run
// from the goal end pays for the fork too, with no more floor and no change to the forward number.
//
// The lure is not a ramp. It was first shipped as one (a mastery tier, levels 269 to 388, a seeded
// share of lured mazes rising by 1/120 per level) because it was applied only past the fringe; once
// it applies from level 2 there is nothing left to phase in and the share would be 100 percent
// everywhere, so the tier is gone and the ladder's plateau is back at the end of the fringe.
//
// What replaces the share is a FLOOR, the guarantee the lure alone does not give (a looped or
// wrapped maze can still be cheap from the goal end after the priced savings are taken off): every
// maze must pay at least GEOMETRY_BUDGET_REVERSE_FLOOR_PERMILLE of its level's forward target when
// the explorer is run goal to start (priced the same way as the forward number), or the next base
// is tried, like a base that cannot hold the fringe. 975 permille is 740 at the top class (759-760,
// the value the tier shipped with) and 87 at level 2; measured it lands on every level (40 seeds,
// both boards, levels 2 to 268: floor met 40/40, at most 9 bases, mean 1.1-5.1).
export const GEOMETRY_BUDGET_REVERSE_FLOOR_PERMILLE = 975;
export const GEOMETRY_BUDGET_REVERSE_FLOOR_WRAP_PERMILLE = 400;
// Restarts of one base inside the tuner before the selection tries the next base.
export const GEOMETRY_BUDGET_TUNE_ATTEMPTS = 2;

// The last level whose geometry rises: the end of the fringe. From here the ladder is a declared
// plateau (the hazard budget takes over).
export const GEOMETRY_BUDGET_SATURATION_LEVEL = GEOMETRY_BUDGET_FRINGE_END_LEVEL;

// The last BOUNDED progression level whose geometry comes from this function:
// the saturation level. Every level >= 2 up to it has its own target (and fringe);
// completion ordinals above it map to this level for geometry (plateau) and keep counting in
// `resolveContinuousDifficulty`. Also the upper bound of the profile's
// `geometryBudgetLevel` field.
export const LAST_BUDGET_LEVEL = GEOMETRY_BUDGET_SATURATION_LEVEL;

const clampBudgetLevel = (level: number): number => Math.min(
  LAST_BUDGET_LEVEL,
  Math.max(2, Math.trunc(Number.isFinite(level) ? level : 2))
);

// The level whose felt-ladder rules (target, route target, branch caps, loop plan, wrap rolls)
// apply: the felt ladder stops at the felt saturation, the levels past it add only the fringe.
export const resolveGeometryBudgetFeltLevel = (level: number): number => Math.min(
  GEOMETRY_BUDGET_FELT_SATURATION_LEVEL,
  clampBudgetLevel(level)
);

// Fringe cells (zero-felt-cost side stubs) a maze of level N carries: nothing up to the felt
// saturation, then GEOMETRY_BUDGET_FRINGE_STEP more per level up to the cap.
export const resolveGeometryBudgetFringeCells = (level: number): number => {
  const past = clampBudgetLevel(level) - GEOMETRY_BUDGET_FELT_SATURATION_LEVEL;
  return past <= 0 ? 0 : Math.min(GEOMETRY_BUDGET_FRINGE_CAP, past * GEOMETRY_BUDGET_FRINGE_STEP);
};

// T(N): the felt target for budget level N (2..LAST_BUDGET_LEVEL); null outside.
export const resolveGeometryBudgetTarget = (level: number): number | null => {
  const normalized = Math.trunc(level);
  if (!Number.isFinite(normalized) || normalized < 2 || normalized > LAST_BUDGET_LEVEL) {
    return null;
  }
  return resolveGeometryBudgetSchedule(Math.min(normalized, GEOMETRY_BUDGET_FELT_SATURATION_LEVEL));
};

// The reverse floor of level N for a maze that owns `wrapRungs` wrap corridors: the fewest steps the
// felt explorer may pay run from the goal to the start, priced like the forward number (see the
// double lure above). Level 1 is the corridor, which is not tuned: it has no floor (0).
export const resolveGeometryBudgetReverseFloor = (level: number, wrapRungs = 0): number => {
  if (!(level >= 2)) { return 0; }
  const target = resolveGeometryBudgetTarget(resolveGeometryBudgetFeltLevel(level));
  if (target === null) { return 0; }
  const permille = wrapRungs > 0 ? GEOMETRY_BUDGET_REVERSE_FLOOR_WRAP_PERMILLE : GEOMETRY_BUDGET_REVERSE_FLOOR_PERMILLE;
  return Math.floor((target * permille) / 1000);
};

// Wrap rungs level N's base profile owns (see GEOMETRY_BUDGET_STYLE_BANDS).
export const resolveGeometryBudgetRungCount = (level: number): number => {
  const normalized = resolveGeometryBudgetFeltLevel(level);
  let rungs = 0;
  for (const band of GEOMETRY_BUDGET_STYLE_BANDS) {
    if (normalized >= band.fromLevel) { rungs = band.rungs; }
  }
  return rungs;
};

// Wrap rungs a maze of level N and play seed S actually owns (0..resolveGeometryBudgetRungCount).
// Up to the fade start it is the band's count; from the fade end it is none; in between the
// EXPECTED count falls linearly from the band's count to zero and a roll on (seed, level)
// decides which side of the fraction this maze lands on, so level 120 owns exactly one
// rung (on the axis resolveGeometryBudgetLoneWrapAxis rolls), level 110 one or two with
// equal chances, level 130 none or one. Integer arithmetic, a pure function of
// (level, seed): the same level and seed always give the same maze.
export const resolveGeometryBudgetWrapRungs = (level: number, seed: number): number => {
  const bounded = resolveGeometryBudgetFeltLevel(level);
  const owned = resolveGeometryBudgetRungCount(bounded);
  if (owned === 0 || bounded <= GEOMETRY_BUDGET_WRAP_FADE_FROM_LEVEL) { return owned; }
  if (bounded >= GEOMETRY_BUDGET_WRAP_FADE_TO_LEVEL) { return 0; }
  const span = GEOMETRY_BUDGET_WRAP_FADE_TO_LEVEL - GEOMETRY_BUDGET_WRAP_FADE_FROM_LEVEL;
  const expectedPermille = Math.floor((owned * 1000 * (GEOMETRY_BUDGET_WRAP_FADE_TO_LEVEL - bounded)) / span);
  const whole = Math.floor(expectedPermille / 1000);
  const roll = mix32(seed >>> 0, Math.imul(bounded, 37) + 11) % 1000;
  return Math.min(owned, whole + (roll < (expectedPermille % 1000) ? 1 : 0));
};

// The axis of a maze that owns exactly ONE wrap rung. The tape lists the vertical corridor first, so a lone rung
// used to be the vertical column on every maze: levels 10-29, the last survivor of the fade (level 120) and every
// gate level past it never had a horizontal wrap, and so never a horizontal gate (the gate guards the wrap it was
// placed on). A lone rung now lands on either axis by a seeded roll on (level, seed), even odds, independent of the
// rung roll above. Two rungs own both axes, so only the lone case needs a pick. Rung counts, the fade and the felt
// pricing are unchanged: the pricing reads the placed wrap's saving, whichever axis it sits on. Pure, like the roll.
export type GeometryBudgetWrapAxis = 'vertical' | 'horizontal';
export const resolveGeometryBudgetLoneWrapAxis = (level: number, seed: number): GeometryBudgetWrapAxis => {
  const bounded = resolveGeometryBudgetFeltLevel(level);
  return mix32(seed >>> 0, Math.imul(bounded, 41) + 23) % 1000 < 500 ? 'horizontal' : 'vertical';
};

// MAZER-GEN-031: a gate level keeps a wrap to guard. The fade above takes every wrap away by level 140, and a
// gate hides a wrap, so the gate puzzle would end there. From the fade start a gate level owns at least one wrap
// corridor, on the seeded axis of resolveGeometryBudgetLoneWrapAxis. The cadence (which levels are gate levels) is
// unchanged and every other level keeps its roll. `gateLevel` is isBleedGateLevel(level), passed in so this module
// stays free of the gate module.
// Wrap ladder (2026-12-09, Zac's pick 11B): this floor used to stop at the felt saturation level (283), because there
// the felt ceiling left a gate about one step of saving (measured: gated saving 1), so a gate there guarded nothing.
// The ceiling now grows with the wraps a maze carries (resolveGeometryBudgetWrapCeilingAllowance), so the floor runs
// to the end of the ladder. Production mazes no longer read this floor (the wrap ladder decides their wraps,
// legacyWrapLadder.ts); the gate search of a forced wrapRungs selection option still does (resolveGeometryBudgetGateSearch).
export const resolveGeometryBudgetGateWrapFloor = (level: number, gateLevel: boolean): number => {
  const felt = resolveGeometryBudgetFeltLevel(level);
  return gateLevel && felt >= GEOMETRY_BUDGET_WRAP_FADE_FROM_LEVEL ? 1 : 0;
};

// Wrap ladder: felt steps the felt ceiling (GEOMETRY_BUDGET_CEILING) grows by per wrap a maze carries. A wrap gives
// steps back to a player who knows the map, and the tuner prices that saving into the felt target (it adds the
// priced saving to the raw target), so a ceiling that ignored it would mark every wrapped maze near the top of the
// ladder as over the ceiling and fall back to a plain base: the reason wraps could not survive past level 283. With
// the allowance the explorer's number net of the wrap saving stays under the same ceiling. Sized on the real
// generator: see the wrap ladder PR's device table.
export const GEOMETRY_BUDGET_WRAP_CEILING_ALLOWANCE_PER_WRAP = 60;
export const resolveGeometryBudgetWrapCeilingAllowance = (wraps: number): number => (
  Math.max(0, Math.trunc(wraps)) * GEOMETRY_BUDGET_WRAP_CEILING_ALLOWANCE_PER_WRAP
);

// MAZER-GEN-033: whether the base search of a gate level keeps going until a base lands with a gate (wrapped bases for
// most of the budget, a gateless landing ranked below a gated one). From the fade start it is the levels with the wrap
// floor above (MAZER-GEN-031). Below the fade start a gate level already owns its band's wraps, so it searches whenever
// this maze has a wrap to guard (`wrapRungs` > 0); before, the search stopped at the first base that landed in its
// window, gate or not, and only about half of those levels carried a gate. Levels from the felt saturation level on
// are unchanged (no wrap floor, no search). Pure, like the floor: `gateLevel` is isBleedGateLevel(level).
export const resolveGeometryBudgetGateSearch = (level: number, gateLevel: boolean, wrapRungs: number): boolean => {
  if (!gateLevel) { return false; }
  if (resolveGeometryBudgetGateWrapFloor(level, gateLevel) > 0) { return true; }
  return resolveGeometryBudgetFeltLevel(level) < GEOMETRY_BUDGET_WRAP_FADE_FROM_LEVEL && wrapRungs > 0;
};

// Base mazes tried (at most) with the wrap corridors of the roll before a level falls back to
// plain bases: the wrap saving is priced into the target, so a base whose wraps leave the
// tuner too little capacity is retried, and the ladder's ordering guarantee outranks the wrap
// (the same rule as GEOMETRY_BUDGET_LOOP_BASE_ATTEMPTS for loops). 12, not 6: with the double lure
// and its reverse floor a wrapped base lands on about one try in four at levels 30 to 140 (it was
// about three in five), and 6 tries sent 5 percent of the mazes of level 30 and 25 percent of level
// 100 to plain bases; 12 keeps 94 to 100 percent of levels 10 to 100 wrapped (measured, 100 to 200
// seeds per board; 100 percent up to level 60, 94 to 97 at level 100) for a worst build of about 75 ms
// at 1x (16 tries: 96 to 98.5 percent at level 100, worst about 115 ms).
export const GEOMETRY_BUDGET_WRAP_BASE_ATTEMPTS = 12;

// Route-length target of level N: the share of the felt target the route is stretched to with
// switchback bumps. It was 38 percent (a route of up to 288 cells at the top of the ladder, every
// bump a hairpin: the long unbranched winding runs the owner called pointless snaking,
// MAZER-GEN-007). It is 12 now, so the stretch only tops up a short base route and the felt budget
// is paid by forks and deceptive branches instead (two explorer steps per carved cell against one
// per route cell, so the same number costs fewer floor cells and leaves more room: the calibration
// ceiling rises, see the GENERATED block). A level whose base route is already longer is left alone.
// Measured on the sampled ladder (clutter share = floor cells in long runs with a tight chain of
// corners): 38 percent 31-45, 25 percent 13-26, 12 percent 5-13, 0 percent 2-6. 0 is not used because
// the wrapped mazes of levels 100 to 110 stop landing: their base route is short (the wrap is a
// shortcut) and the stretch is what gives the tuner room, so the share of wrapped mazes that had to
// fall back to a plain base went from 2.5 percent (38) to 3 (12), 7 (8) and 13 (4 and 0).
export const GEOMETRY_BUDGET_ROUTE_SHARE_PERCENT = 12;
export const resolveGeometryBudgetRouteTarget = (level: number): number => {
  const target = resolveGeometryBudgetTarget(resolveGeometryBudgetFeltLevel(level)) ?? GEOMETRY_BUDGET_TOP_TARGET;
  return Math.floor((target * GEOMETRY_BUDGET_ROUTE_SHARE_PERCENT) / 100);
};

// DENSITY FILL (MAZER-GEN-007, tuner lever 6). The straighter ladder needs fewer floor cells for the same felt number
// (floor 415 -> 348 at level 50 on the phone board), which left blank patches and long empty halls. After the
// felt number has landed, straight side branches the explorer does not pay for are carved until the maze holds
// GEOMETRY_BUDGET_FILL_PERCENT of the floor the level's maze had before the change. The control points are the mean floor
// cells of the old ladder (origin/main 1b2d8ebf, 50 seeds, phone and desktop averaged: scripts/analysis/
// progression-winding-census.ts), then a straight line to the top class. The fill runs before the fringe, so the fringe takes what the fill leaves.
const FILL_FLOOR_POINTS: readonly (readonly [number, number])[] = [
  [10, 196], [20, 324], [50, 413], [100, 460], [150, 483], [198, 523], [283, 540]
];
export const GEOMETRY_BUDGET_FILL_PERCENT = 97;
// The first level that is filled: levels 2 to 9 are whole mazes of one short route (82 to 150 floor cells), the tutorial
// shape, and keep it.
export const GEOMETRY_BUDGET_FILL_FIRST_LEVEL = 10;

// Floor cells a maze of level N is filled up to (0 below GEOMETRY_BUDGET_FILL_FIRST_LEVEL; the fringe levels use the
// felt saturation level's own, since their maze is that maze plus the fringe).
export const resolveGeometryBudgetFillFloor = (level: number): number => {
  const bounded = Math.trunc(Number.isFinite(level) ? level : 0);
  if (bounded < GEOMETRY_BUDGET_FILL_FIRST_LEVEL) { return 0; }
  const felt = Math.min(bounded, GEOMETRY_BUDGET_FELT_SATURATION_LEVEL);
  const points = FILL_FLOOR_POINTS;
  let value = points[points.length - 1]![1];
  for (let index = 1; index < points.length; index += 1) {
    const [toLevel, toValue] = points[index]!;
    if (felt <= toLevel) {
      const [fromLevel, fromValue] = points[index - 1]!;
      value = fromValue + Math.floor(((toValue - fromValue) * (felt - fromLevel)) / (toLevel - fromLevel));
      break;
    }
  }
  return Math.floor((value * GEOMETRY_BUDGET_FILL_PERCENT) / 100);
};

// MAZER-PROG-020 S3: the fill floors above are absolute floor-cell counts measured on the frozen 25x51 board (1275
// cells). The board now grows with the level (25x57 at level 1, toward 27x59), so the same count would leave more
// of the board blank (audit: fill 24.5 percent at 25x57 and 22 at 27x59 against 29 on the old board at level 30).
// The floor therefore scales with the board's cell count, never down (a smaller board keeps the old floor). The
// fill only ever carves branches the explorer does not pay for (felt steps exactly unchanged), so this moves the
// look, not the felt ladder. The fill stays bounded by FILL_MAX_EVALS, so the cost is bounded too.
export const GEOMETRY_BUDGET_FILL_REFERENCE_CELLS = 25 * 51;
export const resolveGeometryBudgetBoardFillFloor = (fillFloor: number, boardCells: number): number => {
  if (!(fillFloor > 0) || !Number.isFinite(boardCells) || boardCells <= GEOMETRY_BUDGET_FILL_REFERENCE_CELLS) {
    return Math.max(0, Math.trunc(Number.isFinite(fillFloor) ? fillFloor : 0));
  }
  return Math.floor((fillFloor * boardCells) / GEOMETRY_BUDGET_FILL_REFERENCE_CELLS);
};

// MAZER-UI-098: BOARD FELT (size rules 2 and 3, profile.feltScalesWithBoard). The schedule, ceiling and floors above
// were measured on boards of scale 35 to 40 (about 1,225 to 1,600 cells). Rule 2 grew the play board to scale 88
// (about 7,700 cells) by level 250; rule 3 (since 2026-12-09) grows it to 112 (about 12,500 cells) by level 600 and
// passes the reference scale near level 176. The measurements below are rule 2's.
// A maze tuned to the old felt number covers only a corner of a big board: the density
// fill can only add branches the explorer does not pay for (one vision length past the walked maze), so floor
// share fell from 31-40 percent to 22 at level 200 and 15 at level 250 (390x844, seed 777). So past the reference
// scale the felt targets of a level (target, route target, ceiling, reverse floor) grow with the board's cell count,
// (scale / reference)^2 in permille, which holds floor share where the rule-1 boards have it. Below the reference it
// is exactly 1000: every early rule-2 or rule-3 level and every rule-1 board keep their targets. The factor is a pure,
// nondecreasing function of the board scale, which is nondecreasing in the level, and the schedule rises by at least
// GEOMETRY_BUDGET_MIN_STEP per level, so scaled targets of adjacent levels still differ by at least that step
// (floor(a) - floor(b) > a - b - 1 >= 1 for a - b >= 2): the ladder stays strictly rising.
export const GEOMETRY_BUDGET_FELT_REFERENCE_SCALE = 38;
export const resolveGeometryBudgetBoardFeltPermille = (scale: number): number => {
  if (!Number.isFinite(scale) || scale <= GEOMETRY_BUDGET_FELT_REFERENCE_SCALE) {
    return 1000;
  }
  const reference = GEOMETRY_BUDGET_FELT_REFERENCE_SCALE * GEOMETRY_BUDGET_FELT_REFERENCE_SCALE;
  return Math.floor((1000 * Math.round(scale * 10000) * Math.round(scale * 10000)) / (reference * 1e8));
};
export const scaleGeometryBudgetFelt = (value: number, permille: number): number => (
  permille <= 1000 ? value : Math.floor((value * permille) / 1000)
);

// Longest deceptive branch the tuner carves in one move at level N: depth rises
// with the level (8 cells at level 2 up to 40).
export const resolveGeometryBudgetMaxBranch = (level: number): number => (
  Math.min(40, 8 + Math.floor(resolveGeometryBudgetFeltLevel(level) / 6))
);

// Longest fork carved straight off the route at level N (a wrong turn the player
// meets on the way); deeper wrong ground grows from those forks up to the branch
// cap. Kept short so a level has many forks to choose between, not a few long ones.
export const resolveGeometryBudgetRouteBranch = (level: number): number => (
  Math.min(16, 6 + Math.floor(resolveGeometryBudgetFeltLevel(level) / 10))
);

// Forks the tuner puts on the route first at level N (route-hosted lure branches of
// 4..routeBranch cells, as many as the felt budget affords): more choices for the
// player on the way as the ladder climbs.
export const resolveGeometryBudgetForks = (level: number): number => (
  Math.min(30, 2 + Math.floor(resolveGeometryBudgetFeltLevel(level) / 5))
);

// ---------------------------------------------------------------------------
// Multiple routes (loops). Deterministic per (play seed, level) and scaled by the
// maze's cell count, so some levels stay a single route even late and a bigger
// board would carry proportionally more loops.
//
//  * Levels below GEOMETRY_BUDGET_LOOP_FIRST_LEVEL are always a single route
//    (level 1 is the corridor; 2..11 teach the plain maze and the wrap corridor).
//  * Above it a per-seed roll decides whether the maze is a single route: the
//    chance falls from 100 percent at the first level to
//    GEOMETRY_BUDGET_LOOP_PURE_FLOOR_PERCENT at level GEOMETRY_BUDGET_LOOP_FULL_LEVEL
//    and stays there, so even at the top about a third of the mazes have one way.
//  * A looped maze carries 1 loop at the first level, one more every 36 levels
//    (scaled by cells / reference cells, +-1 by seed, at most 8).
//  * Each loop's kind is rolled: decoys (false ways on: loops inside dead-end ground)
//    arrive at level 30 and grow to 40 percent, alternates (equal-length second
//    routes) grow from 10 to 45 percent, the rest are shortcuts, so shortcuts are the
//    mid-ladder feature (they cost priced headroom, see legacyMazeFeltTuning.ts) and the
//    top of the ladder is alternates and decoys.
//  * Connectors lengthen with the level (10 + level / 6 cells, at most 36) and the
//    whole set is capped at a share of the board so deceptive branches keep room.
// ---------------------------------------------------------------------------
export const GEOMETRY_BUDGET_LOOP_FIRST_LEVEL = 12;
export const GEOMETRY_BUDGET_LOOP_FULL_LEVEL = 120;
export const GEOMETRY_BUDGET_LOOP_PURE_FLOOR_PERCENT = 30;
export const GEOMETRY_BUDGET_LOOP_REFERENCE_CELLS = 1275;
export const GEOMETRY_BUDGET_LOOP_MAX_COUNT = 8;
// Tries on the looped plan before a level falls back to a single-route maze (the
// ladder's ordering guarantee outranks the loop: a base that cannot land with loops
// is retried without them).
export const GEOMETRY_BUDGET_LOOP_BASE_ATTEMPTS = 6;
// Base mazes tried (at most) to find a landing whose felt number is not a coin flip for
// the explorer before a biased landing is accepted (legacyMazeFeltTuning.ts, tie pricing).
export const GEOMETRY_BUDGET_TIE_RETRY_BASES = 5;

export const resolveGeometryBudgetLoopPurePercent = (level: number): number => {
  const bounded = resolveGeometryBudgetFeltLevel(level);
  if (bounded < GEOMETRY_BUDGET_LOOP_FIRST_LEVEL) { return 100; }
  const span = GEOMETRY_BUDGET_LOOP_FULL_LEVEL - (GEOMETRY_BUDGET_LOOP_FIRST_LEVEL - 1);
  const drop = Math.floor(((bounded - (GEOMETRY_BUDGET_LOOP_FIRST_LEVEL - 1)) * (100 - GEOMETRY_BUDGET_LOOP_PURE_FLOOR_PERCENT)) / span);
  return 100 - Math.min(100 - GEOMETRY_BUDGET_LOOP_PURE_FLOOR_PERCENT, drop);
};

export const resolveGeometryBudgetLoopPlan = (level: number, seed: number, cells: number): LegacyLoopPlan => {
  const bounded = resolveGeometryBudgetFeltLevel(level);
  if (bounded < GEOMETRY_BUDGET_LOOP_FIRST_LEVEL) { return LEGACY_EMPTY_LOOP_PLAN; }
  const salt = Math.imul(bounded, 31) >>> 0;
  if ((mix32(seed >>> 0, salt + 1) % 100) < resolveGeometryBudgetLoopPurePercent(bounded)) {
    return LEGACY_EMPTY_LOOP_PLAN;
  }
  const areaScale = Math.max(1, cells) / GEOMETRY_BUDGET_LOOP_REFERENCE_CELLS;
  const base = 1 + Math.floor((bounded - GEOMETRY_BUDGET_LOOP_FIRST_LEVEL) / 36);
  const jitter = (mix32(seed >>> 0, salt + 2) % 3) - 1;
  const count = Math.min(GEOMETRY_BUDGET_LOOP_MAX_COUNT, Math.max(1, Math.round(base * areaScale) + jitter));
  const decoyPercent = Math.min(40, Math.max(0, Math.floor((bounded - 30) / 2)));
  const alternatePercent = Math.min(45, 10 + Math.floor((bounded - GEOMETRY_BUDGET_LOOP_FIRST_LEVEL) / 2));
  let shortcuts = 0;
  let alternates = 0;
  let decoys = 0;
  for (let index = 0; index < count; index += 1) {
    const roll = mix32(seed >>> 0, salt + 3 + index) % 100;
    if (roll < decoyPercent) { decoys += 1; } else if (roll < decoyPercent + alternatePercent) { alternates += 1; } else { shortcuts += 1; }
  }
  return {
    shortcuts,
    alternates,
    decoys,
    maxConnector: Math.min(36, 10 + Math.floor(bounded / 6)),
    cellBudget: Math.round(Math.max(1, cells) * 0.06)
  };
};

// The generation profile for budget level N. Level 1 is NOT served by this
// module: it is the corridor layout, owned by the progression module. The
// returned profile never carries a `layout` key and always carries
// `geometryBudgetLevel` (the tuning key).
export const resolveGeometryBudgetProfile = (level: number): LegacyMazeGenerationProfile => (
  resolveGeometryBudgetProfileForRungs(resolveGeometryBudgetRungCount(level), clampBudgetLevel(level))
);

// 'ramp': the felt target still rises; 'fringe': the felt target is at its top and the fringe
// rises (past GEOMETRY_BUDGET_FELT_SATURATION_LEVEL); 'plateau': the fringe is full and geometry
// can no longer rise (GEOMETRY_BUDGET_SATURATION_LEVEL).
export type ContinuousDifficultyRegime = 'corridor' | 'ramp' | 'fringe' | 'plateau';

export interface ContinuousDifficulty {
  readonly level: number;
  readonly regime: ContinuousDifficultyRegime;
  // Geometry proxy target; null for the corridor level (not tuned on the proxy).
  readonly geometryTarget: number | null;
  readonly geometryRungs: number;
  // Zero-felt-cost side-stub cells the maze carries (GEOMETRY_BUDGET_FRINGE_CAP at most).
  readonly fringeCells: number;
  // The fewest steps the felt explorer run from the goal to the start may cost a maze of this level
  // (the reverse floor, GEOMETRY_BUDGET_REVERSE_FLOOR_PERMILLE of the target); 0 for the corridor.
  readonly reverseFloor: number;
  // True from GEOMETRY_BUDGET_SATURATION_LEVEL on: geometry difficulty can no
  // longer rise on the frozen board.
  readonly geometrySaturated: boolean;
  // Levels of difficulty owed to the hazard budget (Phase 2: unsigned product
  // contract, NOT wired, dormant): level - SATURATION_LEVEL once saturated, else
  // 0. Rises by exactly 1 per level, without bound, so difficulty past the ceiling
  // is never silently flat. See the hazard hand-off module.
  readonly hazardBudgetLevels: number;
}

// The single definition of D(level) for geometry plus the declared hand-off.
// `level` is the completion ordinal (>= 1, unbounded); only the geometry target
// is capped (at CEILING) -- the hazard share keeps growing. Pure and total.
export const resolveContinuousDifficulty = (level: number): ContinuousDifficulty => {
  const normalized = Math.max(1, Math.trunc(Number.isFinite(level) ? level : 1));
  if (normalized <= 1) {
    return { level: 1, regime: 'corridor', geometryTarget: null, geometryRungs: 0, fringeCells: 0, reverseFloor: 0, geometrySaturated: false, hazardBudgetLevels: 0 };
  }
  const bounded = Math.min(LAST_BUDGET_LEVEL, normalized);
  const saturated = normalized >= GEOMETRY_BUDGET_SATURATION_LEVEL;
  return {
    level: normalized,
    regime: saturated
      ? 'plateau'
      : (normalized > GEOMETRY_BUDGET_FELT_SATURATION_LEVEL ? 'fringe' : 'ramp'),
    geometryTarget: resolveGeometryBudgetTarget(bounded),
    geometryRungs: resolveGeometryBudgetRungCount(bounded),
    fringeCells: resolveGeometryBudgetFringeCells(bounded),
    reverseFloor: resolveGeometryBudgetReverseFloor(bounded),
    geometrySaturated: saturated,
    hazardBudgetLevels: saturated ? normalized - GEOMETRY_BUDGET_SATURATION_LEVEL : 0
  };
};
