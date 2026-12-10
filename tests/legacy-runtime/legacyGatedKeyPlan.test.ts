// Keys behind Switches (keys engine, manifest v4 `gatedKeys`): the lit-state solver (legacyLitStateSolver.ts), the
// gated-key plan (legacyGatedKeyPlan.ts) and the scene side (legacyGatedKeyRun.ts + the shard run's pinned keys).
// Hand-built boards for the edge cases, shipped play boards for the real thing, and shipped boards with every wrap
// gated for the multi-Switch chain (production boards carry at most one Switch today).
import { describe, expect, test } from 'vitest';
import { SHARD_SWEEP_VIEWPORTS, createShippedPlayJobInput, shardSweepSeed } from '../../scripts/analysis/lib/shardPlacementSweep';
import {
  measureBleedGateDistanceField,
  placeLegacyBleedGate,
  resolveLegacyBleedGateHiddenGrid
} from '../../src/legacy-runtime/legacyBleedGates';
import { bleedGateKey, resolveLegacyBleedGateBorderCells, type LegacyBleedGate } from '../../src/legacy-runtime/legacyBleedGateState';
import { HAZARD_MOVE_ORDER, createHazardGraph } from '../../src/mazer-core/hazards/graphContract';
import {
  checkLegacyGatedKeyPlan,
  pickStartSideSwitchTile,
  resolveCutVertexReach,
  resolveLegacyGatedKeyPlan,
  resolveLegacyGatedKeyReservedCells,
  withWallGraph,
  type LegacyGatedKeyMaze,
  type LegacyGatedKeyPlan
} from '../../src/legacy-runtime/legacyGatedKeyPlan';
import {
  applyLegacyGatedKeys,
  readLegacyGatedKeyPlan,
  resolveLegacyGatedKeyCount,
  resolveLegacyGatedKeyDigest,
  resolveLegacyGatedKeyPinnedCells
} from '../../src/legacy-runtime/legacyGatedKeyRun';
import { solveLitState } from '../../src/legacy-runtime/legacyLitStateSolver';
import type { LegacyMazeSnapshot } from '../../src/legacy-runtime/legacyMaze';
import {
  parkLegacyMazeHazardOverlay,
  runLegacyMazeGenerationJob,
  takeLegacyMazeHazardOverlay
} from '../../src/legacy-runtime/legacyMazeGenerationJob';
import { createLegacyShardRun } from '../../src/legacy-runtime/legacyShardRun';

const board = (rows: string[]): boolean[][] => rows.map((row) => [...row].map((c) => c !== '#'));
const gate = (axis: 'horizontal' | 'vertical', line: number, x: number, y: number): LegacyBleedGate => ({
  axis, line, x, y, pathDistance: 0, ungatedSaving: 0, gatedSaving: 0
});

// Rows 1 and 3 open on both edges (horizontal wraps). Their right ends (x=7..8) are pockets reachable only through the
// wrap; x=0..2 and row 5 are the start side.
const SOLVER_ROWS = [
  '#########',
  '...#..#..',
  '.#.#..###',
  '...#..#..',
  '..#######',
  '.........'
];

