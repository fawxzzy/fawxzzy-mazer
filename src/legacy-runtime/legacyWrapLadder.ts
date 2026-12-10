// MAZER wrap ladder (Zac's pick 11B "Proposed ladder", 2026-12-09).
//
// How many screen-edge wraps a ladder maze owns, on which axes, and how many Switches may guard them, by level.
// It replaces the old wrap bands and the 100->140 fade (legacyGeometryBudget.ts): wraps no longer fade out, they
// climb.
//
//   wraps:    1 from level 10, 2 from level 30, 3 from level 100, 4 from level 200
//   Switches: at most 1 from level 20, 2 from level 100, 3 from level 200, 4 from level 300 (Switch k guards wrap k)
//
// The shape (wraps per axis) depends on the board, so the ladder degrades by board shape and never asks for a wrap
// the board cannot carry. A horizontal wrap is a row (left/right borders), so its axis length is the board HEIGHT; a
// vertical wrap is a column, axis length the board WIDTH. Two wraps on one axis need that axis to be at least
// BLEED_LARGE_AXIS_LENGTH (41) cells, the existing rule (legacyBleedPaths.ts, resolveBleedAxisCap):
//   - 1 wrap: either axis, the seeded 50/50 roll the lone wrap always had (resolveGeometryBudgetLoneWrapAxis);
//   - 2 wraps: one per axis (70%), or both on the long axis (30%) when the long axis is >= 41;
//   - 3 wraps: one axis doubled: the large one when only one is >= 41, a seeded 50/50 when both are; when neither is,
//     the board carries one per axis (2);
//   - 4 wraps: two per axis, only when BOTH axes are >= 41; otherwise the board is capped at 3 (or 2, as above).
// The shape is what the generator ASKS for. The maze can still land fewer (a wrap that would save too much or crowd
// another is rejected, legacyBleedPaths.ts), and the base search prefers bases that land the whole shape; its last
// wrapped bases ask for one wrap fewer (reduceWrapLadderShape, never below two) before it falls back to a plain maze
// (legacyGenerationLifecycle.ts). Pure: a function of (level, seed, board size) only.

import { BLEED_LARGE_AXIS_LENGTH } from './legacyBleedPaths';
import { mix32, resolveGeometryBudgetLoneWrapAxis } from './legacyGeometryBudget';

export const WRAP_LADDER_STEPS: readonly { readonly fromLevel: number; readonly wraps: number }[] = [
  { fromLevel: 10, wraps: 1 },
  { fromLevel: 30, wraps: 2 },
  { fromLevel: 100, wraps: 3 },
  { fromLevel: 200, wraps: 4 }
];

export const SWITCH_LADDER_STEPS: readonly { readonly fromLevel: number; readonly switches: number }[] = [
  { fromLevel: 20, switches: 1 },
  { fromLevel: 100, switches: 2 },
  { fromLevel: 200, switches: 3 },
  { fromLevel: 300, switches: 4 }
];

// Share (permille) of two-wrap mazes that put both wraps on the long axis when it can carry them.
export const WRAP_LADDER_LONG_AXIS_PAIR_PERMILLE = 300;
// Share (permille) of three-wrap mazes on a board with both axes large that double the horizontal axis.
export const WRAP_LADDER_HORIZONTAL_DOUBLE_PERMILLE = 500;
// The most wraps one axis carries.
export const WRAP_LADDER_MAX_PER_AXIS = 2;

export interface WrapLadderShape {
  readonly horizontal: number;
  readonly vertical: number;
}

const stepValue = <T extends { readonly fromLevel: number }>(steps: readonly T[], level: number, read: (step: T) => number): number => {
  const bounded = Number.isFinite(level) ? Math.trunc(level) : 0;
  let value = 0;
  for (const step of steps) {
    if (bounded >= step.fromLevel) { value = read(step); }
  }
  return value;
};

// Wraps the ladder asks for at a level (0..4), before the board's shape is read.
export const resolveWrapLadderCount = (level: number): number => stepValue(WRAP_LADDER_STEPS, level, (step) => step.wraps);

