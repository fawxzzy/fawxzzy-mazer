import { describe, expect, test } from 'vitest';
import { installShardsLikePlay } from '../../scripts/analysis/lib/shardPlacementSweep';
import { isBleedGateLevel } from '../../src/legacy-runtime/legacyBleedGates';
import { resolveLegacyBleedGateBorderCells, type LegacyBleedGate } from '../../src/legacy-runtime/legacyBleedGateState';
import { GEOMETRY_BUDGET_SATURATION_LEVEL, resolveGeometryBudgetGateWrapFloor } from '../../src/legacy-runtime/legacyGeometryBudget';
import {
  createLegacyMazeHazardGraph,
  findHazardGraphLegacyMismatches,
  maskLegacyBleedGatedCells
} from '../../src/legacy-runtime/legacyHazardGraphAdapter';
import { resolveLegacyWalkableGridNeighbors, type LegacyMazeSnapshot, type LegacyPoint } from '../../src/legacy-runtime/legacyMaze';
import { runLegacyMazeGenerationJob } from '../../src/legacy-runtime/legacyMazeGenerationJob';
import { allocateHazardUnits, isShardLockLevel, validateShardRoute, type HazardGraph, type HazardSpec } from '../../src/mazer-core/hazards';
import { createLadderJobInput, PHONE_ASPECT } from './legacy-hazard-gate-fixture';

/*
 * First-time cards spec D8 / K3 (slice 5): the wrap path behind an unlit Switch counts as BLOCKED for every
 * hazard placed through the adapter, so a locked-gate (shard) level is solvable without ever lighting the Switch.
 * Steps 1-6 of section 3, K3, over the 81 levels from 100 to 282 that carry both a Switch and a lock.
 *
 * Manifest v3 (2026-11-29) moved the shard entry to level 10 and made every level from 100 lock, so the 81 pinned levels
 * (chosen under the v2 roll) are now a SUBSET of the levels that carry both a Switch and shards. They stay as the sample:
 * step 1 re-derives them from the v2 roll (history), slice 6 proves the production roll is the current curve and that
 * every pinned level is a lock level in production.
 *
 * Manifest v4 (2026-12-09) ends the lock curve at 30 and, on Switch levels, puts keys BEHIND the Switch on purpose
 * (legacyGatedKeyPlan.ts, applied by legacyGatedKeyRun.ts before the shard run). This file still pins the placer on the
 * uncut board, which is what ships whenever no gated plan holds (the fallback). The cut boards are proved by the lit-state
 * solver in tests/legacy-runtime/legacyGatedKeyPlan.test.ts and the census (scripts/analysis/gated-key-census.ts).
 */

// K3: the levels where the Switch roll says "gate", the level can place one (P(wrap) > 0) and curve A says "lock".
const SWITCH_AND_LOCK_LEVELS: readonly number[] = [
  106, 108, 110, 115, 129, 132, 135, 140, 142, 144, 146, 147, 151, 153, 160, 164, 166, 167, 168, 173, 179,
  180, 181, 182, 183, 186, 187, 190, 192, 195, 197, 199, 200, 207, 210, 212, 214, 215, 216, 217, 223, 224,
  225, 227, 229, 230, 232, 234, 235, 239, 240, 241, 242, 243, 246, 249, 250, 251, 252, 253, 255, 256, 261,
  262, 263, 264, 265, 266, 267, 269, 270, 271, 272, 273, 274, 276, 277, 278, 279, 280, 282
];

// The v2 curve A (spec section 3, approved D4): the F1 hash with salt 0x4c4f434b ("LOCK"), chance 0 below 100, 30% at 100
// rising linearly to 100% at 283. Kept only to re-derive the pinned sample below (it was chosen under this roll).
const hashUnit = (level: number): number => {
  let value = (level ^ 0x4c4f434b) >>> 0;
  value ^= value >>> 16;
  value = Math.imul(value, 0x7feb352d) >>> 0;
  value ^= value >>> 15;
  value = Math.imul(value, 0x846ca68b) >>> 0;
  value ^= value >>> 16;
  return (value >>> 0) / 0x100000000;
};
const curveAV2Lock = (level: number): boolean => hashUnit(level) < (level < 100 ? 0 : Math.min(1, 0.3 + (0.7 * (level - 100)) / 183));

