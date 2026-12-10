// HUD keep-out footprint (2026-12-10): the board cells the in-game HUD covers on the play screen, measured from the REAL
// layout and the same frame/pill functions the HUD is drawn with, so the rule that keeps the start, the end star and
// the keys clear of the HUD can never drift from the HUD itself. It covers the two things that sit over the board:
//   - the trailing Menu icon (its glyph overhangs its control frame), and
//   - the key counter pill (one row up to SHARD_HUD_MAX_PIPS keys, two rows above), plus the step-back margin the pill
//     uses at run time (SHARD_HUD.clearMarginPx): a marked tile that close makes the pill fade.
// A cell is covered when its CENTRE lies inside a rectangle (the same test the pill's step-back uses). The result is a
// short list of cell rectangles (legacyHudKeepOut.ts) the generator and the key placers read; MenuScene and the sweep
// helper both build it here. Importing the Phaser-backed pill functions keeps this on the main thread: the worker gets
// only the finished rectangles, as a generation-profile field.
import type { LegacyBoardPlanViewport } from '../legacy-runtime/legacyBoardPlan';
import { resolveLegacyPlayLayoutForGrid } from '../legacy-runtime/legacyBoardFullHeight';
import { LEGACY_HEADER_ICON_GLYPH_SCALE, resolveLegacyHeaderControlFrame } from '../legacy-runtime/legacyHeaderControl';
import type { LegacyHudCellRect } from '../legacy-runtime/legacyHudKeepOut';
import { resolveLegacyMazeRenderFrameFor } from '../legacy-runtime/legacyMazeRenderFrame';
import type { LegacyMenuLayout } from '../legacy-runtime/legacyMenuLayout';
import { isTwoRowKeyCounter, resolveWrappedPill } from './keyCounterLook';
import { SHARD_LOOK } from './shardLook';
import { resolveShardHudFrame } from './shardPlayPresenter';
import { resolveShardHudPill, SHARD_HUD } from './shardSceneLayer';

/** A screen rectangle in CSS px. */
export interface HudPixelRect {
  readonly left: number;
  readonly top: number;
  readonly right: number;
  readonly bottom: number;
}

/**
 * Average glyph width of the counter text as a share of its font size. Phaser measures the real label at run time; this is the
 * stand-in the generator can use before any text exists. Phaser measured 18-20 px for `0/1`..`0/6` at 12 px (0.50-0.56), so
 * 0.56 is at most about 1 px wider than the real label (a wider guess would flag seeds the real pill does not touch).
 */
const COUNTER_GLYPH_WIDTH_SHARE = 0.56;

/** The counter label's width: `${n}/${n}` is the widest the label gets (every key taken, or none). */
export const estimateKeyCounterTextWidth = (count: number): number => (
  Math.ceil(`${count}/${count}`.length * SHARD_HUD.counter.sizePx * COUNTER_GLYPH_WIDTH_SHARE)
);

type FootprintLayout = Pick<
  LegacyMenuLayout,
  'width' | 'height' | 'boardLeft' | 'boardTop' | 'boardWidth' | 'boardHeight' | 'tileSize' | 'headerIconScale' | 'headerSafeInset' | 'lanes'
>;

/** The screen rectangles the HUD covers: the Menu icon glyph, and the key counter (with its step-back margin) when there are keys. */
export const resolveHudPixelRects = (layout: FootprintLayout, keyCount: number): HudPixelRect[] => {
  const header = {
    height: layout.height,
    hudHeight: layout.lanes.hud?.height ?? 64,
    hudTop: layout.lanes.hud?.top ?? 0,
    safeArea: layout.headerSafeInset,
    sizeScale: layout.headerIconScale,
    width: layout.width
  };
  const rects: HudPixelRect[] = [];
  const icon = resolveLegacyHeaderControlFrame({ ...header, placement: 'trailing' });
  const overhang = Math.ceil(icon.height * ((LEGACY_HEADER_ICON_GLYPH_SCALE - 1) / 2));
  rects.push({ left: icon.left - overhang, top: icon.top - overhang, right: icon.right + overhang, bottom: icon.bottom + overhang });
  const frame = keyCount > 0 ? resolveShardHudFrame(header) : null;
  if (frame !== null) {
    const textWidth = estimateKeyCounterTextWidth(keyCount);
    const pill = isTwoRowKeyCounter(keyCount)
      ? resolveWrappedPill(keyCount, 0, frame, textWidth, SHARD_LOOK.gem.halfWidthOfTile / SHARD_LOOK.gem.halfHeightOfTile)
      : resolveShardHudPill({ pips: Array.from({ length: keyCount }, () => false), label: `0/${keyCount}` }, frame, textWidth);
    const margin = SHARD_HUD.clearMarginPx;
    rects.push({ left: pill.left - margin, top: pill.top - margin, right: pill.left + pill.width + margin, bottom: pill.top + pill.height + margin });
  }
  return rects;
};

