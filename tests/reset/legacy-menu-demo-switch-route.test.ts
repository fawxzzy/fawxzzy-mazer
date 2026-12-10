import { describe, expect, test, vi } from 'vitest';
import {
  measureBleedGateDistanceField,
  resolveLegacyBleedGateHiddenGrid,
  resolveLegacyBleedGateRoute,
  resolveLegacyBleedGateShortestPath
} from '../../src/legacy-runtime/legacyBleedGates';
import {
  bleedGateKey,
  resolveLegacyBleedGateBorderCells,
  syncLegacyBleedGatePassOver,
  type LegacyBleedGate
} from '../../src/legacy-runtime/legacyBleedGateState';
import { GEOMETRY_BUDGET_SATURATION_LEVEL } from '../../src/legacy-runtime/legacyGeometryBudget';
import type { LegacyMazeSnapshot, LegacyPoint } from '../../src/legacy-runtime/legacyMaze';
import { runLegacyMazeGenerationJob } from '../../src/legacy-runtime/legacyMazeGenerationJob';
import { createLegacyMenuDemoEpisodeForMaze } from '../../src/legacy-runtime/legacyMenuDemoBleedGates';
import { advanceLegacyMenuDemoFrame, createLegacyMenuDemoBootstrap } from '../../src/legacy-runtime/legacyMenuDemoLifecycle';
import { planLegacyMenuDemoRoute, type LegacyMenuDemoRoutePlan } from '../../src/legacy-runtime/legacyMenuDemoSwitchRoute';
import { createLegacyShardRun, type LegacyShardInstallOptions } from '../../src/legacy-runtime/legacyShardRun';
import { createLadderJobInput, PHONE_ASPECT } from './legacy-hazard-gate-fixture';

vi.mock('phaser', () => ({
  default: {
    AUTO: 'AUTO',
    Math: { Clamp: (v: number, a: number, b: number) => Math.max(a, Math.min(b, v)), Linear: (a: number, b: number, t: number) => a + ((b - a) * t) },
    Scale: { RESIZE: 'RESIZE', CENTER_BOTH: 'CENTER_BOTH' },
    Scene: class {}
  }
}));

/*
 * 2026-12-07 (Zac: "the ai player in the main menu need to know how the warp gate tile will affect the player and if its
 * optimal to go touch it / activate it for completing the maze and when exactly is the most oportune moment").
 *
 * The planner (legacyMenuDemoSwitchRoute.ts) decides whether touching the Switch pays on a walk through ordered waypoints
 * (start, the shards, the goal) and on the way to which waypoint. Hand-computed cases pin the arithmetic; an independent
 * brute force over real generated shard mazes pins the optimum; a frame-by-frame drive pins what the AI then does.
 */

// A ring corridor with one wrap through the middle row (the two openings of row 2 are the wrap).
//   x: 0 1 2 3 4 5 6 7 8
// y0:  # . . . . . . . #
// y1:  # . . # # # # . #     (2,1) is the Switch spur off the left column
// y2:  . . # # # # # . .     (0,2) and (8,2) are the wrap openings: walls until the Switch is touched
// y3:  # . # # # # # . #
// y4:  # . . . . . . . #
// Start (1,2) and goal (7,2) are one wrap step apart; the ring around them is 10 steps either way.
const RING = [
  '#.......#',
  '#..####.#',
  '..#####..',
  '#.#####.#',
  '#.......#'
].map((row) => [...row].map((cell) => cell !== '#'));
const gateAt = (x: number, y: number): LegacyBleedGate => ({
  axis: 'horizontal', line: 2, x, y, pathDistance: 0, ungatedSaving: 0, gatedSaving: 0
});
const p = (x: number, y: number): LegacyPoint => ({ x, y });
const START = p(1, 2);
const GOAL = p(7, 2);
const SWITCH = gateAt(2, 1);
const stepsOf = (plan: LegacyMenuDemoRoutePlan): number => plan.legs.reduce((sum, leg) => sum + leg.path.length - 1, 0);