// Manifest v3, written out here and not imported so the production roll (schedule.ts) has to agree: level 10 always locks,
// 70% at 11 rising linearly to 100% at 100, 100% from there. Nothing below 10.
const curveV3Lock = (level: number): boolean => {
  if (level < 10) return false;
  if (level === 10) return true;
  return hashUnit(level) < Math.min(1, 0.7 + (0.3 * (level - 11)) / 89);
};

// Manifest v4 (2026-12-09), written out the same way: level 10 always locks, 70% + 30% x (L - 10) / 20 up to 29, every
// level from 30.
const curveV4Lock = (level: number): boolean => {
  if (level < 10) return false;
  if (level === 10 || level >= 30) return true;
  return hashUnit(level) < 0.7 + (0.3 * (level - 10)) / 20;
};

// A gate level from the wrap fade start keeps a wrap for its Switch (MAZER-GEN-031), so in 100..282 "Switch placeable"
// is the gate roll alone. Wrap ladder (2026-12-09): the same holds past 282 (it used to stop there, no wraps at all).
const isSwitchPlaceable = (level: number): boolean => isBleedGateLevel(level) && resolveGeometryBudgetGateWrapFloor(level, true) > 0;

/*
 * Step 2: one fixed ladder seed per level (phone ladder board, 25x51), chosen at build as the first seed whose
 * board carries a Switch (offline search over seeds 1..120, 2026-11-27). One board per level keeps the folder
 * inside the serial CI budget; step 5 fails, naming the level, if a pinned board ever stops carrying a Switch.
 * Re-pinned 2026-12-09 for the wrap ladder (every maze here now carries 2-4 wraps and the Switch cadence follows the
 * real level, so 33 of the old boards came out without a Switch): the same search, first seed in 1..120 whose board
 * carries a Switch and places its shards. The highest seed needed fell from 35 to 7. The wrap ladder review's
 * adaptive step-down changed three more boards (262, 272, 282 lost their Switch): re-pinned with the same search.
 * The MAZER-GEN-032 review step-down (lone wrap on levels without Switches, lone-wrap tail on Switch levels) changed
 * two more (262, 276): re-pinned with the same search.
 */
const PINNED_SEEDS: Readonly<Record<number, number>> = {
  106: 1, 108: 1, 110: 1, 115: 1, 129: 1, 132: 1, 135: 1, 140: 1, 142: 1, 144: 1, 146: 1, 147: 2, 151: 1, 153: 1,
  160: 1, 164: 1, 166: 1, 167: 1, 168: 1, 173: 1, 179: 2, 180: 3, 181: 1, 182: 1, 183: 1, 186: 2, 187: 1, 190: 1,
  192: 1, 195: 3, 197: 2, 199: 1, 200: 2, 207: 2, 210: 1, 212: 1, 214: 2, 215: 4, 216: 1, 217: 1, 223: 4, 224: 1,
  225: 4, 227: 2, 229: 2, 230: 1, 232: 1, 234: 1, 235: 2, 239: 2, 240: 2, 241: 3, 242: 1, 243: 6, 246: 4, 249: 2,
  250: 1, 251: 1, 252: 1, 253: 1, 255: 7, 256: 2, 261: 6, 262: 7, 263: 1, 264: 3, 265: 2, 266: 1, 267: 3, 269: 3,
  270: 1, 271: 3, 272: 7, 273: 1, 274: 2, 276: 2, 277: 1, 278: 3, 279: 2, 280: 3, 282: 4
};

const key = (point: LegacyPoint): string => `${point.x},${point.y}`;

