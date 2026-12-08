/**
 * Selector polish (owner pick 2026-12-08, "Play-button border" B): the mode selector's rainbow glass border drawn
 * around the main menu's TAP TO PLAY word, so the two Play buttons share one border treatment. Same
 * recipe as the selector's canvas border (modeSelectFx.ts drawPlay): dark glass fill, a 3 px rainbow stroke whose hue
 * follows x (one lap per 5.2 s) lightened 25 % toward white, and the label's white sweep on top. Phaser Graphics has no
 * gradient stroke, so the ring is drawn as short coloured segments.
 *
 * Pure geometry plus draw calls on a minimal Graphics-like target: no Phaser import, unit-testable.
 */
import { boardMaterial } from './boardTileStyle';
import { mixLegacyIridescentColor } from '../legacy-runtime/legacyIridescentMaterial';
import { resolveMenuPlayLabelSweepMix } from './menuPlayLabelAttention';
import { resolveRainbowUiColor } from './rainbowUiPalette';

export const MENU_PLAY_LABEL_BORDER_SPIN_PERIOD_MS = 5200;
export const MENU_PLAY_LABEL_BORDER_LINE_WIDTH = 3;
export const MENU_PLAY_LABEL_BORDER_GLASS_ALPHA = 0.74;
export const MENU_PLAY_LABEL_BORDER_PAD_X = 22;
export const MENU_PLAY_LABEL_BORDER_PAD_Y = 14;
/** Straight-edge segments per side and arc segments per corner. */
const EDGE_STEP_PX = 14;
const CORNER_STEPS = 5;

export interface MenuPlayLabelBorderTarget {
  fillRoundedRect(x: number, y: number, width: number, height: number, radius: number): unknown;
  fillStyle(color: number, alpha?: number): unknown;
  lineStyle(width: number, color: number, alpha?: number): unknown;
  beginPath(): unknown;
  moveTo(x: number, y: number): unknown;
  lineTo(x: number, y: number): unknown;
  strokePath(): unknown;
}

export interface MenuPlayLabelBorderBox {
  readonly centerX: number;
  readonly centerY: number;
  readonly height: number;
  readonly radius: number;
  readonly width: number;
}

/** The glass box around a glyph word whose layout is centred at (centerX, centerY). */
export const resolveMenuPlayLabelBorderBox = (
  centerX: number,
  centerY: number,
  wordWidth: number,
  wordHeight: number
): MenuPlayLabelBorderBox => {
  const width = Math.round(wordWidth + (MENU_PLAY_LABEL_BORDER_PAD_X * 2));
  const height = Math.round(wordHeight + (MENU_PLAY_LABEL_BORDER_PAD_Y * 2));
  return { centerX, centerY, height, radius: Math.min(18, height / 2.4), width };
};

/** Points of the rounded-rect ring, clockwise from the top-left corner's end, closed (last equals first). */
export const resolveMenuPlayLabelBorderRing = (
  box: MenuPlayLabelBorderBox
): readonly (readonly [number, number])[] => {
  const inset = MENU_PLAY_LABEL_BORDER_LINE_WIDTH / 2;
  const left = box.centerX - (box.width / 2) + inset;
  const right = box.centerX + (box.width / 2) - inset;
  const top = box.centerY - (box.height / 2) + inset;
  const bottom = box.centerY + (box.height / 2) - inset;
  const r = Math.max(1, box.radius - inset);
  const points: [number, number][] = [];
  const arc = (cx: number, cy: number, from: number): void => {
    for (let i = 0; i <= CORNER_STEPS; i += 1) {
      const a = from + ((Math.PI / 2) * (i / CORNER_STEPS));
      points.push([cx + (Math.cos(a) * r), cy + (Math.sin(a) * r)]);
    }
  };
  const edge = (x0: number, y0: number, x1: number, y1: number): void => {
    const steps = Math.max(1, Math.round(Math.hypot(x1 - x0, y1 - y0) / EDGE_STEP_PX));
    for (let i = 1; i < steps; i += 1) points.push([x0 + ((x1 - x0) * (i / steps)), y0 + ((y1 - y0) * (i / steps))]);
  };
  arc(left + r, top + r, Math.PI);
  edge(left + r, top, right - r, top);
  arc(right - r, top + r, Math.PI * 1.5);
  edge(right, top + r, right, bottom - r);
  arc(right - r, bottom - r, 0);
  edge(right - r, bottom, left + r, bottom);
  arc(left + r, bottom - r, Math.PI * 0.5);
  edge(left, bottom - r, left, top + r);
  points.push([points[0]![0], points[0]![1]]);
  return points;
};

/** Ring colour at horizontal position t (0..1 across the box). Locked is not a state here: the menu word is always live. */
export const resolveMenuPlayLabelBorderColor = (t: number, timeMs: number, sweepCenter: number | null): number => {
  const hue = mixLegacyIridescentColor(
    resolveRainbowUiColor((timeMs / MENU_PLAY_LABEL_BORDER_SPIN_PERIOD_MS) + t),
    boardMaterial.white,
    0.25
  );
  const sweep = resolveMenuPlayLabelSweepMix(Math.round(t * 16), 17, sweepCenter);
  return sweep > 0 ? mixLegacyIridescentColor(hue, boardMaterial.white, sweep) : hue;
};

/** Draws the glass fill and the rainbow ring. Call after clearing the target and before the glyphs. */
export const drawMenuPlayLabelBorder = (
  target: MenuPlayLabelBorderTarget,
  box: MenuPlayLabelBorderBox,
  timeMs: number,
  sweepCenter: number | null,
  alpha = 1
): void => {
  if (alpha <= 0) return;
  target.fillStyle(boardMaterial.void, MENU_PLAY_LABEL_BORDER_GLASS_ALPHA * alpha);
  target.fillRoundedRect(box.centerX - (box.width / 2), box.centerY - (box.height / 2), box.width, box.height, box.radius);
  const ring = resolveMenuPlayLabelBorderRing(box);
  const left = box.centerX - (box.width / 2);
  for (let i = 1; i < ring.length; i += 1) {
    const a = ring[i - 1]!;
    const b = ring[i]!;
    const t = Math.min(1, Math.max(0, (((a[0] + b[0]) / 2) - left) / box.width));
    target.lineStyle(MENU_PLAY_LABEL_BORDER_LINE_WIDTH, resolveMenuPlayLabelBorderColor(t, timeMs, sweepCenter), alpha);
    target.beginPath();
    target.moveTo(a[0], a[1]);
    target.lineTo(b[0], b[1]);
    target.strokePath();
  }
};
