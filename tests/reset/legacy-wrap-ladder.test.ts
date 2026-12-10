import { describe, expect, test } from 'vitest';
import {
  countWrapLadderShape,
  reduceWrapLadderShape,
  resolveSwitchLadderCap,
  resolveWrapLadderCount,
  resolveWrapLadderShape,
  WRAP_LADDER_LONG_AXIS_PAIR_PERMILLE
} from '../../src/legacy-runtime/legacyWrapLadder';
import { BLEED_LARGE_AXIS_LENGTH } from '../../src/legacy-runtime/legacyBleedPaths';
import {
  BLEED_GATE_MAX_PER_MAZE,
  isBleedGateLevel,
  measureBleedGateDistanceField,
  placeLegacyBleedGate,
  placeLegacyBleedGateSet,
  resolveLegacyBleedGateHiddenGrid,
  resolveLegacyBleedGateRoute
} from '../../src/legacy-runtime/legacyBleedGates';
import { bleedGateKey, resolveLegacyBleedGateBorderCells } from '../../src/legacy-runtime/legacyBleedGateState';
import type { LegacyMazeSnapshot } from '../../src/legacy-runtime/legacyMaze';
import { LADDER_BOARDS, generateLadderMaze, seedForIndex } from '../../scripts/analysis/lib/progressionLadderSampling';

