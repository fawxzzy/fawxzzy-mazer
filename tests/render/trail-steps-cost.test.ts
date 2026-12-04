/**
 * Price of the steps trail (owner 2026-12-03, "last 25 steps"; src/legacy-runtime/legacyStepsTrail.ts). Rule: price every
 * trail layer, and the look must not change.
 *
 * What B changes: a step back used to pop the walked trail, so going back and forth could not grow the route. Now every
 * step is written, so a player who dithers grows the ROUTE by one tile per step. Priced through the real pipeline
 * (route -> buildDeviceSnappedTrailPath -> resampleTrailVertices -> resolveTrailTailTrim, the order MenuScene draws in):
 *
 *  - What is DRAWN stays bounded: the trim keeps the newest 25 tiles, so the stroke's vertex count does not grow with the
 *    history (pinned below, for ping-pong and for a long staircase, the worst realistic shapes).
 *  - What is BUILT grows with the route (the whole route is measured so colours and sparkles keep absolute distances, as
 *    for any forward walk before B). Measured with tmp/bench in the 2026-12-03 lane (desktop node, 14.6 px tiles, ~30 Hz
 *    rebuilds): ping-pong 1.5 ms at 100 steps, 3.3 ms at 2000, 8.4 ms at 6000; staircase 2.5 ms at 600, 10 ms at 2000.
 *    A level's history is replaced on every new level, and a forward walk already built a route of the same length before
 *    B, so this is the same order as before, not a new cost class. Milliseconds are not asserted here (flaky); the route
 *    length is, so a change that makes it grow faster than one tile per step fails.
 */
import { describe, expect, test } from 'vitest';
import { resolveLegacyStepsTrail } from '../../src/legacy-runtime/legacyStepsTrail';
import type { LegacyPoint } from '../../src/legacy-runtime/legacyMaze';
import { resampleTrailVertices } from '../../src/render/navigationCoreTrail';
import { buildDeviceSnappedTrailPath } from '../../src/render/trailDeviceSnap';
import { TRAIL_LIMIT, resolveTrailTailTrim } from '../../src/render/trailLengthLimit';
import { resolveTrailGridPathWithHead } from '../../src/render/trailHeadPath';
import { TrailPerfectPathCache } from '../../src/render/trailPerfectPathCache';
import { shouldRebuildTrail, type TrailDrawRecord, type TrailDrawStamp } from '../../src/render/trailRedrawGate';

const TILE = 14.6;
const DPR = 2.625;
/** The scene resamples every 4 px (MenuScene LEGACY_PLAY_TRAIL_RESAMPLE_INTERVAL_PX). */
const RESAMPLE_PX = 4;

const pingPong = (steps: number): LegacyPoint[] => {
  const history: LegacyPoint[] = [{ x: 5, y: 5 }];
  for (let i = 0; i < steps; i += 1) history.push({ x: i % 2 === 0 ? 6 : 5, y: 5 });
  return history;
};
const staircase = (steps: number): LegacyPoint[] => (
  Array.from({ length: steps + 1 }, (_, i) => ({ x: Math.ceil(i / 2), y: Math.floor(i / 2) }))
);

/** A long staircase, then back and forth across a wrap edge (two tiles that are not neighbours: one zero-length subpath per step). */
const wrapPingPong = (steps: number): LegacyPoint[] => [
  ...staircase(59),
  ...Array.from({ length: steps - 59 }, (_, i) => ({ x: i % 2 === 0 ? 0 : 30, y: 40 }))
];

/** The scene's own order: route, geometry, resample, trim. */
const drawn = (history: readonly LegacyPoint[]) => {
  const route = resolveLegacyStepsTrail(history, history[history.length - 1]!);
  const geometry = buildDeviceSnappedTrailPath({
    gridPath: route, originX: 0, originY: 0, tileSize: TILE, devicePixelRatio: DPR, cornerRadiusRatio: 0.16, playerTrimRatio: 0.3
  });
  const resampled = resampleTrailVertices(geometry.vertices, RESAMPLE_PX);
  const trim = resolveTrailTailTrim(resampled, geometry.totalLength, TILE);
  return { route, geometry, resampled, trim };
};