describe('lit-state solver', () => {
  const grid = board(SOLVER_ROWS);
  const width = grid[0]!.length;
  const start = { x: 1, y: 5 };
  const goal = { x: 7, y: 5 };

  test('no Switch, no key: solvable when the start reaches the goal', () => {
    const r = solveLitState({ width, grid, start, goal, gates: [] }, []);
    expect(r).toMatchObject({ solvable: true, litOrder: [], stuck: null, keysTaken: 0 });
  });

  test('a key behind one wrap needs that Switch, and the Switch on the start side makes it solvable', () => {
    const r = solveLitState({ width, grid, start, goal, gates: [gate('horizontal', 1, 2, 2)] }, [{ x: 7, y: 1 }]);
    expect(r).toMatchObject({ solvable: true, litOrder: [0], requires: [[0]], deadlocked: [] });
  });

  test('a Switch behind its own wrap is a circular dependency: unsolvable, deadlocked and self-locked', () => {
    const r = solveLitState({ width, grid, start, goal, gates: [gate('horizontal', 1, 7, 1)] }, [{ x: 8, y: 1 }]);
    expect(r).toMatchObject({ solvable: false, stuck: 'key', deadlocked: [0], selfLocked: [0] });
  });

  test('a chain: Switch 2 waits behind wrap 1, key 2 behind wrap 2, and a two-Switch cycle deadlocks both', () => {
    const keys = [{ x: 8, y: 1 }, { x: 7, y: 3 }];
    const r = solveLitState({ width, grid, start, goal, gates: [gate('horizontal', 1, 2, 2), gate('horizontal', 3, 7, 1)] }, keys);
    expect(r.solvable).toBe(true);
    expect(r.litOrder).toEqual([0, 1]);
    expect(r.requires).toEqual([[0], [1]]);
    const cycle = solveLitState({ width, grid, start, goal, gates: [gate('horizontal', 1, 7, 3), gate('horizontal', 3, 7, 1)] }, keys);
    expect(cycle.solvable).toBe(false);
    expect(cycle.deadlocked).toEqual([0, 1]);
  });

  test('keys count only in order: a reachable later key does not count before the earlier one', () => {
    // Key 1 sits behind a self-locked Switch; key 2 is on the start side but does not count first.
    const keys = [{ x: 8, y: 1 }, { x: 0, y: 5 }];
    const r = solveLitState({ width, grid, start, goal, gates: [gate('horizontal', 1, 7, 1)] }, keys);
    expect(r).toMatchObject({ solvable: false, keysTaken: 0, stuck: 'key' });
  });

  test('deterministic and never mutates its input', () => {
    const before = JSON.stringify(grid);
    const args = [{ width, grid, start, goal, gates: [gate('horizontal', 1, 2, 2)] }, [{ x: 7, y: 1 }]] as const;
    expect(solveLitState(...args)).toEqual(solveLitState(...args));
    expect(JSON.stringify(grid)).toBe(before);
  });
});

// One horizontal wrap (row 1) whose in-board run joins the start side at x=1; start and goal on row 3.
const PLAN_ROWS = [
  '#############',
  '.............',
  '#.###########',
  '#...........#',
  '#############'
];
const planMaze = (goal = { x: 11, y: 3 }): LegacyGatedKeyMaze => {
  const grid = board(PLAN_ROWS);
  return { width: grid[0]!.length, height: grid.length, grid, start: { x: 1, y: 3 }, goal, bleedGates: [gate('horizontal', 1, 5, 3)] };
};

const addedWallsOnly = (before: readonly (readonly boolean[])[], after: readonly (readonly boolean[])[]): number => {
  let walls = 0;
  before.forEach((row, y) => row.forEach((open, x) => {
    expect(after[y]![x]! && !open, `opened ${x},${y}`).toBe(false);
    if (open && !after[y]![x]) walls += 1;
  }));
  return walls;
};

