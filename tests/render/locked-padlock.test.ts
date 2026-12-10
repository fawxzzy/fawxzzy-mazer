import { readFileSync } from 'node:fs';
import { describe, expect, test } from 'vitest';
import {
  drawLockedPadlock,
  LOCKED_PADLOCK,
  resolvePadlockGeometry,
  resolvePadlockGlint,
  type PadlockFrame,
  type PadlockGraphics,
  type PadlockPoint
} from '../../src/render/lockedPadlock';

const TILE = 19;
const CX = 100;
const CY = 200;
const PALETTE = { tone: 0x111111, dark: 0x222222, light: 0x333333 };
/** A time that falls between glints, so only the padlock itself is drawn. */
const BETWEEN_GLINTS_MS = LOCKED_PADLOCK.glintMs + 100;

const frame = (over: Partial<PadlockFrame> = {}): PadlockFrame => ({
  cx: CX, cy: CY, tile: TILE, palette: PALETTE, alpha: 1, timeMs: BETWEEN_GLINTS_MS, reducedMotion: false, burst: null, ...over
});

const recorder = (): { g: PadlockGraphics; calls: string[]; points: PadlockPoint[] } => {
  const calls: string[] = [];
  const points: PadlockPoint[] = [];
  const g: PadlockGraphics = {
    fillStyle: (c, a) => calls.push(`fillStyle ${c} ${(a ?? 1).toFixed(3)}`),
    fillCircle: (x, y, r) => { calls.push(`fillCircle ${x.toFixed(2)} ${y.toFixed(2)} ${r.toFixed(2)}`); points.push({ x, y }); },
    fillPoints: (pts) => { calls.push(`fillPoints ${pts.length}`); points.push(...pts); },
    lineStyle: (w, c, a) => calls.push(`lineStyle ${w} ${c} ${(a ?? 1).toFixed(3)}`),
    beginPath: () => calls.push('beginPath'),
    moveTo: (x, y) => { calls.push(`moveTo ${x.toFixed(2)} ${y.toFixed(2)}`); points.push({ x, y }); },
    lineTo: (x, y) => { calls.push(`lineTo ${x.toFixed(2)} ${y.toFixed(2)}`); points.push({ x, y }); },
    closePath: () => calls.push('closePath'),
    strokePath: () => calls.push('strokePath')
  };
  return { g, calls, points };
};

const read = (path: string): string => readFileSync(path, 'utf8');

describe('the locked padlock fits the corridor', () => {
  const reach = (points: readonly PadlockPoint[]): number => Math.max(...points.map((p) => Math.max(Math.abs(p.x - CX), Math.abs(p.y - CY)))) / TILE;

  test('at rest and while the glint crosses it stays within the clear floor (0.46 tile from the star centre)', () => {
    for (const timeMs of [0, 100, 350, 600, BETWEEN_GLINTS_MS, 1234]) {
      const { g, points } = recorder();
      drawLockedPadlock(g, frame({ timeMs }));
      expect(points.length).toBeGreaterThan(5);
      expect(reach(points), `t ${timeMs}`).toBeLessThanOrEqual(LOCKED_PADLOCK.maxReachOfTile + 0.001);
    }
  });

  test('the same fit holds at the smallest and a large tile', () => {
    for (const tile of [12, 19, 48]) {
      const { g, points } = recorder();
      drawLockedPadlock(g, frame({ tile }));
      const farthest = Math.max(...points.map((p) => Math.max(Math.abs(p.x - CX), Math.abs(p.y - CY)))) / tile;
      expect(farthest, `tile ${tile}`).toBeLessThanOrEqual(LOCKED_PADLOCK.maxReachOfTile + 0.001);
    }
  });
});

describe('the locked padlock holds still (no ring turning, no ping)', () => {
  test('between glints the picture is identical at any time: nothing turns, travels or pings', () => {
    const a = recorder();
    drawLockedPadlock(a.g, frame({ timeMs: BETWEEN_GLINTS_MS }));
    const period = LOCKED_PADLOCK.glintPeriodMs;
    for (const timeMs of [BETWEEN_GLINTS_MS + 150, BETWEEN_GLINTS_MS + period, BETWEEN_GLINTS_MS + (7 * period), BETWEEN_GLINTS_MS + 123_456 * period]) {
      const b = recorder();
      drawLockedPadlock(b.g, frame({ timeMs }));
      expect(b.calls, `t ${timeMs}`).toEqual(a.calls);
    }
  });

  test('nothing is drawn at alpha 0 or without a tile', () => {
    const a = recorder();
    drawLockedPadlock(a.g, frame({ alpha: 0 }));
    expect(a.calls).toEqual([]);
    const b = recorder();
    drawLockedPadlock(b.g, frame({ tile: 0 }));
    expect(b.calls).toEqual([]);
  });

  test('reduced motion draws the same picture at any time, glint window included', () => {
    const a = recorder();
    drawLockedPadlock(a.g, frame({ reducedMotion: true, timeMs: 10 }));
    const b = recorder();
    drawLockedPadlock(b.g, frame({ reducedMotion: true, timeMs: 987_654 }));
    expect(a.calls).toEqual(b.calls);
    const rest = recorder();
    drawLockedPadlock(rest.g, frame({ reducedMotion: true, timeMs: BETWEEN_GLINTS_MS }));
    expect(a.calls).toEqual(rest.calls);
    expect(resolvePadlockGlint(500, true)).toBeNull();
  });

  test('the glint is the one motion in full motion: it crosses the body, then is gone until the next period', () => {
    const rest = recorder();
    drawLockedPadlock(rest.g, frame({ timeMs: BETWEEN_GLINTS_MS }));
    const glinting = recorder();
    drawLockedPadlock(glinting.g, frame({ timeMs: LOCKED_PADLOCK.glintMs / 2 }));
    expect(glinting.calls.length).toBeGreaterThan(rest.calls.length);
    expect(glinting.calls.slice(0, rest.calls.length)).toEqual(rest.calls);
    expect(resolvePadlockGlint(100, false)).not.toBeNull();
    expect(resolvePadlockGlint(LOCKED_PADLOCK.glintMs + 50, false)).toBeNull();
    expect(resolvePadlockGlint(LOCKED_PADLOCK.glintPeriodMs + 100, false)).not.toBeNull();
    expect(resolvePadlockGlint(Number.NaN, false)).toBeNull();
  });
});

