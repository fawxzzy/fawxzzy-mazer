import { describe, expect, it } from 'vitest';
import {
  countLegacyMazeRevealOrderSummaryComputes,
  summarizeLegacyMazeRevealOrder
} from '../../src/legacy-runtime/legacyAnimationCadence';
import type { LegacyMazeSnapshot, LegacyPoint } from '../../src/legacy-runtime/legacyMaze';
import {
  countLegacyDiagnosticsComplexityComputes,
  createEmptyLegacyProgressionState,
  resolveLegacyMazeComplexity,
  summarizeLegacyProgressionDiagnostics
} from '../../src/legacy-runtime/legacyProgression';
import { createStampedMemo } from '../../src/legacy-runtime/stampedMemo';

// MAZER-PERF-018: the production diagnostics publisher recomputed two O(maze) summaries every 1.5 s for a maze that only
// changes between levels. These tests pin that the memo returns exactly what a fresh computation returns, computes once
// per maze, and recomputes the moment an input it depends on is swapped or resized.

const pt = (x: number, y: number): LegacyPoint => ({ x, y });

// A 25 x 51 serpentine (the phone board): rows 1, 3, 5... are corridors joined at alternating ends.
const buildSerpentine = (): { grid: boolean[][]; solutionPath: LegacyPoint[]; order: LegacyPoint[] } => {
  const width = 25;
  const height = 51;
  const grid = Array.from({ length: height }, () => Array.from({ length: width }, () => false));
  const solutionPath: LegacyPoint[] = [];
  for (let row = 1; row < height - 1; row += 2) {
    const leftToRight = ((row - 1) / 2) % 2 === 0;
    for (let i = 1; i < width - 1; i += 1) {
      const x = leftToRight ? i : width - 1 - i;
      grid[row]![x] = true;
      solutionPath.push(pt(x, row));
    }
    if (row + 2 < height) {
      const x = leftToRight ? width - 2 : 1;
      grid[row + 1]![x] = true;
      solutionPath.push(pt(x, row + 1));
    }
  }
  const order: LegacyPoint[] = [];
  for (let y = 0; y < height; y += 1) {
    for (let x = 0; x < width; x += 1) {
      if (grid[y]![x]) order.push(pt(x, y));
    }
  }
  return { grid, solutionPath, order };
};

const buildMaze = (): LegacyMazeSnapshot => {
  const { grid, solutionPath } = buildSerpentine();
  return {
    source: 'play-generated',
    width: 25,
    height: 51,
    grid,
    start: solutionPath[0]!,
    goal: solutionPath[solutionPath.length - 1]!,
    solutionPath,
    seed: 917,
    routeQualityStats: {
      bypassableRouteBands: 3,
      bypassableSolutionEdges: 5,
      meaningfulBypassableRouteBands: 2,
      meaningfulBypassableSolutionEdges: 3,
      minimumMeaningfulDetour: 3,
      routeQuality: 'multi-route',
      sampledSolutionEdges: 12
    },
    shortcutStats: {
      requested: 8,
      attempts: 10,
      created: 4,
      wallArrayEntries: 18,
      uniqueWallCandidates: 12,
      exhaustedWallArray: false
    },
    shortcutsCreated: 4,
    pathBuilderStats: {
      acceptedCheckpoints: 9,
      backtracks: 2,
      deterministicSafetyStart: false,
      exhaustedCheckpoints: true,
      longestPathLength: 13,
      pathTiles: 13,
      requestedCheckpoints: 9,
      topology: 'legacy-checkpoint-path-builder',
      wallArrayEntries: 12
    }
  } as LegacyMazeSnapshot;
};

describe('stamped memo (MAZER-PERF-018)', () => {
  it('computes once per key and stamp, and hands out a fresh copy each time', () => {
    let computes = 0;
    const memo = createStampedMemo(
      (key: { n: number }, _arg: undefined) => { computes += 1; return { doubled: key.n * 2 }; },
      (key) => [key.n]
    );
    const key = { n: 4 };
    const first = memo.resolve(key, undefined);
    first.doubled = 999; // a caller editing its copy must not leak into the next answer
    for (let i = 0; i < 1000; i += 1) expect(memo.resolve(key, undefined)).toEqual({ doubled: 8 });
    expect(computes).toBe(1);
    expect(memo.computeCount).toBe(1);
  });

  it('recomputes when the stamp changes and keeps separate keys separate', () => {
    let computes = 0;
    const memo = createStampedMemo(
      (key: { n: number }, _arg: undefined) => { computes += 1; return { value: key.n }; },
      (key) => [key.n]
    );
    const a = { n: 1 };
    const b = { n: 10 };
    expect(memo.resolve(a, undefined)).toEqual({ value: 1 });
    expect(memo.resolve(b, undefined)).toEqual({ value: 10 });
    expect(memo.resolve(a, undefined)).toEqual({ value: 1 });
    expect(computes).toBe(2);
    a.n = 2; // the stamped field changed in place
    expect(memo.resolve(a, undefined)).toEqual({ value: 2 });
    expect(computes).toBe(3);
  });
});

