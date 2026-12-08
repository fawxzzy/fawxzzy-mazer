/**
 * Mail art for the Menu (MAZER-MSG-003 walkthrough): the unread symbol on the Menu button, the lit look of the Mail row,
 * and the envelope glyph. Everything here is a CANDIDATE the options page lets Zac pick between; none of it is live.
 *
 * Symbol on the Menu button (all three differ from the Update-ready gold ring "!" on purpose: cyan, no ring, no bang):
 *   envelope  a tiny envelope with an unread pip
 *   spark     a solid dot with the set's spark in it and a slow breathing halo (still under Reduced Motion)
 *   diamond   a small solid diamond
 * Row look (lit only while unread; calm when read):
 *   tint      cyan wash + left bar + cyan words + hairline (the Update-ready row's cousin)
 *   edge      a thin neon rim round the row with a soft glow, words stay white
 *   dots      a dotted ring round the envelope icon and a solid dot at the right edge
 *
 * Colours: the dropdown's own cyan accent and void only. Pure plans (no Phaser); draw functions paint paths only
 * (exact positions, see the roundPixels trap in pixelAlignment.ts).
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
import { MENU_DROPDOWN_ACCENT } from './menuDropdownArt';

import type { MailRowLook, MailSymbolLook } from '../ui/mail/mailLook';

const VOID = cssHexToNumber(designTokens.color['bg.canvas']);
const HAIRLINE = cssHexToNumber(designTokens.color['line.subtle']);
export const MAIL_ACCENT: number = MENU_DROPDOWN_ACCENT;
const SPARK_INK = cssHexToNumber(designTokens.color['world.pathCore']);

/** One breath of the spark symbol's halo. */
export const MAIL_SYMBOL_BREATH_MS = 2800;
/** Where the halo rests under Reduced Motion. */
export const MAIL_SYMBOL_STILL_PHASE = 0.5;

export interface MailSymbolPlan {
  readonly visible: boolean;
  readonly x: number;
  readonly y: number;
  readonly alpha: number;
  /** 0..1 position of the halo's breath (fixed at MAIL_SYMBOL_STILL_PHASE under Reduced Motion). */
  readonly breath: number;
}

/** Same corner as the Update-ready badge, same fade rule: hidden while the panel is open, follows 1 - openProgress. */
export const resolveMailSymbolPlan = (input: {
  readonly centerX: number;
  readonly centerY: number;
  readonly size: number;
  readonly timeMs: number;
  readonly reducedMotion: boolean;
  readonly panelOpen: boolean;
  readonly openProgress: number;
  /** 'left' when the gold Update-ready ring already holds the top-right corner (both can show at once). */
  readonly side?: 'right' | 'left';
}): MailSymbolPlan => {
  const progress = Math.min(1, Math.max(0, input.openProgress));
  const alpha = input.panelOpen ? 0 : 1 - progress;
  const t = (((input.timeMs % MAIL_SYMBOL_BREATH_MS) + MAIL_SYMBOL_BREATH_MS) % MAIL_SYMBOL_BREATH_MS) / MAIL_SYMBOL_BREATH_MS;
  return {
    alpha,
    breath: input.reducedMotion ? MAIL_SYMBOL_STILL_PHASE : (1 - Math.cos(t * Math.PI * 2)) / 2,
    visible: alpha > 0.01,
    x: Math.round(input.centerX + (input.size * (input.side === 'left' ? -0.42 : 0.42))),
    y: Math.round(input.centerY - (input.size * 0.34))
  };
};

// ---- envelope glyph (24-unit box, 2-unit line, round caps, the set's spark at the flap's tip)

