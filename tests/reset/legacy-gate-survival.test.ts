// MAZER-GEN-031: gates survive past level 140. The wrap fade took every wrap away by level 140 and a gate hides a
// wrap, so the gate puzzle used to end there. A gate level now keeps a wrap for its gate to guard, the maze search keeps
// trying until a base lands with a gate, and the GEN-030 quality pass runs on gate levels edit by edit without moving
// the gate's saving. Figures below are measured on the real ladder generator (scripts/analysis/gate-survival-report.ts).
//
// Measured before / after on origin/main 56043a17 (phone | desktop, 2 seeds per gate level, every 3rd level;
// gated = share of gate-level mazes carrying a gate; the cadence keys on min(level, 288), so every level from 288
// up shares one roll):
//   levels 100-139   gated 0.35 | 0.42 -> 0.89 | 1.00   max short dead ends in a maze 6 | 12 -> 3 | 3
//   levels 140-199   gated 0.00 | 0.00 -> 0.78 | 0.94   saving mean 14.5 | 15.8
//   levels 200-282   gated 0.00 | 0.00 -> 0.50 | 0.93   saving mean 12.1 | 13.6
//   levels 283-600   unchanged: a wrap there gave gated 0.28 | 0.25 at saving 1 only (the felt ceiling leaves a gate
//                    one step of saving) and cost the level its 905 reverse floor, so the floor stopped at 282.
//
// Wrap ladder (2026-12-09, Zac's pick 11B; legacyWrapLadder.ts): production mazes take their wraps from the ladder
// (1 from level 10 up to 4 from level 200), gate levels carry up to 1/2/3/4 Switches from levels 20/100/200/300, and
// the Switch cadence keys on the player's real level (it used to stop at LAST_BUDGET_LEVEL, so every level from 288
// shared one roll). The level-283 wall is gone: the felt ceiling grows by an allowance per wrap
// (resolveGeometryBudgetWrapCeilingAllowance), so a wrapped maze at the top of the ladder lands with gates that save
// real steps, and a wrapped maze is held to the wrap reverse floor (371 at the top) instead of the plain 905. That
// choice is an ASSUMPTION flagged for Zac in the wrap ladder PR (MAZER-GEN-032).
import { readFileSync } from 'node:fs';
import { describe, expect, test } from 'vitest';
import { isBleedGateLevel, placeLegacyBleedGateWithHint } from '../../src/legacy-runtime/legacyBleedGates';
import {
  GEOMETRY_BUDGET_FELT_SATURATION_LEVEL,
  GEOMETRY_BUDGET_WRAP_FADE_FROM_LEVEL,
  GEOMETRY_BUDGET_WRAP_FADE_TO_LEVEL,
  LAST_BUDGET_LEVEL,
  resolveGeometryBudgetGateSearch,
  resolveGeometryBudgetGateWrapFloor,
  resolveGeometryBudgetReverseFloor,
  resolveGeometryBudgetTarget
} from '../../src/legacy-runtime/legacyGeometryBudget';
import { measurePricedFeltSteps } from '../../src/legacy-runtime/legacyMazeFeltDifficulty';
import type { LegacyMazeSnapshot } from '../../src/legacy-runtime/legacyMaze';
import { LADDER_BOARDS, generateLadderMaze, hashLadderMaze, seedForIndex } from '../../scripts/analysis/lib/progressionLadderSampling';
import { sweepGateSurvival } from '../../scripts/analysis/lib/gateSurvivalSweep';

const FROM = GEOMETRY_BUDGET_WRAP_FADE_FROM_LEVEL;
const TO = GEOMETRY_BUDGET_WRAP_FADE_TO_LEVEL;
const range = (from: number, to: number, step: number): number[] => {
  const levels: number[] = [];
  for (let level = from; level <= to; level += step) { levels.push(level); }
  return levels;
};
// Wrap ladder: the generator keys the cadence on the player's level (no longer capped at LAST_BUDGET_LEVEL).
const isGateBudgetLevel = (level: number): boolean => isBleedGateLevel(level);

const golden = JSON.parse(readFileSync(new URL('../fixtures/progression-ladder-golden.v1.json', import.meta.url), 'utf8')) as {
  seed: number;
  hashes: Record<string, Record<string, string>>;
};