describe('reveal-order summary memo (MAZER-PERF-018)', () => {
  it('returns exactly what a fresh computation returns, computed once however often it is asked', () => {
    const { order, solutionPath } = buildSerpentine();
    const before = countLegacyMazeRevealOrderSummaryComputes();
    const first = summarizeLegacyMazeRevealOrder(order, solutionPath);
    for (let i = 0; i < 500; i += 1) expect(summarizeLegacyMazeRevealOrder(order, solutionPath)).toEqual(first);
    expect(countLegacyMazeRevealOrderSummaryComputes() - before).toBe(1);
    // Equal inputs under new identities are computed independently and must agree.
    const fresh = summarizeLegacyMazeRevealOrder([...order], [...solutionPath]);
    expect(countLegacyMazeRevealOrderSummaryComputes() - before).toBe(2);
    expect(fresh).toEqual(first);
    // The serpentine is raster order with the solution being every tile: nothing precedes it, nothing is prevented.
    expect(first.tileCount).toBe(order.length);
    expect(first.solutionCompletedAtIndex).toBe(order.length - 1);
  });

  it('recomputes when the solution path is replaced or resized', () => {
    const { order, solutionPath } = buildSerpentine();
    const before = countLegacyMazeRevealOrderSummaryComputes();
    const full = summarizeLegacyMazeRevealOrder(order, solutionPath);
    const shorter = summarizeLegacyMazeRevealOrder(order, solutionPath.slice(0, 10));
    expect(countLegacyMazeRevealOrderSummaryComputes() - before).toBe(2);
    expect(shorter).not.toEqual(full);
    expect(shorter.solutionCompletedAtIndex).not.toBe(full.solutionCompletedAtIndex);
    // Same array grown in place (length is in the stamp).
    const grown = solutionPath.slice(0, 5);
    const small = summarizeLegacyMazeRevealOrder(order, grown);
    grown.push(...solutionPath.slice(5, 12));
    const bigger = summarizeLegacyMazeRevealOrder(order, grown);
    expect(bigger.solutionPrefixLength).toBeGreaterThanOrEqual(small.solutionPrefixLength);
    expect(countLegacyMazeRevealOrderSummaryComputes() - before).toBe(4);
  });
});

describe('progression diagnostics complexity memo (MAZER-PERF-018)', () => {
  it('reports the same complexity as the direct computation and computes once per maze', () => {
    const maze = buildMaze();
    const state = createEmptyLegacyProgressionState();
    const direct = resolveLegacyMazeComplexity(maze);
    const before = countLegacyDiagnosticsComplexityComputes();
    const first = summarizeLegacyProgressionDiagnostics(state, 'player', maze);
    expect(first.complexity).toEqual(direct);
    for (let i = 0; i < 300; i += 1) {
      expect(summarizeLegacyProgressionDiagnostics(state, 'player', maze).complexity).toEqual(direct);
    }
    expect(countLegacyDiagnosticsComplexityComputes() - before).toBe(1);
  });

  it('still follows the track and state: only the maze-sized part is reused', () => {
    const maze = buildMaze();
    const state = createEmptyLegacyProgressionState();
    const before = countLegacyDiagnosticsComplexityComputes();
    const player = summarizeLegacyProgressionDiagnostics(state, 'player', maze);
    const runner = summarizeLegacyProgressionDiagnostics(state, 'ai-runner', maze);
    expect(player.activeTrackId).toBe('player');
    expect(runner.activeTrackId).toBe('ai-runner');
    expect(countLegacyDiagnosticsComplexityComputes() - before).toBe(1);
    // A whole diagnostics object equals one computed for an equal maze that is a different object.
    const clone = structuredClone(maze);
    const fromClone = summarizeLegacyProgressionDiagnostics(state, 'player', clone);
    expect(countLegacyDiagnosticsComplexityComputes() - before).toBe(2);
    expect(fromClone).toEqual(player);
  });

  it('does not share a result object between calls', () => {
    const maze = buildMaze();
    const state = createEmptyLegacyProgressionState();
    const first = summarizeLegacyProgressionDiagnostics(state, 'player', maze);
    const total = first.complexity.total;
    first.complexity.total = -1;
    expect(summarizeLegacyProgressionDiagnostics(state, 'player', maze).complexity.total).toBe(total);
  });

  it('recomputes when a field the breakdown reads is swapped on the same maze object', () => {
    const maze = buildMaze();
    const state = createEmptyLegacyProgressionState();
    const before = countLegacyDiagnosticsComplexityComputes();
    const full = summarizeLegacyProgressionDiagnostics(state, 'player', maze).complexity;
    maze.solutionPath = maze.solutionPath.slice(0, 40);
    const shorter = summarizeLegacyProgressionDiagnostics(state, 'player', maze).complexity;
    expect(shorter.solutionScore).toBeLessThan(full.solutionScore);
    expect(shorter).toEqual(resolveLegacyMazeComplexity(maze));
    maze.shortcutsCreated = 40;
    const shortcuts = summarizeLegacyProgressionDiagnostics(state, 'player', maze).complexity;
    expect(shortcuts.shortcutScore).toBeGreaterThan(shorter.shortcutScore);
    expect(shortcuts).toEqual(resolveLegacyMazeComplexity(maze));
    expect(countLegacyDiagnosticsComplexityComputes() - before).toBe(3);
  });
});
