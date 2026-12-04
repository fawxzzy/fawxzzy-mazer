/**
 * MAZER-PWA-009 look (Zac's picks 2026-12-03 from the update-ready options page):
 *   A1  the "Update ready" row: gold tint over the row, a 3 px gold bar on its left, gold words, a gold refresh glyph
 *       in the C Star Dust style, and a thin hairline under it that sets it apart from the normal rows.
 *   B2  the Menu button badge: a gold "!" in a gold ring on the void, at the button's top-right corner, with a soft
 *       ring that pulses outward every 1.6 s. Reduced Motion: the soft ring stands still (no pulse).
 *
 * Colours come from the token registry only (gold = `semantic.reward`). The plan functions are pure (no Phaser); the
 * draw functions take a Graphics and draw only paths (exact positions, see the roundPixels trap in pixelAlignment.ts).
 */
import type Phaser from 'phaser';
import { designTokens } from '../theme/tokens';
import {
  BUTTON_ICON_SPARK_STROKE_UNITS,
  BUTTON_ICON_STROKE_UNITS,
  BUTTON_ICON_VIEWBOX,
  cssHexToNumber,
  flattenSvgPath,
  resolveSparkPoints,
  type IconPoint
} from './buttonIcons';

const color = designTokens.color;

export const UPDATE_READY_ACCENT_CSS: string = color['semantic.reward'];
export const UPDATE_READY_ACCENT: number = cssHexToNumber(UPDATE_READY_ACCENT_CSS);
const VOID = cssHexToNumber(color['bg.canvas']);
const HAIRLINE = cssHexToNumber(color['line.subtle']);
const SPARK_INK = cssHexToNumber(color['world.pathCore']);

/** One soft-ring pulse (B2). */
export const UPDATE_READY_BADGE_PULSE_MS = 1600;
/** Where the soft ring rests under Reduced Motion (a still ring a little outside the badge). */
export const UPDATE_READY_BADGE_STILL_PHASE = 0.35;
export const UPDATE_READY_BADGE_RADIUS_PX = 6.5;
/** How far the soft ring travels out over one pulse. */
export const UPDATE_READY_BADGE_PULSE_SPREAD_PX = 6;
const BADGE_PULSE_MAX_ALPHA = 0.55;

export interface UpdateReadyRowRect {
  readonly left: number;
  readonly top: number;
  readonly width: number;
  readonly height: number;
}

/** A1 row highlight, drawn UNDER the row's glyph and words (create its Graphics first, at the row depth). */
export const drawUpdateReadyRowTone = (
  graphics: Phaser.GameObjects.Graphics,
  rect: UpdateReadyRowRect,
  offsetY: number,
  alpha: number
): void => {
  graphics.clear();
  if (alpha <= 0.01) {
    return;
  }
  const top = rect.top + offsetY;
  graphics.fillStyle(UPDATE_READY_ACCENT, 0.16 * alpha);
  graphics.fillRoundedRect(rect.left + 4, top + 2, rect.width - 8, rect.height - 4, 7);
  graphics.fillStyle(UPDATE_READY_ACCENT, alpha);
  graphics.fillRect(rect.left + 4, top + 8, 3, rect.height - 16);
  graphics.lineStyle(1, HAIRLINE, 0.9 * alpha);
  graphics.lineBetween(rect.left + 12, top + rect.height + 0.5, rect.left + rect.width - 12, top + rect.height + 0.5);
};

/** Refresh glyph in the C Star Dust style (24-unit box, 2-unit line, round caps, the set's spark in the middle). */
export const UPDATE_READY_REFRESH_PATHS: readonly string[] = Object.freeze([
  'M18.9 8.6A7.6 7.6 0 0 0 5.5 8',
  'M5.1 15.4A7.6 7.6 0 0 0 18.5 16',
  'M19.2 4.4v4.4h-4.4',
  'M4.8 19.6v-4.4h4.4'
]);
const REFRESH_SPARK: readonly [number, number, number] = [12, 12, 2.5];
let refreshStrokes: { points: readonly IconPoint[]; closed: boolean }[] | null = null;

/** The row's own icon Graphics: shows or hides it at `alpha`, then paints the glyph (the caller clears it). */
export const drawUpdateReadyRefreshIcon = (
  graphics: Phaser.GameObjects.Graphics,
  centerX: number,
  centerY: number,
  size: number,
  alpha: number
): void => {
  if (alpha <= 0) {
    graphics.setVisible(false);
    return;
  }
  graphics.setVisible(true).setAlpha(alpha);
  paintUpdateReadyRefreshGlyph(graphics, centerX, centerY, size);
};

/**
 * Paints the refresh glyph's paths only (no visibility or alpha change), so a shared Graphics can host it: the Menu
 * row (through drawUpdateReadyRefreshIcon) and the Guide's "Update ready" tile both paint through here.
 */
