/**
 * Mail art for the Menu (MAZER-MSG-003): the unread envelope on the Menu button, the lit look of the Mail row, and the
 * envelope glyph the Menu row and the Guide both paint (one painter, so they cannot drift).
 *
 * Zac's picks (2026-12-08): the symbol is a small cyan envelope with an unread dot at its top right corner, drawn at the
 * Menu button's top right; when the gold Update-ready ring already holds that corner the envelope moves to the top LEFT
 * (never overlapping). The Mail row is tinted with a bar while unread (the Update-ready row's cousin, in the dropdown's
 * own cyan) and an ordinary row once read.
 *
 * Colours: the dropdown's own cyan accent and void only. Pure plans (no Phaser); draw functions paint paths only (exact
 * positions, see the roundPixels trap in pixelAlignment.ts).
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

const VOID = cssHexToNumber(designTokens.color['bg.canvas']);
const HAIRLINE = cssHexToNumber(designTokens.color['line.subtle']);
export const MAIL_ACCENT: number = MENU_DROPDOWN_ACCENT;

/** The one-time attention pulse of a notable update: one soft ring that grows and fades. */
export const MAIL_PULSE_MS = 1800;

export interface MailSymbolPlan {
  readonly visible: boolean;
  readonly x: number;
  readonly y: number;
  readonly alpha: number;
  /** 0..1 progress of the one-time pulse ring; null = no pulse (the normal case, and always under Reduced Motion). */
  readonly pulse: number | null;
}

/** Same corner as the Update-ready badge, same fade rule: hidden while the panel is open, follows 1 - openProgress. */
export const resolveMailSymbolPlan = (input: {
  readonly centerX: number;
  readonly centerY: number;
  readonly size: number;
  readonly panelOpen: boolean;
  readonly openProgress: number;
  /** 'left' when the gold Update-ready ring already holds the top-right corner (both can show at once). */
  readonly side?: 'right' | 'left';
  /** Milliseconds since the one-time pulse started, or null for none. */
  readonly pulseElapsedMs?: number | null;
}): MailSymbolPlan => {
  const progress = Math.min(1, Math.max(0, input.openProgress));
  const alpha = input.panelOpen ? 0 : 1 - progress;
  const elapsed = input.pulseElapsedMs ?? null;
  return {
    alpha,
    pulse: elapsed !== null && elapsed >= 0 && elapsed < MAIL_PULSE_MS ? elapsed / MAIL_PULSE_MS : null,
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

/** Paints the envelope's paths only (no visibility or alpha change), so the Menu row and the Guide share it. */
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

/** The lit look of the Mail row (cyan wash + left bar + hairline), drawn UNDER its glyph and words. alpha 0 = calm, nothing drawn. */
export const drawMailRowTone = (
  graphics: Phaser.GameObjects.Graphics,
  rect: MailRowRect,
  offsetY: number,
  alpha: number
): void => {
  graphics.clear();
  if (alpha <= 0.01) {
    return;
  }
  const top = rect.top + offsetY;
  graphics.fillStyle(MAIL_ACCENT, 0.15 * alpha);
  graphics.fillRoundedRect(rect.left + 4, top + 2, rect.width - 8, rect.height - 4, 7);
  graphics.fillStyle(MAIL_ACCENT, alpha);
  graphics.fillRect(rect.left + 4, top + 8, 3, rect.height - 16);
  graphics.lineStyle(1, HAIRLINE, 0.9 * alpha);
  graphics.lineBetween(rect.left + 12, top + rect.height + 0.5, rect.left + rect.width - 12, top + rect.height + 0.5);
};

/** The Menu button symbol: a small envelope with the unread dot. Paints paths only; the caller clears the Graphics. */
export const drawMailSymbol = (graphics: Phaser.GameObjects.Graphics, plan: MailSymbolPlan): void => {
  if (!plan.visible) {
    return;
  }
  const { x, y, alpha } = plan;
  if (plan.pulse !== null) {
    graphics.lineStyle(1.5, MAIL_ACCENT, 0.7 * (1 - plan.pulse) * alpha);
    graphics.strokeCircle(x + 2, y - 1, 11 + (plan.pulse * 9));
  }
  graphics.fillStyle(VOID, alpha);
  graphics.fillRoundedRect(x - 9.5, y - 7.5, 19, 15, 4);
  graphics.fillStyle(MAIL_ACCENT, 0.16 * alpha);
  graphics.fillRoundedRect(x - 7.5, y - 5.5, 15, 11, 2.5);
  graphics.lineStyle(1.5, MAIL_ACCENT, alpha);
  graphics.strokeRoundedRect(x - 7.5, y - 5.5, 15, 11, 2.5);
  graphics.lineBetween(x - 6.5, y - 4, x, y + 0.5);
  graphics.lineBetween(x, y + 0.5, x + 6.5, y - 4);
  // the unread dot on the corner
  graphics.fillStyle(VOID, alpha);
  graphics.fillCircle(x + 7.5, y - 5.5, 4.2);
  graphics.fillStyle(MAIL_ACCENT, alpha);
  graphics.fillCircle(x + 7.5, y - 5.5, 2.8);
};
