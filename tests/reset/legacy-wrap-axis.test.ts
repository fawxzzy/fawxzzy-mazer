import { describe, expect, test } from 'vitest';
import { isBleedGateLevel } from '../../src/legacy-runtime/legacyBleedGates';
import { listBleedPaths } from '../../src/legacy-runtime/legacyBleedPaths';
import {
  GEOMETRY_BUDGET_WRAP_FADE_FROM_LEVEL,
  GEOMETRY_BUDGET_WRAP_FADE_TO_LEVEL,
  resolveGeometryBudgetLoneWrapAxis,
  resolveGeometryBudgetRungCount,
  resolveGeometryBudgetWrapRungs
} from '../../src/legacy-runtime/legacyGeometryBudget';
import { generateLadderMaze, LADDER_BOARDS, seedForIndex } from '../../scripts/analysis/lib/progressionLadderSampling';

// A maze with exactly one wrap rung used to put it on the vertical column every time, so levels 10-29, the end of the
// fade and every gate level past it never had a horizontal wrap or a horizontal gate. The lone rung now takes a seeded
// axis (resolveGeometryBudgetLoneWrapAxis). Rung counts, the fade and the felt pricing are untouched.
// Wrap ladder (2026-12-09): production keeps the lone axis roll for its one-wrap rung (levels 10-29) and asks for
// two wraps from level 30 (one per axis, or both on a long axis) and both axes from level 100 (legacyWrapLadder.ts).
const SEEDS = Array.from({ length: 400 }, (_, index) => seedForIndex(index));
const range = (from: number, to: number): number[] => Array.from({ length: to - from + 1 }, (_, index) => from + index);

describe('the lone wrap axis is a seeded, even, deterministic roll', () => {
  test('a pure function of (level, seed) that lands on both axes, close to even, at every level it can matter', () => {
    for (const level of [10, 20, 29, 100, 110, 120, 125, 130, 139, 140, 170, 250, 1_000]) {
      const axes = SEEDS.map((seed) => resolveGeometryBudgetLoneWrapAxis(level, seed));
      expect(axes).toEqual(SEEDS.map((seed) => resolveGeometryBudgetLoneWrapAxis(level, seed)));
      const horizontal = axes.filter((axis) => axis === 'horizontal').length / axes.length;
      expect(horizontal, `level ${level}`).toBeGreaterThan(0.4);
      expect(horizontal, `level ${level}`).toBeLessThan(0.6);
    }
  });

  test('it does not move the rung roll: counts are exactly what they were (band, fade, none past the fade)', () => {
    for (const seed of SEEDS.slice(0, 40)) {
      for (const level of [2, 9, 10, 29]) {
        expect(resolveGeometryBudgetWrapRungs(level, seed)).toBe(resolveGeometryBudgetRungCount(level));
      }
      expect(resolveGeometryBudgetWrapRungs(30, seed)).toBe(2);
      expect(resolveGeometryBudgetWrapRungs(GEOMETRY_BUDGET_WRAP_FADE_TO_LEVEL, seed)).toBe(0);
    }
    expect(resolveGeometryBudgetRungCount(10)).toBe(1);
    expect(resolveGeometryBudgetRungCount(29)).toBe(1);
  });
});

describe('generated mazes: a lone wrap lands on its rolled axis, on both boards', () => {
  test('levels 10-29 (one rung): the corridor sits on the rolled axis and both axes occur', () => {
    const seen = new Set<string>();
    let lone = 0;
    for (const board of LADDER_BOARDS) {
      for (const level of [10, 12, 15, 18, 21, 24, 27, 29]) {
        for (let index = 0; index < 4; index += 1) {
          const seed = seedForIndex(index);
          const maze = generateLadderMaze(level, board, seed);
          if (maze.wrapStats?.rungs !== 1) { continue; }
          lone += 1;
          const axis = resolveGeometryBudgetLoneWrapAxis(level, seed);
          const label = `${board.name} ${level} ${index} ${axis}`;
          const required = maze.generation!.profile.requiredOppositeBorderConnections;
          expect(required, label).toEqual({ horizontal: axis === 'horizontal', vertical: axis === 'vertical' });
          expect(maze.wrapTopologyDiagnostics![axis].requiredSatisfied, label).toBe(true);
          expect(listBleedPaths(maze.grid).some((path) => path.axis === axis), label).toBe(true);
          seen.add(axis);
        }
      }
    }
    expect(lone).toBeGreaterThanOrEqual(40);
    expect([...seen].sort()).toEqual(['horizontal', 'vertical']);
  }, 180_000);

  test('the same level and seed give the same maze whichever axis was rolled', () => {
    for (const board of LADDER_BOARDS) {
      for (const level of [15, 125]) {
        for (let index = 0; index < 3; index += 1) {
          const seed = seedForIndex(index);
          const first = generateLadderMaze(level, board, seed);
          const again = generateLadderMaze(level, board, seed);
          expect(JSON.stringify(again.grid), `${board.name} ${level} ${index}`).toBe(JSON.stringify(first.grid));
          expect(again.bleedGates ?? [], `${board.name} ${level} ${index}`).toEqual(first.bleedGates ?? []);
        }
      }
    }
  }, 120_000);
});

