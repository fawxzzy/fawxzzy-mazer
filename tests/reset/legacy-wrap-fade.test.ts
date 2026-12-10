import { describe, expect, test } from 'vitest';
import {
  GEOMETRY_BUDGET_CEILING,
  GEOMETRY_BUDGET_WRAP_BASE_ATTEMPTS,
  GEOMETRY_BUDGET_WRAP_FADE_FROM_LEVEL,
  GEOMETRY_BUDGET_WRAP_FADE_TO_LEVEL,
  resolveGeometryBudgetProfileForRungs,
  resolveGeometryBudgetRungCount,
  resolveGeometryBudgetTarget,
  resolveGeometryBudgetWrapRungs
} from '../../src/legacy-runtime/legacyGeometryBudget';
import { listBleedPaths } from '../../src/legacy-runtime/legacyBleedPaths';
import { measureBleedGateDistanceField, resolveLegacyBleedGateRoute } from '../../src/legacy-runtime/legacyBleedGates';
import { resolveWrapLadderShape } from '../../src/legacy-runtime/legacyWrapLadder';
import { createLegacyRuntimeMazeForMode } from '../../src/legacy-runtime/legacyGenerationLifecycle';
import { measureFelt, measurePricedFeltSteps } from '../../src/legacy-runtime/legacyMazeFeltDifficulty';
import {
  FELT_WRAP_PRICE_PERCENT,
  tuneMazeFeltToTarget
} from '../../src/legacy-runtime/legacyMazeFeltTuning';
import { LEGACY_EMPTY_LOOP_PLAN, createPlanarNeighbors } from '../../src/legacy-runtime/legacyMazeLoops';
import { resolveLegacyPlayableShortestPath } from '../../src/legacy-runtime/legacyMaze';
import { advanceDemoWalker, createDemoWalkerState } from '../../src/domain/ai';
import { createLegacyDemoWalkerEpisode, createLegacyMenuDemoWalkerConfig } from '../../src/legacy-runtime/legacyDemoWalker';
import {
  generateLadderMaze,
  hashLadderMaze,
  LADDER_BOARDS,
  sampleLevel,
  seedForIndex
} from '../../scripts/analysis/lib/progressionLadderSampling';

const FROM = GEOMETRY_BUDGET_WRAP_FADE_FROM_LEVEL;
const TO = GEOMETRY_BUDGET_WRAP_FADE_TO_LEVEL;
const SEEDS = Array.from({ length: 400 }, (_, index) => seedForIndex(index));

type Generated = ReturnType<typeof generateLadderMaze>;

// Levels that own no wrap. Wrap ladder (2026-12-09): only the levels below 10 now; the fade end (140) and the levels
// past it carry the ladder's wraps (legacyWrapLadder.ts).
const PLAIN_LEVELS = [2, 3, 5, 7, 9];

// Independent measure of a maze's shortest route over the finished grid: with or without the
// wrap links, with the loop connector cells closed (they are the first `loopStats.cells`
// entries of the build trace's decoy tiles).
const routeLength = (maze: Generated, wrap: boolean, closeLoops: boolean): number => {
  const { width, height } = maze;
  const closed = new Set<number>();
  if (closeLoops && maze.loopStats !== undefined) {
    maze.generationBuildTrace!.decoyTiles!.slice(0, maze.loopStats.cells).forEach((tile) => closed.add((tile.y * width) + tile.x));
  }
  const open = (x: number, y: number): boolean => maze.grid[y]![x] === true && !closed.has((y * width) + x);
  const dist = new Map<number, number>();
  const start = (maze.start.y * width) + maze.start.x;
  const goal = (maze.goal.y * width) + maze.goal.x;
  dist.set(start, 0);
  const queue = [start];
  for (let head = 0; head < queue.length; head += 1) {
    const cell = queue[head]!;
    if (cell === goal) { return dist.get(cell)!; }
    const x = cell % width;
    const y = (cell - x) / width;
    for (const [dx, dy] of [[1, 0], [-1, 0], [0, 1], [0, -1]] as const) {
      let nx = x + dx;
      let ny = y + dy;
      if (wrap) { nx = (nx + width) % width; ny = (ny + height) % height; } else if (nx < 0 || ny < 0 || nx >= width || ny >= height) { continue; }
      const next = (ny * width) + nx;
      if (!open(nx, ny) || dist.has(next)) { continue; }
      dist.set(next, dist.get(cell)! + 1);
      queue.push(next);
    }
  }
  return -1;
};

