import { afterAll, describe, expect, test, vi } from 'vitest';
import { createShippedPlayJobInput, installShardsLikePlay } from '../../scripts/analysis/lib/shardPlacementSweep';
import { resolveLegacyPlayLayoutForGrid } from '../../src/legacy-runtime/legacyBoardFullHeight';
import { applyLegacyGatedKeys, resolveLegacyGatedKeyCount } from '../../src/legacy-runtime/legacyGatedKeyRun';
import { resolveLegacyBuildGridSize } from '../../src/legacy-runtime/legacyGenerationLifecycle';
import { isCellInHudKeepOut, normalizeLegacyHudKeepOut } from '../../src/legacy-runtime/legacyHudKeepOut';
import { normalizeLegacyMazeGenerationProfile } from '../../src/legacy-runtime/legacyMaze';
import { runLegacyMazeGenerationJob } from '../../src/legacy-runtime/legacyMazeGenerationJob';
import { resolveLegacyMazeRenderFrameFor } from '../../src/legacy-runtime/legacyMazeRenderFrame';
import { resolveHudCellRect, resolveHudPixelRects, resolveLegacyPlayHudKeepOut } from '../../src/render/hudKeepOutFootprint';

vi.mock('phaser', () => ({ default: { Renderer: { Canvas: { SetTransform: () => true } } } }));

/*
 * HUD keep-out (2026-12-10). The root-cause pattern: the board area the in-game HUD covers (the Menu icon and the key
 * counter pill) was defined twice (a corner rectangle sized from the grid, used for keys only, and the real px frames the
 * HUD is drawn at), and only one rule read the first. The start, the end star and the Switch never saw either, and the
 * corner rectangle missed the real pill from L400 up and at 320 px. One footprint, built from the real layout, now feeds
 * every rule that places a marked tile; this file pins that the footprint IS the real HUD and that no marked tile lands
 * under it.
 */

const PHONE = { name: 'phone', width: 390, height: 844 };
const SMALL = { name: 'small', width: 320, height: 568 };
// A key level of each shape: one key, two keys, three keys, four keys (two-row pill), and past the key ladder.
const LEVELS = [20, 100, 250, 283, 400];
const SEEDS = [11, 777];

const buildPlay = (level: number, vp: typeof PHONE, seed: number, withFootprint: boolean) => {
  const input = createShippedPlayJobInput(level, vp, seed);
  if (!withFootprint) {
    const { hudKeepOut: _dropped, ...profile } = input.profile as typeof input.profile & { hudKeepOut?: unknown };
    return { input, maze: runLegacyMazeGenerationJob({ ...input, profile }) };
  }
  return { input, maze: runLegacyMazeGenerationJob(input) };
};

describe('legacy HUD keep-out: the footprint value', () => {
  test('normalises to whole cells and reads null for nothing', () => {
    expect(normalizeLegacyHudKeepOut(undefined)).toBeNull();
    expect(normalizeLegacyHudKeepOut([])).toBeNull();
    expect(normalizeLegacyHudKeepOut([{ left: 1, top: 0, cols: 0, rows: 2 }])).toBeNull();
    expect(normalizeLegacyHudKeepOut([{ left: -2.5, top: 0.9, cols: 3.7, rows: 1 }])).toEqual([{ left: 0, top: 0, cols: 3, rows: 1 }]);
    const rects = [{ left: 2, top: 1, cols: 2, rows: 2 }];
    expect(isCellInHudKeepOut(rects, 2, 1)).toBe(true);
    expect(isCellInHudKeepOut(rects, 3, 2)).toBe(true);
    expect(isCellInHudKeepOut(rects, 4, 1)).toBe(false);
    expect(isCellInHudKeepOut(null, 0, 0)).toBe(false);
  });

  test('a profile without it stays without it, and a profile with it keeps it', () => {
    expect('hudKeepOut' in normalizeLegacyMazeGenerationProfile({})).toBe(false);
    const rects = [{ left: 1, top: 1, cols: 2, rows: 2 }];
    expect(normalizeLegacyMazeGenerationProfile({ hudKeepOut: rects }).hudKeepOut).toEqual(rects);
  });
});