describe('planLegacyMenuDemoRoute: whether the Switch pays', () => {
  test('with no shards a Switch near the start pays for the wrap: Switch first, then the wrap home', () => {
    const plan = planLegacyMenuDemoRoute({ grid: RING, bleedGates: [SWITCH] }, [START, GOAL])!;
    // Closed: up the left column, along the top, down the right column = 10. Switch (2 steps) then the wrap (5) = 7.
    expect(plan.straightSteps).toBe(10);
    expect(plan.steps).toBe(7);
    expect(stepsOf(plan)).toBe(7);
    expect(plan.gate).toMatchObject({ x: 2, y: 1 });
    expect(plan.switchLegIndex).toBe(0);
    expect(plan.legs).toHaveLength(2);
    expect(plan.legs[0]).toMatchObject({ start: START, goal: p(2, 1), touchesSwitch: true });
    expect(plan.legs[1]).toMatchObject({ start: p(2, 1), goal: GOAL, touchesSwitch: false });
    // Leg 1 is walked with the wrap closed, leg 2 with it open.
    expect(plan.legs[0]!.grid[2]![0]).toBe(false);
    expect(plan.legs[1]!.grid[2]![0]).toBe(true);
    expect(plan.legs[1]!.path.some((point) => point.x === 0 && point.y === 2)).toBe(true);
  });

  test('a Switch that saves nothing is left alone (the straight walk wins a tie)', () => {
    // (4,0) lies on the straight route itself, so lighting it saves nothing: 5 + 5 = 10 steps either way.
    const plan = planLegacyMenuDemoRoute({ grid: RING, bleedGates: [gateAt(4, 0)] }, [START, GOAL])!;
    expect(plan.straightSteps).toBe(10);
    expect(plan.steps).toBe(10);
    expect(plan.gate).toBeNull();
    expect(plan.switchLegIndex).toBeNull();
    expect(plan.legs).toHaveLength(1);
    expect(plan.legs[0]!.touchesSwitch).toBe(false);
    expect(plan.legs[0]!.grid).toBe(plan.grid);
  });

  test('a Switch that costs more than the wrap saves is left alone, shards included', () => {
    // start -> (1,0) -> (7,0) -> goal: 2 + 6 + 2 = 10 closed. The wrap helps none of the three legs.
    const plan = planLegacyMenuDemoRoute({ grid: RING, bleedGates: [SWITCH] }, [START, p(1, 0), p(7, 0), GOAL])!;
    expect(plan.straightSteps).toBe(10);
    expect(plan.steps).toBe(10);
    expect(plan.gate).toBeNull();
    expect(plan.legs).toHaveLength(3);
    for (const leg of plan.legs) {
      expect(leg.grid).toBe(plan.grid);
      expect(leg.touchesSwitch).toBe(false);
    }
  });

  test('no gate on the maze: one leg per waypoint, no Switch', () => {
    const plan = planLegacyMenuDemoRoute({ grid: RING, bleedGates: undefined }, [START, p(7, 0), GOAL])!;
    expect(plan.gate).toBeNull();
    expect(plan.switchLegIndex).toBeNull();
    expect(plan.legs).toHaveLength(2);
  });
});