// Wrap ladder (2026-12-09): production mazes no longer read the fade roll (they follow legacyWrapLadder.ts, see the
// next describe). The roll stays exported for the calibration scripts (scripts/analysis/progression-wrap-capacity.ts)
// and is pinned here so those keep their meaning.
describe('wrap fade: the number of wrap corridors a maze owns is a seeded, deterministic roll', () => {
  test('the band count holds up to the fade start and nothing is left from the fade end, whatever the seed', () => {
    expect(FROM).toBeLessThan(TO);
    for (const seed of SEEDS.slice(0, 40)) {
      for (const level of [2, 9, 10, 29, 30, 60, FROM]) {
        expect(resolveGeometryBudgetWrapRungs(level, seed)).toBe(resolveGeometryBudgetRungCount(level));
      }
      for (const level of [TO, TO + 1, 198, 300, 1_000_000]) {
        expect(resolveGeometryBudgetWrapRungs(level, seed)).toBe(0);
      }
    }
    // The band still owns both rungs right up to the fade end, so the roll has something to fade.
    expect(resolveGeometryBudgetRungCount(TO - 1)).toBe(2);
    expect(resolveGeometryBudgetRungCount(TO)).toBe(0);
  });

  test('it is a pure function of (level, seed), never above the band, and its mean falls linearly from the band count to zero', () => {
    const means: number[] = [];
    for (let level = FROM; level <= TO; level += 1) {
      const owned = resolveGeometryBudgetRungCount(Math.min(level, TO - 1));
      const rungs = SEEDS.map((seed) => resolveGeometryBudgetWrapRungs(level, seed));
      expect(rungs).toEqual(SEEDS.map((seed) => resolveGeometryBudgetWrapRungs(level, seed)));
      rungs.forEach((count) => { expect(count).toBeGreaterThanOrEqual(0); expect(count).toBeLessThanOrEqual(owned); });
      const expected = (owned * (TO - level)) / (TO - FROM);
      const mean = rungs.reduce((a, b) => a + b, 0) / rungs.length;
      // Within the sampling error of 400 seeds, and the roll never leaves its two integers.
      expect(Math.abs(mean - expected)).toBeLessThan(0.1);
      expect(Math.min(...rungs)).toBeGreaterThanOrEqual(Math.floor(expected) - 0);
      expect(Math.max(...rungs)).toBeLessThanOrEqual(Math.ceil(expected));
      means.push(mean);
    }
    // Falling: every 5-level step of the mean goes down (no cliff, no plateau, no rebound).
    for (let index = 5; index < means.length; index += 1) {
      expect(means[index]!).toBeLessThan(means[index - 5]! - 0.1);
    }
    // No level takes more than a few percent of the band away at once: the step per level.
    for (let index = 1; index < means.length; index += 1) {
      expect(Math.abs(means[index]! - means[index - 1]!)).toBeLessThan(0.15);
    }
  });

  test('the same level and seed give the same maze, and the level seed decides which mazes keep a wrap', () => {
    for (const board of LADDER_BOARDS) {
      for (const level of [FROM + 5, Math.floor((FROM + TO) / 2), TO - 3]) {
        const first = generateLadderMaze(level, board, seedForIndex(3));
        expect(hashLadderMaze(generateLadderMaze(level, board, seedForIndex(3)))).toBe(hashLadderMaze(first));
      }
    }
    // At the midpoint the expected count is exactly one rung (every maze owns one); a quarter of
    // the way in it is a fraction, so the roll splits the level between two counts.
    const quarter = Math.floor((3 * FROM + TO) / 4);
    expect(new Set(SEEDS.map((seed) => resolveGeometryBudgetWrapRungs(quarter, seed))).size).toBeGreaterThan(1);
    expect(new Set(SEEDS.map((seed) => resolveGeometryBudgetWrapRungs(TO - 5, seed))).size).toBe(2);
  });
});