const expectPlanHolds = (maze: LegacyGatedKeyMaze, plan: LegacyGatedKeyPlan, keyCount: number): void => {
  // Every key ships (the lab dropped the extra keys when they broke a check or ran out of dead ends).
  expect(plan.keys.length).toBe(keyCount);
  expect(plan.ungatedKeys + plan.steps.length).toBe(keyCount);
  expect(new Set(plan.keys.map((k) => `${k.x},${k.y}`)).size).toBe(keyCount);
  expect(plan.gates.length).toBe(maze.bleedGates!.length);
  expect(addedWallsOnly(maze.grid, plan.grid)).toBe(plan.steps.length);
  for (const key of plan.keys) expect(plan.grid[key.y]![key.x], 'key on floor').toBe(true);
  // No key on the start, the star, a Switch, a wrap tile or mouth (review of #813: a key drawn on the star).
  const reserved = resolveLegacyGatedKeyReservedCells(maze, plan.grid, plan.gates);
  for (const key of plan.keys) expect(reserved.has((key.y * maze.width) + key.x), `key ${key.x},${key.y} on a reserved cell`).toBe(false);
  for (const g of plan.gates) expect(plan.grid[g.y]![g.x], 'Switch on floor').toBe(true);
  const solve = solveLitState({ width: maze.width, grid: plan.grid, start: maze.start, goal: maze.goal, gates: plan.gates }, plan.keys);
  expect(solve.solvable).toBe(true);
  expect(solve.deadlocked).toEqual([]);
  plan.steps.forEach((step, j) => {
    // Switch i guards key i: with only that Switch unlit the key cannot be reached.
    expect(solve.requires[plan.ungatedKeys + j]).toContain(step.gateIndex);
    const others = new Set(plan.gates.filter((_, i) => i !== step.gateIndex).map(bleedGateKey));
    const reach = measureBleedGateDistanceField(resolveLegacyBleedGateHiddenGrid(plan.grid, plan.gates, others), [maze.start]);
    expect(reach[(step.key.y * maze.width) + step.key.x]).toBeLessThan(0);
  });
  for (let j = 0; j < plan.ungatedKeys; j += 1) expect(solve.requires[j]).toEqual([]);
  expect(checkLegacyGatedKeyPlan(maze, plan.grid, plan.gates, plan.steps, plan.keys, plan.ungatedKeys)).not.toBeNull();
};

describe('gated-key plan on a hand-built board', () => {
  test('one Switch, one key: the key waits in the pocket behind the wrap and needs the Switch', () => {
    const maze = planMaze();
    const before = JSON.stringify(maze);
    const plan = resolveLegacyGatedKeyPlan(maze, 1)!;
    expect(plan).not.toBeNull();
    expectPlanHolds(maze, plan, 1);
    expect(plan.steps[0]!.wall.y).toBe(1);
    expect(plan.keys[0]!.y).toBe(1);
    expect(JSON.stringify(maze)).toBe(before);
    expect(resolveLegacyGatedKeyPlan(maze, 1)).toEqual(plan);
  });

  test('regression: extra keys beyond the Switches all ship, first in the order, needing no Switch', () => {
    const maze = planMaze();
    for (const keyCount of [2, 3, 7]) {
      const plan = resolveLegacyGatedKeyPlan(maze, keyCount);
      expect(plan, `k${keyCount}`).not.toBeNull();
      expectPlanHolds(maze, plan!, keyCount);
      expect(plan!.ungatedKeys).toBe(keyCount - 1);
    }
  });

  test('cause 2 fix: the star may sit behind the Switch (the one-key lab refused such boards)', () => {
    // The goal at the far end of the wrap row: in-board it is reachable only through the wrap once the wall is in.
    const maze = planMaze({ x: 10, y: 1 });
    const plan = resolveLegacyGatedKeyPlan(maze, 1);
    expect(plan).not.toBeNull();
    expectPlanHolds(maze, plan!, 1);
  });

  test('regression (review of #813): the star inside the pocket is its only dead end, and the key never lands on it', () => {
    // The star at the foot of a spur off the wrap row: once the wall is in, the pocket holds the star, and the star is
    // the pocket's only dead end. The lab-era pick put the key on the star (taken and won in one step).
    const grid = board([
      '##############',
      '..............',
      '#.########.###',
      '#........#.###',
      '##############'
    ]);
    const maze: LegacyGatedKeyMaze = {
      width: grid[0]!.length, height: grid.length, grid, start: { x: 1, y: 3 }, goal: { x: 10, y: 3 }, bleedGates: [gate('horizontal', 1, 5, 3)]
    };
    const plan = resolveLegacyGatedKeyPlan(maze, 1);
    expect(plan).not.toBeNull();
    expectPlanHolds(maze, plan!, 1);
    expect(plan!.keys[0]).not.toEqual(maze.goal);
    for (const keyCount of [2, 3]) {
      const more = resolveLegacyGatedKeyPlan(maze, keyCount);
      if (more !== null) expectPlanHolds(maze, more, keyCount);
    }
  });

  test('no Switch, no keys, or a count of 0: no plan', () => {
    expect(resolveLegacyGatedKeyPlan({ ...planMaze(), bleedGates: [] }, 2)).toBeNull();
    expect(resolveLegacyGatedKeyPlan(planMaze(), 0)).toBeNull();
    expect(resolveLegacyGatedKeyPlan(planMaze(), Number.NaN)).toBeNull();
  });
});

