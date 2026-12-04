import { afterEach, describe, expect, test } from 'vitest';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { buildContinuousTrailPath, resampleTrailVertices, type TrailVertex } from '../../src/render/navigationCoreTrail';
import { placeStarDustSparkles, readStarDustSparkle, type StarDustSegment } from '../../src/render/starDustTrailCanvas';
import {
  parseTrailLimit,
  resolveTrailLimitTiles,
  resolveTrailTailFeather,
  resolveTrailTailTrim,
  setTrailLimitOverride,
  TRAIL_LIMIT,
  trimTrailVerticesToTail
} from '../../src/render/trailLengthLimit';

// Trail length limit (Zac 2026-12-03: always the newest 25 tiles, old end undraws smoothly). Only what is DRAWN is trimmed.

const TILE = 16;
/** The scene resamples the trail every 4 px (MenuScene LEGACY_PLAY_TRAIL_RESAMPLE_INTERVAL_PX). */
const RESAMPLE_PX = 4;
/** A straight route of `tiles` tiles resampled every 4 px, distances from 0. */
const route = (tiles: number, tile = TILE): TrailVertex[] => {
  const out: TrailVertex[] = [];
  for (let d = 0; d <= tiles * tile + 1e-9; d += RESAMPLE_PX) out.push({ x: d, y: 0, distance: d, newSubpath: false });
  return out;
};
const scene = readFileSync(join(__dirname, '..', '..', 'src', 'scenes', 'MenuScene.ts'), 'utf8');

afterEach(() => setTrailLimitOverride(undefined));

describe('limit value', () => {
  test('the default is 25 tiles (Zac\'s pick)', () => {
    expect(TRAIL_LIMIT.defaultTiles).toBe(25);
  });

  test.each([
    [null, 25], ['', 25], ['?previewLevel=3', 25], ['?trailLimit=abc', 25], ['?trailLimit=1', 25], ['?trailLimit=999', 25],
    ['?trailLimit=off', null], ['?trailLimit=OFF', null], ['?trailLimit=30', 30], ['?a=1&trailLimit=10', 10], ['40', 40]
  ] as const)('?trailLimit= %s -> %s (QA / cost-probe override; anything unknown keeps the default)', (search, expected) => {
    expect(parseTrailLimit(search)).toBe(expected);
  });

  test('no switch on the page means the default limit is on', () => {
    expect(resolveTrailLimitTiles()).toBe(25);
    expect(resolveTrailTailTrim(route(100), 100 * TILE, TILE)!.visibleLength).toBeCloseTo(25 * TILE);
  });

  test('a trail not longer than the limit is not touched (drawn exactly as before)', () => {
    expect(resolveTrailTailTrim(route(25), 25 * TILE, TILE)).toBeNull();
    expect(resolveTrailTailTrim(route(10), 10 * TILE, TILE)).toBeNull();
  });

  test('off draws the whole route', () => {
    setTrailLimitOverride(null);
    expect(resolveTrailTailTrim(route(100), 100 * TILE, TILE)).toBeNull();
  });
});