export const MAIL_ENVELOPE_PATHS: readonly string[] = Object.freeze([
  'M5.6 5.8h12.8a1.8 1.8 0 0 1 1.8 1.8v8.8a1.8 1.8 0 0 1-1.8 1.8H5.6a1.8 1.8 0 0 1-1.8-1.8V7.6a1.8 1.8 0 0 1 1.8-1.8z',
  'M4.4 8.2L12 13.4l7.6-5.2'
]);
const ENVELOPE_SPARK: readonly [number, number, number] = [12, 13.4, 2.2];
let envelopeStrokes: { points: readonly IconPoint[]; closed: boolean }[] | null = null;

type GlyphGraphics = Pick<Phaser.GameObjects.Graphics, 'lineStyle' | 'strokePoints' | 'fillStyle' | 'fillCircle' | 'fillPoints'>;

/** Paints the envelope's paths only (no visibility or alpha change), so the Menu row and the Guide can share it. */
export const paintMailEnvelopeGlyph = (
  graphics: GlyphGraphics,
  centerX: number,
  centerY: number,
  size: number,
  ink: number,
  spark: number
): void => {
  envelopeStrokes ??= MAIL_ENVELOPE_PATHS.flatMap((d) => flattenSvgPath(d));
  const scale = size / BUTTON_ICON_VIEWBOX;
  const left = centerX - (size / 2);
  const top = centerY - (size / 2);
  const map = (p: IconPoint): { x: number; y: number } => ({ x: left + (p.x * scale), y: top + (p.y * scale) });
  const width = BUTTON_ICON_STROKE_UNITS * scale;
  for (const stroke of envelopeStrokes) {
    const points = stroke.points.map(map);
    graphics.lineStyle(width, ink, 1);
    graphics.strokePoints(points, stroke.closed, stroke.closed);
    graphics.fillStyle(ink, 1);
    for (const point of points) {
      graphics.fillCircle(point.x, point.y, width / 2);
    }
  }
  graphics.fillStyle(spark, 1);
  const [cx, cy, r] = ENVELOPE_SPARK;
  graphics.fillPoints(resolveSparkPoints(cx, cy, r + (BUTTON_ICON_SPARK_STROKE_UNITS / 2)).map(map), true, true);
};

/** The Mail row's own icon Graphics: shows or hides at `alpha`, then paints (the caller clears it). */
export const drawMailRowIcon = (
  graphics: Phaser.GameObjects.Graphics,
  centerX: number,
  centerY: number,
  size: number,
  alpha: number,
  ink: number,
  spark: number
): void => {
  if (alpha <= 0) {
    graphics.setVisible(false);
    return;
  }
  graphics.setVisible(true).setAlpha(alpha);
  paintMailEnvelopeGlyph(graphics, centerX, centerY, size, ink, spark);
};

export interface MailRowRect {
  readonly left: number;
  readonly top: number;
  readonly width: number;
  readonly height: number;
}

const DOT_RING_COUNT = 14;

