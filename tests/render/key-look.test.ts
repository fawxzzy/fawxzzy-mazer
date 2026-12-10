import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest';
import {
  DEFAULT_KEY_LOOKS,
  DEFAULT_KEY_POWER,
  KEY_LOOK,
  KEY_POWER_PRESETS,
  parseKeyLook,
  parseKeyPower,
  resolveKeyGlowPulse,
  resolveKeyLook,
  resolveKeyPower,
  resolveKeySonar,
  setKeyLookOverride,
  setKeyPowerOverride,
  type KeyLookId,
  type KeyPowerId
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
  setKeyPowerOverride(null);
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

const paint = (looks: ReadonlySet<KeyLookId>, opts: { nowMs: number; reducedMotion: boolean; collected?: number; count?: number; iconAlpha?: (x: number, y: number) => number }): Call[] => {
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
  draw.call({ boardGraphics }, looks, source, (x: number, y: number) => ({ x: x * 40, y }), 24, glyph.halfHeight, glyph.halfWidth, 0x66ccff, 1, opts.nowMs, opts.reducedMotion, opts.iconAlpha);
  return calls;
};

const strokeWidths = (calls: Call[]): number[] => calls.filter((c) => c.op === 'lineStyle').map((c) => c.args[0] as number);

describe('drawKeyLooks paints the key silhouette, never a circle', () => {
  // These pin the numbers of the look that shipped in #759, which is strength A; the default is now C (tested below).
  beforeEach(() => setKeyPowerOverride('A'));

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

  // Zac 2026-12-09 pick 1 (keyQueuedLook.ts): only the next key glows; a queued key waits in grey with no halo.
  test('collected keys get nothing; only the next key glows, a queued key gets no halo', () => {
    expect(paint(set('glow', 'sonar'), { nowMs: 400, reducedMotion: false, collected: 1, count: 1 })).toEqual([]);
    const steps = KEY_LOOK.glow.widthsCss.length;
    const centreX = (calls: Call[]): number[] => calls.filter((c) => c.op === 'strokePoints').map((c) => (c.args[0] as { x: number }[])[0]!.x);
    const both = paint(set('glow'), { nowMs: 0, reducedMotion: true, collected: 0, count: 2 });
    expect(both.filter((c) => c.op === 'lineStyle')).toHaveLength(steps);
    const afterFirst = paint(set('glow'), { nowMs: 0, reducedMotion: true, collected: 1, count: 2 });
    expect(afterFirst.filter((c) => c.op === 'strokePoints')).toHaveLength(steps);
    // The halo moves to the new next key once the first is taken.
    expect(Math.min(...centreX(afterFirst))).toBeGreaterThan(Math.max(...centreX(both)));
  });

  test('the sonar of the next key waits for its own beam (mazeIconReveal.ts): no ring over an empty cell', () => {
    const live = { nowMs: 400, reducedMotion: false, count: 2 };
    expect(paint(set('sonar'), live).filter((c) => c.op === 'strokePoints')).toHaveLength(1);
    // The next key (x 0) is still hidden; a later key being visible must not make the ring show.
    expect(paint(set('sonar'), { ...live, iconAlpha: (x) => (x === 0 ? 0 : 1) })).toEqual([]);
    expect(paint(set('sonar'), { ...live, iconAlpha: () => 0 })).toEqual([]);
    // Visible next key: the ring is back and no dimmer than without the registry.
    const shown = paint(set('sonar'), { ...live, iconAlpha: (x) => (x === 0 ? 1 : 0) });
    expect(shown.filter((c) => c.op === 'strokePoints')).toHaveLength(1);
    expect(shown.filter((c) => c.op === 'lineStyle').map((c) => c.args[2])).toEqual(paint(set('sonar'), live).filter((c) => c.op === 'lineStyle').map((c) => c.args[2]));
  });

  test('the next key glows only once its own beam has landed (mazeIconReveal.ts): a hidden key paints nothing', () => {
    const steps = KEY_LOOK.glow.widthsCss.length;
    const centreX = (calls: Call[]): number[] => calls.filter((c) => c.op === 'strokePoints').map((c) => (c.args[0] as { x: number }[])[0]!.x);
    // Next key hidden, queued key visible: nothing glows (a queued key never has a halo).
    expect(paint(set('glow'), { nowMs: 0, reducedMotion: true, collected: 0, count: 2, iconAlpha: (x) => (x === 0 ? 0 : 1) })).toEqual([]);
    const onlyNext = paint(set('glow'), { nowMs: 0, reducedMotion: true, collected: 0, count: 2, iconAlpha: (x) => (x === 1 ? 0 : 1) });
    expect(onlyNext.filter((c) => c.op === 'strokePoints')).toHaveLength(steps);
    expect(new Set(centreX(onlyNext).map((x) => Math.round(x / 10))).size).toBe(1);
    expect(paint(set('glow'), { nowMs: 0, reducedMotion: true, collected: 0, count: 2, iconAlpha: () => 0 })).toEqual([]);
    expect(paint(set('glow'), { nowMs: 0, reducedMotion: true, collected: 0, count: 2 }).filter((c) => c.op === 'strokePoints')).toHaveLength(steps);
  });

  test('the plain key (none) paints nothing extra', () => {
    expect(paint(set(), { nowMs: 400, reducedMotion: false })).toEqual([]);
  });
});

/*
 * Key strength (`?keyPower=`, 2026-12-03). Zac: "why doesnt the key object have a key shaped ping effect like i asked for
 * before? and its glow is weak its still hard to see". A is the look that shipped in #759 and stays reachable with ?keyPower=A; C is now the default; B to D only turn the numbers up.
 */
describe('parseKeyPower', () => {
  test('no switch, empty and unknown values are the default strength', () => {
    expect(DEFAULT_KEY_POWER).toBe('C');
    for (const search of [undefined, null, '', '?x=1', '?keyPower=', '?keyPower=Z', '?keyPower=constructor']) {
      expect(parseKeyPower(search)).toBe(DEFAULT_KEY_POWER);
    }
  });

  test('a letter picks a strength, any case, alongside other params', () => {
    expect(parseKeyPower('?keyPower=c')).toBe('C');
    expect(parseKeyPower('?previewLevel=28&seed=22&keyPower=D')).toBe('D');
    expect(parseKeyPower('B')).toBe('B');
  });

  test('resolveKeyPower follows the override, then falls back to the page default', () => {
    setKeyPowerOverride('C');
    expect(resolveKeyPower().id).toBe('C');
    setKeyPowerOverride(null);
    expect(resolveKeyPower().id).toBe(DEFAULT_KEY_POWER);
  });
});

describe('key strengths', () => {
  const ids = Object.keys(KEY_POWER_PRESETS) as KeyPowerId[];

  test('A is exactly the look shipped in #759', () => {
    const a = KEY_POWER_PRESETS.A;
    expect(a.glow).toBe(KEY_LOOK.glow);
    expect(a.core.strokeCss).toBe(0);
    expect(a.sonar).toMatchObject({ ...KEY_LOOK.sonar, rings: 1, holdAlpha: false, casingExtraCss: 0 });
  });

  test('every step up is stronger: wider, brighter halo, a wider ping, never less visible', () => {
    for (let i = 1; i < ids.length; i += 1) {
      const lower = KEY_POWER_PRESETS[ids[i - 1]!];
      const higher = KEY_POWER_PRESETS[ids[i]!];
      expect(higher.glow.widthsCss[0]!).toBeGreaterThanOrEqual(lower.glow.widthsCss[0]!);
      expect(higher.glow.stepAlpha).toBeGreaterThanOrEqual(lower.glow.stepAlpha);
      expect(higher.sonar.toScale).toBeGreaterThanOrEqual(lower.sonar.toScale);
      expect(higher.sonar.strokeCss).toBeGreaterThanOrEqual(lower.sonar.strokeCss);
    }
  });

  test('a ping always starts at the key and ends inside its period', () => {
    for (const id of ids) {
      const s = KEY_POWER_PRESETS[id].sonar;
      expect(s.fromScale).toBe(1);
      expect(s.durationMs).toBeLessThanOrEqual(s.periodMs);
      expect(s.peakAlpha).toBeLessThanOrEqual(1);
      expect(s.rings).toBeGreaterThanOrEqual(1);
      expect(s.rings * s.staggerMs).toBeLessThanOrEqual(s.periodMs * s.rings);
    }
  });

  test('a held ping is still bright at half way where the linear ping has halved', () => {
    const s = KEY_POWER_PRESETS.C.sonar;
    const held = resolveKeySonar(s.durationMs / 2, false, s, true)!;
    const linear = resolveKeySonar(s.durationMs / 2, false, s, false)!;
    expect(linear.alpha).toBeCloseTo(s.peakAlpha / 2, 5);
    expect(held.alpha).toBeGreaterThan(linear.alpha);
  });
});

describe('drawKeyLooks at each strength', () => {
  test('the default strength paints exactly what C paints', () => {
    const base = paint(set('glow', 'sonar'), { nowMs: 400, reducedMotion: false });
    setKeyPowerOverride('C');
    expect(paint(set('glow', 'sonar'), { nowMs: 400, reducedMotion: false })).toEqual(base);
  });

  test('C adds one bright rim at the key edge after the halo, in the key shape', () => {
    setKeyPowerOverride('C');
    const calls = paint(set('glow'), { nowMs: 0, reducedMotion: true });
    const widths = strokeWidths(calls);
    expect(widths).toHaveLength(KEY_POWER_PRESETS.C.glow.widthsCss.length + 1);
    expect(widths.slice(0, -1)).toEqual([...KEY_POWER_PRESETS.C.glow.widthsCss]);
    expect(widths[widths.length - 1]).toBe(KEY_POWER_PRESETS.C.core.strokeCss);
    expect(calls.some((c) => c.op === 'fillCircle' || c.op === 'strokeCircle')).toBe(false);
  });

  test('C puts a dark casing under its ping', () => {
    setKeyPowerOverride('C');
    const s = KEY_POWER_PRESETS.C.sonar;
    const calls = paint(set('sonar'), { nowMs: 400, reducedMotion: false });
    expect(strokeWidths(calls)).toEqual([s.strokeCss + s.casingExtraCss, s.strokeCss]);
  });

  test('D sends three rings at once, 800 ms apart, and none under reduced motion', () => {
    setKeyPowerOverride('D');
    const s = KEY_POWER_PRESETS.D.sonar;
    const live = paint(set('sonar'), { nowMs: 1700, reducedMotion: false });
    expect(live.filter((c) => c.op === 'strokePoints')).toHaveLength(s.rings * 2);
    expect(strokeWidths(live)).toEqual([s.strokeCss + s.casingExtraCss, s.strokeCss, s.strokeCss + s.casingExtraCss, s.strokeCss, s.strokeCss + s.casingExtraCss, s.strokeCss]);
    expect(paint(set('sonar'), { nowMs: 1700, reducedMotion: true })).toEqual([]);
  });

  test('only the NEXT key sends rings, at every strength', () => {
    for (const id of Object.keys(KEY_POWER_PRESETS) as KeyPowerId[]) {
      setKeyPowerOverride(id);
      const one = paint(set('sonar'), { nowMs: 100, reducedMotion: false, count: 1 });
      const three = paint(set('sonar'), { nowMs: 100, reducedMotion: false, count: 3 });
      expect(one.length).toBeGreaterThan(0);
      expect(three).toEqual(one);
    }
  });
});
