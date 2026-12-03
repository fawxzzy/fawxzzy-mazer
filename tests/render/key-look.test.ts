import { afterEach, describe, expect, test, vi } from 'vitest';
import {
  DEFAULT_KEY_LOOKS,
  KEY_LOOK,
  parseKeyLook,
  resolveKeyGlowPulse,
  resolveKeyLook,
  resolveKeySonar,
  setKeyLookOverride,
  type KeyLookId
} from '../../src/render/keyLook';
import { SHARD_BOARD_FIT, SHARD_LOOK, resolveShardBoardGlyph } from '../../src/render/shardLook';
import { setShardGlyphVariantOverride } from '../../src/render/shardGlyphVariant';

vi.mock('phaser', () => ({ default: { Scene: class {} } }));

import { ShardSceneLayer } from '../../src/render/shardSceneLayer';

/*
 * Key visibility (2026-12-03, Zac: "glow and sonar ring in the shape of the object, so a key", then "get it deployed"):
 * the key-shaped glow and sonar are the default; `?keyLook=none` is the plain key; the key itself keeps its size.
 */

afterEach(() => {
  setKeyLookOverride(null);
  setShardGlyphVariantOverride(null);
});

const set = (...ids: KeyLookId[]) => new Set<KeyLookId>(ids);

describe('parseKeyLook', () => {
  test('no switch, empty and unknown values are the default glow + sonar', () => {
    expect([...DEFAULT_KEY_LOOKS].sort()).toEqual(['glow', 'sonar']);
    for (const search of [undefined, null, '', '?x=1', '?keyLook=', '?keyLook=nonsense']) {
      expect(parseKeyLook(search)).toBe(DEFAULT_KEY_LOOKS);
    }
  });

  test('none or off is the plain key', () => {
    expect(parseKeyLook('?keyLook=none').size).toBe(0);
    expect(parseKeyLook('?keyLook=OFF').size).toBe(0);
    expect(parseKeyLook('none').size).toBe(0);
  });

  test('a comma list picks any mix, case-insensitive, ignoring unknown names', () => {
    expect([...parseKeyLook('?keyLook=plate%2Cglow')].sort()).toEqual(['glow', 'plate']);
    expect([...parseKeyLook('?previewLevel=28&keyLook=Sonar')]).toEqual(['sonar']);
    expect([...parseKeyLook('?keyLook=glow,bogus')]).toEqual(['glow']);
  });

  test('resolveKeyLook follows the override, then falls back to the page default', () => {
    setKeyLookOverride(set('plate'));
    expect([...resolveKeyLook()]).toEqual(['plate']);
    setKeyLookOverride(null);
    expect(resolveKeyLook()).toBe(DEFAULT_KEY_LOOKS);
  });
});

describe('key glyph size is unchanged by the looks', () => {
  test('the default fit still reaches 0.31 of a tile; only the plate look shrinks it', () => {
    expect(SHARD_BOARD_FIT.reachOfTile).toBe(0.31);
    const base = resolveShardBoardGlyph(24, 'A', 1);
    expect(resolveShardBoardGlyph(24, 'A', 1, {})).toEqual(base);
    expect(resolveShardBoardGlyph(24, 'A', 1, { reachOfTile: KEY_LOOK.plate.keyReachOfTile }).halfHeight).toBeLessThan(base.halfHeight);
  });
});

describe('resolveKeySonar', () => {
  test('is null under reduced motion and for a non-finite time', () => {
    expect(resolveKeySonar(500, true)).toBeNull();
    expect(resolveKeySonar(Number.NaN, false)).toBeNull();
  });

  test('leaves the key at its own size and widens as it fades, then rests until the next ring', () => {
    const start = resolveKeySonar(0, false)!;
    const mid = resolveKeySonar(KEY_LOOK.sonar.durationMs / 2, false)!;
    const late = resolveKeySonar(KEY_LOOK.sonar.durationMs - 1, false)!;
    expect(start.scale).toBeCloseTo(KEY_LOOK.sonar.fromScale, 5);
    expect(start.alpha).toBeCloseTo(KEY_LOOK.sonar.peakAlpha, 5);
    expect(mid.scale).toBeGreaterThan(start.scale);
    expect(late.scale).toBeGreaterThan(mid.scale);
    expect(late.scale).toBeLessThanOrEqual(KEY_LOOK.sonar.toScale);
    expect(late.alpha).toBeLessThan(mid.alpha);
    expect(resolveKeySonar(KEY_LOOK.sonar.durationMs + 50, false)).toBeNull();
    expect(resolveKeySonar(KEY_LOOK.sonar.periodMs + 10, false)!.scale).toBeGreaterThan(start.scale);
  });
});