describe('trimTrailVerticesToTail', () => {
  test('nothing to trim when the route is not longer than the limit', () => {
    expect(trimTrailVerticesToTail(route(10), 10 * TILE, 10 * TILE, 24)).toBeNull();
    expect(trimTrailVerticesToTail(route(5), 5 * TILE, 10 * TILE, 24)).toBeNull();
  });

  test('keeps exactly the newest limit, cut sub-tile, with absolute distances', () => {
    const total = (40 * TILE) + 5; // head 5 px into a tile: the cut is not on a vertex
    const vertices = [...route(40), { x: total, y: 0, distance: total, newSubpath: false }];
    const trim = trimTrailVerticesToTail(vertices, total, 30 * TILE, 24)!;
    expect(trim.cutDistance).toBeCloseTo(total - (30 * TILE));
    expect(trim.visibleLength).toBeCloseTo(30 * TILE);
    expect(trim.vertices[0]!.distance).toBeCloseTo(trim.cutDistance);
    expect(trim.vertices[0]!.x).toBeCloseTo(trim.cutDistance);
    expect(trim.vertices.at(-1)!.distance).toBe(total);
    // Every kept vertex past the cut is the original object (same distance, so the same colour and sparkle index).
    for (const v of trim.vertices.slice(1)) expect(vertices).toContain(v);
  });

  test('the cut moves continuously with the head (no tile-sized jumps)', () => {
    let previous: number | null = null;
    for (let head = 30 * TILE; head <= 32 * TILE; head += 0.5) {
      const vertices = [...route(29), { x: head, y: 0, distance: head, newSubpath: false }];
      const trim = trimTrailVerticesToTail(vertices, head, 20 * TILE, 24)!;
      if (previous !== null) expect(trim.cutDistance - previous).toBeCloseTo(0.5);
      previous = trim.cutDistance;
    }
  });

  test('a cut inside a subpath break starts at the next subpath (no line across the gap)', () => {
    const vertices: TrailVertex[] = [
      { x: 0, y: 0, distance: 0, newSubpath: false },
      { x: 10, y: 0, distance: 10, newSubpath: false },
      { x: 200, y: 0, distance: 20, newSubpath: true },
      { x: 300, y: 0, distance: 120, newSubpath: false }
    ];
    const trim = trimTrailVerticesToTail(vertices, 120, 105, 0)!;
    expect(trim.vertices[0]).toBe(vertices[2]);
  });

  test('one-point subpaths (a wrap crossing stepped across again and again) are dropped: same segments, bounded vertices', () => {
    const vertices: TrailVertex[] = [];
    for (let i = 0; i <= 60; i += 1) vertices.push({ x: i * TILE, y: 0, distance: i * TILE, newSubpath: i === 0 });
    const total = 60 * TILE;
    // Every crossing is its own zero-length subpath: it adds no distance and draws no line.
    for (let i = 0; i < 500; i += 1) vertices.push({ x: (i % 2) * 300, y: 40, distance: total, newSubpath: true });
    const trim = trimTrailVerticesToTail(vertices, total, 25 * TILE, 24)!;
    // The cut vertex, the 25 tiles of real route, and the newest vertex: not 500 more.
    expect(trim.vertices).toHaveLength(1 + 25 + 1);
    expect(trim.vertices.at(-1)).toBe(vertices.at(-1));
    expect(trim.vertices.at(-1)!.distance).toBe(total);
    // What the painter would stroke (a vertex that does not start a subpath, joined to the one before it) is unchanged.
    const strokes = (vs: readonly TrailVertex[]) => vs.slice(1).flatMap((v, i) => (v.newSubpath ? [] : [[vs[i]!.x, vs[i]!.y, v.x, v.y, v.distance]]));
    const reference = [trim.vertices[0]!, ...vertices.filter((v, i) => i > 0 && v.distance > trim.cutDistance)];
    expect(strokes(trim.vertices)).toEqual(strokes(reference));
    expect(strokes(trim.vertices)).toHaveLength(25);
  });

  test('the input route (the walked trail) is never mutated', () => {
    const vertices = route(60);
    const before = JSON.stringify(vertices);
    trimTrailVerticesToTail(vertices, 60 * TILE, 25 * TILE, 24);
    expect(JSON.stringify(vertices)).toBe(before);
    expect(vertices.length).toBe(route(60).length);
  });
});

describe('tail feather', () => {
  test('0 at the cut, 1 past the feather, and grows in as trimming starts', () => {
    const vertices = route(60);
    const full = trimTrailVerticesToTail(vertices, 60 * TILE, 30 * TILE, 24)!;
    expect(full.featherStrength).toBe(1);
    expect(resolveTrailTailFeather(full, full.cutDistance)).toBe(0);
    expect(resolveTrailTailFeather(full, full.cutDistance + 12)).toBeCloseTo(0.5);
    expect(resolveTrailTailFeather(full, full.cutDistance + 24)).toBe(1);
    const barely = trimTrailVerticesToTail(vertices, 60 * TILE, (60 * TILE) - 2.4, 24)!;
    expect(barely.featherStrength).toBeCloseTo(0.1);
    expect(resolveTrailTailFeather(barely, barely.cutDistance)).toBeCloseTo(0.9);
  });

  test('scene call uses the override and the feather length in tiles', () => {
    setTrailLimitOverride(20);
    const trim = resolveTrailTailTrim(route(50), 50 * TILE, TILE)!;
    expect(trim.visibleLength).toBeCloseTo(20 * TILE);
    expect(trim.featherPx).toBe(TRAIL_LIMIT.featherTiles * TILE);
  });
});