// Zac's pick 11B (2026-12-09): wraps 1/2/3/4 from L10/30/100/200; Switch cap 1/2/3/4 from L20/100/200/300.
describe('wrap ladder (pick 11B)', () => {
  test('wrap count steps by level', () => {
    const table: Array<[number, number]> = [[1, 0], [9, 0], [10, 1], [29, 1], [30, 2], [60, 2], [99, 2], [100, 3], [199, 3], [200, 4], [600, 4], [5000, 4]];
    for (const [level, wraps] of table) {
      expect(resolveWrapLadderCount(level), `L${level}`).toBe(wraps);
    }
  });

  test('Switch cap steps by level', () => {
    const table: Array<[number, number]> = [[10, 0], [19, 0], [20, 1], [99, 1], [100, 2], [199, 2], [200, 3], [299, 3], [300, 4], [1000, 4]];
    for (const [level, cap] of table) {
      expect(resolveSwitchLadderCap(level), `L${level}`).toBe(cap);
    }
  });

  test('one wrap sits on one axis', () => {
    for (let seed = 1; seed <= 40; seed += 1) {
      const shape = resolveWrapLadderShape(10, seed, 15, 33);
      expect(countWrapLadderShape(shape)).toBe(1);
      expect(Math.max(shape.horizontal, shape.vertical)).toBe(1);
    }
  });

  test('two wraps: one per axis, both on the long axis about 30% of the time when it is >= 41', () => {
    let doubled = 0;
    const seeds = 400;
    for (let seed = 1; seed <= seeds; seed += 1) {
      const shape = resolveWrapLadderShape(30, seed * 7919, 19, 41);
      expect(countWrapLadderShape(shape)).toBe(2);
      expect(shape.vertical).toBeLessThanOrEqual(1);
      if (shape.horizontal === 2) { doubled += 1; }
    }
    const permille = (doubled * 1000) / seeds;
    expect(Math.abs(permille - WRAP_LADDER_LONG_AXIS_PAIR_PERMILLE)).toBeLessThan(80);
  });

  test('two wraps never double a short long axis', () => {
    for (let seed = 1; seed <= 200; seed += 1) {
      expect(resolveWrapLadderShape(60, seed, 21, BLEED_LARGE_AXIS_LENGTH - 2)).toEqual({ horizontal: 1, vertical: 1 });
      // Landscape desktop board: the long axis is the width, so a doubled pair is vertical.
      const wide = resolveWrapLadderShape(60, seed, 45, 27);
      expect(wide.horizontal).toBeLessThanOrEqual(1);
    }
  });

  test('three wraps double the large axis; neither large caps at two', () => {
    for (let seed = 1; seed <= 100; seed += 1) {
      expect(resolveWrapLadderShape(150, seed, 23, 51)).toEqual({ horizontal: 2, vertical: 1 });
      expect(resolveWrapLadderShape(150, seed, 47, 25)).toEqual({ horizontal: 1, vertical: 2 });
      expect(resolveWrapLadderShape(150, seed, 29, 37)).toEqual({ horizontal: 1, vertical: 1 });
      const both = resolveWrapLadderShape(150, seed, 47, 67);
      expect(countWrapLadderShape(both)).toBe(3);
    }
  });

  test('four wraps need both axes >= 41, otherwise cap at three (or two)', () => {
    for (let seed = 1; seed <= 100; seed += 1) {
      expect(resolveWrapLadderShape(250, seed, 41, 41)).toEqual({ horizontal: 2, vertical: 2 });
      expect(resolveWrapLadderShape(250, seed, 37, 81)).toEqual({ horizontal: 2, vertical: 1 });
      expect(resolveWrapLadderShape(250, seed, 69, 31)).toEqual({ horizontal: 1, vertical: 2 });
      expect(resolveWrapLadderShape(250, seed, 33, 33)).toEqual({ horizontal: 1, vertical: 1 });
    }
  });

  test('step-down drops one wrap at a time and never below one', () => {
    // Four (both axes large) keep the long axis pair; the board height is the horizontal axis length.
    expect(reduceWrapLadderShape({ horizontal: 2, vertical: 2 }, 250, 1, 41, 67)).toEqual({ horizontal: 2, vertical: 1 });
    expect(reduceWrapLadderShape({ horizontal: 2, vertical: 2 }, 250, 1, 67, 41)).toEqual({ horizontal: 1, vertical: 2 });
    expect(reduceWrapLadderShape({ horizontal: 2, vertical: 1 }, 150, 1, 23, 51)).toEqual({ horizontal: 1, vertical: 1 });
    expect(reduceWrapLadderShape({ horizontal: 1, vertical: 2 }, 150, 1, 47, 25)).toEqual({ horizontal: 1, vertical: 1 });
    expect(reduceWrapLadderShape({ horizontal: 2, vertical: 0 }, 60, 1, 19, 41)).toEqual({ horizontal: 1, vertical: 0 });
    expect(reduceWrapLadderShape({ horizontal: 0, vertical: 2 }, 60, 1, 45, 27)).toEqual({ horizontal: 0, vertical: 1 });
    for (let seed = 1; seed <= 40; seed += 1) {
      const lone = reduceWrapLadderShape({ horizontal: 1, vertical: 1 }, 60, seed, 21, 45);
      expect(countWrapLadderShape(lone)).toBe(1);
      expect(reduceWrapLadderShape(lone, 60, seed, 21, 45)).toEqual(lone);
      // Every shape the ladder asks for steps down to exactly one wrap fewer.
      for (const [width, height] of [[21, 45], [45, 27], [47, 67], [29, 37]] as const) {
        const shape = resolveWrapLadderShape(250, seed, width, height);
        const reduced = reduceWrapLadderShape(shape, 250, seed, width, height);
        expect(countWrapLadderShape(reduced)).toBe(Math.max(1, countWrapLadderShape(shape) - 1));
        expect(reduced.horizontal).toBeLessThanOrEqual(shape.horizontal);
        expect(reduced.vertical).toBeLessThanOrEqual(shape.vertical);
      }
    }
  });

  test('pure: same inputs give the same shape', () => {
    for (let seed = 1; seed <= 50; seed += 1) {
      expect(resolveWrapLadderShape(120, seed, 47, 67)).toEqual(resolveWrapLadderShape(120, seed, 47, 67));
    }
  });
});

const reachedCount = (field: Int32Array): number => field.reduce((count, value) => count + (value >= 0 ? 1 : 0), 0);
const gateLevelsFrom = (from: number, count: number): number[] => {
  const levels: number[] = [];
  for (let level = from; levels.length < count; level += 1) {
    if (isBleedGateLevel(level)) { levels.push(level); }
  }
  return levels;
};

