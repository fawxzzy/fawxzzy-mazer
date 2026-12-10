// The key counter's layout above the one-row cap and the taken-key strength (Zac's picks 2026-12-09).
//  - Up to SHARD_HUD_MAX_PIPS (4) keys: one row of slots then the taken/total count (resolveShardHudPill, shardSceneLayer.ts).
//  - Above 4 keys: the slots wrap to two rows beside the count, the top row taking the larger half (5 -> 3+2, 6 -> 3+3,
//    7 -> 4+3). The pill grows DOWNWARD from the one-row slot under the Menu button, right edges aligned.
//  - Taken keys (both layouts) are drawn at 25% strength, so the keys still to take stand out. Alpha only: the same draw as
//    a full key, no extra draw call. Keys still to take stay a full-strength outline in the tone.
// Pure: no Phaser, DOM or wall clock.
import { SHARD_HUD_MAX_PIPS } from './shardLook';

/** Strength of a taken key in the counter (Zac 2026-12-09: "25% faded"); keys still to take are always full. */
export const KEY_COUNTER_TAKEN_ALPHA = 0.25;

/** Alpha of a filled (taken) slot in the counter. */
export const resolveCounterGemAlpha = (taken: boolean): number => (taken ? KEY_COUNTER_TAKEN_ALPHA : 1);

/** True when the counter needs two rows (more than SHARD_HUD_MAX_PIPS keys). */
export const isTwoRowKeyCounter = (count: number): boolean => count > SHARD_HUD_MAX_PIPS;

/** Slots per row for the two-row counter: the top row takes the larger half (5 -> 3+2, 6 -> 3+3, 7 -> 4+3). */
export const resolveWrappedRows = (count: number): number[] => {
  if (count <= 0) return [];
  const top = Math.ceil(count / 2);
  return count - top > 0 ? [top, count - top] : [top];
};

export const KEY_COUNTER_WRAP = Object.freeze({
  gemHalfHeight: 5.5,
  rowGap: 3,
  padX: 8,
  padY: 4,
  gemGap: 4,
  textGap: 6,
  /** Corner radius cap: two rows are taller than the one-row pill, so they read as a rounded panel, not a capsule. */
  maxRadius: 14
});

export interface WrappedGem { readonly cx: number; readonly cy: number; readonly filled: boolean }
export interface WrappedPillLayout {
  readonly left: number;
  readonly top: number;
  readonly width: number;
  readonly height: number;
  /** Vertical centre of the pill (the count sits on it). */
  readonly cy: number;
  readonly radius: number;
  readonly gemHalfHeight: number;
  readonly gemHalfWidth: number;
  /** Slot centres, in pickup order (top row left to right, then the bottom row). */
  readonly gems: readonly WrappedGem[];
  readonly textX: number;
}

/**
 * Pure: the two-row pill. `frame` is the HUD frame (right-aligned under the Menu button), `textWidth` the count's measured
 * width, `halfWidthOfHeight` the gem's aspect.
 */
export const resolveWrappedPill = (
  count: number,
  collected: number,
  frame: { readonly left: number; readonly top: number; readonly size: number; readonly alignRight?: boolean },
  textWidth: number,
  halfWidthOfHeight: number
): WrappedPillLayout => {
  const k = KEY_COUNTER_WRAP;
  const rows = resolveWrappedRows(count);
  const hh = k.gemHalfHeight;
  const hw = Math.max(2, Math.round(hh * halfWidthOfHeight));
  const widest = rows.length > 0 ? Math.max(...rows) : 0;
  const gemsWidth = (widest * hw * 2) + (Math.max(0, widest - 1) * k.gemGap);
  const text = Math.ceil(Math.max(0, textWidth));
  const width = k.padX + gemsWidth + k.textGap + text + k.padX;
  const height = (k.padY * 2) + (rows.length * hh * 2) + (Math.max(0, rows.length - 1) * k.rowGap);
  const left = Math.round(frame.alignRight === true ? frame.left - width : frame.left);
  // The top of the pill is the top of the one-row slot: it grows downward under the Menu button.
  const top = Math.round(frame.top + ((frame.size - Math.min(frame.size, 22)) / 2));
  const gems: WrappedGem[] = [];
  let index = 0;
  rows.forEach((n, row) => {
    const rowWidth = (n * hw * 2) + ((n - 1) * k.gemGap);
    const startX = left + k.padX + ((gemsWidth - rowWidth) / 2);
    const cy = top + k.padY + hh + (row * ((hh * 2) + k.rowGap));
    for (let i = 0; i < n; i += 1) {
      gems.push({ cx: startX + hw + (i * ((hw * 2) + k.gemGap)), cy, filled: index < collected });
      index += 1;
    }
  });
  return {
    left,
    top,
    width,
    height,
    cy: top + (height / 2),
    radius: Math.min(height / 2, k.maxRadius),
    gemHalfHeight: hh,
    gemHalfWidth: hw,
    gems,
    textX: left + k.padX + gemsWidth + k.textGap
  };
};