// The most Switches a maze of this level may carry (0..4). Whether the level carries any is still the Switch cadence
// (legacyBleedGates.ts, isBleedGateLevel), and a maze never carries more Switches than wraps.
export const resolveSwitchLadderCap = (level: number): number => stepValue(SWITCH_LADDER_STEPS, level, (step) => step.switches);

export const countWrapLadderShape = (shape: WrapLadderShape): number => shape.horizontal + shape.vertical;

export const isWrapLadderDoubled = (shape: WrapLadderShape): boolean => shape.horizontal > 1 || shape.vertical > 1;

// Wraps per axis for a maze of `level` and play seed `seed` on a board of `width` x `height` cells.
export const resolveWrapLadderShape = (level: number, seed: number, width: number, height: number): WrapLadderShape => {
  const wanted = resolveWrapLadderCount(level);
  if (wanted <= 0) { return { horizontal: 0, vertical: 0 }; }
  if (wanted === 1) {
    return resolveGeometryBudgetLoneWrapAxis(level, seed) === 'horizontal'
      ? { horizontal: 1, vertical: 0 }
      : { horizontal: 0, vertical: 1 };
  }
  const bounded = Math.trunc(level);
  const horizontalLarge = height >= BLEED_LARGE_AXIS_LENGTH;
  const verticalLarge = width >= BLEED_LARGE_AXIS_LENGTH;
  const splitHorizontal = mix32(seed >>> 0, Math.imul(bounded, 47) + 31) % 1000 < WRAP_LADDER_HORIZONTAL_DOUBLE_PERMILLE;
  if (wanted === 2) {
    const longLarge = height >= width ? horizontalLarge : verticalLarge;
    const pairRoll = mix32(seed >>> 0, Math.imul(bounded, 43) + 29) % 1000;
    if (longLarge && pairRoll < WRAP_LADDER_LONG_AXIS_PAIR_PERMILLE) {
      const horizontal = height !== width ? height > width : splitHorizontal;
      return horizontal ? { horizontal: 2, vertical: 0 } : { horizontal: 0, vertical: 2 };
    }
    return { horizontal: 1, vertical: 1 };
  }
  if (horizontalLarge && verticalLarge) {
    if (wanted >= 4) { return { horizontal: 2, vertical: 2 }; }
    return splitHorizontal ? { horizontal: 2, vertical: 1 } : { horizontal: 1, vertical: 2 };
  }
  // Three or four wanted, at most one large axis: double the large one (3), or one per axis when neither is (2).
  if (horizontalLarge) { return { horizontal: 2, vertical: 1 }; }
  if (verticalLarge) { return { horizontal: 1, vertical: 2 }; }
  return { horizontal: 1, vertical: 1 };
};

// The shape one wrap smaller, for a maze that cannot land the whole shape (the base search steps down before it falls
// back to a plain maze, legacyGenerationLifecycle.ts). Four drops the second wrap of the short axis (the long axis
// keeps its pair); three drops the doubled axis to one per axis; two on one axis or one per axis drop to the lone wrap
// (on the seeded lone axis when both axes have one). One wrap is the smallest: it is returned as is.
export const reduceWrapLadderShape = (shape: WrapLadderShape, level: number, seed: number, width: number, height: number): WrapLadderShape => {
  const total = countWrapLadderShape(shape);
  if (total <= 1) { return shape; }
  if (shape.horizontal >= 2 && shape.vertical >= 2) {
    // A horizontal wrap runs along a row, so its axis length is the board height.
    return height >= width ? { horizontal: 2, vertical: 1 } : { horizontal: 1, vertical: 2 };
  }
  if (shape.horizontal >= 2 && shape.vertical >= 1) { return { horizontal: 1, vertical: 1 }; }
  if (shape.vertical >= 2 && shape.horizontal >= 1) { return { horizontal: 1, vertical: 1 }; }
  if (shape.horizontal >= 2) { return { horizontal: 1, vertical: 0 }; }
  if (shape.vertical >= 2) { return { horizontal: 0, vertical: 1 }; }
  return resolveGeometryBudgetLoneWrapAxis(level, seed) === 'horizontal'
    ? { horizontal: 1, vertical: 0 }
    : { horizontal: 0, vertical: 1 };
};