describe('planLegacyMenuDemoRoute: when to touch it', () => {
  test('the shard sits across the wrap: touch the Switch on the very first leg', () => {
    // start -> (7,1) -> goal. Closed 9 + 1 = 10. Switch on the way (2) + the wrap to the shard (6) + 1 = 9.
    const plan = planLegacyMenuDemoRoute({ grid: RING, bleedGates: [SWITCH] }, [START, p(7, 1), GOAL])!;
    expect(plan.straightSteps).toBe(10);
    expect(plan.steps).toBe(9);
    expect(plan.switchLegIndex).toBe(0);
    expect(plan.legs.map((leg) => leg.goal)).toEqual([p(2, 1), p(7, 1), GOAL]);
    expect(plan.legs.map((leg) => leg.touchesSwitch)).toEqual([true, false, false]);
    // Every leg after the Switch walks the open grid.
    expect(plan.legs[1]!.grid[2]![0]).toBe(true);
    expect(plan.legs[2]!.grid[2]![0]).toBe(true);
  });

  test('two moments cost the same: the earlier one is taken', () => {
    // start -> (1,0) -> goal. Before the shard: 2 + 2 + 5 = 9. After it: 2 + 2 + 5 = 9. Closed: 10.
    const plan = planLegacyMenuDemoRoute({ grid: RING, bleedGates: [SWITCH] }, [START, p(1, 0), GOAL])!;
    expect(plan.steps).toBe(9);
    expect(plan.switchLegIndex).toBe(0);
    expect(plan.legs.map((leg) => leg.touchesSwitch)).toEqual([true, false, false]);
  });

  test('the Switch pays only after the first shard: wait, and touch it on the way to the second shard', () => {
    // The Switch sits at (7,1), on the right column below the first shard (7,0) and off the top-row route to it.
    // Waypoints: start (1,2) -> shard 1 (7,0) -> shard 2 (1,1) -> goal (7,2). Closed: 8 + 7 + 9 = 24.
    //   Touch it before shard 1 (leg 0): 9 to the Switch + 1 back to shard 1 + 6 open + 4 open = 20.
    //   Touch it after shard 1 (leg 1):  8 to shard 1 + 1 to the Switch + 5 open over the wrap + 4 open = 18.   <- best
    //   Touch it after shard 2 (leg 2):  15 closed + 8 to the Switch + 1 to the goal = 24, no gain.
    const plan = planLegacyMenuDemoRoute({ grid: RING, bleedGates: [gateAt(7, 1)] }, [START, p(7, 0), p(1, 1), GOAL])!;
    expect(plan.straightSteps).toBe(24);
    expect(plan.steps).toBe(18);
    expect(stepsOf(plan)).toBe(18);
    expect(plan.switchLegIndex).toBe(1);
    expect(plan.legs.map((leg) => leg.goal)).toEqual([p(7, 0), p(7, 1), p(1, 1), GOAL]);
    expect(plan.legs.map((leg) => leg.touchesSwitch)).toEqual([false, true, false, false]);
    // Shard 1 and the Switch are reached with the wrap still closed; shard 2 and the goal with it open.
    expect(plan.legs.map((leg) => leg.grid[2]![0])).toEqual([false, false, true, true]);
    expect(plan.legs[2]!.path.some((point) => point.x === 8 && point.y === 2)).toBe(true);
    expect(plan.legs[2]!.path.some((point) => point.x === 0 && point.y === 2)).toBe(true);
  });

  test('a shard on the Switch tile lights it on arrival: no zero-length leg', () => {
    const plan = planLegacyMenuDemoRoute({ grid: RING, bleedGates: [SWITCH] }, [START, p(2, 1), GOAL])!;
    expect(plan.steps).toBe(7);
    expect(plan.legs).toHaveLength(2);
    expect(plan.legs[0]).toMatchObject({ goal: p(2, 1), touchesSwitch: true });
    expect(plan.legs[1]!.grid[2]![0]).toBe(true);
    for (const leg of plan.legs) expect(leg.path.length).toBeGreaterThan(1);
  });

  test('a Switch under the start tile is lit from the first frame: one open leg, no zero-length leg', () => {
    // The player already stands on the Switch, so nothing has to be walked to it. Closed: 10 steps round the ring.
    // Open from frame 0: left through the wrap openings (0,2) -> (8,2) -> goal (7,2) = 3 steps.
    const plan = planLegacyMenuDemoRoute({ grid: RING, bleedGates: [gateAt(1, 2)] }, [START, GOAL])!;
    expect(plan.straightSteps).toBe(10);
    expect(plan.steps).toBe(3);
    expect(stepsOf(plan)).toBe(3);
    expect(plan.gate).toMatchObject({ x: 1, y: 2 });
    expect(plan.switchLegIndex).toBe(0);
    expect(plan.legs).toHaveLength(1);
    // No leg ENDS on the Switch (the walk starts on it); the scene lights it on the first frame, and the leg is open.
    expect(plan.legs[0]).toMatchObject({ start: START, goal: GOAL, touchesSwitch: false });
    expect(plan.legs[0]!.grid[2]![0]).toBe(true);
    expect(plan.legs[0]!.path.some((point) => point.x === 0 && point.y === 2)).toBe(true);
    expect(plan.legs[0]!.path.some((point) => point.x === 8 && point.y === 2)).toBe(true);
    // With a shard in between the start leg is still open and the legs still chain without a gap.
    const withShard = planLegacyMenuDemoRoute({ grid: RING, bleedGates: [gateAt(1, 2)] }, [START, p(7, 1), GOAL])!;
    expect(withShard.switchLegIndex).toBe(0);
    expect(withShard.legs.map((leg) => leg.goal)).toEqual([p(7, 1), GOAL]);
    for (const leg of withShard.legs) {
      expect(leg.grid[2]![0]).toBe(true);
      expect(leg.path.length).toBeGreaterThan(1);
    }
  });

  test('null for fewer than two waypoints, a wall, a repeat, a wrap opening or an unreachable leg', () => {
    const maze = { grid: RING, bleedGates: [SWITCH] };
    expect(planLegacyMenuDemoRoute(maze, [START])).toBeNull();
    expect(planLegacyMenuDemoRoute(maze, [START, p(3, 1), GOAL])).toBeNull();
    expect(planLegacyMenuDemoRoute(maze, [START, p(7, 1), p(7, 1), GOAL])).toBeNull();
    // The wrap openings are walls until lit: a waypoint on one is not a floor tile of the closed grid.
    expect(planLegacyMenuDemoRoute(maze, [START, p(0, 2), GOAL])).toBeNull();
    // Cut the ring in two places and shut the wrap: start and goal are no longer connected.
    const island = RING.map((row) => [...row]);
    island[0]![4] = false;
    island[4]![4] = false;
    island[2]![0] = false;
    island[2]![8] = false;
    expect(planLegacyMenuDemoRoute({ grid: island, bleedGates: [] }, [START, GOAL])).toBeNull();
  });
});

