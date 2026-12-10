import { describe, expect, test, vi } from 'vitest';
import { MenuScene } from '../../src/scenes/MenuScene';
import {
  DEFAULT_MECHANIC_ICON_ENV,
  MECHANIC_ICON_ACCENT,
  MECHANIC_ICON_BADGE,
  MECHANIC_ICON_IDS,
  drawMechanicIcon,
  drawMechanicIconBadge,
  drawMechanicIconGlyph,
  paintMechanicIconCanvas,
  resolveHazardGlyphMechanicIcon,
  resolveMechanicIconAccentCss,
  type MechanicIconEnv,
  SWITCH_ICON,
  type MechanicIconId
} from '../../src/render/mechanicIcons';
import { SWITCH_ASLEEP, SWITCH_ASLEEP_COLOR, drawSwitchHalo } from '../../src/render/switchAsleepLook';
import { CanvasIconGraphics, createIconLineContext, toIconRgba, type IconGraphics } from '../../src/render/iconGraphics';
import { drawLegacyGuideRowIcon, resolveLegacyGuideMechanicIcon } from '../../src/legacy-runtime/legacyGuideIconRoute';
import { LEGACY_GUIDE_HAZARD_ROWS, LEGACY_GUIDE_ROWS, type LegacyGuideRow } from '../../src/legacy-runtime/legacyGuideContent';
import { LEGACY_GUIDE_SHEET_SIZES } from '../../src/legacy-runtime/legacyGuideSheetPlan';
import { BOARD_TILE_STYLE_IDS, boardMaterial, cssRgb, planBoardDockSlices, resolveBoardSwatchColors, resolveBoardTileStyle } from '../../src/render/boardTileStyle';
import { bakeBoardTiles, drawBoardMarkers } from '../../src/render/boardTileBake';
import { createRecordingSurface, inputFor, wrapDockMaze } from './support/boardTileFixtures';
import { drawChipCell, resolveChipGridGeometry } from '../../src/render/chipTileGraphics';
import { drawHazardGatesToCanvasContext } from '../../src/render/hazardGateLayer';
import { PhaserGraphicsTileContext } from '../../src/render/phaserTileContext';
import { drawLockedPadlock } from '../../src/render/lockedPadlock';
import { drawShardGem, resolveShardToneAtStep, SHARD_LOOK, SHARD_TONE_REST } from '../../src/render/shardLook';
import { designTokens, phaserMaterialAliases } from '../../src/theme/tokens';

vi.mock('phaser', () => ({
  default: {
    AUTO: 'AUTO',
    Math: { Clamp: (v: number, a: number, b: number) => Math.max(a, Math.min(b, v)), Linear: (a: number, b: number, t: number) => a + ((b - a) * t) },
    Scale: { RESIZE: 'RESIZE', CENTER_BOTH: 'CENTER_BOTH' },
    Scene: class {}
  }
}));

// The ONE icon registry (src/render/mechanicIcons.ts) is pinned two ways:
//  1. against MenuScene's own Guide draw (the REAL prototype method on a stub scene): goal, start, player, trail, wrap
//     and switch produce the identical Graphics call stream, so the Guide rows routed through the registry are
//     pixel-identical to what shipped;
//  2. against a direct call of the board painter for the icons that are new (tile, shard, locked star, Pulse Gate).

type Call = [string, ...unknown[]];

const round = (value: unknown): unknown => {
  if (typeof value === 'number') return Math.round(value * 1e6) / 1e6;
  if (Array.isArray(value)) return value.map(round);
  if (value !== null && typeof value === 'object') {
    return Object.fromEntries(Object.entries(value as Record<string, unknown>).map(([k, v]) => [k, round(v)]));
  }
  return value;
};

const createRecorder = (): { g: IconGraphics; calls: Call[] } => {
  const calls: Call[] = [];
  const g = new Proxy({}, {
    get: (_target, prop) => {
      if (prop === 'then' || typeof prop === 'symbol') return undefined;
      return (...args: unknown[]) => {
        calls.push([prop, ...args.map(round)]);
        return g;
      };
    }
  }) as IconGraphics;
  return { g, calls };
};

