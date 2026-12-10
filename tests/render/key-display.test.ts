// How keys are SHOWN (Zac's picks 2026-12-09): queued keys grey and still, the counter wraps to two rows above 4, a key
// flies on a curve to its slot with a ghost trail, and taken keys sit at 25% strength. Production only: no query flag.
import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, test } from 'vitest';
import {
  isTwoRowKeyCounter,
  KEY_COUNTER_TAKEN_ALPHA,
  KEY_COUNTER_WRAP,
  resolveCounterGemAlpha,
  resolveWrappedPill,
  resolveWrappedRows
} from '../../src/render/keyCounterLook';
import {
  createKeyFlyState,
  easeInOutCubic,
  isKeyFlyPending,
  KEY_FLY,
  KEY_FLY_LIFE_MS,
  resolveKeyFlyArrival,
  resolveKeyFlyInto
} from '../../src/render/keyFlyToHud';
import { KEY_QUEUED_LOOK, resolveBoardKeyRole } from '../../src/render/keyQueuedLook';
import { palette } from '../../src/render/palette';
import { resolveShardHudFrame } from '../../src/render/shardPlayPresenter';
import { SHARD_HUD_MAX_PIPS, SHARD_LOOK } from '../../src/render/shardLook';
import { resolveShardHudPill, SHARD_HUD } from '../../src/render/shardSceneLayer';
import { resolveShardHudModel } from '../../src/render/shardLook';

const read = (path: string): string => readFileSync(path, 'utf8');
const ASPECT = SHARD_LOOK.gem.halfWidthOfTile / SHARD_LOOK.gem.halfHeightOfTile;
const FRAME = resolveShardHudFrame({ width: 390, height: 844, hudHeight: 64, hudTop: 0 })!;