// Switch k guards wrap k (pick 11B). Generated on the real ladder (both frozen boards) at gate levels where the cap
// allows 3 and 4 Switches. The cap is a ceiling, not a promise: measured here (6 seeds x levels 200-204 and 300 x
// both boards) most gate-level mazes carry 1 Switch and about 1 in 10 carries 2, because a further Switch needs a
// wrap whose hiding strands no floor and a tile that pays for its detour, and the base search takes a clean landing
// short of the cap after 4 bases (build time). So the sample is wide enough to hold several multi-Switch mazes.
describe('wrap ladder: several Switches on one maze', () => {
  const mazes = (() => {
    const built: LegacyMazeSnapshot[] = [];
    for (const board of LADDER_BOARDS) {
      for (const level of [...gateLevelsFrom(200, 3), 300]) {
        for (let index = 0; index < 6; index += 1) {
          built.push(generateLadderMaze(level, board, seedForIndex(index)) as LegacyMazeSnapshot);
        }
      }
    }
    return built;
  })();

  test('every Switch is reachable with every Switch unlit, on its own tile, and hiding every guarded wrap strands no floor', () => {
    let multi = 0;
    for (const maze of mazes) {
      const gates = maze.bleedGates ?? [];
      if (gates.length === 0) { continue; }
      if (gates.length > 1) { multi += 1; }
      expect(gates.length).toBeLessThanOrEqual(BLEED_GATE_MAX_PER_MAZE);
      expect(new Set(gates.map((gate) => `${gate.x},${gate.y}`)).size).toBe(gates.length);
      expect(new Set(gates.map((gate) => `${gate.axis}:${gate.line}`)).size).toBe(gates.length);
      const borders = gates.flatMap((gate) => resolveLegacyBleedGateBorderCells(gate, maze.width, maze.height));
      for (const gate of gates) {
        expect(borders.some((cell) => cell.x === gate.x && cell.y === gate.y)).toBe(false);
      }
      const open = measureBleedGateDistanceField(maze.grid, [maze.start]);
      const hidden = measureBleedGateDistanceField(resolveLegacyBleedGateHiddenGrid(maze.grid, gates), [maze.start]);
      expect(reachedCount(hidden)).toBe(reachedCount(open) - (2 * gates.length));
      expect(hidden[(maze.goal.y * maze.width) + maze.goal.x]!).toBeGreaterThan(0);
      for (const gate of gates) {
        expect(hidden[(gate.y * maze.width) + gate.x]!).toBeGreaterThan(0);
        expect(gate.gatedSaving).toBeGreaterThan(0);
        expect(gate.ungatedSaving).toBeGreaterThanOrEqual(gate.gatedSaving);
      }
      // The recorded set lands again, in order, from its own hints.
      expect(placeLegacyBleedGateSet(maze, gates.length, gates)?.map((placement) => placement.gate)).toEqual(gates);
    }
    expect(multi).toBeGreaterThan(2);
  }, 180_000);

  test('the gate-aware route lies between the all-open route and the all-hidden route, and lighting every Switch opens it all', () => {
    let checked = 0;
    for (const maze of mazes) {
      const gates = maze.bleedGates ?? [];
      if (gates.length < 2) { continue; }
      const goal = (maze.goal.y * maze.width) + maze.goal.x;
      const openSteps = measureBleedGateDistanceField(maze.grid, [maze.start])[goal]!;
      const hiddenSteps = measureBleedGateDistanceField(resolveLegacyBleedGateHiddenGrid(maze.grid, gates), [maze.start])[goal]!;
      const route = resolveLegacyBleedGateRoute(maze)!;
      expect(route.steps).toBeGreaterThanOrEqual(openSteps);
      expect(route.steps).toBeLessThanOrEqual(hiddenSteps);
      const lit = new Set(gates.map((gate) => bleedGateKey(gate)));
      expect(resolveLegacyBleedGateRoute(maze, lit)).toEqual({ via: null, steps: openSteps });
      checked += 1;
    }
    expect(checked).toBeGreaterThan(2);
  });

  test('one Switch is exactly the single-gate pick', () => {
    for (const maze of mazes) {
      const single = placeLegacyBleedGate(maze);
      const set = placeLegacyBleedGateSet(maze, 1) ?? [];
      expect(set.length).toBe(single === null ? 0 : 1);
      if (single !== null) { expect(set[0]!.gate).toEqual(single.gate); }
    }
  });
});