// ---- shipped play boards --------------------------------------------------------------------------------------------
const PHONE = SHARD_SWEEP_VIEWPORTS[0]!;
const DESKTOP = SHARD_SWEEP_VIEWPORTS[1]!;
const build = (level: number, viewport: typeof PHONE, k: number): LegacyMazeSnapshot => (
  runLegacyMazeGenerationJob(createShippedPlayJobInput(level, viewport, shardSweepSeed(level, 0, k))) as LegacyMazeSnapshot
);

// L61, not L60: under the wrap ladder (#814) the Switch cadence follows the real level and L60 is not a Switch level
// (measured 2026-12-10: 0/24 boards with a Switch on phone and laptop, so this sample fell to 6, all L100). L61 is
// the next Switch level (8/24 phone, 12/24 laptop), which restores the 12-board, two-level sample.
const switchBoards: { level: number; maze: LegacyMazeSnapshot }[] = [];
for (const level of [61, 100]) {
  for (const viewport of [PHONE, DESKTOP]) {
    for (let k = 0, found = 0; k < 24 && found < 3; k += 1) {
      const maze = build(level, viewport, k);
      if ((maze.bleedGates?.length ?? 0) > 0) {
        switchBoards.push({ level, maze });
        found += 1;
      }
    }
  }
}