// ---------------------------------------------------------------------------------------------------------------------
// Real generated menu mazes with a Switch and shards.
// ---------------------------------------------------------------------------------------------------------------------

interface ShardFixture { level: number; seed: number; maze: LegacyMazeSnapshot; options: LegacyShardInstallOptions; shards: LegacyPoint[] }
// 66 added with manifest v4 (the hazard seed re-rolled with the schedule version): it keeps a board whose Switch does not
// pay in the sample (L66 seed 2).
const LEVELS = [28, 36, 45, 60, 66, 72, 90];
const fixtures: ShardFixture[] = [];
const gatedShardMazes = (): ShardFixture[] => {
  if (fixtures.length > 0) {
    return fixtures;
  }
  for (const level of LEVELS) {
    let found = 0;
    for (let seed = 1; found < 3 && seed < 60; seed += 1) {
      const fixture = gatedShardFixture(level, seed);
      if (fixture !== null) {
        fixtures.push(fixture);
        found += 1;
      }
    }
  }
  if (fixtures.length === 0) {
    throw new Error('no gated menu shard fixtures');
  }
  return fixtures;
};

// A menu maze with a Switch and placed shards, or null.
const gatedShardFixture = (level: number, seed: number): ShardFixture | null => {
  const maze = runLegacyMazeGenerationJob(createLadderJobInput(level, PHONE_ASPECT, seed, undefined, 'menu'));
  if ((maze.bleedGates?.length ?? 0) === 0) {
    return null;
  }
  const options: LegacyShardInstallOptions = { mode: 'menu', level, saturationLevel: GEOMETRY_BUDGET_SATURATION_LEVEL, specs: [] };
  const run = createLegacyShardRun();
  return run.install(maze, options).status === 'placed' && run.count > 0
    ? { level, seed, maze, options, shards: [...run.describe().cells] }
    : null;
};

