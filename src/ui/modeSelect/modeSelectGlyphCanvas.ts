/**
 * Canvas-2D ports of the live game's own chip-glyph word, ambient sparkles and play-label glow, so the DOM mode
 * selector shows exactly the look of TAP TO PLAY (Play) and of the level numeral (the Level chip). Everything numeric
 * (layout, chip geometry, rainbow, breath, sweep, glow gradient, sparkle schedule) comes from the same pure modules the
 * Phaser scene uses; this file only adapts the drawing calls to a CanvasRenderingContext2D.
 */
import { resolveChipGridGeometry, type ChipGridGeometry } from '../../render/chipTileGraphics';
import { boardMaterial } from '../../render/boardTileStyle';
import { mixLegacyIridescentColor } from '../../legacy-runtime/legacyIridescentMaterial';
import { resolveLegacyGlyphWordLayout, type LegacyGlyphWordLayout } from '../../legacy-runtime/legacyMenuTitle';
import {
  MENU_PLAY_LABEL_GLOW_STOPS,
  resolveMenuPlayLabelSweepMix,
  paintMenuPlayLabelGlow,
  MENU_PLAY_LABEL_GLOW_TEXTURE_HEIGHT,
  MENU_PLAY_LABEL_GLOW_TEXTURE_WIDTH
} from '../../render/menuPlayLabelAttention';
import { RAINBOW_UI_SATURATION, RAINBOW_UI_VALUE, resolveRainbowUiColor } from '../../render/rainbowUiPalette';
import { MOTION_LOOP_MS } from '../../render/motionScale';

/** Same constants as MenuScene.ts (not exported there). */
const RING_SPIN_PERIOD_MS = 5200;
const CHIP_FILL_CANVAS_MIX = 0.12;
const CHIP_RIM_LIGHTEN = 0.4;
const SPARKLE_CYCLE_MS = MOTION_LOOP_MS.blink;
const SPARKLE_PULSE_HALF_WIDTH = 0.22;
const SPARKLE_COUNT = 9;

export const packedToCss = (color: number, alpha = 1): string => (
  `rgba(${(color >> 16) & 0xff}, ${(color >> 8) & 0xff}, ${color & 0xff}, ${alpha})`
);

/** The live rainbow for a column of a word at scene time `timeMs` (HSV, saturation .8, value 1). */
export const resolveGlyphRainbow = (timeMs: number, column: number, columns: number): number => (
  resolveRainbowUiColor((timeMs / RING_SPIN_PERIOD_MS) + (column / Math.max(1, columns)))
);

export { RAINBOW_UI_SATURATION, RAINBOW_UI_VALUE };

export const roundedRect = (
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  w: number,
  h: number,
  r: { tl: number; tr: number; br: number; bl: number }
): void => {
  const clampR = (v: number): number => Math.max(0, Math.min(v, w / 2, h / 2));
  const tl = clampR(r.tl);
  const tr = clampR(r.tr);
  const br = clampR(r.br);
  const bl = clampR(r.bl);
  ctx.beginPath();
  ctx.moveTo(x + tl, y);
  ctx.lineTo(x + w - tr, y);
  ctx.arcTo(x + w, y, x + w, y + tr, tr);
  ctx.lineTo(x + w, y + h - br);
  ctx.arcTo(x + w, y + h, x + w - br, y + h, br);
  ctx.lineTo(x + bl, y + h);
  ctx.arcTo(x, y + h, x, y + h - bl, bl);
  ctx.lineTo(x, y + tl);
  ctx.arcTo(x, y, x + tl, y, tl);
  ctx.closePath();
};

const radii = (r: readonly [number, number, number, number]): { tl: number; tr: number; br: number; bl: number } => ({
  tl: r[0], tr: r[1], br: r[2], bl: r[3]
});

export interface GlyphWordPaint {
  readonly layout: LegacyGlyphWordLayout;
  readonly geometry: ChipGridGeometry;
}

export const buildGlyphWord = (word: string, centerX: number, centerY: number, cellSize: number, dpr: number): GlyphWordPaint => {
  const layout = resolveLegacyGlyphWordLayout(word, centerX, centerY, cellSize);
  const geometry = resolveChipGridGeometry({
    grid: layout.grid,
    columns: layout.columns,
    rows: layout.rows,
    left: layout.left,
    top: layout.top,
    cellSize: layout.cellSize
  }, dpr);
  return { layout, geometry };
};

/**
 * The live drawLegacyGlyphWordTileBlock on a canvas: one rim rect and one inset fill rect per chip cell, rainbow by
 * column, an optional white sweep. `flat` (a packed colour) replaces the rainbow for a dim locked label.
 */
export const paintGlyphWord = (
  ctx: CanvasRenderingContext2D,
  word: GlyphWordPaint,
  timeMs: number,
  alpha: number,
  sweepCenter: number | null,
  flat: number | null = null
): void => {
  const { layout, geometry } = word;
  for (const cell of layout.cells) {
    const tile = geometry.get(`${cell.column},${cell.row}`);
    if (!tile) continue;
    const cellColor = flat ?? resolveGlyphRainbow(timeMs, cell.column, layout.columns);
    let rim = mixLegacyIridescentColor(cellColor, boardMaterial.white, flat === null ? CHIP_RIM_LIGHTEN : 0.1);
    let fill = mixLegacyIridescentColor(cellColor, boardMaterial.void, flat === null ? CHIP_FILL_CANVAS_MIX : 0.4);
    const sweepMix = flat === null ? resolveMenuPlayLabelSweepMix(cell.column, layout.columns, sweepCenter) : 0;
    if (sweepMix > 0) {
      rim = mixLegacyIridescentColor(rim, boardMaterial.white, sweepMix);
      fill = mixLegacyIridescentColor(fill, boardMaterial.white, sweepMix);
    }
    ctx.fillStyle = packedToCss(rim, alpha);
    roundedRect(ctx, layout.left + tile.left, layout.top + tile.top, tile.width, tile.height, radii(tile.radii));
    ctx.fill();
    if (tile.fill.width > 0 && tile.fill.height > 0) {
      ctx.fillStyle = packedToCss(fill, alpha);
      roundedRect(ctx, layout.left + tile.fill.left, layout.top + tile.fill.top, tile.fill.width, tile.fill.height, radii(tile.fillRadii));
      ctx.fill();
    }
  }
};