describe('gated-key plan on shipped Switch boards', () => {
  test('the sample has Switch boards and most get a key behind their Switch; every plan holds', () => {
    // 12 found on the wrap-ladder generator (3 per level and viewport); 10 leaves room for one pair to come up short.
    expect(switchBoards.length).toBeGreaterThanOrEqual(10);
    let planned = 0;
    for (const { level, maze } of switchBoards) {
      const keyCount = resolveLegacyGatedKeyCount(level);
      const plan = resolveLegacyGatedKeyPlan(maze, keyCount);
      if (plan === null) continue;
      planned += 1;
      expectPlanHolds(maze, plan, keyCount);
    }
    expect(planned).toBeGreaterThanOrEqual(Math.ceil(switchBoards.length * 0.75));
  }, 120000);

  test('the moved Switch follows the generation rule: on an uncut board with every tile allowed it picks the rule\'s own tile', () => {
    // Review of #813 (P2): the start-side Switch tile is the generation rule (legacyBleedGates.ts), not a distance from
    // the start. Same inputs as the rule (one wrap, nothing cut, no hint): the same tile. (A shipped Switch can differ:
    // the tuner prices it on an earlier grid and keeps it by hint.)
    let checked = 0;
    const boards = [...switchBoards.map(({ maze }) => maze)];
    for (let k = 0; k < 10; k += 1) boards.push(build(110, PHONE, k), build(140, DESKTOP, k));
    for (const maze of boards) {
      const gate = placeLegacyBleedGate({ width: maze.width, height: maze.height, grid: maze.grid, start: maze.start, goal: maze.goal })?.gate;
      if (gate === undefined) continue;
      const floor: number[] = [];
      for (let y = 0; y < maze.height; y += 1) for (let x = 0; x < maze.width; x += 1) if (maze.grid[y]![x]) floor.push((y * maze.width) + x);
      const tile = pickStartSideSwitchTile(
        maze.grid,
        resolveLegacyBleedGateHiddenGrid(maze.grid, [gate]),
        resolveLegacyBleedGateBorderCells(gate, maze.width, maze.height),
        maze.start,
        maze.goal,
        floor,
        0
      );
      expect(tile, `seed ${maze.seed}`).toEqual({ x: gate.x, y: gate.y });
      checked += 1;
    }
    expect(checked).toBeGreaterThanOrEqual(6);
  });

  test('regression (review of #813): over 100 shipped boards no key shares a cell with the start, star, a Switch, a wrap mouth or another key', () => {
    // The reviewer's examples first (keys used to land on the star there), then 25 seeds at each of four levels.
    const boards: { level: number; maze: LegacyMazeSnapshot }[] = [
      { level: 31, maze: runLegacyMazeGenerationJob(createShippedPlayJobInput(31, DESKTOP, 3727955230)) as LegacyMazeSnapshot },
      { level: 61, maze: runLegacyMazeGenerationJob(createShippedPlayJobInput(61, PHONE, 4053395923)) as LegacyMazeSnapshot },
      // No plan on these two: the shard run's own placer used to put a key on the wrap tile (phone) and on the wrap's
      // mouth (desktop), since the walled wrap tile reads as a dead end.
      { level: 250, maze: runLegacyMazeGenerationJob(createShippedPlayJobInput(250, PHONE, 1288306382)) as LegacyMazeSnapshot },
      { level: 250, maze: runLegacyMazeGenerationJob(createShippedPlayJobInput(250, DESKTOP, 297315879)) as LegacyMazeSnapshot }
    ];
    for (const [level, viewport] of [[31, PHONE], [61, DESKTOP], [110, PHONE], [140, DESKTOP]] as const) {
      for (let k = 0; k < 25; k += 1) boards.push({ level, maze: build(level, viewport, k) });
    }
    expect(boards.length).toBeGreaterThanOrEqual(100);
    let planned = 0;
    let withSwitch = 0;
    for (const { level, maze } of boards) {
      if ((maze.bleedGates?.length ?? 0) > 0) withSwitch += 1;
      const cut = applyLegacyGatedKeys(maze, { mode: 'play', hazardLayerOn: true, level });
      const run = createLegacyShardRun();
      run.install(cut, { mode: 'play', level, saturationLevel: 288, specs: [] });
      const cells = run.describe().cells.map((cell) => (cell.y * cut.width) + cell.x);
      const reserved = resolveLegacyGatedKeyReservedCells(cut, cut.grid, cut.bleedGates ?? []);
      const where = `L${level} seed ${maze.seed}`;
      expect(cells.filter((cell) => reserved.has(cell)), where).toEqual([]);
      expect(new Set(cells).size, where).toBe(cells.length);
      if (readLegacyGatedKeyPlan(cut) !== null) planned += 1;
    }
    // Most Switch boards still get a key behind their Switch with every key kept off reserved cells.
    expect(withSwitch).toBeGreaterThanOrEqual(40);
    expect(planned).toBeGreaterThanOrEqual(Math.ceil(withSwitch * 0.85));
  }, 240000);
});