// Shard mazes whose Switch does not pay. The shared fixtures above held exactly one before the wrap ladder (level 90
// seed 3); the ladder's Switch placement (2026-12-09) re-rolled that maze into a payer, so the first three seeds of
// every level now all pay (measured). Searched further instead of dropping the case: seeds up to 20 hold idle mazes
// at 28, 36, 72 and 90 (measured 2026-12-09: 28 s5/s8, 36 s8/s10, 72 s8, 90 s7).
const idleFixtures: ShardFixture[] = [];
const idleShardMazes = (): ShardFixture[] => {
  if (idleFixtures.length > 0) {
    return idleFixtures;
  }
  for (const level of LEVELS) {
    for (let seed = 1; idleFixtures.length < 3 && seed <= 20; seed += 1) {
      const fixture = gatedShardFixture(level, seed);
      if (fixture !== null && planLegacyMenuDemoRoute(fixture.maze, waypointsOf(fixture))?.gate == null) {
        idleFixtures.push(fixture);
      }
    }
  }
  return idleFixtures;
};

const same = (a: LegacyPoint, b: LegacyPoint): boolean => a.x === b.x && a.y === b.y;
const waypointsOf = ({ maze, shards }: ShardFixture): LegacyPoint[] => [maze.start, ...shards, maze.goal];

const lengthOn = (grid: boolean[][], from: LegacyPoint, to: LegacyPoint): number => {
  const path = resolveLegacyBleedGateShortestPath(grid, from, to);
  if (path === null) {
    throw new Error('unreachable');
  }
  return path.length - 1;
};

// Independent oracle: price every (gate, leg) insertion with plain shortest paths, no distance-field shortcuts.
const bruteForceBest = (maze: LegacyMazeSnapshot, waypoints: readonly LegacyPoint[]): { steps: number; straight: number } => {
  const gates = maze.bleedGates ?? [];
  const closed = resolveLegacyBleedGateHiddenGrid(maze.grid, gates);
  const straight = waypoints.slice(1).reduce((sum, point, index) => sum + lengthOn(closed, waypoints[index]!, point), 0);
  let best = straight;
  for (const gate of gates) {
    const open = resolveLegacyBleedGateHiddenGrid(maze.grid, gates, new Set([bleedGateKey(gate)]));
    for (let at = 0; at < waypoints.length - 1; at += 1) {
      let total = 0;
      for (let leg = 0; leg < waypoints.length - 1; leg += 1) {
        const from = waypoints[leg]!;
        const to = waypoints[leg + 1]!;
        if (leg < at) total += lengthOn(closed, from, to);
        else if (leg === at) total += lengthOn(closed, from, gate) + lengthOn(open, gate, to);
        else total += lengthOn(open, from, to);
      }
      best = Math.min(best, total);
    }
  }
  return { steps: best, straight };
};

// Every floor tile reachable from `from` on `grid` (wrap-aware), in row-major order.
const measureReached = (grid: boolean[][], from: LegacyPoint): LegacyPoint[] => {
  const field = measureBleedGateDistanceField(grid, [from]);
  const width = grid[0]!.length;
  const out: LegacyPoint[] = [];
  field.forEach((steps, index) => {
    if (steps >= 0) out.push({ x: index % width, y: Math.floor(index / width) });
  });
  return out;
};