const record = (draw: (g: IconGraphics) => void): Call[] => {
  const { g, calls } = createRecorder();
  draw(g);
  return calls;
};

const BADGE_RADIUS = LEGACY_GUIDE_SHEET_SIZES.badgeSize / 2;
const allGuideRows = (): LegacyGuideRow[] => [...LEGACY_GUIDE_ROWS, ...LEGACY_GUIDE_HAZARD_ROWS];
const guideRow = (glyph: string): LegacyGuideRow => allGuideRows().find((r) => r.icon.glyph === glyph)!;

const createSceneStub = (env: MechanicIconEnv): Record<string, unknown> => {
  const scene = Object.create(MenuScene.prototype) as Record<string, unknown>;
  Object.assign(scene, {
    boardTileStyle: env.boardTileStyle,
    resolveBoardTileBackingScale: () => env.devicePixelRatio
  });
  return scene;
};

const sceneGuideIcon = (scene: Record<string, unknown>) => (MenuScene.prototype as unknown as {
  drawLegacyGuideIcon: (icon: unknown, x: number, y: number, accent: number, g: unknown) => void;
}).drawLegacyGuideIcon.bind(scene);

describe('Guide rows routed through the registry are the scene draw, call for call', () => {
  const pinned = ['goal-star', 'start-marker', 'player-block', 'trail-swatch', 'wrap-dock', 'bleed-gate', 'locked-star'] as const;
  const envs: MechanicIconEnv[] = BOARD_TILE_STYLE_IDS.flatMap((boardTileStyle) => [1, 2, 3].map((devicePixelRatio) => ({ boardTileStyle, devicePixelRatio })));

  for (const glyph of pinned) {
    test(`${glyph}: registry == MenuScene.drawLegacyGuideIcon for every board style and backing scale`, () => {
      const row = guideRow(glyph);
      for (const env of envs) {
        const scene = createSceneStub(env);
        const draw = sceneGuideIcon(scene);
        for (const [x, y] of [[100, 120], [57.5, 33.25]] as const) {
          const accent = 0x39f58a;
          const expected = record((g) => draw(row.icon, x, y, accent, g));
          const actual = record((g) => drawLegacyGuideRowIcon(scene as never, row.icon, x, y, accent, g));
          expect(expected.length, `${glyph} ${env.boardTileStyle}@${env.devicePixelRatio}`).toBeGreaterThan(4);
          expect(actual, `${glyph} ${env.boardTileStyle}@${env.devicePixelRatio}`).toEqual(expected);
        }
      }
    });
  }

  test('glyphs with no board thing still go to the scene draw (Move, Levels, Online, Menu, Update, In a maze, Sound, Sentry, Hunter)', () => {
    const local = allGuideRows().filter((r) => resolveLegacyGuideMechanicIcon(r.icon.glyph) === null).map((r) => r.icon.glyph);
    expect(local).toEqual(['touch-stick', 'level-numeral', 'online-count', 'menu-burger', 'update-refresh', 'mail-envelope', 'menu-pause', 'sound-speaker', 'hazard-sentry', 'hazard-hunter']);
    const calls: string[] = [];
    const host = { drawLegacyGuideIcon: (icon: { glyph: string }) => { calls.push(icon.glyph); } };
    for (const glyph of local) drawLegacyGuideRowIcon(host as never, guideRow(glyph).icon, 0, 0, 0xffffff, createRecorder().g);
    expect(calls).toEqual(local);
  });

  test('every Guide row whose icon is board art says shared-with-board and names the board painter', () => {
    for (const row of allGuideRows()) {
      if (resolveLegacyGuideMechanicIcon(row.icon.glyph) === null) continue;
      expect(row.icon.status, row.id).toBe('shared-with-board');
      expect(row.icon.boardDraw, row.id).not.toBeNull();
    }
    expect(guideRow('hazard-gate').icon.boardDraw).toEqual({ module: 'src/render/hazardGateLayer.ts', symbol: 'drawHazardGatesToCanvasContext' });
    expect(guideRow('hazard-shard').icon.boardDraw).toEqual({ module: 'src/render/shardLook.ts', symbol: 'drawShardGem' });
    expect(guideRow('locked-star').icon.boardDraw).toEqual({ module: 'src/render/lockedPadlock.ts', symbol: 'drawLockedPadlock' });
  });

  test('the hazard intro card and the Guide pick the same icon for each hazard', () => {
    for (const glyph of ['hazard-gate', 'hazard-sentry', 'hazard-hunter', 'hazard-shard'] as const) {
      expect(resolveHazardGlyphMechanicIcon(glyph)).toBe(resolveLegacyGuideMechanicIcon(glyph));
    }
  });
});