describe('MAZER-GEN-031: the gate wrap floor', () => {
  test('a gate level owns at least one wrap corridor from the fade start; no other level gains a rung', () => {
    expect(resolveGeometryBudgetGateWrapFloor(FROM - 1, true)).toBe(0);
    expect(resolveGeometryBudgetGateWrapFloor(FROM, true)).toBe(1);
    expect(resolveGeometryBudgetGateWrapFloor(TO + 50, true)).toBe(1);
    expect(resolveGeometryBudgetGateWrapFloor(GEOMETRY_BUDGET_FELT_SATURATION_LEVEL - 1, true)).toBe(1);
    // Wrap ladder: the floor used to stop at the felt saturation level (the felt ceiling left a gate one step of saving
    // there). The ceiling now grows per wrap, so the floor runs on to the end of the ladder.
    expect(resolveGeometryBudgetGateWrapFloor(GEOMETRY_BUDGET_FELT_SATURATION_LEVEL, true)).toBe(1);
    expect(resolveGeometryBudgetGateWrapFloor(LAST_BUDGET_LEVEL, true)).toBe(1);
    expect(resolveGeometryBudgetGateWrapFloor(1_000, true)).toBe(1);
    expect(resolveGeometryBudgetGateWrapFloor(TO + 50, false)).toBe(0);
    expect(resolveGeometryBudgetGateWrapFloor(FROM, false)).toBe(0);
  });

  test('MAZER-GEN-033: a gate level searches for a gated base below the fade start whenever it has a wrap; nothing else changes', () => {
    // Below the fade start: the search follows the maze's wraps (no wrap, nothing to guard).
    expect(resolveGeometryBudgetGateSearch(20, true, 1)).toBe(true);
    expect(resolveGeometryBudgetGateSearch(FROM - 1, true, 2)).toBe(true);
    expect(resolveGeometryBudgetGateSearch(FROM - 1, true, 0)).toBe(false);
    expect(resolveGeometryBudgetGateSearch(FROM - 1, false, 2)).toBe(false);
    // From the fade start it is exactly the GEN-031 wrap floor, whatever the roll.
    for (const level of [FROM, TO, TO + 50, GEOMETRY_BUDGET_FELT_SATURATION_LEVEL - 1, GEOMETRY_BUDGET_FELT_SATURATION_LEVEL, LAST_BUDGET_LEVEL, 1_000]) {
      for (const rungs of [0, 1, 2]) {
        for (const gate of [true, false]) {
          expect(resolveGeometryBudgetGateSearch(level, gate, rungs), `${level} ${rungs} ${gate}`).toBe(resolveGeometryBudgetGateWrapFloor(level, gate) > 0);
        }
      }
    }
  });
});

// MAZER-GEN-033: gate levels below level 100 used to take the first base that landed in its window, gate or not, so
// only about half of them carried a gate. They now search like the levels past the fade (wrapped bases for 20 of the 24
// tries, a gateless landing ranked below a gated one). Measured on origin/main 95af9468, before -> after (phone |
// desktop, 4 seeds per gate level, every level 20-99, scripts/analysis/gate-survival-report.ts):
//   gated 0.53 | 0.54 -> 0.94 | 0.99   saving mean 12.5 | 15.6 -> 12.2 | 14.0   short dead ends mean 0.63 | 0.64 -> 0.73 | 0.68,
//   max 5 | 5 both before and after, wraps kept 1.00. Cadence, levels 100 and up and every non-gate level are unchanged.
describe('MAZER-GEN-033: gate levels below level 100 carry their gate (both frozen boards)', () => {
  // [from, to, step, minGatedShare, minMeanSaving, maxMeanShortDeadEnds]; every floor sits below the measured value
  // and above the measured share before (0.42 to 0.59).
  const BANDS: ReadonlyArray<readonly [number, number, number, number, number, number]> = [
    [20, 59, 1, 0.75, 5, 1.5],
    [60, 99, 1, 0.8, 5, 1.5]
  ];
  test.each(BANDS)('levels %i-%i: gate levels carry gates, keep their wrap and stay clean of short dead ends', (from, to, step, minShare, minSaving, maxShort) => {
    for (const board of LADDER_BOARDS) {
      const result = sweepGateSurvival(range(from, to, step), 2, board);
      const label = `${board.name} ${from}-${to} ${JSON.stringify(result)}`;
      expect(result.gateLevels, label).toBeGreaterThan(10);
      expect(result.gatedShare, label).toBeGreaterThanOrEqual(minShare);
      expect(result.meanGatedSaving, label).toBeGreaterThanOrEqual(minSaving);
      expect(result.minGatedSaving, label).toBeGreaterThanOrEqual(1);
      expect(result.wrapShare, label).toBeGreaterThanOrEqual(0.99);
      expect(result.meanShortDeadEnds, label).toBeLessThanOrEqual(maxShort);
      expect(result.shortShare, label).toBeLessThan(0.1);
    }
  }, 300_000);

  test('a gated maze below level 100 is deterministic, solvable, lands its felt window and its gate lands again with its saving', () => {
    let gated = 0;
    for (const board of LADDER_BOARDS) {
      for (const level of [22, 34, 57, 73, 85, 98]) {
        expect(isBleedGateLevel(level)).toBe(true);
        for (let index = 0; index < 2; index += 1) {
          const seed = seedForIndex(index);
          const first = generateLadderMaze(level, board, seed) as LegacyMazeSnapshot;
          const again = generateLadderMaze(level, board, seed) as LegacyMazeSnapshot;
          const label = `${board.name} ${level} ${index}`;
          expect(hashLadderMaze(again), label).toBe(hashLadderMaze(first));
          expect(first.solutionPath[0], label).toEqual(first.start);
          expect(first.solutionPath[first.solutionPath.length - 1], label).toEqual(first.goal);
          const target = resolveGeometryBudgetTarget(level)!;
          const priced = measurePricedFeltSteps(first);
          expect(priced, label).toBeGreaterThanOrEqual(target);
          expect(priced, label).toBeLessThanOrEqual(target + 1);
          const gate = first.bleedGates?.[0];
          if (!gate) { continue; }
          gated += 1;
          expect(placeLegacyBleedGateWithHint(first, gate)?.gate, label).toEqual(gate);
          expect(gate.gatedSaving, label).toBeGreaterThan(0);
          expect(gate.ungatedSaving, label).toBeGreaterThanOrEqual(gate.gatedSaving);
        }
      }
    }
    expect(gated).toBeGreaterThanOrEqual(20);
  }, 120_000);
});