describe('wrap ladder: generated mazes follow the ladder shape, are priced for their wraps and keep the ladder ordering', () => {
  // Wrap ladder (2026-12-09, Zac's pick 11B): production mazes no longer read the fade roll above; their wraps come
  // from legacyWrapLadder.ts (3 wraps from level 100, shaped by the board). This test used to assert the fade roll on
  // generated mazes; it now asserts the ladder shape on the same levels and boards.
  test('a maze asks for the axes of its ladder shape, never owns more wraps than the shape, and its required axes are satisfied', () => {
    let mazes = 0;
    let fellBack = 0;
    for (const board of LADDER_BOARDS) {
      for (const level of [FROM, FROM + 10, Math.floor((FROM + TO) / 2), TO - 10, TO - 1]) {
        for (let index = 0; index < 8; index += 1) {
          const seed = seedForIndex(index);
          const maze = generateLadderMaze(level, board, seed);
          const shape = resolveWrapLadderShape(level, seed, maze.width, maze.height);
          const owned = maze.wrapStats?.rungs ?? 0;
          mazes += 1;
          if (owned === 0) { fellBack += 1; continue; }
          const required = maze.generation!.profile.requiredOppositeBorderConnections;
          // MAZER-GEN-032 review: a base that cannot carry the whole shape steps down, on a level without Switches as
          // far as a lone wrap, so a maze may require fewer axes than its shape, never an axis outside it.
          expect(required.horizontal || required.vertical).toBe(true);
          if (required.horizontal) { expect(shape.horizontal).toBeGreaterThan(0); }
          if (required.vertical) { expect(shape.vertical).toBeGreaterThan(0); }
          expect(maze.wrapTopologyDiagnostics!.horizontal.requiredSatisfied).toBe(true);
          expect(maze.wrapTopologyDiagnostics!.vertical.requiredSatisfied).toBe(true);
          const paths = listBleedPaths(maze.grid);
          expect(paths.filter((path) => path.axis === 'horizontal').length).toBeLessThanOrEqual(Math.max(shape.horizontal, 0));
          expect(paths.filter((path) => path.axis === 'vertical').length).toBeLessThanOrEqual(Math.max(shape.vertical, 0));
        }
      }
    }
    expect(mazes).toBe(80);
    // A base that cannot land with its wraps falls back to plain (the last bases of the budget): measured 0 of 80
    // in the wrap ladder PR; the limit keeps the old 10 percent.
    expect(fellBack / mazes).toBeLessThan(0.1);
  }, 120_000);

  test('the saving a maze records is the independent measure: route without the wrap links minus route with them, loops closed', () => {
    let wrapped = 0;
    let withLoops = 0;
    for (const board of LADDER_BOARDS) {
      for (const level of [10, 11, 25, 45, 80, FROM, FROM + 15, FROM + 30, TO - 1]) {
        for (let index = 0; index < 5; index += 1) {
          const maze = generateLadderMaze(level, board, seedForIndex(index + 20));
          const planar = routeLength(maze, false, true);
          const torus = routeLength(maze, true, true);
          expect(planar).toBeGreaterThan(0);
          // MAZER-GEN-024: a gated wrap is closed until lit, so a gated maze records its saving net of the
          // detour to its gate (what the gate costs the player who knows the map).
          // Wrap ladder: with several Switches the detour is the best gate-aware route (every Switch unlit) minus the
          // all-open route, which for one Switch is exactly its ungated minus gated saving.
          const gates = maze.bleedGates ?? [];
          const gateDetour = gates.length === 0
            ? 0
            : gates.length === 1
              ? gates[0]!.ungatedSaving - gates[0]!.gatedSaving
              : resolveLegacyBleedGateRoute(maze)!.steps - measureBleedGateDistanceField(maze.grid, [maze.start])[(maze.goal.y * maze.width) + maze.goal.x]!;
          const ungated = Math.max(0, planar - torus);
          expect((maze.wrapStats?.saved ?? 0) + gateDetour).toBe(ungated);
          if ((maze.wrapStats?.saved ?? 0) > 0) { wrapped += 1; }
          // The two savings add up to the whole: everything optional closed (loop connectors closed,
          // wrap links severed) against the maze as built.
          const asBuilt = routeLength(maze, true, false);
          const whole = Math.max(0, planar - asBuilt);
          expect((maze.loopStats?.saved ?? 0) + (maze.wrapStats?.saved ?? 0) + gateDetour).toBe(whole);
          if (maze.loopStats !== undefined) { withLoops += 1; }
        }
      }
    }
    expect(wrapped).toBeGreaterThan(30);
    expect(withLoops).toBeGreaterThan(5);
  }, 120_000);

  test('every maze lands the priced window with wraps priced, and a wrap raises the raw explorer steps by its saving', () => {
    let raised = 0;
    for (const board of LADDER_BOARDS) {
      for (const level of [10, 30, 70, FROM, FROM + 20, TO - 5, TO, TO + 30]) {
        for (let index = 0; index < 6; index += 1) {
          const maze = generateLadderMaze(level, board, seedForIndex(index));
          const target = resolveGeometryBudgetTarget(level)!;
          const priced = measurePricedFeltSteps(maze);
          expect(priced).toBeGreaterThanOrEqual(target);
          expect(priced).toBeLessThanOrEqual(target + 1);
          const raw = measureFelt(maze).steps;
          expect(raw).toBe(priced + (maze.loopStats?.saved ?? 0) + (maze.wrapStats?.saved ?? 0));
          if ((maze.wrapStats?.saved ?? 0) > 0) { raised += 1; }
        }
      }
    }
    expect(raised).toBeGreaterThan(15);
  }, 120_000);

  test('plain levels are untouched: no wrap stats below level 10, and no wrap link shortens their route', () => {
    for (const board of LADDER_BOARDS) {
      for (const level of PLAIN_LEVELS) {
        for (let index = 0; index < 4; index += 1) {
          const maze = generateLadderMaze(level, board, seedForIndex(index));
          expect(maze.wrapStats).toBeUndefined();
          expect(maze.generation!.profile.requiredOppositeBorderConnections).toEqual({ horizontal: false, vertical: false });
          expect(routeLength(maze, true, false)).toBe(routeLength(maze, false, false));
        }
      }
    }
  }, 120_000);

  test('the priced value still beats the previous level for ANY two seeds across the whole fade (both boards)', () => {
    for (const board of LADDER_BOARDS) {
      let previousBest = -Infinity;
      for (let level = FROM - 2; level <= TO + 2; level += 1) {
        const samples = [0, 1, 2].map((index) => sampleLevel(level, board, seedForIndex(index)));
        samples.forEach((sample) => { expect(sample.onTarget).toBe(true); });
        expect(Math.min(...samples.map((sample) => sample.felt))).toBeGreaterThan(previousBest);
        previousBest = Math.max(...samples.map((sample) => sample.felt));
      }
    }
  }, 300_000);

  test('the menu AI (ranks E and S) clears wrap mazes from the fade without stalling', () => {
    let checked = 0;
    for (const board of LADDER_BOARDS) {
      for (const level of [FROM, Math.floor((FROM + TO) / 2), TO - 1, TO]) {
        for (let index = 0; index < 4; index += 1) {
          const seed = seedForIndex(index);
          const maze = generateLadderMaze(level, board, seed, 'menu');
          expect(resolveLegacyPlayableShortestPath(maze.grid, maze.start, maze.goal).found).toBe(true);
          for (const rank of ['E', 'S'] as const) {
            const episode = createLegacyDemoWalkerEpisode(maze);
            const config = createLegacyMenuDemoWalkerConfig(seed, { aiSkillRank: rank, aiSkillLevel: 1 });
            let state = createDemoWalkerState(episode, config);
            const cap = Math.max(2000, maze.width * maze.height * 20);
            let steps = 0;
            while (!state.reachedGoal && steps < cap) {
              state = advanceDemoWalker(episode, state, config).state;
              steps += 1;
            }
            expect(state.reachedGoal).toBe(true);
            checked += 1;
          }
        }
      }
    }
    expect(checked).toBe(64);
  }, 300_000);
});

