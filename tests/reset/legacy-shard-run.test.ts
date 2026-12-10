import { describe, expect, test } from 'vitest';
import {
  SHARD_SWEEP_VIEWPORTS,
  createShippedPlayJobInput,
  installShardsLikePlay,
  shardSweepSeed
} from '../../scripts/analysis/lib/shardPlacementSweep';
import {
  resetLegacyBleedGates,
  resolveLegacyBleedGateBorderCells,
  triggerLegacyBleedGate
} from '../../src/legacy-runtime/legacyBleedGateState';
import { GEOMETRY_BUDGET_SATURATION_LEVEL } from '../../src/legacy-runtime/legacyGeometryBudget';
import { resolveLegacyHazardOverlay } from '../../src/legacy-runtime/legacyHazardOverlay';
import type { LegacyMazeSnapshot } from '../../src/legacy-runtime/legacyMaze';
import { runLegacyMazeGenerationJob } from '../../src/legacy-runtime/legacyMazeGenerationJob';
import { measureShardQuality } from '../../scripts/analysis/lib/shardPlacementQuality';
import {
  createLegacyShardRun,
  resolveLegacyShardSwitchFlavourCells,
  type LegacyShardInstallOptions
} from '../../src/legacy-runtime/legacyShardRun';
import { resolveShardFirstLevel } from '../../src/legacy-runtime/legacyShardHint';
import { createLegacyMazeHazardGraph, maskLegacyBleedGatedCells } from '../../src/legacy-runtime/legacyHazardGraphAdapter';
import {
  SHARD_ROUTE_BASE,
  SHARD_SWITCH_HOME_SAVING,
  allocateHazardUnits,
  resolveShardPlacementProfile,
  shardFloorDistances,
  validateShardRoute
} from '../../src/mazer-core/hazards';
import { createLadderJobInput, PHONE_ASPECT } from './legacy-hazard-gate-fixture';

/*
 * H8 shards UI v1: the play-side run state. Real ladder mazes at the shard's first scheduled level, so the
 * placement, order and unlock checked here are the ones a player meets.
 */

const SHARD_LEVEL = resolveShardFirstLevel() ?? 60;

const optionsFor = (maze: LegacyMazeSnapshot, level: number, mode: 'play' | 'menu' = 'play'): LegacyShardInstallOptions => {
  const overlay = resolveLegacyHazardOverlay(maze, { enabled: true, level });
  return {
    mode,
    level,
    saturationLevel: GEOMETRY_BUDGET_SATURATION_LEVEL,
    specs: overlay?.specs.filter((spec) => spec.kind === 'timedGate') ?? []
  };
};

let cached: { maze: LegacyMazeSnapshot; options: LegacyShardInstallOptions } | null = null;
const placedFixture = (): { maze: LegacyMazeSnapshot; options: LegacyShardInstallOptions } => {
  if (cached !== null) return cached;
  for (let seed = 1; seed < 60; seed += 1) {
    const maze = runLegacyMazeGenerationJob(createLadderJobInput(SHARD_LEVEL, PHONE_ASPECT, seed));
    const options = optionsFor(maze, SHARD_LEVEL);
    if (createLegacyShardRun().install(maze, options).status === 'placed') {
      cached = { maze, options };
      return cached;
    }
  }
  throw new Error(`no placed shard fixture at level ${SHARD_LEVEL}`);
};