// One orthogonal step, or a wrap step: a border cell to the opposite border cell on the same line.
const isStep = (grid: boolean[][], a: LegacyPoint, b: LegacyPoint): boolean => {
  const dx = Math.abs(a.x - b.x);
  const dy = Math.abs(a.y - b.y);
  return dx + dy === 1 || (dy === 0 && dx === grid[0]!.length - 1) || (dx === 0 && dy === grid.length - 1);
};

describe('planLegacyMenuDemoRoute on real menu mazes with a Switch and shards', () => {
  test('the plan costs exactly the brute-force optimum, and its legs are a walk through the waypoints in order', () => {
    const cases = gatedShardMazes();
    expect(cases.length).toBeGreaterThan(5);
    for (const fixture of cases) {
      const { maze, level, seed } = fixture;
      const waypoints = waypointsOf(fixture);
      const label = `level ${level} seed ${seed}`;
      const plan = planLegacyMenuDemoRoute(maze, waypoints)!;
      expect(plan, label).not.toBeNull();
      const oracle = bruteForceBest(maze, waypoints);
      expect(plan.straightSteps, label).toBe(oracle.straight);
      expect(plan.steps, label).toBe(oracle.steps);
      expect(stepsOf(plan), label).toBe(oracle.steps);
      // The Switch is only touched when it strictly pays.
      expect(plan.gate === null, label).toBe(oracle.steps === oracle.straight);

      // The legs are contiguous, and drop the Switch stop, they end on every waypoint in order.
      expect(plan.legs[0]!.start, label).toEqual(maze.start);
      const waypointEnds = plan.legs
        .filter((leg) => !(leg.touchesSwitch && !waypoints.some((point) => same(point, leg.goal))))
        .map((leg) => leg.goal);
      expect(waypointEnds, label).toEqual(waypoints.slice(1));
      plan.legs.forEach((leg, index) => {
        if (index > 0) expect(leg.start, label).toEqual(plan.legs[index - 1]!.goal);
        expect(leg.path[0], label).toEqual(leg.start);
        expect(leg.path[leg.path.length - 1], label).toEqual(leg.goal);
        leg.path.forEach((point, at) => {
          expect(leg.grid[point.y]![point.x], label).toBe(true);
          if (at > 0) expect(isStep(leg.grid, leg.path[at - 1]!, point), label).toBe(true);
        });
      });

      // Closed up to and including the leg that touches the Switch, open after it.
      const touching = plan.legs.findIndex((leg) => leg.touchesSwitch);
      plan.legs.forEach((leg, index) => {
        expect(leg.grid === plan.grid, label).toBe(plan.gate === null || index <= touching);
      });
      if (plan.gate !== null) {
        expect(touching, label).toBeGreaterThanOrEqual(0);
        expect(plan.legs[touching]!.goal, label).toEqual({ x: plan.gate.x, y: plan.gate.y });
        const [opening] = resolveLegacyBleedGateBorderCells(plan.gate, maze.width, maze.height);
        expect(plan.grid[opening!.y]![opening!.x], label).toBe(false);
      }
    }
  }, 240000);

  test('the same optimum holds with three extra waypoints scattered over the real maze (several shards)', () => {
    let later = 0;
    let paying = 0;
    for (const fixture of gatedShardMazes()) {
      const { maze, level, seed } = fixture;
      const label = `level ${level} seed ${seed}`;
      const closed = resolveLegacyBleedGateHiddenGrid(maze.grid, maze.bleedGates ?? []);
      const gates = maze.bleedGates ?? [];
      const reached = measureReached(closed, maze.start);
      const taken = new Set([maze.start, maze.goal, ...fixture.shards, ...gates].map((point) => `${point.x},${point.y}`));
      for (const fraction of [0.15, 0.4, 0.65, 0.9]) {
        const floor = reached.filter((point) => !taken.has(`${point.x},${point.y}`));
        const picks = [0.2, 0.5, 0.8].map((share) => floor[Math.floor(floor.length * Math.min(0.999, share * fraction * 1.1))]!);
        const waypoints = [maze.start, ...picks, ...fixture.shards, maze.goal];
        if (new Set(waypoints.map((point) => `${point.x},${point.y}`)).size !== waypoints.length) continue;
        const plan = planLegacyMenuDemoRoute(maze, waypoints)!;
        const oracle = bruteForceBest(maze, waypoints);
        expect(plan.steps, label).toBe(oracle.steps);
        expect(stepsOf(plan), label).toBe(oracle.steps);
        expect(plan.gate === null, label).toBe(oracle.steps === oracle.straight);
        if (plan.gate !== null) {
          paying += 1;
          if ((plan.switchLegIndex ?? 0) > 0) later += 1;
        }
      }
    }
    expect(paying).toBeGreaterThan(0);
    // Not every optimum is "touch it first": some scattered walks wait for a later waypoint.
    expect(later).toBeGreaterThan(0);
  }, 240000);

  test('on a plain run (no shards) the plan is the pre-2026-12-07 gate route: same Switch, same steps', () => {
    for (const { maze, level, seed } of gatedShardMazes()) {
      const label = `level ${level} seed ${seed}`;
      const route = resolveLegacyBleedGateRoute(maze)!;
      const plan = planLegacyMenuDemoRoute(maze, [maze.start, maze.goal])!;
      expect(plan.steps, label).toBe(route.steps);
      expect(plan.gate === null, label).toBe(route.via === null);
      if (route.via !== null) expect(plan.gate, label).toMatchObject(route.via);
      // The episode the demo walks first ends on the Switch when the route goes through it.
      const first = createLegacyMenuDemoEpisodeForMaze(maze);
      const firstStop = route.via ?? maze.goal;
      expect(first.raster.endIndex, label).toBe((firstStop.y * maze.width) + firstStop.x);
    }
  }, 240000);

  test('the Switch pays on most shard mazes and every payer strictly beats the closed walk', () => {
    const plans = gatedShardMazes().map((fixture) => planLegacyMenuDemoRoute(fixture.maze, waypointsOf(fixture))!);
    const paying = plans.filter((plan) => plan.gate !== null);
    // Before 2026-12-07 a shard run never touched the Switch; measured over L20-L140 it pays on about 4 mazes in 5.
    expect(paying.length).toBeGreaterThan(plans.length / 2);
    for (const plan of paying) expect(plan.steps).toBeLessThan(plan.straightSteps);
  }, 240000);
});