describe('MAZER-GEN-031: gates survive past level 140 (both frozen boards)', () => {
  // [from, to, step, minGatedShare, minMeanSaving, maxMeanShortDeadEnds]; every floor sits below the measured value.
  const BANDS: ReadonlyArray<readonly [number, number, number, number, number, number]> = [
    [100, 139, 3, 0.7, 5, 1],
    [140, 199, 4, 0.5, 5, 1],
    [200, 282, 5, 0.35, 5, 1]
  ];
  test.each(BANDS)('levels %i-%i: gate levels carry gates, keep their wrap and stay clean of short dead ends', (from, to, step, minShare, minSaving, maxShort) => {
    for (const board of LADDER_BOARDS) {
      const result = sweepGateSurvival(range(from, to, step), 2, board);
      const label = `${board.name} ${from}-${to} ${JSON.stringify(result)}`;
      expect(result.gateLevels, label).toBeGreaterThan(2);
      expect(result.gatedShare, label).toBeGreaterThanOrEqual(minShare);
      expect(result.meanGatedSaving, label).toBeGreaterThanOrEqual(minSaving);
      expect(result.minGatedSaving, label).toBeGreaterThanOrEqual(1);
      expect(result.wrapShare, label).toBeGreaterThanOrEqual(0.99);
      expect(result.meanShortDeadEnds, label).toBeLessThanOrEqual(maxShort);
      expect(result.shortShare, label).toBeLessThan(0.1);
    }
  }, 300_000);
});