/** Independent BFS over `grid` with production movement (`resolveLegacyWalkableGridNeighbors`, wraps included). */
const gridReaches = (grid: boolean[][], from: LegacyPoint, to: LegacyPoint): boolean => {
  if (grid[from.y]?.[from.x] !== true || grid[to.y]?.[to.x] !== true) return false;
  const seen = new Set<string>([key(from)]);
  const queue: LegacyPoint[] = [from];
  for (let head = 0; head < queue.length; head += 1) {
    const point = queue[head]!;
    if (point.x === to.x && point.y === to.y) return true;
    for (const next of resolveLegacyWalkableGridNeighbors(grid, point)) {
      if (!seen.has(key(next))) {
        seen.add(key(next));
        queue.push(next);
      }
    }
  }
  return false;
};

const specsOnGraph = (graph: HazardGraph, specs: readonly HazardSpec[]): readonly HazardSpec[] => (
  specs.filter((spec) => (spec.kind === 'patrol' ? spec.route.every((cell) => graph.isWalkable(cell)) : graph.isWalkable(spec.cell)))
);

/**
 * Step 3 for one board and one shard list: every problem found, as strings (empty = the board is fair). Takes the
 * shard cells as given, so the negative control can feed it a placement made on the open grid.
 */
const hiddenPathProblems = (
  maze: Pick<LegacyMazeSnapshot, 'grid' | 'start' | 'goal' | 'bleedGates'>,
  shards: readonly LegacyPoint[],
  specs: readonly HazardSpec[]
): string[] => {
  const problems: string[] = [];
  const width = maze.grid[0]!.length;
  const height = maze.grid.length;
  const masked = maskLegacyBleedGatedCells(maze.grid, maze.bleedGates);
  const hidden = new Set((maze.bleedGates ?? []).flatMap((gate) => resolveLegacyBleedGateBorderCells(gate, width, height)).map(key));
  for (const cell of shards) {
    if (hidden.has(key(cell))) problems.push(`shard on masked cell ${key(cell)}`);
  }
  const read = createLegacyMazeHazardGraph(maze);
  const verdict = validateShardRoute(read.graph, specsOnGraph(read.graph, specs), {
    start: read.start,
    goal: read.goal,
    shards: shards.map((cell) => read.graph.cellId(cell.x, cell.y))
  });
  if (!verdict.pass) problems.push(`validateShardRoute fails on the masked graph (${verdict.hazardsPresent.reason ?? 'post-contact or sentry rule'})`);
  const legs = [maze.start, ...shards, maze.goal];
  for (let index = 1; index < legs.length; index += 1) {
    if (!gridReaches(masked, legs[index - 1]!, legs[index]!)) problems.push(`BFS on the masked grid cannot reach leg ${index} (${key(legs[index]!)})`);
  }
  return problems;
};