// A step through THIS gate's wrap: from one of its two border cells to the other. A maze also carries ungated wraps that are
// open from the start; the walker takes those whenever they are shorter, so a plain "jumped more than one tile" is not it.
const isGateWrapStep = (maze: LegacyMazeSnapshot, gate: LegacyBleedGate, from: LegacyPoint, to: LegacyPoint): boolean => {
  const cells = resolveLegacyBleedGateBorderCells(gate, maze.width, maze.height);
  const onBorder = (point: LegacyPoint): boolean => cells.some((cell) => same(cell, point));
  return onBorder(from) && onBorder(to) && !same(from, to);
};

// Walks the demo frame by frame the way the scene does (the scene lights a Switch on pass-over: syncLegacyBleedGateFrame).
const driveSwitchRoute = (fixture: ShardFixture): void => {
    const { maze, options, shards, level, seed } = fixture;
    const label = `level ${level} seed ${seed}`;
    const plan = planLegacyMenuDemoRoute(maze, waypointsOf(fixture))!;
    const gate = plan.gate!;
    const run = createLegacyShardRun();
    run.install(maze, options);
    const boot = createLegacyMenuDemoBootstrap(maze, false, 0, undefined, shards);
    expect(boot.shardLegs).toBe(plan.legs.length);

    let { episode, state } = boot;
    let litAt = -1;
    let wrapAt = -1;
    let goalLockedAtFinish: boolean | null = null;
    const arrivals: string[] = [];
    const trail: LegacyPoint[] = [];
    let previous: LegacyPoint | null = null;
    for (let frame = 0; frame < 60000; frame += 1) {
      const next = advanceLegacyMenuDemoFrame(episode, state, boot.config, false, 0);
      if (next.episode) episode = next.episode;
      state = next.state;
      trail.push({ x: next.player.x, y: next.player.y });
      // The scene lights a Switch on pass-over (syncLegacyBleedGateFrame).
      if (litAt < 0 && syncLegacyBleedGatePassOver(maze, next.player, trail, frame).length > 0) litAt = frame;
      if (wrapAt < 0 && previous !== null && isGateWrapStep(maze, gate, previous, next.player)) wrapAt = frame;
      previous = { x: next.player.x, y: next.player.y };
      const arrival = run.noteArrival(next.player);
      if (arrival !== null) arrivals.push(arrival);
      if (next.state.reachedGoal && next.state.phase === 'goal-hold') {
        goalLockedAtFinish = run.goalLocked;
        expect(same(next.player, maze.goal)).toBe(true);
        break;
      }
    }
    expect(litAt, `${label}: the AI touched the Switch`).toBeGreaterThanOrEqual(0);
    expect(trail.some((point) => same(point, gate)), label).toBe(true);
    expect(wrapAt, `${label}: the AI took the wrap`).toBeGreaterThanOrEqual(0);
    expect(wrapAt, `${label}: only after the Switch was touched`).toBeGreaterThanOrEqual(litAt);
    expect(goalLockedAtFinish, label).toBe(false);
    expect(arrivals, label).toEqual([...shards.map(() => 'collected').slice(1), 'unlocked']);
};