// The two speedups must give exactly what the flood fill and a rebuilt graph give (same plans, less time).
describe('plan speedups agree with the slow way on shipped boards', () => {
  const sample = [...switchBoards.slice(0, 4).map(({ maze }) => maze), build(250, PHONE, 0)];
  const wallOn = (grid: readonly (readonly boolean[])[], cell: number, width: number): boolean[][] => (
    grid.map((row, y) => row.map((open, x) => open && (y * width) + x !== cell))
  );

  test('resolveCutVertexReach: for any one wall, the lost cells are what a flood fill from the start stops reaching', () => {
    let walls = 0;
    let lostSome = 0;
    for (const maze of sample) {
      const { width, grid, start } = maze;
      for (const g of [grid, resolveLegacyBleedGateHiddenGrid(grid, maze.bleedGates ?? [])]) {
        const cut = resolveCutVertexReach(g, start);
        const before = measureBleedGateDistanceField(g, [start]);
        expect([...cut.reached]).toEqual([...before].map((d) => (d >= 0 ? 1 : 0)));
        // Every 7th floor cell as the wall (the start itself never is one).
        for (let cell = 0; cell < before.length; cell += 7) {
          if (before[cell]! < 0 || cell === (start.y * width) + start.x) continue;
          const after = measureBleedGateDistanceField(wallOn(g, cell, width), [start]);
          const expected: number[] = [];
          for (let i = 0; i < after.length; i += 1) if (i !== cell && before[i]! >= 0 && after[i]! < 0) expected.push(i);
          const got: number[] = [];
          cut.lost(cell, (i) => got.push(i));
          expect(got.sort((a, b) => a - b), `cell ${cell}`).toEqual(expected);
          walls += 1;
          if (expected.length > 0) lostSome += 1;
        }
      }
    }
    expect(walls).toBeGreaterThan(500);
    expect(lostSome).toBeGreaterThan(50);
  }, 120000);

  test('withWallGraph: every move, list and count equals createHazardGraph on the walled grid', () => {
    let checked = 0;
    const mismatches: string[] = [];
    const describeCell = (g: ReturnType<typeof createHazardGraph>, cell: number): string => [
      g.isWalkable(cell), g.neighbors(cell).join(','), g.isDeadEnd(cell), g.isJunction(cell), g.degree(cell),
      ...HAZARD_MOVE_ORDER.map((direction) => g.moveTarget(cell, direction))
    ].join('|');
    for (const maze of sample) {
      const { width, height, grid } = maze;
      const base = createHazardGraph({ width, height, grid });
      // Stride 47 (was 97): at 97 the walkable cells sampled moved with generator tuning (19, 23, 25 across the wrap
      // ladder heads of #814, 2026-12-10) and sat at the > 20 floor; 47 roughly doubles the sample so the floor stays a
      // coverage check, not a coin flip.
      for (let wall = 3; wall < width * height; wall += 47) {
        if (!grid[Math.floor(wall / width)]![wall % width]) continue;
        const view = withWallGraph(base, wall);
        const real = createHazardGraph({ width, height, grid: wallOn(grid, wall, width) });
        if (view.walkableCellCount !== real.walkableCellCount) mismatches.push(`wall ${wall} count`);
        for (let cell = 0; cell < width * height; cell += 1) {
          if (describeCell(view, cell) !== describeCell(real, cell)) mismatches.push(`wall ${wall} cell ${cell}`);
        }
        checked += 1;
      }
    }
    expect(mismatches.slice(0, 5)).toEqual([]);
    expect(checked).toBeGreaterThan(20);
  }, 120000);
});

// Every opposite-border opening pair gets a Switch on a start-side tile: a multi-Switch board for the chain.
const gateEveryWrap = (maze: LegacyMazeSnapshot): LegacyMazeSnapshot => {
  const { width, height, grid, start, goal } = maze;
  const lines: { axis: 'horizontal' | 'vertical'; line: number }[] = [];
  for (let y = 1; y < height - 1; y += 1) if (grid[y]![0] && grid[y]![width - 1]) lines.push({ axis: 'horizontal', line: y });
  for (let x = 1; x < width - 1; x += 1) if (grid[0]![x] && grid[height - 1]![x]) lines.push({ axis: 'vertical', line: x });
  const unlit = measureBleedGateDistanceField(resolveLegacyBleedGateHiddenGrid(grid, lines.map((l) => gate(l.axis, l.line, 0, 0))), [start]);
  const tiles: number[] = [];
  for (let i = 0; i < unlit.length; i += 1) {
    const x = i % width;
    const y = Math.floor(i / width);
    if (unlit[i]! >= 8 && x > 0 && y > 0 && x < width - 1 && y < height - 1 && !(x === goal.x && y === goal.y)) tiles.push(i);
  }
  tiles.sort((a, b) => unlit[a]! - unlit[b]! || a - b);
  const gates = lines.slice(0, Math.min(lines.length, tiles.length, 4)).map((l, i) => {
    const cell = tiles[Math.floor((i * tiles.length) / Math.max(1, lines.length))]!;
    return gate(l.axis, l.line, cell % width, Math.floor(cell / width));
  });
  return { ...maze, bleedGates: gates };
};