/** The lit look of the Mail row, drawn UNDER its glyph and words. `calm` draws nothing (an ordinary row). */
export const drawMailRowTone = (
  graphics: Phaser.GameObjects.Graphics,
  rect: MailRowRect,
  offsetY: number,
  alpha: number,
  look: MailRowLook,
  iconCenterX: number
): void => {
  graphics.clear();
  if (alpha <= 0.01) {
    return;
  }
  const top = rect.top + offsetY;
  if (look === 'tint') {
    graphics.fillStyle(MAIL_ACCENT, 0.15 * alpha);
    graphics.fillRoundedRect(rect.left + 4, top + 2, rect.width - 8, rect.height - 4, 7);
    graphics.fillStyle(MAIL_ACCENT, alpha);
    graphics.fillRect(rect.left + 4, top + 8, 3, rect.height - 16);
    graphics.lineStyle(1, HAIRLINE, 0.9 * alpha);
    graphics.lineBetween(rect.left + 12, top + rect.height + 0.5, rect.left + rect.width - 12, top + rect.height + 0.5);
    return;
  }
  if (look === 'edge') {
    const x = rect.left + 5;
    const y = top + 3;
    const w = rect.width - 10;
    const h = rect.height - 6;
    graphics.fillStyle(MAIL_ACCENT, 0.07 * alpha);
    graphics.fillRoundedRect(x, y, w, h, 9);
    graphics.lineStyle(5, MAIL_ACCENT, 0.1 * alpha);
    graphics.strokeRoundedRect(x, y, w, h, 9);
    graphics.lineStyle(1.5, MAIL_ACCENT, 0.95 * alpha);
    graphics.strokeRoundedRect(x, y, w, h, 9);
    return;
  }
  // dots: a dotted ring round the icon, a solid dot at the right edge
  const cy = top + (rect.height / 2);
  graphics.fillStyle(MAIL_ACCENT, 0.9 * alpha);
  for (let i = 0; i < DOT_RING_COUNT; i += 1) {
    const a = (i / DOT_RING_COUNT) * Math.PI * 2;
    graphics.fillCircle(iconCenterX + (Math.cos(a) * 15), cy + (Math.sin(a) * 15), 1.1);
  }
  const dotX = rect.left + rect.width - 16;
  graphics.fillStyle(MAIL_ACCENT, 0.22 * alpha);
  graphics.fillCircle(dotX, cy, 7);
  graphics.fillStyle(MAIL_ACCENT, alpha);
  graphics.fillCircle(dotX, cy, 4);
};

/** The Menu button symbol. Paints paths only; the caller clears the Graphics and skips drawing when not visible. */
export const drawMailSymbol = (graphics: Phaser.GameObjects.Graphics, plan: MailSymbolPlan, look: MailSymbolLook): void => {
  if (!plan.visible) {
    return;
  }
  const { x, y, alpha } = plan;
  if (look === 'envelope') {
    graphics.fillStyle(VOID, alpha);
    graphics.fillRoundedRect(x - 9.5, y - 7.5, 19, 15, 4);
    graphics.fillStyle(MAIL_ACCENT, 0.16 * alpha);
    graphics.fillRoundedRect(x - 7.5, y - 5.5, 15, 11, 2.5);
    graphics.lineStyle(1.5, MAIL_ACCENT, alpha);
    graphics.strokeRoundedRect(x - 7.5, y - 5.5, 15, 11, 2.5);
    graphics.lineBetween(x - 6.5, y - 4, x, y + 0.5);
    graphics.lineBetween(x, y + 0.5, x + 6.5, y - 4);
    // the unread pip on the corner
    graphics.fillStyle(VOID, alpha);
    graphics.fillCircle(x + 7.5, y - 5.5, 4.2);
    graphics.fillStyle(MAIL_ACCENT, alpha);
    graphics.fillCircle(x + 7.5, y - 5.5, 2.8);
    return;
  }
  if (look === 'spark') {
    graphics.lineStyle(1.5, MAIL_ACCENT, (0.12 + (plan.breath * 0.3)) * alpha);
    graphics.strokeCircle(x, y, 8.5 + (plan.breath * 1.5));
    graphics.fillStyle(VOID, alpha);
    graphics.fillCircle(x, y, 7);
    graphics.fillStyle(MAIL_ACCENT, alpha);
    graphics.fillCircle(x, y, 5.5);
    graphics.fillStyle(SPARK_INK, alpha);
    graphics.fillPoints(resolveSparkPoints(x, y, 3.4), true, true);
    return;
  }
  const diamond = (r: number): { x: number; y: number }[] => [
    { x, y: y - r }, { x: x + r, y }, { x, y: y + r }, { x: x - r, y }
  ];
  graphics.fillStyle(VOID, alpha);
  graphics.fillPoints(diamond(9), true, true);
  graphics.fillStyle(MAIL_ACCENT, alpha);
  graphics.fillPoints(diamond(6.8), true, true);
  graphics.fillStyle(VOID, 0.55 * alpha);
  graphics.fillCircle(x, y, 1.6);
};