describe('the menu demo AI drives the planned Switch route', () => {
  test('frame by frame it touches the Switch, then takes the wrap, collects every shard in order and opens the star', () => {
    const payers = gatedShardMazes().filter((candidate) => planLegacyMenuDemoRoute(candidate.maze, waypointsOf(candidate))?.gate != null);
    expect(payers.length, 'fixtures where the Switch pays').toBeGreaterThan(5);
    for (const fixture of payers) driveSwitchRoute(fixture);
  }, 240000);

  test('a Switch that does not pay is left alone: every leg is walled, the gate wrap is never taken', () => {
    const idle = idleShardMazes();
    expect(idle.length, 'fixtures where the Switch does not pay').toBeGreaterThan(0);
    for (const { maze, options, shards, level, seed } of idle) {
      const label = `level ${level} seed ${seed}`;
      const run = createLegacyShardRun();
      run.install(maze, options);
      const boot = createLegacyMenuDemoBootstrap(maze, false, 0, undefined, shards);
      expect(boot.shardLegs, label).toBe(shards.length + 1);
      let { episode, state } = boot;
      const trail: LegacyPoint[] = [];
      let previous: LegacyPoint | null = null;
      let finished = false;
      for (let frame = 0; frame < 60000 && !finished; frame += 1) {
        const next = advanceLegacyMenuDemoFrame(episode, state, boot.config, false, 0);
        if (next.episode) episode = next.episode;
        state = next.state;
        trail.push({ x: next.player.x, y: next.player.y });
        // Every leg is walled, so the gate's wrap is never crossed, even if a wrong turn happens to brush the Switch.
        if (previous !== null) for (const gate of maze.bleedGates ?? []) expect(isGateWrapStep(maze, gate, previous, next.player), label).toBe(false);
        previous = { x: next.player.x, y: next.player.y };
        run.noteArrival(next.player);
        finished = next.state.reachedGoal && next.state.phase === 'goal-hold';
      }
      expect(finished, label).toBe(true);
    }
  }, 240000);
});