describe('resolveKeyGlowPulse', () => {
  test('swings between (1 - swing) and 1 with the key breath, and is steady for bad input', () => {
    const { breatheMin, breatheMax } = SHARD_LOOK.gem;
    expect(resolveKeyGlowPulse(breatheMin, breatheMin, breatheMax)).toBeCloseTo(1 - KEY_LOOK.glow.swing, 5);
    expect(resolveKeyGlowPulse(breatheMax, breatheMin, breatheMax)).toBeCloseTo(1, 5);
    expect(resolveKeyGlowPulse(Number.NaN, breatheMin, breatheMax)).toBe(1);
    expect(resolveKeyGlowPulse(1, 1, 1)).toBe(1);
  });
});

interface Call {
  op: string;
  args: unknown[];
}

const paint = (looks: ReadonlySet<KeyLookId>, opts: { nowMs: number; reducedMotion: boolean; collected?: number; count?: number }): Call[] => {
  const calls: Call[] = [];
  const record = (op: string) => (...args: unknown[]) => { calls.push({ op, args }); };
  const boardGraphics = {
    fillStyle: record('fillStyle'),
    fillCircle: record('fillCircle'),
    lineStyle: record('lineStyle'),
    strokeCircle: record('strokeCircle'),
    strokePoints: record('strokePoints')
  };
  const source = { collected: opts.collected ?? 0, count: opts.count ?? 1, shardX: (i: number) => i, shardY: () => 0 };
  const draw = (ShardSceneLayer.prototype as unknown as Record<string, (...args: unknown[]) => void>).drawKeyLooks!;
  setShardGlyphVariantOverride('A');
  const glyph = resolveShardBoardGlyph(24, 'A', 1);
  draw.call({ boardGraphics }, looks, source, (x: number, y: number) => ({ x: x * 40, y }), 24, glyph.halfHeight, glyph.halfWidth, 0x66ccff, 1, opts.nowMs, opts.reducedMotion);
  return calls;
};

const strokeWidths = (calls: Call[]): number[] => calls.filter((c) => c.op === 'lineStyle').map((c) => c.args[0] as number);

describe('drawKeyLooks paints the key silhouette, never a circle', () => {
  test('glow is the key outline stacked at each configured width, widest first', () => {
    const calls = paint(set('glow'), { nowMs: 0, reducedMotion: true });
    expect(strokeWidths(calls)).toEqual([...KEY_LOOK.glow.widthsCss]);
    expect(calls.filter((c) => c.op === 'strokePoints')).toHaveLength(KEY_LOOK.glow.widthsCss.length);
    expect(calls.some((c) => c.op === 'fillCircle' || c.op === 'strokeCircle')).toBe(false);
  });

  test('sonar draws one outline while a ring is out, none under reduced motion or between rings', () => {
    const live = paint(set('sonar'), { nowMs: 400, reducedMotion: false });
    expect(strokeWidths(live)).toEqual([KEY_LOOK.sonar.strokeCss]);
    expect(live.filter((c) => c.op === 'strokePoints')).toHaveLength(1);
    expect(live.some((c) => c.op === 'strokeCircle')).toBe(false);
    expect(paint(set('sonar'), { nowMs: 400, reducedMotion: true })).toEqual([]);
    expect(paint(set('sonar'), { nowMs: KEY_LOOK.sonar.durationMs + 100, reducedMotion: false })).toEqual([]);
  });

  test('the sonar ring is bigger than the key and only the NEXT key sends one', () => {
    const live = paint(set('sonar'), { nowMs: 900, reducedMotion: false, count: 2 });
    expect(live.filter((c) => c.op === 'strokePoints')).toHaveLength(1);
    const ys = (live.find((c) => c.op === 'strokePoints')!.args[0] as { x: number; y: number }[]).map((p) => p.y);
    const glyph = resolveShardBoardGlyph(24, 'A', 1);
    expect(Math.max(...ys) - Math.min(...ys)).toBeGreaterThan(glyph.halfHeight * 2);
  });

  test('collected keys get nothing; a later key glows dimmer than the next one', () => {
    expect(paint(set('glow', 'sonar'), { nowMs: 400, reducedMotion: false, collected: 1, count: 1 })).toEqual([]);
    const both = paint(set('glow'), { nowMs: 0, reducedMotion: true, collected: 0, count: 2 });
    const steps = KEY_LOOK.glow.widthsCss.length;
    const alphas = both.filter((c) => c.op === 'lineStyle').map((c) => c.args[2] as number);
    expect(alphas).toHaveLength(steps * 2);
    expect(alphas[steps]).toBeLessThan(alphas[0]!);
    const afterFirst = paint(set('glow'), { nowMs: 0, reducedMotion: true, collected: 1, count: 2 });
    expect(afterFirst.filter((c) => c.op === 'strokePoints')).toHaveLength(steps);
  });

  test('the plain key (none) paints nothing extra', () => {
    expect(paint(set(), { nowMs: 400, reducedMotion: false })).toEqual([]);
  });
});