describe('generated mazes: warp gates now come on both axes where a lone wrap is all a level owns', () => {
  const sweepGates = (levels: number[], seedsPerLevel: number): { axes: Set<string>; gates: number; mismatched: string[] } => {
    const axes = new Set<string>();
    const mismatched: string[] = [];
    let gates = 0;
    for (const board of LADDER_BOARDS) {
      for (const level of levels.filter((candidate) => isBleedGateLevel(candidate))) {
        for (let index = 0; index < seedsPerLevel; index += 1) {
          const seed = seedForIndex(index);
          const gate = generateLadderMaze(level, board, seed).bleedGates?.[0];
          if (!gate) { continue; }
          gates += 1;
          axes.add(gate.axis);
          // One wrap owned, so the gate guards exactly the rolled corridor.
          if (resolveGeometryBudgetWrapRungs(level, seed) <= 1 && gate.axis !== resolveGeometryBudgetLoneWrapAxis(level, seed)) {
            mismatched.push(`${board.name} ${level} ${index} gate ${gate.axis}`);
          }
        }
      }
    }
    return { axes, gates, mismatched };
  };

  test('levels 20-29 (the band owns one rung): gates on the horizontal and the vertical wrap', () => {
    const result = sweepGates(range(20, 29), 4);
    expect(result.gates).toBeGreaterThanOrEqual(10);
    expect([...result.axes].sort()).toEqual(['horizontal', 'vertical']);
    expect(result.mismatched).toEqual([]);
  }, 180_000);

  // Wrap ladder (2026-12-09): past the old fade end a maze owns the ladder's 3 wraps (both axes), not the one wrap the
  // MAZER-GEN-031 gate floor used to keep, so a gate guards a corridor on an axis the maze owns rather than the rolled
  // lone axis. The old "the fade tail keeps a lone wrap" test went with the fade: from level 100 the ladder asks for
  // both axes on every board.
  test('gate levels past the old fade end (the ladder owns both axes): gates on both axes, each on an axis the maze owns', () => {
    const axes = new Set<string>();
    const unowned: string[] = [];
    let gates = 0;
    for (const board of LADDER_BOARDS) {
      for (const level of range(GEOMETRY_BUDGET_WRAP_FADE_TO_LEVEL, GEOMETRY_BUDGET_WRAP_FADE_TO_LEVEL + 60).filter((candidate) => isBleedGateLevel(candidate))) {
        for (let index = 0; index < 2; index += 1) {
          const maze = generateLadderMaze(level, board, seedForIndex(index));
          const owned = new Set(listBleedPaths(maze.grid).map((path) => path.axis));
          for (const gate of maze.bleedGates ?? []) {
            gates += 1;
            axes.add(gate.axis);
            if (!owned.has(gate.axis)) { unowned.push(`${board.name} ${level} ${index} gate ${gate.axis}`); }
          }
        }
      }
    }
    expect(gates).toBeGreaterThanOrEqual(10);
    expect([...axes].sort()).toEqual(['horizontal', 'vertical']);
    expect(unowned).toEqual([]);
  }, 300_000);

  test('levels from 100 ask for both axes on both boards (the ladder replaced the fade tail lone wrap)', () => {
    for (const board of LADDER_BOARDS) {
      for (const level of [GEOMETRY_BUDGET_WRAP_FADE_FROM_LEVEL, GEOMETRY_BUDGET_WRAP_FADE_FROM_LEVEL + 20, GEOMETRY_BUDGET_WRAP_FADE_TO_LEVEL - 1]) {
        const maze = generateLadderMaze(level, board, seedForIndex(0));
        const label = `${board.name} ${level}`;
        expect(maze.generation!.profile.requiredOppositeBorderConnections, label).toEqual({ horizontal: true, vertical: true });
        const owned = new Set(listBleedPaths(maze.grid).map((path) => path.axis));
        expect([...owned].sort(), label).toEqual(['horizontal', 'vertical']);
      }
    }
  }, 120_000);
});