describe('legacy HUD keep-out: the footprint is the real HUD', () => {
  for (const vp of [PHONE, SMALL]) {
    for (const level of LEVELS) {
      test(`${vp.name} L${level}: every cell whose centre is under the icon or the pill (+ margin) is in the footprint`, () => {
        const input = createShippedPlayJobInput(level, vp, 11);
        const grown = input.profile;
        const gridSize = resolveLegacyBuildGridSize('play', input.scale, grown, input.aspectRatio);
        const keyCount = resolveLegacyGatedKeyCount(level);
        const viewport = { width: vp.width, height: vp.height, browserMobileParity: false };
        const layout = resolveLegacyPlayLayoutForGrid(viewport, input.scale, 50, gridSize.width, gridSize.height);
        const footprint = resolveLegacyPlayHudKeepOut({ viewport, scale: input.scale, boardScaleSetting: 50, gridSize, keyCount });
        expect(footprint).toBeDefined();
        // Cells sit where the scene draws them: in the render frame (safe-inset board), not at the raw layout board (up to 7 px off).
        const frame = resolveLegacyMazeRenderFrameFor(layout.boardLeft, layout.boardTop, layout.boardWidth, layout.boardHeight, gridSize.width, gridSize.height);
        expect(frame.boardTop).toBeGreaterThan(layout.boardTop);
        const rects = resolveHudPixelRects(layout, keyCount);
        expect(rects.length).toBe(keyCount > 0 ? 2 : 1);
        let covered = 0;
        for (let y = 0; y < gridSize.height; y += 1) {
          for (let x = 0; x < gridSize.width; x += 1) {
            const cx = (x + 0.5) * frame.tileSize + frame.boardLeft;
            const cy = (y + 0.5) * frame.tileSize + frame.boardTop;
            const under = rects.some((r) => cx >= r.left && cx <= r.right && cy >= r.top && cy <= r.bottom);
            if (under) covered += 1;
            expect(isCellInHudKeepOut(footprint, x, y), `cell ${x},${y}`).toBe(under);
          }
        }
        expect(covered).toBeGreaterThan(0);
      });
    }
  }

  test('cells are placed where the scene draws them: the render frame, checked against a phone capture', () => {
    // Measured in the running game (390x844 touch emulation, ?previewLevel=100&seed=777): the L100 board is 21x45, its start cell
    // (17,1) is drawn with its centre at about css (317, 55), and the layout's own tile origin would put it at (311, 47).
    const viewport = { width: 390, height: 844, browserMobileParity: false };
    const input = createShippedPlayJobInput(100, PHONE, 777);
    const layout = resolveLegacyPlayLayoutForGrid(viewport, input.scale, 50, 21, 45);
    const frame = resolveLegacyMazeRenderFrameFor(layout.boardLeft, layout.boardTop, layout.boardWidth, layout.boardHeight, 21, 45);
    expect(frame.boardLeft + (17 + 0.5) * frame.tileSize).toBeCloseTo(317, -1);
    expect(frame.boardTop + (1 + 0.5) * frame.tileSize).toBeCloseTo(55, -1);
    expect(Math.abs((frame.boardTop + 1.5 * frame.tileSize) - (layout.boardTop + 1.5 * layout.tileSize))).toBeGreaterThan(5);
  });

  test('the cell rectangle of a pixel rectangle is exactly the cells whose centres it contains', () => {
    const board = { boardLeft: 10, boardTop: 20, tileSize: 10 };
    // Centres sit at 15, 25, 35...; x in [24, 46] holds the centres 25, 35, 45 (cells 1..3).
    expect(resolveHudCellRect({ left: 24, top: 20, right: 46, bottom: 34 }, board, 20, 20)).toEqual({ left: 1, top: 0, cols: 3, rows: 1 });
    expect(resolveHudCellRect({ left: 500, top: 500, right: 600, bottom: 600 }, board, 20, 20)).toBeNull();
  });
});

describe('legacy HUD keep-out: no marked tile lands under the HUD', () => {
  // Not vacuous: some of these seeds DO collide without the footprint (so the checks below had something to fix).
  let plainCollisions = 0;
  afterAll(() => { expect(plainCollisions).toBeGreaterThan(0); });
  for (const vp of [PHONE, SMALL]) {
    for (const level of LEVELS) {
      for (const seed of SEEDS) {
        test(`${vp.name} L${level} seed ${seed}: start, star, keys and Switch are clear; a clear seed is unchanged`, () => {
          const { input, maze } = buildPlay(level, vp, seed, true);
          const footprint = normalizeLegacyHudKeepOut(input.profile.hudKeepOut);
          expect(footprint).not.toBeNull();
          expect(maze.hudKeepOut).toEqual(footprint);
          const under = (p: { x: number; y: number }) => isCellInHudKeepOut(footprint, p.x, p.y);
          expect(under(maze.start), 'start').toBe(false);
          expect(under(maze.goal), 'star').toBe(false);
          const cut = applyLegacyGatedKeys(maze, { mode: 'play', hazardLayerOn: true, level });
          const { run } = installShardsLikePlay(cut, level);
          const width = cut.grid[0]!.length;
          for (const id of run.describe().cells as number[]) {
            expect(under({ x: id % width, y: Math.floor(id / width) }), `key cell ${id}`).toBe(false);
          }
          for (const gate of cut.bleedGates ?? []) {
            expect(under({ x: gate.x, y: gate.y }), 'Switch').toBe(false);
          }
          // A seed whose plain maze already had both tiles clear builds exactly that maze (same grid, same tiles).
          const plain = buildPlay(level, vp, seed, false).maze;
          if (isCellInHudKeepOut(footprint, plain.start.x, plain.start.y) || isCellInHudKeepOut(footprint, plain.goal.x, plain.goal.y)) plainCollisions += 1;
          else {
            expect(maze.start).toEqual(plain.start);
            expect(maze.goal).toEqual(plain.goal);
            expect(maze.grid).toEqual(plain.grid);
          }
        });
      }
    }
  }
});