describe('gated-key plan on multi-Switch boards (every wrap gated)', () => {
  const boards: LegacyMazeSnapshot[] = [];
  for (const level of [60, 100, 130]) {
    for (let k = 0; k < 8 && boards.filter((b) => b.bleedGates!.length >= 2).length < 6; k += 1) {
      const maze = gateEveryWrap(build(level, PHONE, k));
      if (maze.bleedGates!.length >= 2) boards.push(maze);
    }
  }

  test('keys 1..G each behind their own Switch, chained where a tile works, every plan proved and every key shipped', () => {
    expect(boards.length).toBeGreaterThanOrEqual(4);
    let multi = 0;
    let chained = 0;
    for (const maze of boards) {
      const keyCount = maze.bleedGates!.length + 1;
      const plan = resolveLegacyGatedKeyPlan(maze, keyCount);
      if (plan === null) continue;
      expectPlanHolds(maze, plan, keyCount);
      if (plan.steps.length >= 2) multi += 1;
      chained += plan.steps.filter((step) => step.chained).length;
      // A chained Switch sits in the previous key's pocket: unreachable until the previous Switch is lit.
      plan.steps.forEach((step, j) => {
        if (!step.chained || j === 0) return;
        const prev = plan.gates[plan.steps[j - 1]!.gateIndex]!;
        const allButPrev = new Set(plan.gates.filter((g) => g !== prev).map(bleedGateKey));
        const reach = measureBleedGateDistanceField(resolveLegacyBleedGateHiddenGrid(plan.grid, plan.gates, allButPrev), [maze.start]);
        const tile = plan.gates[step.gateIndex]!;
        expect(reach[(tile.y * maze.width) + tile.x]).toBeLessThan(0);
      });
    }
    expect(multi).toBeGreaterThanOrEqual(2);
    expect(chained).toBeGreaterThanOrEqual(1);
  }, 180000);
});

// The wrap ladder (#814) ships real multi-Switch boards (Switch cap 2 at L100, 3 at L200, 4 at L300): the plan must hold
// on the generator's own gates too, not only on the every-wrap-gated boards above.
describe('gated-key plan on real multi-Switch boards (wrap ladder)', () => {
  const boards: { level: number; maze: LegacyMazeSnapshot }[] = [];
  for (const [level, viewport] of [[300, PHONE], [300, DESKTOP]] as const) {
    for (let k = 0, found = 0; k < 16 && found < 3; k += 1) {
      const maze = build(level, viewport, k);
      if ((maze.bleedGates?.length ?? 0) >= 2) {
        boards.push({ level, maze });
        found += 1;
      }
    }
  }

  test('each key behind its own Switch, every plan proved, at least two boards gate two or more keys', () => {
    expect(boards.length).toBeGreaterThanOrEqual(3);
    let planned = 0;
    let multi = 0;
    for (const { level, maze } of boards) {
      const keyCount = resolveLegacyGatedKeyCount(level);
      const plan = resolveLegacyGatedKeyPlan(maze, keyCount);
      if (plan === null) continue;
      planned += 1;
      expectPlanHolds(maze, plan, keyCount);
      if (plan.steps.length >= 2) multi += 1;
    }
    expect(planned).toBeGreaterThanOrEqual(Math.ceil(boards.length * 0.75));
    expect(multi).toBeGreaterThanOrEqual(2);
  }, 180000);

  // Pockets are evaluated lazily in bound order (2026-12-10: plan p90 at L400 338 -> 69 ms on phone). The lazy order
  // must verify the same candidates in the same order as evaluating every pocket, so the plans are identical.
  test('lazy pocket evaluation gives exactly the plan that evaluating every pocket gives', () => {
    const sample = [...switchBoards.slice(0, 4), ...boards];
    let compared = 0;
    let multi = 0;
    for (const { level, maze } of sample) {
      const keyCount = resolveLegacyGatedKeyCount(level);
      const lazy = resolveLegacyGatedKeyPlan(maze, keyCount);
      const eager = resolveLegacyGatedKeyPlan(maze, keyCount, { eager: true });
      expect(JSON.stringify(lazy), `L${level} seed ${maze.seed}`).toBe(JSON.stringify(eager));
      compared += 1;
      if ((lazy?.steps.length ?? 0) >= 2) multi += 1;
    }
    expect(compared).toBeGreaterThanOrEqual(7);
    expect(multi).toBeGreaterThanOrEqual(2);
  }, 180000);
});