describe('what stays drawn looks the same', () => {
  const segmentsOf = (vertices: readonly TrailVertex[]): StarDustSegment[] => vertices.slice(1).map((current, i) => ({
    previous: vertices[i]!, current, glowColor: 0x112233, coreColor: 0x445566, alpha: 1
  }));
  const place = (segments: StarDustSegment[]) => {
    const n = placeStarDustSparkles(segments, { tileSize: TILE, timeMs: 1234, animated: true, originAdvancePx: 37 });
    return Array.from({ length: n }, (_, i) => readStarDustSparkle(i));
  };

  test('sparkles past the cut are placed, sized and phased exactly as on the whole route', () => {
    const vertices = route(80);
    const whole = place(segmentsOf(vertices));
    const trim = trimTrailVerticesToTail(vertices, 80 * TILE, 30 * TILE, 24)!;
    const kept = place(segmentsOf(trim.vertices));
    const tail = whole.filter((s) => s.x >= trim.cutDistance - 1e-9);
    expect(kept.length).toBe(tail.length);
    kept.forEach((s, i) => {
      expect(s.x).toBeCloseTo(tail[i]!.x, 9);
      expect(s.radius).toBeCloseTo(tail[i]!.radius, 9);
    });
  });

  test('the scene applies the trim only through resolveTrailTailTrim, after the whole route is built', () => {
    expect(scene).toContain('const tailTrim = resolveTrailTailTrim(resampledVertices, geometry.totalLength, tileSize);');
    expect(scene).toContain('const vertices = tailTrim ? tailTrim.vertices : resampledVertices;');
    // The palette head (player / bleed glow colour) and the redraw gate's record keep the whole route's length.
    expect(scene).toContain('distanceTiles: (geometry.totalLength + this.trailOriginAdvanceDistancePx) / tileSize');
    expect(scene).toContain('totalLength: geometry.totalLength,');
  });
});

// Standing cost rule (price every trail layer): the painter is handed at most the newest 25 tiles of segments, whatever the
// route length. The feather sits inside the 25 tiles, so the only allowance is the interpolated first vertex at the cut.
describe('cost guard: the painter never receives more than 25 tiles of segments', () => {
  const phoneTile = 14.6;
  const maxSegments = Math.ceil((TRAIL_LIMIT.defaultTiles * phoneTile) / RESAMPLE_PX) + 1;

  test.each([26, 100, 600, 1200])('route of %s tiles: the drawn span is 25 tiles and the segment count is capped', (tiles) => {
    const vertices = route(tiles, phoneTile);
    const total = vertices.at(-1)!.distance;
    const trim = resolveTrailTailTrim(vertices, total, phoneTile)!;
    expect(trim).not.toBeNull();
    const span = trim.vertices.at(-1)!.distance - trim.vertices[0]!.distance;
    expect(span).toBeLessThanOrEqual((TRAIL_LIMIT.defaultTiles * phoneTile) + 1e-6);
    expect(trim.vertices.length - 1).toBeLessThanOrEqual(maxSegments);
  });

  // Real routes turn corners, and corner rounding keeps its own dense points, so a straight line under-counts. A staircase
  // (a turn every tile, the densest a maze allows) through the real geometry builder: the trimmed segment count at any route
  // length stays at what a 27-tile staircase draws untrimmed (25 tiles plus the cut vertex and one corner of phase slack).
  test('corner-dense routes: segment count does not grow with route length', () => {
    const staircase = (tiles: number) => {
      const gridPath = Array.from({ length: tiles + 1 }, (_, i) => ({ x: Math.ceil(i / 2), y: Math.floor(i / 2) }));
      const geometry = buildContinuousTrailPath({
        gridPath, originX: 0, originY: 0, tileSize: phoneTile, cornerRadiusRatio: 0.16, playerTrimRatio: 0.3
      });
      return { vertices: resampleTrailVertices(geometry.vertices, RESAMPLE_PX), total: geometry.totalLength };
    };
    const budget = staircase(27).vertices.length - 1;
    for (const tiles of [100, 600, 1200]) {
      const { vertices, total } = staircase(tiles);
      const trim = resolveTrailTailTrim(vertices, total, phoneTile)!;
      expect(trim.visibleLength).toBeCloseTo(TRAIL_LIMIT.defaultTiles * phoneTile);
      expect(trim.vertices.length - 1).toBeLessThanOrEqual(budget);
    }
  });

  test('sparkle count at 600 tiles is no more than an untrimmed 25-tile trail plus one', () => {
    const place = (vertices: readonly TrailVertex[]) => placeStarDustSparkles(
      vertices.slice(1).map((current, i) => ({ previous: vertices[i]!, current, glowColor: 1, coreColor: 2, alpha: 1 })),
      { tileSize: phoneTile, timeMs: 0, animated: false, originAdvancePx: 0 }
    );
    const long = route(600, phoneTile);
    const trim = resolveTrailTailTrim(long, long.at(-1)!.distance, phoneTile)!;
    expect(place(trim.vertices)).toBeLessThanOrEqual(place(route(25, phoneTile)) + 1);
  });
});