/**
 * The cells whose centre lies inside `rect` on a board of `mazeWidth` x `mazeHeight` cells, as one cell rectangle (null = none).
 * `board` is the frame the maze is DRAWN in (legacyMazeRenderFrame.ts), not the layout's own board rectangle.
 */
export const resolveHudCellRect = (
  rect: HudPixelRect,
  board: Pick<FootprintLayout, 'boardLeft' | 'boardTop' | 'tileSize'>,
  mazeWidth: number,
  mazeHeight: number
): LegacyHudCellRect | null => {
  const tile = board.tileSize;
  if (!(tile > 0)) return null;
  const x0 = Math.max(0, Math.ceil(((rect.left - board.boardLeft) / tile) - 0.5));
  const x1 = Math.min(mazeWidth - 1, Math.floor(((rect.right - board.boardLeft) / tile) - 0.5));
  const y0 = Math.max(0, Math.ceil(((rect.top - board.boardTop) / tile) - 0.5));
  const y1 = Math.min(mazeHeight - 1, Math.floor(((rect.bottom - board.boardTop) / tile) - 0.5));
  if (x1 < x0 || y1 < y0) return null;
  return { left: x0, top: y0, cols: (x1 - x0) + 1, rows: (y1 - y0) + 1 };
};

/**
 * The HUD footprint of a play board as cell rectangles, or undefined when nothing of the HUD sits over the board.
 * `layout` is the real play layout of the grid (legacyBoardFullHeight.ts resolveLegacyPlayLayoutForGrid).
 */
export const resolveLegacyHudKeepOutCells = (input: {
  readonly layout: FootprintLayout;
  readonly mazeWidth: number;
  readonly mazeHeight: number;
  readonly keyCount: number;
}): readonly LegacyHudCellRect[] | undefined => {
  // Cells are placed where the scene really draws them: inside the render frame (the safe-inset board), not the raw layout board.
  const frame = resolveLegacyMazeRenderFrameFor(
    input.layout.boardLeft, input.layout.boardTop, input.layout.boardWidth, input.layout.boardHeight, input.mazeWidth, input.mazeHeight
  );
  const cells = resolveHudPixelRects(input.layout, input.keyCount)
    .map((rect) => resolveHudCellRect(rect, frame, input.mazeWidth, input.mazeHeight))
    .filter((rect): rect is LegacyHudCellRect => rect !== null);
  return cells.length > 0 ? cells : undefined;
};

/**
 * The same footprint for a viewport and a grid size: the one call MenuScene (the shipped game) and the sweep helper make,
 * so a script measures exactly what the game builds against.
 */
export const resolveLegacyPlayHudKeepOut = (input: {
  readonly viewport: LegacyBoardPlanViewport;
  /** The cell scale the board was planned with (the layout's knownCellScale). */
  readonly scale: number;
  readonly boardScaleSetting: number;
  /** The grid the generator will build (resolveLegacyBuildGridSize). */
  readonly gridSize: { readonly width: number; readonly height: number };
  /** Keys the level carries (resolveLegacyGatedKeyCount), 0 when the key layer is off. */
  readonly keyCount: number;
}): readonly LegacyHudCellRect[] | undefined => resolveLegacyHudKeepOutCells({
  layout: resolveLegacyPlayLayoutForGrid(input.viewport, input.scale, input.boardScaleSetting, input.gridSize.width, input.gridSize.height),
  mazeWidth: input.gridSize.width,
  mazeHeight: input.gridSize.height,
  keyCount: input.keyCount
});