describe('hidden-path solvability (first-time cards spec D8 / K3, slice 5)', () => {
  test('step 1: the 81 pinned levels are exactly the Switch roll x the v2 curve A in 100..282', () => {
    const recomputed: number[] = [];
    for (let level = 100; level <= 282; level += 1) {
      if (isSwitchPlaceable(level) && curveAV2Lock(level)) recomputed.push(level);
    }
    expect(recomputed).toEqual([...SWITCH_AND_LOCK_LEVELS]);
    expect([SWITCH_AND_LOCK_LEVELS.length, SWITCH_AND_LOCK_LEVELS[0], SWITCH_AND_LOCK_LEVELS.at(-1)]).toEqual([81, 106, 282]);
    // Wrap ladder (2026-12-09): from 283 a gate level can carry Switches again (the felt ceiling grows per wrap), so
    // the clash no longer ends at 282. The pinned sample stays 100..282 (it was chosen under the v2 roll).
    for (let level = 283; level <= GEOMETRY_BUDGET_SATURATION_LEVEL; level += 1) expect(isSwitchPlaceable(level), `L${level}`).toBe(isBleedGateLevel(level));
    expect(Object.keys(PINNED_SEEDS).map(Number)).toEqual([...SWITCH_AND_LOCK_LEVELS]);
  });

  test('slice 6: the production lock roll (manifest v4) is the v4 curve, and every pinned level is a production lock level', () => {
    const fromProduction: number[] = [];
    for (let level = 1; level <= 400; level += 1) {
      expect(isShardLockLevel(level), `L${level}`).toBe(curveV4Lock(level));
      // v3 history: from 100 the two curves agree (both lock every level).
      if (level >= 100) expect(curveV3Lock(level), `v3 L${level}`).toBe(true);
      // The allocator follows the roll: shards exactly on lock levels.
      expect(allocateHazardUnits(level, { saturationLevel: GEOMETRY_BUDGET_SATURATION_LEVEL }).shards > 0, `L${level} shards`).toBe(isShardLockLevel(level));
      if (level >= 100 && level <= 282 && isShardLockLevel(level) && isSwitchPlaceable(level)) fromProduction.push(level);
    }
    // From 100 every level locks, so production lock x Switch-placeable is every Switch level; the pinned 81 are a subset.
    for (const level of SWITCH_AND_LOCK_LEVELS) expect(fromProduction, `L${level}`).toContain(level);
    expect(fromProduction.length).toBeGreaterThanOrEqual(SWITCH_AND_LOCK_LEVELS.length);
  });

  test('steps 2-5: every pinned board carries a Switch, places its shards off the hidden path and is solvable without it', () => {
    const noSwitch: number[] = [];
    const noShards: number[] = [];
    const problems: string[] = [];
    for (const level of SWITCH_AND_LOCK_LEVELS) {
      const maze = runLegacyMazeGenerationJob(createLadderJobInput(level, PHONE_ASPECT, PINNED_SEEDS[level]!));
      if ((maze.bleedGates?.length ?? 0) === 0) {
        noSwitch.push(level);
        continue;
      }
      // The adapter graph is the masked grid, and its neighbours still equal production movement on that grid.
      const read = createLegacyMazeHazardGraph(maze);
      for (const mismatch of findHazardGraphLegacyMismatches(read.graph, maze)) problems.push(`L${level}: ${mismatch}`);
      // Step 4: the star is reachable on the masked grid with no shards at all (a fail-open board ships like that).
      const masked = maskLegacyBleedGatedCells(maze.grid, maze.bleedGates);
      if (!gridReaches(masked, maze.start, maze.goal)) problems.push(`L${level}: goal unreachable on the masked grid`);
      // Step 2: shards are on at every one of these levels (the allocator, the same path play uses).
      expect(allocateHazardUnits(level, { saturationLevel: GEOMETRY_BUDGET_SATURATION_LEVEL }).shards, `L${level} shards`).toBeGreaterThan(0);
      const { result, run, gates } = installShardsLikePlay(maze, level);
      if (result.status !== 'placed' || result.count === 0) {
        noShards.push(level);
        continue;
      }
      for (const problem of hiddenPathProblems(maze, run.describe().cells, gates.liveGateSpecs())) problems.push(`L${level}: ${problem}`);
    }
    // Step 5: report the boards that did not exercise the clash; a level with no Switch is named.
    console.info(`[K3] ${SWITCH_AND_LOCK_LEVELS.length} levels: no Switch ${noSwitch.length} [${noSwitch.join(',')}], no shards ${noShards.length} [${noShards.join(',')}]`);
    expect(noSwitch, 'levels whose pinned board has no Switch (re-pin the seed)').toEqual([]);
    expect(noShards.length, 'boards that shipped without shards').toBeLessThan(SWITCH_AND_LOCK_LEVELS.length / 10);
    expect(problems).toEqual([]);
  });
});

/*
 * Step 6, negative control: a hand-built maze where the only way to the pocket runs through a gated wrap.
 *
 *   y=2:  [0] [1]goal [2] [3]start [4]wall [5] [6]pocket [7] [8]      (all other rows are wall)
 *
 * The Switch is the horizontal wrap on row 2, so its openings are (0,2) and (8,2).
 */