describe('wrap pricing in the felt tuner', () => {
  // A base maze for a seed; a degenerate base (a few cells or a huge route) walks on to the
  // next seed so the tests exercise ordinary mazes (the felt-tuning tests do the same).
  const base = (rungs: number, seed: number, aspect: number) => {
    for (let attempt = 0; ; attempt += 1) {
      const maze = createLegacyRuntimeMazeForMode(
        'play', 35, seed + (attempt * 1009), resolveGeometryBudgetProfileForRungs(rungs), { loopPlan: LEGACY_EMPTY_LOOP_PLAN }, aspect
      );
      const route = measureFelt(maze).pathLength;
      if ((route >= 40 && route <= 130) || attempt > 40) { return maze; }
    }
  };

  test('the planar neighbour table is the torus table with the edge-crossing steps removed', () => {
    const table = createPlanarNeighbors(5, 4);
    expect(table.length).toBe(5 * 4 * 4);
    // Top-left cell: right and down exist, left and up cross the edge.
    expect([table[0], table[1], table[2], table[3]]).toEqual([1, -1, 5, -1]);
    // Bottom-right cell: left and up exist.
    const last = (5 * 4) - 1;
    expect([table[last * 4], table[(last * 4) + 1], table[(last * 4) + 2], table[(last * 4) + 3]]).toEqual([-1, last - 1, -1, last - 5]);
    expect(createPlanarNeighbors(5, 4)).toBe(table);
  });

  test('unpriced by default (the first-ladder tuner, byte-identical), priced when asked, and the wrap saving is reported either way', () => {
    expect(FELT_WRAP_PRICE_PERCENT).toBe(100);
    let wrapMazes = 0;
    // MAZER-L8b re-pin: the ladder bases now pick each wrap line by trial (bleedPlacement 'least-saving'). One of
    // the eight new bases (phone, seed 90001, a base whose wrap saves nothing) is one the tuner cannot land
    // exactly (felt 220 against 214..215), priced or not; generation walks on to the next base for those
    // (GEOMETRY_BUDGET_BASE_CANDIDATES), so the landing is asserted for the bases that land and misses are capped.
    let unpricedMisses = 0;
    for (const aspect of [23 / 51, 45 / 27]) {
      for (const seed of [11, 4242, 90001, 777]) {
        const maze = base(2, seed, aspect);
        const reach = measureFelt(maze).steps;
        const target = reach + 60;
        const unpriced = tuneMazeFeltToTarget(maze, target, seed + 1, { routeTarget: 120, maxBranch: 20 });
        expect(unpriced.target).toBe(target);
        if (unpriced.windowDistance === 0) {
          expect(unpriced.felt).toBeGreaterThanOrEqual(target);
          expect(unpriced.felt).toBeLessThanOrEqual(target + 1);
        } else {
          unpricedMisses += 1;
        }
        const priced = tuneMazeFeltToTarget(maze, target, seed + 1, { routeTarget: 120, maxBranch: 20, wrapPricePercent: 100 });
        expect(priced.wrapSaving).toBe(unpriced.wrapSaving);
        expect(priced.target).toBe(target + priced.wrapSaving);
        if (priced.windowDistance === 0) {
          expect(priced.felt).toBeGreaterThanOrEqual(target + priced.wrapSaving);
          expect(priced.felt).toBeLessThanOrEqual(target + priced.wrapSaving + 1);
        }
        if (priced.wrapSaving > 0) { wrapMazes += 1; }
        // Half price adds half the saving.
        const half = tuneMazeFeltToTarget(maze, target, seed + 1, { routeTarget: 120, maxBranch: 20, wrapPricePercent: 50 });
        expect(half.target).toBe(target + Math.floor(half.wrapSaving / 2));
      }
    }
    expect(wrapMazes).toBeGreaterThan(3);
    expect(unpricedMisses).toBeLessThanOrEqual(1);
    // A plain base has nothing to price: pricing wraps changes nothing.
    for (const seed of [11, 4242]) {
      const plain = base(0, seed, 23 / 51);
      const target = measureFelt(plain).steps + 60;
      const off = tuneMazeFeltToTarget(plain, target, seed + 1, { routeTarget: 120, maxBranch: 20 });
      const on = tuneMazeFeltToTarget(plain, target, seed + 1, { routeTarget: 120, maxBranch: 20, wrapPricePercent: 100 });
      expect(on.wrapSaving).toBe(0);
      expect(on.target).toBe(off.target);
      expect(JSON.stringify(on.grid)).toBe(JSON.stringify(off.grid));
    }
  }, 120_000);

  test('a base whose wrap alone would pass the ceiling is hopeless (the selection tries the next base), a plain one is not', () => {
    let checked = 0;
    for (const seed of [11, 4242, 90001, 777, 31337]) {
      const maze = base(2, seed, 45 / 27);
      const target = measureFelt(maze).steps + 40;
      const probe = tuneMazeFeltToTarget(maze, target, seed + 1, { routeTarget: 120, maxBranch: 20, wrapPricePercent: 100 });
      if (probe.wrapSaving === 0) { continue; }
      checked += 1;
      const capped = tuneMazeFeltToTarget(maze, target, seed + 1, {
        routeTarget: 120, maxBranch: 20, wrapPricePercent: 100, feltCeiling: target + probe.wrapSaving - 1
      });
      expect(capped.hopeless).toBe(true);
      const roomy = tuneMazeFeltToTarget(maze, target, seed + 1, {
        routeTarget: 120, maxBranch: 20, wrapPricePercent: 100, feltCeiling: target + probe.wrapSaving + 40
      });
      expect(roomy.hopeless).toBe(false);
    }
    expect(checked).toBeGreaterThan(1);
    expect(GEOMETRY_BUDGET_CEILING).toBeGreaterThan(0);
    expect(GEOMETRY_BUDGET_WRAP_BASE_ATTEMPTS).toBeGreaterThan(1);
  }, 120_000);
});