describe('MAZER-GEN-031: a gated maze past the fade is a sound maze', () => {
  const LEVELS = [150, 163, 201, 240, 279, 282];
  test('deterministic per (level, seed, board); solvable; the gate lands again with exactly its recorded saving', () => {
    let gated = 0;
    for (const board of LADDER_BOARDS) {
      for (const level of LEVELS) {
        if (!isGateBudgetLevel(level)) { continue; }
        for (let index = 0; index < 3; index += 1) {
          const seed = seedForIndex(index);
          const first = generateLadderMaze(level, board, seed) as LegacyMazeSnapshot;
          const again = generateLadderMaze(level, board, seed) as LegacyMazeSnapshot;
          expect(hashLadderMaze(again), `${board.name} ${level} ${index}`).toBe(hashLadderMaze(first));
          expect(first.solutionPath.length, `${board.name} ${level}`).toBeGreaterThan(1);
          expect(first.solutionPath[0]).toEqual(first.start);
          expect(first.solutionPath[first.solutionPath.length - 1]).toEqual(first.goal);
          const gate = first.bleedGates?.[0];
          if (!gate) { continue; }
          gated += 1;
          const placement = placeLegacyBleedGateWithHint(first, gate);
          expect(placement?.gate, `${board.name} ${level}`).toEqual(gate);
          expect(gate.gatedSaving).toBeGreaterThan(0);
          expect(gate.ungatedSaving).toBeGreaterThanOrEqual(gate.gatedSaving);
        }
      }
    }
    expect(gated).toBeGreaterThan(6);
  }, 120_000);

  test('wrap ladder: from the felt saturation level mazes keep their wraps, gate levels keep Switches that save steps, and a wrapped maze is held to the wrap reverse floor', () => {
    // Before the ladder these levels were plain (no wrap, no gate, reverse floor 905): the felt ceiling left a gate one
    // step of saving. With the per-wrap ceiling allowance they carry the ladder's 3-4 wraps (the board decides).
    let gated = 0;
    const plain: string[] = [];
    for (const board of LADDER_BOARDS) {
      for (const level of [GEOMETRY_BUDGET_FELT_SATURATION_LEVEL, LAST_BUDGET_LEVEL, 300, 450, 1_000]) {
        for (let index = 0; index < 2; index += 1) {
          const maze = generateLadderMaze(level, board, seedForIndex(index)) as LegacyMazeSnapshot;
          const label = `${board.name} ${level} ${index}`;
          const rungs = maze.wrapStats?.rungs ?? 0;
          if (rungs === 0) { plain.push(label); }
          expect(maze.reverseStats?.floor, label).toBe(resolveGeometryBudgetReverseFloor(level, rungs));
          expect(maze.solutionPath[maze.solutionPath.length - 1], label).toEqual(maze.goal);
          const gates = maze.bleedGates ?? [];
          if (!isGateBudgetLevel(level)) { expect(gates, label).toEqual([]); continue; }
          if (gates.length === 0) { continue; }
          gated += 1;
          for (const gate of gates) { expect(gate.gatedSaving, label).toBeGreaterThan(0); }
        }
      }
    }
    expect(gated).toBeGreaterThan(0);
    // The ladder asks for its wraps; it does not promise them. A maze none of whose wrapped bases lands in its felt
    // window falls back to a plain maze (held to the plain 905 floor, checked above through its rungs) rather than ship
    // off-window. Measured on these frozen boards (2026-12-09): 3 of 30, all desktop seed 0 at 283, 288 and 300 (the felt
    // level is the same from 283 on, so it is one board shape that cannot land its wraps three times). The production
    // device table on the size-rule-3 boards, which are larger at these levels, is in the wrap ladder PR.
    expect(plain.length, JSON.stringify(plain)).toBeLessThanOrEqual(3);
  }, 180_000);

  test('a gated maze still lands its felt window (priced, the gate weighed)', () => {
    let checked = 0;
    for (const board of LADDER_BOARDS) {
      for (const level of [150, 163, 201, 240, 279]) {
        if (!isGateBudgetLevel(level)) { continue; }
        for (let index = 0; index < 3; index += 1) {
          const maze = generateLadderMaze(level, board, seedForIndex(index)) as LegacyMazeSnapshot;
          if (!maze.bleedGates?.length) { continue; }
          const target = resolveGeometryBudgetTarget(level)!;
          const priced = measurePricedFeltSteps(maze);
          expect(priced, `${board.name} ${level}`).toBeGreaterThanOrEqual(target);
          expect(priced, `${board.name} ${level}`).toBeLessThanOrEqual(target + 1);
          checked += 1;
        }
      }
    }
    expect(checked).toBeGreaterThan(4);
  }, 120_000);

  test('the level 1 corridor has no gate and keeps its pinned fingerprint', () => {
    for (const board of LADDER_BOARDS) {
      const maze = generateLadderMaze(1, board, golden.seed + 1) as LegacyMazeSnapshot;
      expect(maze.bleedGates ?? []).toEqual([]);
      expect(maze.wrapStats).toBeUndefined();
      expect(hashLadderMaze(maze)).toBe(golden.hashes[board.name]!['1']);
    }
  });

  test('wrap ladder: levels without a gate past the old fade carry wraps and no Switch', () => {
    // Before the ladder these levels were plain (the fade ended at 140). They now carry the ladder's wraps, open.
    let checked = 0;
    for (const board of LADDER_BOARDS) {
      let onBoard = 0;
      for (const level of range(TO + 1, 282, 1)) {
        if (isGateBudgetLevel(level) || onBoard >= 6) { continue; }
        const maze = generateLadderMaze(level, board, seedForIndex(0)) as LegacyMazeSnapshot;
        expect(maze.wrapStats?.rungs ?? 0, `${board.name} ${level}`).toBeGreaterThan(0);
        expect(maze.bleedGates ?? [], `${board.name} ${level}`).toEqual([]);
        onBoard += 1;
        checked += 1;
      }
    }
    expect(checked).toBe(12);
  }, 120_000);
});