export const paintUpdateReadyRefreshGlyph = (
  graphics: Pick<Phaser.GameObjects.Graphics, 'lineStyle' | 'strokePoints' | 'fillStyle' | 'fillCircle' | 'fillPoints'>,
  centerX: number,
  centerY: number,
  size: number
): void => {
  refreshStrokes ??= UPDATE_READY_REFRESH_PATHS.flatMap((d) => flattenSvgPath(d));
  const scale = size / BUTTON_ICON_VIEWBOX;
  const left = centerX - (size / 2);
  const top = centerY - (size / 2);
  const map = (p: IconPoint): { x: number; y: number } => ({ x: left + (p.x * scale), y: top + (p.y * scale) });
  const width = BUTTON_ICON_STROKE_UNITS * scale;
  for (const stroke of refreshStrokes) {
    const points = stroke.points.map(map);
    graphics.lineStyle(width, UPDATE_READY_ACCENT, 1);
    graphics.strokePoints(points, stroke.closed, stroke.closed);
    graphics.fillStyle(UPDATE_READY_ACCENT, 1);
    for (const point of points) {
      graphics.fillCircle(point.x, point.y, width / 2);
    }
  }
  // The spark keeps the set's spark ink so the glyph reads as one of the family.
  graphics.fillStyle(SPARK_INK, 1);
  const [cx, cy, r] = REFRESH_SPARK;
  graphics.fillPoints(resolveSparkPoints(cx, cy, r + (BUTTON_ICON_SPARK_STROKE_UNITS / 2)).map(map), true, true);
};

export interface UpdateReadyBadgePlan {
  readonly visible: boolean;
  /** Whole-css-px centre at the toggle glyph's top-right corner. */
  readonly x: number;
  readonly y: number;
  /** Overall alpha: fades out as the panel opens (the badge never shows over the open X). */
  readonly alpha: number;
  /** 0..1 position in the soft-ring pulse; fixed at UPDATE_READY_BADGE_STILL_PHASE under Reduced Motion. */
  readonly pulsePhase: number;
  readonly pulseRadius: number;
  readonly pulseAlpha: number;
}

/**
 * Where and how the B2 badge draws this frame. `centerX/centerY/size` = the toggle glyph frame (its centre and the
 * smaller side). Hidden while the panel is open; while it opens or closes it follows `1 - openProgress`.
 */
export const resolveUpdateReadyBadgePlan = (input: {
  readonly centerX: number;
  readonly centerY: number;
  readonly size: number;
  readonly timeMs: number;
  readonly reducedMotion: boolean;
  readonly panelOpen: boolean;
  readonly openProgress: number;
}): UpdateReadyBadgePlan => {
  const progress = Math.min(1, Math.max(0, input.openProgress));
  const alpha = input.panelOpen ? 0 : 1 - progress;
  const pulsePhase = input.reducedMotion
    ? UPDATE_READY_BADGE_STILL_PHASE
    : (((input.timeMs % UPDATE_READY_BADGE_PULSE_MS) + UPDATE_READY_BADGE_PULSE_MS) % UPDATE_READY_BADGE_PULSE_MS) / UPDATE_READY_BADGE_PULSE_MS;
  return {
    alpha,
    pulseAlpha: (1 - pulsePhase) * BADGE_PULSE_MAX_ALPHA * alpha,
    pulsePhase,
    pulseRadius: UPDATE_READY_BADGE_RADIUS_PX + 1 + (pulsePhase * UPDATE_READY_BADGE_PULSE_SPREAD_PX),
    visible: alpha > 0.01,
    x: Math.round(input.centerX + (input.size * 0.36)),
    y: Math.round(input.centerY - (input.size * 0.3))
  };
};

/** An exclamation mark (bar + dot) centred on (cx, cy), `h` tall. */
const drawBang = (graphics: Phaser.GameObjects.Graphics, cx: number, cy: number, h: number, alpha: number): void => {
  const w = Math.max(1.6, h * 0.2);
  const barTop = cy - (h / 2);
  const barBottom = cy + (h * 0.16);
  graphics.lineStyle(w, UPDATE_READY_ACCENT, alpha);
  graphics.lineBetween(cx, barTop + (w / 2), cx, barBottom);
  graphics.fillStyle(UPDATE_READY_ACCENT, alpha);
  graphics.fillCircle(cx, barTop + (w / 2), w / 2);
  graphics.fillCircle(cx, barBottom, w / 2);
  graphics.fillCircle(cx, cy + (h / 2) - (w / 2), (w / 2) + 0.15);
};

/** B2: the soft pulse ring, then the void disc that separates the badge from the burger lines, the gold ring and "!". */
export const drawUpdateReadyBadge = (graphics: Phaser.GameObjects.Graphics, plan: UpdateReadyBadgePlan): void => {
  if (!plan.visible) {
    return;
  }
  const { x, y, alpha } = plan;
  const r = UPDATE_READY_BADGE_RADIUS_PX;
  graphics.lineStyle(1.5, UPDATE_READY_ACCENT, plan.pulseAlpha);
  graphics.strokeCircle(x, y, plan.pulseRadius);
  graphics.fillStyle(VOID, alpha);
  graphics.fillCircle(x, y, r + 1);
  graphics.fillStyle(UPDATE_READY_ACCENT, 0.14 * alpha);
  graphics.fillCircle(x, y, r);
  graphics.lineStyle(1.5, UPDATE_READY_ACCENT, alpha);
  graphics.strokeCircle(x, y, r);
  drawBang(graphics, x, y, 7.5, alpha);
};