describe('hidden-path mask negative control (K3 step 6)', () => {
  const width = 9;
  const height = 5;
  const grid: boolean[][] = Array.from({ length: height }, (_, y) => Array.from({ length: width }, (_, x) => y === 2 && x !== 4));
  const gate: LegacyBleedGate = { axis: 'horizontal', line: 2, x: 2, y: 2, pathDistance: 2, ungatedSaving: 0, gatedSaving: 0 };
  const maze = { grid, start: { x: 3, y: 2 }, goal: { x: 1, y: 2 }, bleedGates: [gate] };
  const pocket = { x: 6, y: 2 };

  test('the mask walls exactly the two openings and never mutates the maze', () => {
    const before = JSON.stringify(grid);
    const masked = maskLegacyBleedGatedCells(grid, maze.bleedGates);
    expect(JSON.stringify(grid)).toBe(before);
    expect(masked).not.toBe(grid);
    const changed: string[] = [];
    masked.forEach((row, y) => row.forEach((open, x) => { if (open !== grid[y]![x]) changed.push(`${x},${y}`); }));
    expect(changed).toEqual(['0,2', '8,2']);
    expect(maskLegacyBleedGatedCells(grid, [])).toBe(grid);
    expect(maskLegacyBleedGatedCells(grid, undefined)).toBe(grid);
    // A gate whose openings are already wall changes nothing.
    expect(maskLegacyBleedGatedCells(grid, [{ axis: 'vertical', line: 4 }])).toEqual(grid);
  });

  test('without the mask the pocket is reachable through the wrap; with it, it is not', () => {
    expect(gridReaches(grid, maze.start, pocket)).toBe(true);
    expect(gridReaches(maskLegacyBleedGatedCells(grid, maze.bleedGates), maze.start, pocket)).toBe(false);
    const open = createLegacyMazeHazardGraph({ ...maze, bleedGates: [] });
    const walled = createLegacyMazeHazardGraph(maze);
    const pocketCell = open.graph.cellId(pocket.x, pocket.y);
    expect(validateShardRoute(open.graph, [], { start: open.start, goal: open.goal, shards: [pocketCell] }).pass).toBe(true);
    expect(validateShardRoute(walled.graph, [], { start: walled.start, goal: walled.goal, shards: [pocketCell] }).pass).toBe(false);
    // The star itself never needs the wrap.
    expect(validateShardRoute(walled.graph, [], { start: walled.start, goal: walled.goal, shards: [] }).pass).toBe(true);
  });

  test('the step 3 check fails a placement made on the open grid (the test can fail)', () => {
    expect(hiddenPathProblems(maze, [pocket], [])).not.toEqual([]);
    expect(hiddenPathProblems(maze, [{ x: 8, y: 2 }], []).some((problem) => problem.startsWith('shard on masked cell 8,2'))).toBe(true);
    expect(hiddenPathProblems(maze, [{ x: 2, y: 2 }], [])).toEqual([]);
  });

  test('the mismatch helper compares against the masked grid', () => {
    const walled = createLegacyMazeHazardGraph(maze);
    const open = createLegacyMazeHazardGraph({ ...maze, bleedGates: [] });
    expect(findHazardGraphLegacyMismatches(walled.graph, maze)).toEqual([]);
    expect(findHazardGraphLegacyMismatches(open.graph, { grid })).toEqual([]);
    // The open graph read against the masked maze (and the other way round) differs exactly at the openings.
    expect(findHazardGraphLegacyMismatches(open.graph, maze)).toEqual(['walkable mismatch at 0,2', 'neighbor mismatch at 1,2', 'neighbor mismatch at 7,2', 'walkable mismatch at 8,2']);
    expect(findHazardGraphLegacyMismatches(walled.graph, { grid })).toEqual(['walkable mismatch at 0,2', 'neighbor mismatch at 1,2', 'neighbor mismatch at 7,2', 'walkable mismatch at 8,2']);
  });
});