describe('steps trail cost: what is drawn does not grow with the history', () => {
  test.each([
    ['ping-pong', pingPong],
    ['staircase', staircase],
    ['wrap ping-pong', wrapPingPong]
  ] as const)('%s: the trimmed stroke keeps the same vertex count at 100, 600 and 2000 steps', (name, make) => {
    const kept = [100, 600, 2000].map((steps) => {
      const { trim, route, resampled } = drawn(make(steps));
      expect(route).toHaveLength(steps + 1); // one route tile per step, never more
      expect(trim, `${steps} steps`).not.toBeNull();
      expect(resampled.length).toBeGreaterThan(trim!.vertices.length);
      // The wrap case really is the bad input shape: one zero-length subpath per step.
      if (name === 'wrap ping-pong') expect(resampled.filter((v) => v.newSubpath).length).toBeGreaterThanOrEqual(steps - 59);
      return trim!.vertices.length;
    });
    // About 25 tiles of 14.6 px resampled every 4 px, plus corner and cut vertices: a few hundred at most, and flat.
    for (const count of kept) expect(count).toBeLessThan(400);
    expect(Math.max(...kept) - Math.min(...kept)).toBeLessThanOrEqual(24);
  });

  test('the drawn length is the 25-tile limit however long the history is (ping-pong: the last 25 steps, stacked)', () => {
    for (const steps of [30, 200, 2000]) {
      const { trim } = drawn(pingPong(steps));
      expect(trim!.visibleLength).toBeCloseTo(TRAIL_LIMIT.defaultTiles * TILE, 5);
    }
  });

  test('a history within the limit is not trimmed at all (a short level looks exactly as before)', () => {
    expect(drawn(pingPong(20)).trim).toBeNull();
  });

  test('the colour phase keys on the whole route: kept vertices keep absolute distances that keep growing with every step', () => {
    const a = drawn(pingPong(200));
    const b = drawn(pingPong(201));
    expect(b.geometry.totalLength).toBeGreaterThan(a.geometry.totalLength);
    expect(b.trim!.vertices[b.trim!.vertices.length - 1]!.distance).toBeCloseTo(b.geometry.totalLength, 5);
    expect(b.trim!.cutDistance).toBeGreaterThan(a.trim!.cutDistance);
  });
});

describe('steps trail: the redraw gate and the route cache see every back-step', () => {
  const stamp = (overrides: Partial<TrailDrawStamp>): TrailDrawStamp => ({
    routeRevision: 1, previousTileKey: '5,5', headX: 6, headY: 5, originX: 0, originY: 0, tileSize: TILE,
    alphaMultiplier: 1, styleKey: 'chip', ...overrides
  });

  test('each ping-pong step recomputes the route (a new revision) and the route grows by one tile', () => {
    const cache = new TrailPerfectPathCache();
    const maze = {};
    let trail: LegacyPoint[] = [{ x: 5, y: 5 }];
    let player: LegacyPoint = { x: 5, y: 5 };
    let lastRevision = -1;
    let lastLength = 0;
    for (let i = 0; i < 12; i += 1) {
      player = { x: i % 2 === 0 ? 6 : 5, y: 5 };
      trail = [...trail, player]; // the scene replaces `trail` and `player` with new objects on every step
      const route = cache.resolve(maze, trail, player, () => resolveLegacyStepsTrail(trail, player));
      expect(cache.revision, `step ${i}`).toBeGreaterThan(lastRevision);
      expect(route.length, `step ${i}`).toBe(lastLength + 1 + (i === 0 ? 1 : 0));
      lastRevision = cache.revision;
      lastLength = route.length;
    }
    // The same frame again does not recompute.
    const before = cache.computeCount;
    cache.resolve(maze, trail, player, () => resolveLegacyStepsTrail(trail, player));
    expect(cache.computeCount).toBe(before);
  });

  test('a back-step changes the stamp (route revision and previous tile), so the gate rebuilds at once, not after the throttle', () => {
    const record: TrailDrawRecord = { stamp: stamp({}), drawnAtMs: 1000, totalLength: 100, costMs: 3 };
    const afterBackStep = stamp({ routeRevision: 2, previousTileKey: '6,5', headX: 5, headY: 5 });
    expect(shouldRebuildTrail(record, afterBackStep, 1001, false)).toBe(true);
    // Same stamp, not time-driven: no rebuild (the gate still saves work between steps).
    expect(shouldRebuildTrail(record, stamp({}), 1001, false)).toBe(false);
  });

  test('during a back-step glide the head retraces the stacked segment: the path is [..., previous tile, head]', () => {
    // Ping-pong A(5,5) -> B(6,5) -> A: the route is [A, B, A]; previous tile B, the head is part way from B to A.
    const history = [{ x: 5, y: 5 }, { x: 6, y: 5 }, { x: 5, y: 5 }];
    const route = resolveLegacyStepsTrail(history, history[2]!);
    expect(route).toEqual([{ x: 5, y: 5 }, { x: 6, y: 5 }, { x: 5, y: 5 }]);
    const path = resolveTrailGridPathWithHead(route, { x: 6, y: 5 }, { x: 5.6, y: 5 });
    expect(path).toEqual([{ x: 5, y: 5 }, { x: 6, y: 5 }, { x: 5.6, y: 5 }]);
  });
});