describe('legacy shard run (H8 UI v1)', () => {
  test('places shards in play at the first scheduled shard level and locks the star', () => {
    const { maze, options } = placedFixture();
    const run = createLegacyShardRun();
    const result = run.install(maze, options);
    expect(result.status).toBe('placed');
    expect(result.count).toBeGreaterThan(0);
    expect(run.active).toBe(true);
    expect(run.goalLocked).toBe(true);
    const info = run.describe();
    expect(info.cells).toHaveLength(result.count);
    expect(info.digest).not.toBe('');
    expect(info.rejections).toBeInstanceOf(Array);
    for (const cell of info.cells) {
      expect(maze.grid[cell.y]?.[cell.x]).toBe(true);
      expect(cell).not.toEqual(maze.goal);
    }
  });

  test('is deterministic for the same maze and options', () => {
    const { maze, options } = placedFixture();
    const a = createLegacyShardRun();
    const b = createLegacyShardRun();
    a.install(maze, options);
    b.install(maze, options);
    expect(a.describe().cells).toEqual(b.describe().cells);
    expect(a.describe().digest).toBe(b.describe().digest);
  });

  test('collects in order and unlocks on the last shard; the goal tile is not a shard', () => {
    const { maze, options } = placedFixture();
    const run = createLegacyShardRun();
    run.install(maze, options);
    const cells = run.describe().cells;
    expect(run.noteArrival(maze.goal)).toBeNull();
    if (cells.length > 1) {
      // Out of order: standing on a later shard first does nothing.
      expect(run.noteArrival(cells[cells.length - 1]!)).toBeNull();
      expect(run.collected).toBe(0);
    }
    cells.forEach((cell, index) => {
      const arrival = run.noteArrival(cell);
      expect(arrival).toBe(index === cells.length - 1 ? 'unlocked' : 'collected');
      expect(run.collected).toBe(index + 1);
    });
    expect(run.goalLocked).toBe(false);
    // After the unlock nothing more is collected.
    expect(run.noteArrival(cells[0]!)).toBeNull();
  });

  test('menu mode places shards on a generated menu maze (2026-12-01) but never on the fixed menu snapshot', () => {
    const { maze, options } = placedFixture();
    const run = createLegacyShardRun();
    const menu = run.install(maze, { ...options, mode: 'menu' });
    expect(menu.status).toBe('placed');
    expect(menu.count).toBeGreaterThan(0);
    expect(run.goalLocked).toBe(true);

    const snapshot = { ...maze, source: 'menu-snapshot' } as LegacyMazeSnapshot;
    expect(run.install(snapshot, { ...options, mode: 'menu' })).toEqual({ status: 'off', count: 0 });
    expect(run.active).toBe(false);
    expect(run.goalLocked).toBe(false);
    expect(run.noteArrival(maze.goal)).toBeNull();
  });

  test('below the shard level no shard is placed (fail open: star open)', () => {
    const { maze, options } = placedFixture();
    const run = createLegacyShardRun();
    const result = run.install(maze, { ...options, level: Math.max(1, SHARD_LEVEL - 10) });
    expect(result.count).toBe(0);
    expect(run.goalLocked).toBe(false);
  });

  test('a maze the core cannot read fails open with no shards', () => {
    const { maze, options } = placedFixture();
    const run = createLegacyShardRun();
    const broken = { ...maze, grid: [] } as unknown as LegacyMazeSnapshot;
    const result = run.install(broken, options);
    expect(result.count).toBe(0);
    expect(run.goalLocked).toBe(false);
    expect(run.describe().cells).toEqual([]);
  });

  test('a new install drops the last run', () => {
    const { maze, options } = placedFixture();
    const run = createLegacyShardRun();
    run.install(maze, options);
    run.noteArrival(run.describe().cells[0]!);
    const before = run.version;
    run.install(maze, options);
    expect(run.collected).toBe(0);
    expect(run.version).toBeGreaterThan(before);
    run.clear();
    expect(run.describe()).toMatchObject({ status: 'off', count: 0, cells: [], rejections: [], digest: '', inBand: false });
  });
});

/*
 * The board a player really gets (rule-2 play board, scale 88 from L250: 59x131 phone, 117x65 desktop), built
 * and installed the way MenuScene does (scripts/analysis/lib/shardPlacementSweep.ts). Before 2026-11-27 every
 * one of these levels shipped without shards: the absolute route target sat below the maze's own route.
 */
