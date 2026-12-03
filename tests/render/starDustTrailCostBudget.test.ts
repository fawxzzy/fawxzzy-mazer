import { afterEach, beforeEach, describe, expect, test } from 'vitest';
import { drawStarDustTrailFullToCanvasContext, STAR_DUST_KEYLINE_BATCH } from '../../src/render/starDustTrailCanvas';
import { sampleIridescentTrail } from '../../src/render/trailPalette';

// MAZER-PERF-018: the standing guard for trail cost.
//
// The play trail is repainted whole every time it rebuilds, so its canvas-op count is the one cost that grows with how long
// a player has walked (and it is unbounded on loops unless Trail Fade is on). This counts the 2D-context calls one full
// repaint makes on a route shaped like the phone board (23 tiles per row, serpentine), at four lengths, with a recording
// context. It cannot see GPU/CPU raster time, but op counts are deterministic where timings are not, and every earlier
// trail slowdown (the keyline closePath blow-up, MAZER-PERF-017; the unclipped bloom upscale) showed up as an op-count or
// op-shape change first.
//
// If this fails because you ADDED a visual layer to the trail: that layer has a price. Measure it first
// (node scripts/analysis/measure-trail-length-cost.mjs --lengths=600,max --throttle=4, before and after, against a dev
// server), keep the trail's LOOK unchanged unless Zac picked the change, and only then raise the budget below in the same
// PR, with the measured cost in the note.

const TILE = 14.6;
const ROW_TILES = 23;

interface Counts {
  sparkles: number;
  path2dBatches: number;
  ops: Record<string, number>;
}

let path2dBatches = 0;
const realPath2D = (globalThis as { Path2D?: unknown }).Path2D;

beforeEach(() => {
  path2dBatches = 0;
  // Node has no Path2D. The painter builds the keyline as Path2D batches joined with addPath, so a stub that counts addPath
  // calls pins the batch shape without a canvas.
  (globalThis as { Path2D?: unknown }).Path2D = class {
    moveTo(): void {}
    lineTo(): void {}
    closePath(): void {}
    addPath(): void {
      path2dBatches += 1;
    }
  };
});

afterEach(() => {
  (globalThis as { Path2D?: unknown }).Path2D = realPath2D;
});

const serpentineSegments = (tiles: number) => {
  const points: { x: number; y: number; distance: number }[] = [];
  let distance = 0;
  for (let i = 0; i < tiles; i += 1) {
    const row = Math.floor(i / ROW_TILES);
    const col = i % ROW_TILES;
    const x = (row % 2 === 0 ? col : ROW_TILES - 1 - col) + 0.5;
    const y = row + 0.5;
    const last = points[points.length - 1];
    if (last) {
      distance += Math.hypot(x * TILE - last.x, y * TILE - last.y);
    }
    points.push({ x: x * TILE, y: y * TILE, distance });
  }
  return points.slice(1).map((current, i) => {
    const previous = points[i]!;
    const sample = sampleIridescentTrail(((previous.distance + current.distance) / 2) / TILE, 1234, false);
    return { previous, current, glowColor: sample.glow, coreColor: sample.core, alpha: 0.9 };
  });
};

const countRepaint = (tiles: number): Counts => {
  path2dBatches = 0;
  const ops: Record<string, number> = {};
  const props: Record<string, unknown> = { shadowBlur: 0, globalAlpha: 1 };
  const bump = (name: string): void => {
    ops[name] = (ops[name] ?? 0) + 1;
  };
  const methods = new Set([
    'save', 'restore', 'setTransform', 'clearRect', 'beginPath', 'closePath', 'moveTo', 'lineTo', 'rect', 'fill', 'stroke',
    'clip', 'drawImage'
  ]);
  const ctx = new Proxy({}, {
    get(_target, name: string) {
      if (methods.has(name)) {
        return (...args: unknown[]) => {
          bump(name);
          if (name === 'stroke' && args.length > 0) {
            bump('stroke(path2d)');
          }
        };
      }
      return props[name];
    },
    set(_target, name: string, value: unknown) {
      props[name] = value;
      return true;
    }
  }) as unknown as CanvasRenderingContext2D;
  const sparkles = drawStarDustTrailFullToCanvasContext(ctx, serpentineSegments(tiles), {
    originX: 0,
    originY: 0,
    tileSize: TILE,
    coreWidth: 4.2,
    glowWidth: 11,
    glowAlphaRatio: 0.5,
    glowBlurPx: 27,
    keylineColor: 0x05030a,
    keylineAlpha: 1,
    timeMs: 4321,
    animated: true,
    originAdvancePx: 0
  });
  return { sparkles, path2dBatches, ops };
};

const op = (counts: Counts, name: string): number => counts.ops[name] ?? 0;

describe('star dust trail repaint cost (MAZER-PERF-018 guard)', () => {
  test('stays inside the op budget at 600 tiles (the length where a phone starts to feel it)', () => {
    const c = countRepaint(600);
    // Measured 2026-12-03 on main 779a8700: beginPath 2960, lineTo 13532, stroke 1199, fill 1762, 28 keyline batches.
    // Budget is that plus about 15%: a new per-sparkle or per-chunk layer lands above it.
    expect(op(c, 'beginPath')).toBeLessThanOrEqual(3400);
    expect(op(c, 'lineTo')).toBeLessThanOrEqual(15500);
    expect(op(c, 'stroke')).toBeLessThanOrEqual(1400);
    expect(op(c, 'fill')).toBeLessThanOrEqual(2000);
    expect(c.path2dBatches).toBeLessThanOrEqual(32);
  });

  test('grows linearly with route length, never faster (no per-sparkle work that scans the whole trail)', () => {
    const short = countRepaint(600);
    const long = countRepaint(1200);
    for (const name of ['beginPath', 'lineTo', 'stroke', 'fill']) {
      const ratio = op(long, name) / op(short, name);
      expect(ratio, `${name} ratio 1200 vs 600 tiles`).toBeGreaterThan(1.8);
      expect(ratio, `${name} ratio 1200 vs 600 tiles`).toBeLessThan(2.2);
    }
    expect(long.sparkles / short.sparkles).toBeLessThan(2.2);
  });

  test('the keylines are ONE stroke from a handful of Path2D batches, not one stroke or one closePath per sparkle', () => {
    const c = countRepaint(1200);
    expect(op(c, 'stroke(path2d)')).toBe(1);
    expect(c.path2dBatches).toBe(Math.ceil(c.sparkles / STAR_DUST_KEYLINE_BATCH));
    // closePath only on the sparkle fills: the keyline batches close their own subpaths on the Path2D, not the context path.
    expect(op(c, 'closePath')).toBe(c.sparkles);
    expect(op(c, 'fill')).toBe(c.sparkles);
  });

  test('draws nothing for an empty route', () => {
    const c = countRepaint(1);
    expect(c.sparkles).toBe(0);
    expect(Object.keys(c.ops)).toEqual([]);
  });
});