describe('the Wrap icon dock is the board dock (boardTileBake paintChipDocks), pinned against a real bake', () => {
  // The Guide row routes through the registry, so "registry == scene" says nothing about the dock. This pins the icon's dock
  // to what the board paints: slice count, alphas, rim and chip colours, slice length and gap, the rim inset (the
  // board's clamped rim width) and the lintel bar, at the icon's own cell size, for every icon style and backing scale.
  const boardDock = (cell: number, devicePixelRatio: number, dockLength: number) => {
    const { grid, docks } = wrapDockMaze();
    const right = docks.find((d) => d.side === 'right')!;
    const surface = createRecordingSurface();
    bakeBoardTiles(inputFor(grid, { docks: [{ ...right, lengthPx: dockLength }], style: 'chip', tileSize: cell, devicePixelRatio }), surface.factory);
    const log = surface.rec.log;
    const from = log.findIndex((e) => e.startsWith('set globalAlpha=') && Number(e.split('=')[1]) < 1);
    const to = log.findIndex((e, i) => i > from && e.startsWith('fillRect('));
    const segment = log.slice(from, to + 1);
    const alphas = segment.filter((e) => e.startsWith('set globalAlpha=') && Number(e.split('=')[1]) < 1).map((e) => Number(e.split('=')[1]));
    const fills = segment.filter((e) => e.startsWith('set fillStyle=')).map((e) => e.slice('set fillStyle='.length));
    // Each fill() path's bounding box (corner control points of the arcs included): the slice rect, whatever the corner radius.
    const rects: Array<{ x: number; y: number; w: number; h: number } | null> = [];
    let pts: Array<[number, number]> = [];
    for (const e of segment) {
      const m = /^(\w+)\((.*)\)$/.exec(e);
      if (!m) continue;
      const n = m[2]!.split(',').map(Number);
      if (m[1] === 'beginPath') pts = [];
      else if (m[1] === 'moveTo' || m[1] === 'lineTo') pts.push([n[0]!, n[1]!]);
      else if (m[1] === 'arcTo') pts.push([n[0]!, n[1]!], [n[2]!, n[3]!]);
      else if (m[1] === 'rect') pts.push([n[0]!, n[1]!], [n[0]! + n[2]!, n[1]! + n[3]!]);
      else if (m[1] === 'fill' && pts.length === 0) rects.push(null); // the board skips a rim-eaten (empty) chip
      else if (m[1] === 'fill') {
        const xs = pts.map((p) => p[0]);
        const ys = pts.map((p) => p[1]);
        rects.push({ x: Math.min(...xs), y: Math.min(...ys), w: Math.max(...xs) - Math.min(...xs), h: Math.max(...ys) - Math.min(...ys) });
      }
    }
    const lintel = segment[segment.length - 1]!.slice(9, -1).split(',').map(Number) as [number, number, number, number];
    return { alphas, fills, rects, lintel };
  };

  for (const boardTileStyle of BOARD_TILE_STYLE_IDS) {
    for (const devicePixelRatio of [1, 2, 3]) {
      for (const radius of [7, 11, BADGE_RADIUS, 30]) {
        test(`${boardTileStyle}@${devicePixelRatio} badge radius ${radius}: board slices, board alphas, board colours, board rim, board lintel`, () => {
          const env: MechanicIconEnv = { boardTileStyle, devicePixelRatio };
          const calls = record((g) => drawMechanicIconGlyph(g, 'wrap', 40, 44, radius, env));
          // The dock is as many board slices as fit the badge (the board shows four): 3 at the Guide size, fewer on a pill.
          const count = calls.filter((c) => c[0] === 'fillStyle' && (c[2] as number) < 1).length / 2;
          expect(count, 'slices drawn').toBeGreaterThanOrEqual(2);
          if (radius >= 11) expect(count, 'slices at a Guide-size badge').toBe(3);
          const tail = calls.slice(-((4 * count) + 2));
          const slices = Array.from({ length: count }, (_, i) => ({
            outerFill: tail[4 * i]!, outer: tail[(4 * i) + 1]!, innerFill: tail[(4 * i) + 2]!, inner: tail[(4 * i) + 3]!
          }));
          const lintelFill = tail[4 * count]!;
          const lintel = tail[(4 * count) + 1]!;
          expect(lintel[0]).toBe('fillRect');
          const num = (call: Call, i: number): number => call[i] as number;
          const cell = num(slices[0]!.outer, 4);
          const last = slices[count - 1]!.outer;
          const dockLength = num(last, 1) + num(last, 3) - num(slices[0]!.outer, 1);
          const board = boardDock(cell, devicePixelRatio, dockLength);
          const style = resolveBoardTileStyle(boardTileStyle, cell, devicePixelRatio);

          // Count and alphas: the board's slices, in order.
          expect(board.alphas).toHaveLength(count);
          expect(slices.map((s) => s.outerFill[2])).toEqual(board.alphas);
          expect(slices.map((s) => s.innerFill[2])).toEqual(board.alphas);
          expect(board.alphas).toEqual(planBoardDockSlices({ ...style.dock, sliceCount: count }, dockLength).map((s) => s.alpha));
          // Colours: the board's dock colours (rim and chip) even on the starlit and trace skins; the lintel is the rim.
          expect(board.fills).toEqual(slices.flatMap(() => [cssRgb(boardMaterial.rim), cssRgb(boardMaterial.chip)]).concat(cssRgb(boardMaterial.rim)));
          expect(slices.flatMap((s) => [s.outerFill[1], s.innerFill[1]]).concat([lintelFill[1]])).toEqual(
            slices.flatMap(() => [boardMaterial.rim, boardMaterial.chip]).concat(boardMaterial.rim)
          );
          expect(lintelFill[2]).toBe(1);
          // Slice size, spacing and rim inset: the board's filled shapes, relative to the first slice.
          expect(board.rects).toHaveLength(2 * count);
          const first = board.rects[0]!;
          if (first === null) throw new Error('the board painted no slice');
          for (let i = 0; i < count; i += 1) {
            const outer = slices[i]!.outer;
            const bo = board.rects[2 * i]!;
            if (bo === null) throw new Error('the board painted no slice');
            const bi = board.rects[(2 * i) + 1] ?? null;
            expect(num(outer, 3)).toBeCloseTo(bo.w, 4);
            expect(num(outer, 4)).toBeCloseTo(bo.h, 4);
            expect(num(outer, 1) - num(slices[0]!.outer, 1)).toBeCloseTo(bo.x - first.x, 4);
            expect(num(outer, 2) - num(slices[0]!.outer, 2)).toBeCloseTo(bo.y - first.y, 4);
            const inner = slices[i]!.inner;
            if (bi === null) {
              // The rim ate the chip (a tiny cell): the board paints nothing there, the icon's chip must be empty too.
              expect(Math.min(num(inner, 3), num(inner, 4)), `slice ${i} chip`).toBeLessThanOrEqual(0);
              continue;
            }
            expect(num(inner, 1) - num(outer, 1)).toBeCloseTo(bi.x - bo.x, 4);
            expect(num(inner, 2) - num(outer, 2)).toBeCloseTo(bi.y - bo.y, 4);
            expect(num(inner, 3)).toBeCloseTo(bi.w, 4);
            expect(num(inner, 4)).toBeCloseTo(bi.h, 4);
            expect(bi.y - bo.y).toBeCloseTo(style.rimWidth, 4);
            // The corner radii: the board's slice radius, and its rim-reduced inner radius.
            expect(num(outer, 5)).toBeCloseTo(style.dock.sliceRadius, 4);
            expect(num(inner, 5)).toBeCloseTo(Math.max(0, style.dock.sliceRadius - style.rimWidth), 4);
          }
          // The lintel: the board's lintel bar, full cell height, flush with the first slice.
          expect(num(lintel, 3)).toBeCloseTo(board.lintel[2], 4);
          expect(num(lintel, 4)).toBeCloseTo(board.lintel[3], 4);
          expect(num(lintel, 3)).toBeCloseTo(style.dock.lintel, 4);
          expect(num(lintel, 1)).toBe(num(slices[0]!.outer, 1));
          expect(num(lintel, 2)).toBe(num(slices[0]!.outer, 2));
        });
      }
    }
  }

  test('the rim width is the board clamp (rimMinCss..rimMaxCss on the device-pixel grid), never a bare ratio', () => {
    for (const devicePixelRatio of [1, 2, 3]) {
      for (const cell of [3, 6, 12, 20, 40, 80]) {
        const style = resolveBoardTileStyle('chip', cell, devicePixelRatio);
        expect(style.rimWidth).toBeGreaterThanOrEqual(1.25 - (0.5 / devicePixelRatio) - 1e-9);
        expect(style.rimWidth).toBeLessThanOrEqual(2.4 + (0.5 / devicePixelRatio) + 1e-9);
      }
    }
  });

  test('it fits inside the badge at every size the registry is drawn at (coach pill 7, notice, Guide 20, big 30)', () => {
    for (const radius of [6, 7, 9, 11, 14, BADGE_RADIUS, 30]) {
      for (const devicePixelRatio of [1, 2.625, 3]) {
        const env: MechanicIconEnv = { boardTileStyle: 'starlit', devicePixelRatio };
        const calls = record((g) => drawMechanicIconGlyph(g, 'wrap', 0, 0, radius, env));
        const xs = calls.filter((c) => c[0] === 'fillRoundedRect' || c[0] === 'fillRect').flatMap((c) => [c[1] as number, (c[1] as number) + (c[3] as number)]);
        const ys = calls.filter((c) => c[0] === 'fillRoundedRect' || c[0] === 'fillRect').flatMap((c) => [c[2] as number, (c[2] as number) + (c[4] as number)]);
        expect(Math.max(...xs) - Math.min(...xs), `r${radius}@${devicePixelRatio} width`).toBeLessThanOrEqual(2 * radius);
        expect(Math.max(...ys) - Math.min(...ys), `r${radius}@${devicePixelRatio} height`).toBeLessThanOrEqual(2 * radius);
        expect(Math.min(...xs), `r${radius} left`).toBeGreaterThanOrEqual(-radius);
        expect(Math.max(...xs), `r${radius} right`).toBeLessThanOrEqual(radius);
      }
    }
  });
});