describe('legacy shard run on the shipped play board', () => {
  test('levels past saturation place every scheduled shard (L340 phone, L400 desktop)', () => {
    for (const [level, boardIndex] of [[340, 0], [400, 1]] as const) {
      const viewport = SHARD_SWEEP_VIEWPORTS[boardIndex]!;
      const maze = runLegacyMazeGenerationJob(createShippedPlayJobInput(level, viewport, shardSweepSeed(level, boardIndex, 0)));
      const { result, run } = installShardsLikePlay(maze, level);
      const expected = allocateHazardUnits(level, { saturationLevel: GEOMETRY_BUDGET_SATURATION_LEVEL }).shards;
      expect(expected).toBeGreaterThan(1);
      expect(result).toEqual({ status: 'placed', count: expected });
      expect(run.goalLocked).toBe(true);
      // The shards add a real detour on top of the maze's own route (the band is anchored there).
      const read = createLegacyMazeHazardGraph(maze);
      const direct = shardFloorDistances(read.graph, read.start)[read.goal]!;
      expect(run.describe().routeTicks! - direct).toBeGreaterThanOrEqual(SHARD_ROUTE_BASE);
    }
  });

  test('a bleed-gated wrap counts as blocked: shards never need it, and lighting the gate changes nothing', () => {
    const level = 200;
    // Seed 1, not 0: board size rule 3 gives the 390 phone a 27 x 59 board at level 200 (rule 2: 43 x 95). On that
    // board seed 0 draws no qualifying wrap (no gate is placed), while seeds 1 to 3 each place one. Whether a gate
    // lands is a per-seed draw on the same board, so this is a fixture pin; the behaviour under test is unchanged.
    // Seed 4, not 1 (manifest v4, 2026-12-09): v4 re-rolls key spots, and on seeds 1 to 3 the new keys no longer lie
    // where the open wrap shortens their route (equal ticks), so the "shorter through the wrap" half had nothing to
    // show. Seed 4 places a gate and its keys are 19 ticks shorter through the open wrap.
    const maze = runLegacyMazeGenerationJob(createShippedPlayJobInput(level, SHARD_SWEEP_VIEWPORTS[0]!, shardSweepSeed(level, 0, 4)));
    const gates = maze.bleedGates ?? [];
    expect(gates.length).toBeGreaterThan(0);
    const width = maze.grid[0]!.length;
    const height = maze.grid.length;
    const openings = gates.flatMap((gate) => resolveLegacyBleedGateBorderCells(gate, width, height));
    expect(openings.some((cell) => maze.grid[cell.y]![cell.x] === true)).toBe(true);

    const before = JSON.stringify(maze.grid);
    const placementGrid = maskLegacyBleedGatedCells(maze.grid, maze.bleedGates);
    expect(JSON.stringify(maze.grid)).toBe(before);
    for (const cell of openings) expect(placementGrid[cell.y]![cell.x]).toBe(false);
    expect(placementGrid.flat().filter(Boolean).length)
      .toBe(maze.grid.flat().filter(Boolean).length - openings.filter((cell) => maze.grid[cell.y]![cell.x]).length);
    expect(maskLegacyBleedGatedCells(maze.grid, [])).toBe(maze.grid);

    const installed = installShardsLikePlay(maze, level);
    const unlit = installed.run.describe();
    expect(unlit.status).toBe('placed');
    for (const cell of unlit.cells) {
      expect(openings.some((opening) => opening.x === cell.x && opening.y === cell.y)).toBe(false);
    }
    // The shipped route is the one proved without the wrap; through the open wrap the same shards are shorter.
    const witnessTicks = (grid: boolean[][]): number | null => {
      // `bleedGates: []` reads `grid` as given (the adapter would wall the wrap again otherwise).
      const read = createLegacyMazeHazardGraph({ ...maze, grid, bleedGates: [] });
      const shards = unlit.cells.map((cell) => read.graph.cellId(cell.x, cell.y));
      const verdict = validateShardRoute(read.graph, installed.gates.liveGateSpecs(), { start: read.start, goal: read.goal, shards });
      return verdict.witness?.ticks ?? null;
    };
    expect(witnessTicks(placementGrid)).toBe(unlit.routeTicks);
    expect(witnessTicks(maze.grid)!).toBeLessThan(unlit.routeTicks!);
    for (const gate of gates) triggerLegacyBleedGate(maze, gate, 0);
    try {
      const lit = installShardsLikePlay(maze, level).run.describe();
      expect(lit.cells).toEqual(unlit.cells);
      expect(lit.digest).toBe(unlit.digest);
      expect(lit.routeTicks).toBe(unlit.routeTicks);
    } finally {
      resetLegacyBleedGates(maze);
    }
  });
});