// ---- scene side ---------------------------------------------------------------------------------------------------
describe('applyLegacyGatedKeys and the shard run', () => {
  const sample = switchBoards.find(({ level, maze }) => resolveLegacyGatedKeyPlan(maze, resolveLegacyGatedKeyCount(level)) !== null)!;

  test('menu, hazard layer off, no Switch or no keys: the maze itself, untouched', () => {
    const { level, maze } = sample;
    expect(applyLegacyGatedKeys(maze, { mode: 'menu', hazardLayerOn: true, level })).toBe(maze);
    expect(applyLegacyGatedKeys(maze, { mode: 'play', hazardLayerOn: false, level })).toBe(maze);
    const plain = { ...maze, bleedGates: undefined };
    expect(applyLegacyGatedKeys(plain, { mode: 'play', hazardLayerOn: true, level })).toBe(plain);
    const fresh = { ...maze };
    expect(applyLegacyGatedKeys(fresh, { mode: 'play', hazardLayerOn: true, level: 5 })).toBe(fresh);
    expect(readLegacyGatedKeyPlan(maze)).toBeNull();
  });

  test('play: the cut maze, memoised per source, the overlay carried over, and the shard run ships the planned keys', () => {
    const { level } = sample;
    const source = { ...sample.maze };
    parkLegacyMazeHazardOverlay(source, { enabled: true, level }, null);
    const cut = applyLegacyGatedKeys(source, { mode: 'play', hazardLayerOn: true, level });
    expect(cut).not.toBe(source);
    expect(applyLegacyGatedKeys(source, { mode: 'play', hazardLayerOn: true, level })).toBe(cut);
    // The memo is per level and stage too (review of #813): the same source asked for a keyless level is not cut.
    expect(applyLegacyGatedKeys(source, { mode: 'play', hazardLayerOn: true, level: 5 })).toBe(source);
    expect(applyLegacyGatedKeys(source, { mode: 'play', hazardLayerOn: true, level })).toBe(cut);
    const plan = readLegacyGatedKeyPlan(cut)!;
    expect(cut.grid).toBe(plan.grid);
    expect(cut.bleedGates).toBe(plan.gates);
    expect(takeLegacyMazeHazardOverlay(cut, level)).toBeNull();
    expect(resolveLegacyGatedKeyPinnedCells(cut)).toEqual(plan.keys.map((key) => (key.y * cut.width) + key.x));
    expect(resolveLegacyGatedKeyDigest(cut)).toMatch(/^gated:g1\/w1\/k\d$/);
    // The solution path never crosses an added wall.
    for (const point of cut.solutionPath) expect(cut.grid[point.y]![point.x]).toBe(true);

    const run = createLegacyShardRun();
    const result = run.install(cut, { mode: 'play', level, saturationLevel: 288, specs: [] });
    expect(result).toEqual({ status: 'placed', count: plan.keys.length });
    expect(run.describe().digest).toBe(resolveLegacyGatedKeyDigest(cut));
    // The menu never pins (its maze is never cut, but the rule holds for any maze).
    const menu = createLegacyShardRun();
    menu.install(cut, { mode: 'menu', level, saturationLevel: 288, specs: [] });
    expect(menu.describe().digest).not.toMatch(/^gated:/);
  }, 60000);
});