describe('new registry icons are the board painters themselves', () => {
  const env: MechanicIconEnv = { boardTileStyle: 'starlit', devicePixelRatio: 2 };
  const cx = 40;
  const cy = 44;
  const cell = Math.round(BADGE_RADIUS * 1.5);
  const chip = (g: IconGraphics): void => {
    const left = cx - (cell / 2);
    const top = cy - (cell / 2);
    const geometry = resolveChipGridGeometry({ grid: [[true]], columns: 1, rows: 1, left, top, cellSize: cell });
    drawChipCell(g as never, geometry, left, top, 0, 0, resolveBoardSwatchColors(env.boardTileStyle), 1);
  };

  test('tile = drawChipCell with the board bake geometry and the style swatch', () => {
    expect(record((g) => drawMechanicIconGlyph(g, 'tile', cx, cy, BADGE_RADIUS, env))).toEqual(record(chip));
  });

  test('shard = chip tile + drawShardGem at the board gem share of the tile', () => {
    const expected = record((g) => {
      chip(g);
      drawShardGem(g, cx, cy, cell * SHARD_LOOK.gem.halfHeightOfTile, cell * SHARD_LOOK.gem.halfWidthOfTile, 1, designTokens.strokePx.hairline);
    });
    expect(record((g) => drawMechanicIconGlyph(g, 'shard', cx, cy, BADGE_RADIUS, env))).toEqual(expected);
  });

  test('shard and locked star wear the shard tone: the resting gold by default, the live tone when the env passes one', () => {
    const tone = resolveShardToneAtStep(120);
    expect(tone).not.toBe(SHARD_TONE_REST);
    const toned = { ...env, shardTone: tone };
    const gem = record((g) => {
      chip(g);
      drawShardGem(g, cx, cy, cell * SHARD_LOOK.gem.halfHeightOfTile, cell * SHARD_LOOK.gem.halfWidthOfTile, 1, designTokens.strokePx.hairline, tone);
    });
    expect(record((g) => drawMechanicIconGlyph(g, 'shard', cx, cy, BADGE_RADIUS, toned))).toEqual(gem);
    expect(gem).not.toEqual(record((g) => drawMechanicIconGlyph(g, 'shard', cx, cy, BADGE_RADIUS, env)));
    const ring = record((g) => drawMechanicIconGlyph(g, 'locked-star', cx, cy, BADGE_RADIUS, toned));
    expect(JSON.stringify(ring)).toContain(String(tone));
  });

  test('locked star = goal marker dimmed by the cage opacity + the board padlock (drawLockedPadlock, still)', () => {
    const expected = record((g) => {
      chip(g);
      const context = new PhaserGraphicsTileContext(g as never);
      context.opacity = SHARD_LOOK.cage.lockedStarOpacity;
      drawBoardMarkers(context, {
        style: env.boardTileStyle, tileSize: cell, devicePixelRatio: env.devicePixelRatio, originX: cx - (cell / 2), originY: cy - (cell / 2),
        start: undefined, goal: { x: 0, y: 0 }, phase: 0, reducedMotion: true
      });
      drawLockedPadlock(g, {
        cx, cy, tile: cell, palette: { tone: SHARD_TONE_REST, dark: phaserMaterialAliases['bg.canvas'], light: phaserMaterialAliases['text.primary'] },
        alpha: 1, timeMs: 0, reducedMotion: true, burst: null
      });
    });
    const actual = record((g) => drawMechanicIconGlyph(g, 'locked-star', cx, cy, BADGE_RADIUS, env));
    expect(actual).toEqual(expected);
    // dimmed: every fill of the marker is at most the cage opacity
    const goal = record((g) => drawMechanicIconGlyph(g, 'goal', cx, cy, BADGE_RADIUS, env));
    expect(actual.length).toBeGreaterThan(goal.length);
  });

  test('pulse gate = chip tile + drawHazardGatesToCanvasContext (closed, still) replayed through the line context', () => {
    // What the board painter does on a real canvas context: the same strokes, colours and widths.
    const strokes: Array<{ width: number; style: unknown; alpha: number; segments: number[][] }> = [];
    let path: number[][] = [];
    let last: number[] = [];
    const ctx = {
      lineCap: 'butt', lineWidth: 1, strokeStyle: '', globalAlpha: 1,
      save: () => undefined, restore: () => undefined, setLineDash: () => undefined, clearRect: () => undefined,
      beginPath: () => { path = []; },
      moveTo: (x: number, y: number) => { last = [x, y]; },
      lineTo: (x: number, y: number) => { path.push([...last, x, y].map((v) => round(v) as number)); last = [x, y]; },
      stroke() { strokes.push({ width: round(this.lineWidth) as number, style: this.strokeStyle, alpha: this.globalAlpha, segments: path }); }
    };
    const source = { gateCount: 1, gateX: () => 0, gateY: () => 0, gateAxis: () => 0, isOpenAt: () => false };
    const frame = { tileSize: cell, originX: cx - (cell / 2), originY: cy - (cell / 2), alpha: 1, tick: 0, rampStep: 0, reducedMotion: true };
    drawHazardGatesToCanvasContext(ctx as unknown as CanvasRenderingContext2D, source, frame);
    expect(strokes.length).toBeGreaterThan(0);

    const calls = record((g) => drawMechanicIconGlyph(g, 'pulse-gate', cx, cy, BADGE_RADIUS, env));
    const chipCalls = record(chip);
    expect(calls.slice(0, chipCalls.length)).toEqual(chipCalls);
    const gate = calls.slice(chipCalls.length);
    const replayed: Array<{ width: number; segments: number[][] }> = [];
    for (let i = 0; i < gate.length; i += 1) {
      if (gate[i]![0] === 'lineStyle') replayed.push({ width: gate[i]![1] as number, segments: [] });
      if (gate[i]![0] === 'moveTo' && gate[i + 1]?.[0] === 'lineTo') {
        replayed[replayed.length - 1]!.segments.push([...(gate[i]!.slice(1) as number[]), ...(gate[i + 1]!.slice(1) as number[])]);
      }
    }
    expect(replayed).toEqual(strokes.map((s) => ({ width: s.width, segments: s.segments })));
  });

  test('every registry icon draws, and its accent is the board colour of the thing', () => {
    for (const id of MECHANIC_ICON_IDS) {
      expect(record((g) => drawMechanicIconGlyph(g, id, cx, cy, BADGE_RADIUS, env)).length, id).toBeGreaterThan(0);
      expect(resolveMechanicIconAccentCss(id), id).toMatch(/^#[0-9A-F]{6}$/);
    }
    expect(resolveMechanicIconAccentCss('switch')).toBe(designTokens.color['semantic.info'].toUpperCase());
    expect(resolveMechanicIconAccentCss('shard')).toBe(designTokens.color['semantic.reward'].toUpperCase());
    expect(resolveMechanicIconAccentCss('pulse-gate')).toBe('#FF4FD8');
    expect(resolveMechanicIconAccentCss('wrap')).toBe(designTokens.color['brand.mint'].toUpperCase());
  });

  test('drawMechanicIcon = the Guide badge + the glyph', () => {
    const id: MechanicIconId = 'shard';
    const expected = record((g) => {
      drawMechanicIconBadge(g, MECHANIC_ICON_BADGE[id], cx, cy, BADGE_RADIUS, MECHANIC_ICON_ACCENT[id]);
      drawMechanicIconGlyph(g, id, cx, cy, BADGE_RADIUS, DEFAULT_MECHANIC_ICON_ENV);
    });
    expect(record((g) => drawMechanicIcon(g, id, cx, cy, BADGE_RADIUS))).toEqual(expected);
  });
});

describe('icon graphics adapters', () => {
  const createCtx = () => {
    const log: unknown[][] = [];
    const ctx: Record<string, unknown> = { fillStyle: '', strokeStyle: '', lineWidth: 1 };
    for (const name of ['beginPath', 'moveTo', 'lineTo', 'closePath', 'arc', 'fill', 'stroke', 'fillRect', 'setTransform', 'clearRect']) {
      ctx[name] = (...args: unknown[]) => { log.push([name, ...args.map(round)]); };
    }
    return { ctx, log };
  };

  test('CanvasIconGraphics keeps Phaser semantics: colour numbers become rgba, each shape call is its own path', () => {
    const { ctx, log } = createCtx();
    const g = new CanvasIconGraphics(ctx as never);
    g.fillStyle(0xff4fd8, 0.5);
    expect(ctx.fillStyle).toBe('rgba(255, 79, 216, 0.5)');
    g.fillCircle(1, 2, 3);
    g.lineBetween(0, 0, 4, 4);
    g.fillPoints([{ x: 0, y: 0 }, { x: 1, y: 0 }, { x: 1, y: 1 }], true);
    expect(log.map((c) => c[0])).toEqual(['beginPath', 'arc', 'fill', 'beginPath', 'moveTo', 'lineTo', 'stroke', 'beginPath', 'moveTo', 'lineTo', 'lineTo', 'lineTo', 'fill']);
    expect(toIconRgba(0x03070b, 2)).toBe('rgba(3, 7, 11, 1)');
  });

  test('the line context splits dashed subpaths and applies globalAlpha to the stroke colour', () => {
    const { g, calls } = createRecorder();
    const ctx = createIconLineContext(g);
    ctx.strokeStyle = 'rgba(255, 79, 216, 0.5)';
    ctx.globalAlpha = 0.5;
    ctx.lineWidth = 2;
    ctx.save();
    ctx.setLineDash([2, 2]);
    ctx.beginPath();
    ctx.moveTo(0, 0);
    ctx.lineTo(8, 0);
    ctx.stroke();
    ctx.restore();
    expect(calls[0]).toEqual(['lineStyle', 2, 0xff4fd8, 0.25]);
    expect(calls.filter((c) => c[0] === 'moveTo').map((c) => c[1])).toEqual([0, 4]);
    expect(ctx.lineWidth).toBe(2);
  });

  test('paintMechanicIconCanvas sizes the backing store to the device pixel ratio and paints through the board painters', () => {
    const { ctx, log } = createCtx();
    const canvas = { width: 0, height: 0, style: { width: '', height: '' }, getContext: () => ctx };
    expect(paintMechanicIconCanvas(canvas as never, 'shard', 34, 2.625)).toBe(true);
    expect([canvas.width, canvas.height, canvas.style.width]).toEqual([89, 89, '34px']);
    expect(log[0]).toEqual(['setTransform', 2.625, 0, 0, 2.625, 0, 0]);
    expect(log.filter((c) => c[0] === 'fill').length).toBeGreaterThan(5);
    expect(paintMechanicIconCanvas({ ...canvas, getContext: () => null } as never, 'shard', 34, 1)).toBe(false);
  });
});

describe('Switch icon = the board\'s asleep Switch (2026-12-09 picks: the Guide stays in sync with the board)', () => {
  test('the glyph draws the board halo painter (still) round the plate, inside the badge, then the sleeping gate', () => {
    const calls = record((g) => drawMechanicIconGlyph(g, 'switch', 100, 120, BADGE_RADIUS));
    const plate = BADGE_RADIUS * SWITCH_ICON.plateOfBadge;
    // Same call stream as drawSwitchHalo with the icon's plate and reach: one drawing path, not a copy.
    const halo = record((g) => drawSwitchHalo(g, {
      rect: { x: 100 - plate, y: 120 - plate, width: plate * 2, height: plate * 2 },
      tileSize: plate * 2,
      nowMs: 0,
      reducedMotion: true,
      alpha: 1,
      reachPx: BADGE_RADIUS * SWITCH_ICON.haloReachOfBadge,
      cornerPx: plate
    }));
    expect(halo).toHaveLength(SWITCH_ASLEEP.halo.steps * 2);
    expect(calls.slice(2, 2 + halo.length)).toEqual(halo);
    expect(calls[0]?.[0]).toBe('fillStyle');
    expect(calls[1]?.[0]).toBe('fillCircle');
    for (const call of halo.filter((c) => c[0] === 'lineStyle')) expect(call[2]).toBe(SWITCH_ASLEEP_COLOR);
    // The outermost glow stays inside the round badge.
    expect(plate + (BADGE_RADIUS * SWITCH_ICON.haloReachOfBadge)).toBeLessThanOrEqual(BADGE_RADIUS);
    // The gate (the board's own sleeping gate draw) is painted after the halo.
    expect(calls.length).toBeGreaterThan(2 + halo.length);
  });
});