describe('the unlock', () => {
  test('lifts the shackle and leaves the body where it was', () => {
    const locked = resolvePadlockGeometry(CX, CY, TILE, 0);
    const lifted = resolvePadlockGeometry(CX, CY, TILE, LOCKED_PADLOCK.liftOfTile * TILE);
    expect(Math.min(...lifted.shackle.map((p) => p.y))).toBeLessThan(Math.min(...locked.shackle.map((p) => p.y)));
    expect(lifted.body).toEqual(locked.body);
    const a = recorder();
    drawLockedPadlock(a.g, frame({ burst: null }));
    const b = recorder();
    drawLockedPadlock(b.g, frame({ burst: 0.4 }));
    expect(a.calls).not.toEqual(b.calls);
  });

  test('while it opens only the shackle rises past the locked fit, by at most the lift; the body and sides stay inside it', () => {
    const k = LOCKED_PADLOCK;
    for (const burst of [0.1, 0.25, 0.5, 1]) {
      const { g, points } = recorder();
      drawLockedPadlock(g, frame({ burst }));
      const up = Math.max(...points.map((p) => CY - p.y)) / TILE;
      const down = Math.max(...points.map((p) => p.y - CY)) / TILE;
      const side = Math.max(...points.map((p) => Math.abs(p.x - CX))) / TILE;
      expect(up, `up @ ${burst}`).toBeLessThanOrEqual(k.maxReachOfTile + k.liftOfTile + 0.001);
      expect(down, `down @ ${burst}`).toBeLessThanOrEqual(k.maxReachOfTile + 0.001);
      expect(side, `side @ ${burst}`).toBeLessThanOrEqual(k.maxReachOfTile + 0.001);
    }
  });

  test('no glint while it opens, and it fades with the board cage alpha', () => {
    const open = recorder();
    drawLockedPadlock(open.g, frame({ burst: 0.4, timeMs: LOCKED_PADLOCK.glintMs / 2 }));
    const openAtRest = recorder();
    drawLockedPadlock(openAtRest.g, frame({ burst: 0.4, timeMs: BETWEEN_GLINTS_MS }));
    expect(open.calls).toEqual(openAtRest.calls);
    const faded = recorder();
    drawLockedPadlock(faded.g, frame({ alpha: 0.25 }));
    expect(faded.calls).not.toEqual(recorder().calls);
    expect(faded.calls.some((c) => c.startsWith('lineStyle') && c.endsWith(' 0.250'))).toBe(true);
  });
});

describe('the board and the Guide icon paint the padlock; the old ring and ping are gone', () => {
  test('the shard layer draws the padlock and no longer has the ring, the turn or the inward ping', () => {
    const layer = read('src/render/shardSceneLayer.ts');
    expect(layer).toMatch(/drawLockedPadlock\(this\.lockGraphics/);
    expect(layer).not.toMatch(/drawShardCageRing|resolveShardCageRotation|resolveShardInwardPing|drawDottedRing|SHARD_LOOK\.inwardPing/);
    const look = read('src/render/shardLook.ts');
    expect(look).not.toMatch(/resolveShardCageRotation|resolveShardInwardPing|drawShardCageRing|inwardPing/);
  });

  test('the gems, the key looks and the padlock each multiply their own cell alpha (a key never shows on another icon\'s beam)', () => {
    const layer = read('src/render/shardSceneLayer.ts');
    expect(layer).toContain('const own = iconAlpha ? iconAlpha(source.shardX(index), source.shardY(index)) : 1;');
    expect(layer).toContain('drawShardGem(g, p.x, p.y, hh * scale, hw * scale, fade * own, keyline, tone);');
    expect(layer).toContain('fade * own * KEY_QUEUED_LOOK.greyAlpha');
    expect(layer).toContain('alpha: fade * (iconAlpha ? iconAlpha(goal.x, goal.y) : 1) * visual.cageAlpha,');
    expect(read('src/render/shardPlayPresenter.ts')).toContain('layout.iconAlpha(this.run.shardX(0), this.run.shardY(0))');
  });

  test('the layer hands its lock layer to the scene so it sits above the end star', () => {
    expect(read('src/render/shardPlayPresenter.ts')).toMatch(/get boardTopObjects\(\)[^{]*\{\s*return \[this\.layer\.lockGraphics\]/);
    expect(read('src/scenes/MenuScene.ts')).toMatch(/this\.shards \? this\.shards\.boardTopObjects : \[\]/);
  });

  test('the locked end star stays still and dim (no spin clock, no beacon) under the padlock', () => {
    expect(read('src/render/shardPlayPresenter.ts')).toMatch(/opacity: SHARD_LOOK\.cage\.lockedStarOpacity, clockMs: 0, still: true/);
  });
});