/*
 * Placement contract v2 (2026-12-01) on the shipped play board: the keys a player gets on both boards, measured
 * with the same quality reader the sweep uses (scripts/analysis/lib/shardPlacementQuality.ts).
 */
describe('placement contract v2 on the shipped play board', () => {
  const shipped = (level: number, boardIndex: number) => {
    const viewport = SHARD_SWEEP_VIEWPORTS[boardIndex]!;
    return { viewport, maze: runLegacyMazeGenerationJob(createShippedPlayJobInput(level, viewport, shardSweepSeed(level, boardIndex, 0))) };
  };

  test('before saturation each key is off the route with a real detour, clear of the ends and the HUD chip, and a dead end when one is free of the HUD', () => {
    // The HUD keep-out (top-right, under the Menu button) is a soft rule: when the only qualifying dead end sits inside it
    // the key takes the best clear corridor cell rather than hiding under the counter. L30 phone (seed 0) is such a board:
    // its one qualifying dead end is in the zone. The sweep pins the aggregate (about 99% dead ends before L288).
    // One-key levels (30, 60, 75) and multi-key levels (schedule C, manifest v4: 2 keys at 100, 3 at 200). Several keys
    // share one detour budget (resolveShardDetourBand(d, depth, count)), so on a multi-key board one key may run past
    // the single-key cap of 0.6 d while the board's total stays within 0.6 d per key.
    let keys = 0;
    let deadEnds = 0;
    let multiKeyBoards = 0;
    for (const level of [30, 60, 75, 100, 200]) {
      for (const boardIndex of [0, 1]) {
        const { viewport, maze } = shipped(level, boardIndex);
        const info = installShardsLikePlay(maze, level).run.describe();
        expect(info.status).toBe('placed');
        const quality = measureShardQuality(maze, info.cells, viewport);
        const cap = Math.floor(0.6 * quality.d);
        if (quality.shards.length > 1) multiKeyBoards += 1;
        for (const shard of quality.shards) {
          keys += 1;
          if (shard.deadEnd) deadEnds += 1;
          expect(shard, `L${level} ${viewport.name}`).toMatchObject({ onRoute: false, underHud: false });
          expect(shard.detour).toBeGreaterThanOrEqual(4);
          if (quality.shards.length === 1) expect(shard.detour).toBeLessThanOrEqual(cap);
          expect(Math.min(shard.fromStart, shard.toGoal)).toBeGreaterThanOrEqual(Math.max(8, Math.ceil(0.2 * quality.d)));
        }
        const total = quality.shards.reduce((sum, shard) => sum + shard.detour, 0);
        expect(total, `L${level} ${viewport.name} total detour`).toBeLessThanOrEqual(cap * quality.shards.length);
      }
    }
    expect(multiKeyBoards).toBe(4);
    expect(keys).toBeGreaterThan(0);
    expect(deadEnds).toBeGreaterThanOrEqual(keys - 1);
  });

  test("placementRule 'v1' still installs the old pick on the same maze (before/after sweeps)", () => {
    const { maze } = shipped(30, 0);
    const v1 = installShardsLikePlay(maze, 30, 'v1').run.describe();
    const v2 = installShardsLikePlay(maze, 30).run.describe();
    expect(v1.status).toBe('placed');
    expect(v1.digest).not.toBe(v2.digest);
  });

  test('rule 8: on an L20-L140 Switch maze the key takes a dead end whose way out passes the Switch', () => {
    // Re-pinned 2026-12-07 from L24: with the lone wrap's axis now rolled, L24 seed 0 rolls horizontal and ships no gate
    // (a per-seed miss; across levels 20-29 the gate lands on 100% of horizontal and 85% of vertical gate levels).
    // L94 (phone, seed 0) carries one Switch and eight flavour cells.
    const level = 94;
    const { maze } = shipped(level, 0);
    expect(maze.bleedGates?.length ?? 0).toBeGreaterThan(0);
    const flavour = resolveLegacyShardSwitchFlavourCells(maze, level);
    expect(flavour.length).toBeGreaterThan(0);
    const { graph, start, goal } = createLegacyMazeHazardGraph(maze);
    const home = shardFloorDistances(graph, goal);
    for (const cell of flavour) {
      expect(graph.degree(cell)).toBe(1);
      expect(cell).not.toBe(start);
    }
    // Every flavour cell has a Switch on its shortest way out whose lit wrap shortens the way home by at least 15%
    // (checked per gate: the gate on the way out is the one that must give the saving).
    const fromStart = shardFloorDistances(graph, start);
    const gates = maze.bleedGates!.map((gate) => {
      const switchCell = graph.cellId(gate.x, gate.y);
      const lit = createLegacyMazeHazardGraph({ ...maze, bleedGates: maze.bleedGates!.filter((other) => other !== gate) });
      return { switchCell, fromSwitch: shardFloorDistances(graph, switchCell), litHome: shardFloorDistances(lit.graph, lit.goal) };
    });
    for (const cell of flavour) {
      const justified = gates.some(({ switchCell, fromSwitch, litHome }) => (
        fromStart[switchCell]! >= 0
        && fromStart[switchCell]! + fromSwitch[cell]! === fromStart[cell]!
        && litHome[cell]! >= 0
        && litHome[cell]! <= (1 - SHARD_SWITCH_HOME_SAVING) * home[cell]!
      ));
      expect(justified).toBe(true);
    }
    const key = installShardsLikePlay(maze, level).run.describe().cells[0]!;
    expect(flavour).toContain(graph.cellId(key.x, key.y));
    // Outside L20-L140 there is no flavour.
    expect(resolveLegacyShardSwitchFlavourCells(maze, 141)).toEqual([]);
    expect(resolveLegacyShardSwitchFlavourCells(maze, 19)).toEqual([]);
    expect(resolveLegacyShardSwitchFlavourCells({ ...maze, bleedGates: [] }, level)).toEqual([]);
  });

  test('menu profile: a menu install always uses it (1-3 keys, whatever the caller passed); off on the fixed snapshot', () => {
    const level = 400;
    const { maze } = shipped(level, 1);
    const options = { ...optionsFor(maze, level), placementProfile: 'menu' as const };
    const { graph: menuGraph } = createLegacyMazeHazardGraph(maze);
    const menuCap = resolveShardPlacementProfile('menu', menuGraph).maxCount!;
    expect(menuCap).toBeGreaterThanOrEqual(1);
    expect(menuCap).toBeLessThanOrEqual(3);
    const menuRun = createLegacyShardRun();
    const menu = menuRun.install(maze, { ...options, mode: 'menu' });
    expect(menu.status).toBe('placed');
    expect(menu.count).toBeGreaterThanOrEqual(1);
    expect(menu.count).toBeLessThanOrEqual(menuCap);
    const forced = createLegacyShardRun();
    forced.install(maze, { ...options, mode: 'menu', placementProfile: 'play' });
    expect(forced.describe().digest).toBe(menuRun.describe().digest);
    expect(createLegacyShardRun().install({ ...maze, source: 'menu-snapshot' } as LegacyMazeSnapshot, { ...options, mode: 'menu' }))
      .toEqual({ status: 'off', count: 0 });
    const run = createLegacyShardRun();
    const result = run.install(maze, options);
    const { graph } = createLegacyMazeHazardGraph(maze);
    expect(result.status).toBe('placed');
    expect(result.count).toBeLessThanOrEqual(resolveShardPlacementProfile('menu', graph).maxCount!);
    const play = createLegacyShardRun();
    play.install(maze, optionsFor(maze, level));
    expect(run.describe().digest).not.toBe(play.describe().digest);
  });

  test('a HUD zone override moves keys out of it; null drops the zone', () => {
    const level = 100;
    const { maze } = shipped(level, 0);
    const base = optionsFor(maze, level);
    const wide = createLegacyShardRun();
    wide.install(maze, { ...base, hudKeepOut: { cols: maze.grid[0]!.length, rows: Math.floor(maze.grid.length / 2) } });
    for (const cell of wide.describe().cells) expect(cell.y).toBeGreaterThanOrEqual(Math.floor(maze.grid.length / 2));
    const none = createLegacyShardRun();
    expect(none.install(maze, { ...base, hudKeepOut: null }).status).toBe('placed');
  });
});