describe('queued keys: grey and still', () => {
  test('only the key at the taken count is next; every later key is queued', () => {
    expect(resolveBoardKeyRole(0, 0)).toBe('next');
    expect(resolveBoardKeyRole(1, 0)).toBe('queued');
    expect(resolveBoardKeyRole(3, 2)).toBe('queued');
    expect(resolveBoardKeyRole(2, 2)).toBe('next');
  });

  test('the grey is the cool dim text grey, nearly solid', () => {
    expect(KEY_QUEUED_LOOK.greyColor).toBe(palette.ui.textDim);
    expect(KEY_QUEUED_LOOK.greyAlpha).toBeGreaterThan(0.8);
    expect(KEY_QUEUED_LOOK.greyAlpha).toBeLessThanOrEqual(1);
  });

  test('the layer paints a queued key grey, unscaled, with no glow, plate, sonar or ping; the old dim later key is gone', () => {
    const layer = read('src/render/shardSceneLayer.ts');
    expect(layer).toContain('drawShardGem(g, p.x, p.y, hh, hw, fade * own * KEY_QUEUED_LOOK.greyAlpha, keyline, KEY_QUEUED_LOOK.greyColor);');
    // The key looks are drawn for the next key only.
    expect(layer).toMatch(/const index = source\.collected;\s*if \(index < source\.count\) \{/);
    expect(layer).not.toMatch(/laterAlpha/);
    expect(read('src/render/shardLook.ts')).not.toMatch(/laterAlpha/);
  });
});

describe('key counter: one row up to 4, two rows above', () => {
  test('rows: the top row takes the larger half', () => {
    expect(resolveWrappedRows(5)).toEqual([3, 2]);
    expect(resolveWrappedRows(6)).toEqual([3, 3]);
    expect(resolveWrappedRows(7)).toEqual([4, 3]);
    expect(resolveWrappedRows(8)).toEqual([4, 4]);
    expect(resolveWrappedRows(0)).toEqual([]);
    expect(isTwoRowKeyCounter(SHARD_HUD_MAX_PIPS)).toBe(false);
    expect(isTwoRowKeyCounter(SHARD_HUD_MAX_PIPS + 1)).toBe(true);
  });

  test.each([5, 6, 7])('%i keys: right-aligned under the Menu button, growing down, every slot inside, rows apart', (count) => {
    const pill = resolveWrappedPill(count, 2, FRAME, 28, ASPECT);
    const row = resolveShardHudPill(resolveShardHudModel(4, 2), FRAME, 28);
    expect(pill.left + pill.width).toBe(Math.round(FRAME.left));
    expect(pill.top).toBe(row.top);
    expect(pill.height).toBe((KEY_COUNTER_WRAP.padY * 2) + (4 * KEY_COUNTER_WRAP.gemHalfHeight) + KEY_COUNTER_WRAP.rowGap);
    expect(pill.height).toBeGreaterThan(row.height);
    expect(pill.gems).toHaveLength(count);
    expect(pill.gems.filter((gem) => gem.filled)).toHaveLength(2);
    // Pickup order: the first slots are the taken ones, top row first.
    expect(pill.gems[0]!.filled && pill.gems[1]!.filled).toBe(true);
    const rows = [...new Set(pill.gems.map((gem) => gem.cy))];
    expect(rows).toHaveLength(2);
    expect(rows[1]! - rows[0]!).toBeGreaterThanOrEqual((pill.gemHalfHeight * 2) + KEY_COUNTER_WRAP.rowGap);
    for (const gem of pill.gems) {
      expect(gem.cx - pill.gemHalfWidth).toBeGreaterThanOrEqual(pill.left);
      expect(gem.cx + pill.gemHalfWidth).toBeLessThanOrEqual(pill.textX);
      expect(gem.cy - pill.gemHalfHeight).toBeGreaterThanOrEqual(pill.top);
      expect(gem.cy + pill.gemHalfHeight).toBeLessThanOrEqual(pill.top + pill.height);
    }
    expect(pill.textX + 28).toBeLessThanOrEqual(pill.left + pill.width);
    expect(pill.radius).toBeLessThanOrEqual(KEY_COUNTER_WRAP.maxRadius);
  });

  test('a short bottom row is centred under the top row', () => {
    const pill = resolveWrappedPill(5, 0, FRAME, 28, ASPECT);
    const top = pill.gems.slice(0, 3).map((gem) => gem.cx);
    const bottom = pill.gems.slice(3).map((gem) => gem.cx);
    const mid = (xs: number[]): number => (Math.min(...xs) + Math.max(...xs)) / 2;
    expect(mid(bottom)).toBeCloseTo(mid(top), 6);
  });

  test('the layer switches to the two-row pill above the cap and keeps the notice below the taller pill', () => {
    const layer = read('src/render/shardSceneLayer.ts');
    expect(layer).toMatch(/if \(isTwoRowKeyCounter\(source\.count\)\) \{\s*return resolveWrappedPill\(/);
    expect(read('src/render/shardPlayPresenter.ts')).toContain('this.noticeTop = Math.max(hud.top + hud.size, this.layer.hudBottom ?? 0) + designTokens.spacingPx[1]!;');
    // The two-row pill is taller than the one-row slot the notice used to sit under.
    expect(resolveWrappedPill(6, 0, FRAME, 28, ASPECT).height).toBeGreaterThan(SHARD_HUD.height);
  });
});

describe('taken keys at 25% strength', () => {
  test('taken = 25%, still to take = full', () => {
    expect(KEY_COUNTER_TAKEN_ALPHA).toBe(0.25);
    expect(resolveCounterGemAlpha(true)).toBe(0.25);
    expect(resolveCounterGemAlpha(false)).toBe(1);
  });

  test('alpha only: a taken slot is the same gem call at the taken alpha (no extra draw), the missing outline is untouched', () => {
    const layer = read('src/render/shardSceneLayer.ts');
    expect(layer).toContain('drawShardGem(g, gem.cx, gem.cy, pill.gemHalfHeight, pill.gemHalfWidth, resolveCounterGemAlpha(true), HAIRLINE, tone);');
    expect(layer).toContain('drawShardGemOutline(g, gem.cx, gem.cy, pill.gemHalfHeight, pill.gemHalfWidth, SHARD_HUD.missingStrokePx, tone, 1);');
  });
});

describe('key pick-up fly: curve plus ghosts', () => {
  const start = { x: 60, y: 600, halfHeight: 12 };
  const end = { x: 340, y: 90, halfHeight: 7 };

  test('starts on the tile, ends in the slot, shrinking to the slot size', () => {
    const s = createKeyFlyState();
    resolveKeyFlyInto(s, start, end, 0, false);
    expect(s.x).toBeCloseTo(start.x, 6);
    expect(s.y).toBeCloseTo(start.y, 6);
    expect(s.halfHeight).toBeCloseTo(start.halfHeight, 6);
    expect(s.arrived).toBe(false);
    resolveKeyFlyInto(s, start, end, KEY_FLY.durationMs, false);
    expect(s).toMatchObject({ x: end.x, y: end.y, halfHeight: end.halfHeight, arrived: true, tailCount: 0 });
  });

  test('the path curves (sideways first) and stays inside the box of its two ends', () => {
    const s = createKeyFlyState();
    let bowed = false;
    for (let ms = 0; ms <= KEY_FLY.durationMs; ms += 25) {
      resolveKeyFlyInto(s, start, end, ms, false);
      expect(s.x).toBeGreaterThanOrEqual(Math.min(start.x, end.x) - 1e-6);
      expect(s.x).toBeLessThanOrEqual(Math.max(start.x, end.x) + 1e-6);
      expect(s.y).toBeGreaterThanOrEqual(Math.min(start.y, end.y) - 1e-6);
      expect(s.y).toBeLessThanOrEqual(Math.max(start.y, end.y) + 1e-6);
      // Off the straight chord toward the corner (end.x, start.y).
      const t = (s.x - start.x) / (end.x - start.x);
      const chordY = start.y + ((end.y - start.y) * t);
      if (s.y - chordY > 5) bowed = true;
    }
    expect(bowed).toBe(true);
  });

  test('three ghosts trail behind on the same path, fading', () => {
    const s = createKeyFlyState();
    resolveKeyFlyInto(s, start, end, 10, false);
    expect(s.tailCount).toBe(0);
    resolveKeyFlyInto(s, start, end, KEY_FLY.durationMs / 2, false);
    expect(s.tailCount).toBe(3);
    const alphas = s.tail.slice(0, s.tailCount).map((g) => g.alpha);
    expect(alphas).toEqual([...KEY_FLY.tailAlpha]);
    // Each ghost is further back toward the start.
    const dist = (p: { x: number; y: number }): number => Math.hypot(p.x - end.x, p.y - end.y);
    expect(dist(s.tail[0]!)).toBeGreaterThan(dist(s));
    expect(dist(s.tail[1]!)).toBeGreaterThan(dist(s.tail[0]!));
    expect(dist(s.tail[2]!)).toBeGreaterThan(dist(s.tail[1]!));
  });

  test('the slot pops and a ring grows out on arrival, then everything rests', () => {
    const at0 = resolveKeyFlyArrival(0, false)!;
    expect(at0.slotScale).toBeCloseTo(1, 6);
    expect(at0.ringAlpha).toBeCloseTo(KEY_FLY.ringAlpha, 6);
    const mid = resolveKeyFlyArrival(KEY_FLY.pulseMs / 2, false)!;
    expect(mid.slotScale).toBeCloseTo(1 + KEY_FLY.pulseScale, 6);
    expect(mid.ringScale).toBeGreaterThan(1);
    expect(resolveKeyFlyArrival(Math.max(KEY_FLY.pulseMs, KEY_FLY.ringMs), false)).toBeNull();
    expect(KEY_FLY_LIFE_MS).toBe(KEY_FLY.durationMs + Math.max(KEY_FLY.pulseMs, KEY_FLY.ringMs));
    expect(easeInOutCubic(0)).toBe(0);
    expect(easeInOutCubic(1)).toBe(1);
  });

  test('Reduced Motion: no flight, no trail, no pop; the slot fills at once', () => {
    const s = createKeyFlyState();
    resolveKeyFlyInto(s, start, end, 100, true);
    expect(s).toMatchObject({ x: end.x, y: end.y, arrived: true, tailCount: 0 });
    expect(isKeyFlyPending(100, true)).toBe(false);
    expect(isKeyFlyPending(100, false)).toBe(true);
    expect(isKeyFlyPending(KEY_FLY.durationMs, false)).toBe(false);
    expect(resolveKeyFlyArrival(10, true)).toBeNull();
    const painter = read('src/render/keyFlyPainter.ts');
    expect(painter).toMatch(/if \(reducedMotion \|\| this\.flights\.length === 0 \|\| layout === null/);
  });

  test('the last key never flies (it keeps the pop and the gather into the star); the presenter hands over toScreen', () => {
    const painter = read('src/render/keyFlyPainter.ts');
    expect(painter).toContain('if (f.index >= count - 1) continue;');
    expect(painter).toContain('if (reducedMotion || index >= count - 1) return false;');
    expect(read('src/render/shardPlayPresenter.ts')).toContain('input.hudVisible, keepClear, input.toScreen);');
    expect(read('src/render/shardSceneLayer.ts')).toContain('if (this.fly.isActive(nowMs, reducedMotion)) return true;');
  });
});

describe('production only: no lab flags, no options page, no DEV exception', () => {
  const files = ['keyQueuedLook.ts', 'keyCounterLook.ts', 'keyFlyToHud.ts', 'keyFlyPainter.ts', 'shardSceneLayer.ts', 'shardLook.ts'];

  test.each(files)('%s reads no query flag and has no DEV tunnel exception', (file) => {
    const text = read(join('src/render', file));
    expect(text).not.toMatch(/URLSearchParams|location\.search|isDevPreviewTunnelRuntime|import\.meta\.env\.DEV/);
    expect(text).not.toMatch(/\bkeyQueued=|\bkeyCounter=|\bkeyFly=|\bkeyFade=/);
  });

  test('no lab-only key modules ship', () => {
    const render = readdirSync('src/render');
    expect(render).not.toContain('keyFadeLab.ts');
    expect(render).not.toContain('keyNumeral.ts');
  });
});