// ---- sparkles (drawLegacyFourPointSparkle / drawLegacyWordmarkAmbientSparkles) ----
const unit = (seed: number): number => {
  const x = Math.sin(seed * 12.9898) * 43758.5453;
  return x - Math.floor(x);
};

const perimeterPoint = (t: number, width: number, height: number): { x: number; y: number } => {
  const perimeter = Math.max(1, (width * 2) + (height * 2));
  let distance = Math.min(1, Math.max(0, t)) * perimeter;
  const halfW = width / 2;
  const halfH = height / 2;
  if (distance <= width) return { x: -halfW + distance, y: -halfH };
  distance -= width;
  if (distance <= height) return { x: halfW, y: -halfH + distance };
  distance -= height;
  if (distance <= width) return { x: halfW - distance, y: halfH };
  distance -= width;
  return { x: -halfW, y: halfH - distance };
};

export const paintFourPointSparkle = (ctx: CanvasRenderingContext2D, cx: number, cy: number, size: number, color: number, alpha: number): void => {
  const cross = (scale: number): void => {
    const a = size * scale;
    ctx.beginPath();
    ctx.moveTo(cx, cy - a);
    ctx.lineTo(cx + (a * 0.22), cy);
    ctx.lineTo(cx, cy + a);
    ctx.lineTo(cx - (a * 0.22), cy);
    ctx.closePath();
    ctx.moveTo(cx - a, cy);
    ctx.lineTo(cx, cy - (a * 0.22));
    ctx.lineTo(cx + a, cy);
    ctx.lineTo(cx, cy + (a * 0.22));
    ctx.closePath();
    ctx.fill();
  };
  ctx.fillStyle = packedToCss(color, alpha * 0.35);
  cross(1.8);
  ctx.fillStyle = packedToCss(color, alpha);
  cross(1);
  ctx.fillStyle = packedToCss(boardMaterial.white, alpha);
  ctx.beginPath();
  ctx.arc(cx, cy, size * 0.16, 0, Math.PI * 2);
  ctx.fill();
};

/** Stateless twinkling rainbow sparkles around a word's edge; none under reduced motion (the caller skips the call). */
export const paintAmbientSparkles = (
  ctx: CanvasRenderingContext2D,
  centerX: number,
  centerY: number,
  halfWidth: number,
  halfHeight: number,
  timeMs: number,
  alpha: number,
  slotCount: number = SPARKLE_COUNT,
  seedSalt = 0,
  sizeScale = 1
): void => {
  if (alpha <= 0 || halfWidth <= 0 || halfHeight <= 0) return;
  const margin = Math.max(4, halfHeight * 0.35);
  const perimeterWidth = (halfWidth * 2) + (margin * 2);
  const perimeterHeight = (halfHeight * 2) + (margin * 2);
  const baseSize = Math.max(1.5, halfHeight * 0.13) * sizeScale;
  for (let slot = 0; slot < slotCount; slot += 1) {
    const slotSeed = ((slot + 1) * 91.7) + (seedSalt * 13.37);
    const periodMs = SPARKLE_CYCLE_MS * (0.7 + (unit(slotSeed) * 0.9));
    const phaseOffsetMs = unit(slotSeed + 0.31) * periodMs;
    const cycleTime = timeMs + phaseOffsetMs;
    const cycleIndex = Math.floor(cycleTime / periodMs);
    const cyclePhase = (cycleTime - (cycleIndex * periodMs)) / periodMs;
    const dist = Math.abs(cyclePhase - 0.5);
    if (dist >= SPARKLE_PULSE_HALF_WIDTH) continue;
    const pulseLinear = 1 - (dist / SPARKLE_PULSE_HALF_WIDTH);
    const pulseEased = 0.5 - (0.5 * Math.cos(pulseLinear * Math.PI));
    const positionSeed = (slot * 733) + (cycleIndex * 17.13) + 4.1 + (seedSalt * 5.51);
    const point = perimeterPoint(unit(positionSeed), perimeterWidth, perimeterHeight);
    const hue = unit(positionSeed + 0.5);
    const sizeJitter = 0.75 + (unit(positionSeed + 0.77) * 0.5);
    paintFourPointSparkle(ctx, centerX + point.x, centerY + point.y, baseSize * sizeJitter, resolveRainbowUiColor(hue), alpha * pulseEased);
  }
};

// ---- play-label glow (the live 256x64 cyan ellipse texture) ----
let glowCanvas: HTMLCanvasElement | null = null;
export const getPlayGlowCanvas = (doc: Document): HTMLCanvasElement | null => {
  if (glowCanvas) return glowCanvas;
  const canvas = doc.createElement('canvas');
  canvas.width = MENU_PLAY_LABEL_GLOW_TEXTURE_WIDTH;
  canvas.height = MENU_PLAY_LABEL_GLOW_TEXTURE_HEIGHT;
  const ctx = canvas.getContext('2d');
  if (!ctx) return null;
  paintMenuPlayLabelGlow(ctx);
  glowCanvas = canvas;
  return canvas;
};

export { MENU_PLAY_LABEL_GLOW_STOPS };
