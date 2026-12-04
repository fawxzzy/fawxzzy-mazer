/**
 * THROWAWAY options-page preview (proposed MAZER-PWA-008, 2026-12-03). NOT for merge.
 *
 * Zac's ask: when a new build is installed and waiting (the MAZER-PWA-006 "update pending" moment in
 * serviceWorkerLifecycle.ts), show an "Update ready" row at the TOP of the Menu dropdown, only then, in a highlighted
 * colour, and a small "!" badge on the Menu button. Tapping the row reloads into the new build.
 *
 * This module fakes "update pending = true" behind `?updateReadyPreview=<tone>.<badge>.<run>` so the variants can be
 * captured on the real app. With the flag absent every function here is a no-op and the menu is unchanged.
 *   tone   gold | neon | green        row highlight (real palette tokens only)
 *   badge  dot | ring | chip          the "!" on the Menu button
 *   run    arm | hide                 in a run: row present with two-tap arming, or hidden until the next main menu
 */
import type Phaser from 'phaser';
import { designTokens } from '../theme/tokens';
import { cssHexToNumber, flattenSvgPath, resolveSparkPoints, BUTTON_ICON_VIEWBOX, BUTTON_ICON_STROKE_UNITS, BUTTON_ICON_SPARK_STROKE_UNITS, type IconPoint } from './buttonIcons';
import {
  IDLE_LEGACY_QUIT_CONFIRM_STATE,
  isLegacyQuitConfirmArmed,
  pressLegacyQuitConfirm,
  type LegacyQuitConfirmState
} from '../legacy-runtime/legacyQuitConfirm';

export type UpdateReadyTone = 'gold' | 'neon' | 'green';
export type UpdateReadyBadge = 'dot' | 'ring' | 'chip';
export type UpdateReadyRun = 'arm' | 'hide';

export interface UpdateReadyPreviewConfig {
  readonly tone: UpdateReadyTone;
  readonly badge: UpdateReadyBadge;
  readonly run: UpdateReadyRun;
}

export const UPDATE_READY_ROW_ID = 'update-ready';
export const UPDATE_READY_LABEL = 'Update ready';
export const UPDATE_READY_ARMED_LABEL = 'Tap again to restart';

const TONES: readonly UpdateReadyTone[] = ['gold', 'neon', 'green'];
const BADGES: readonly UpdateReadyBadge[] = ['dot', 'ring', 'chip'];
const RUNS: readonly UpdateReadyRun[] = ['arm', 'hide'];

export const parseUpdateReadyPreview = (search: string): UpdateReadyPreviewConfig | null => {
  const raw = new URLSearchParams(search).get('updateReadyPreview');
  if (raw === null) {
    return null;
  }
  const parts = raw.toLowerCase().split('.');
  const pick = <T extends string>(list: readonly T[]): T => (list.find((v) => parts.includes(v)) ?? list[0]!);
  return Object.freeze({ badge: pick(BADGES), run: pick(RUNS), tone: pick(TONES) });
};

let cached: UpdateReadyPreviewConfig | null | undefined;
export const readUpdateReadyPreview = (): UpdateReadyPreviewConfig | null => {
  if (cached === undefined) {
    cached = typeof window === 'undefined' ? null : parseUpdateReadyPreview(window.location.search);
  }
  return cached;
};

const c = designTokens.color;
/** Accent per tone, from the token registry (no new colours). */
const TONE_ACCENT_HEX: Readonly<Record<UpdateReadyTone, string>> = Object.freeze({
  gold: c['semantic.reward'],
  neon: c['semantic.info'],
  green: c['semantic.energy']
});
export const resolveUpdateReadyAccent = (tone: UpdateReadyTone): number => cssHexToNumber(TONE_ACCENT_HEX[tone]);
export const resolveUpdateReadyAccentCss = (tone: UpdateReadyTone): string => TONE_ACCENT_HEX[tone];
const VOID = cssHexToNumber(c['bg.canvas']);
const SUBTLE = cssHexToNumber(c['line.subtle']);

/**
 * Row highlight, drawn under the row's icon and label. gold / green: the dropdown's own lit-row shape (rounded tint +
 * 3 px left bar) in the tone colour, held on. neon: the Neon edge skin's pill (soft outer glow, faint wash, 1.5 px rim).
 * All three add the same hairline under the row so it reads as a notice above the normal rows.
 */
export const drawUpdateReadyRowTone = (
  graphics: Phaser.GameObjects.Graphics,
  rect: { left: number; top: number; width: number; height: number },
  offsetY: number,
  alpha: number,
  tone: UpdateReadyTone
): void => {
  graphics.clear();
  if (alpha <= 0.01) {
    return;
  }
  const accent = resolveUpdateReadyAccent(tone);
  const top = rect.top + offsetY;
  const x = rect.left + 4;
  const y = top + 2;
  const w = rect.width - 8;
  const h = rect.height - 4;
  if (tone === 'neon') {
    graphics.lineStyle(5, accent, 0.06 * alpha);
    graphics.strokeRoundedRect(x - 1, y - 1, w + 2, h + 2, 9);
    graphics.lineStyle(3, accent, 0.12 * alpha);
    graphics.strokeRoundedRect(x - 0.5, y - 0.5, w + 1, h + 1, 8.5);
    graphics.fillStyle(accent, 0.1 * alpha);
    graphics.fillRoundedRect(x, y, w, h, 8);
    graphics.lineStyle(1.5, accent, 0.9 * alpha);
    graphics.strokeRoundedRect(x + 0.75, y + 0.75, w - 1.5, h - 1.5, 7.5);
  } else {
    graphics.fillStyle(accent, 0.16 * alpha);
    graphics.fillRoundedRect(x, y, w, h, 7);
    graphics.fillStyle(accent, alpha);
    graphics.fillRect(rect.left + 4, top + 8, 3, rect.height - 16);
  }
  graphics.lineStyle(1, SUBTLE, 0.9 * alpha);
  graphics.lineBetween(rect.left + 12, top + rect.height + 0.5, rect.left + rect.width - 12, top + rect.height + 0.5);
};

/** Refresh glyph in the C Star Dust style (24-unit box, 2-unit line, round caps, a spark in the middle). */
const REFRESH_BODY = [
  'M18.9 8.6A7.6 7.6 0 0 0 5.5 8',
  'M5.1 15.4A7.6 7.6 0 0 0 18.5 16',
  'M19.2 4.4v4.4h-4.4',
  'M4.8 19.6v-4.4h4.4'
];
const REFRESH_SPARK: readonly [number, number, number] = [12, 12, 2.5];
let refreshStrokes: { points: readonly IconPoint[]; closed: boolean }[] | null = null;

export const drawUpdateReadyRefreshIcon = (
  graphics: Phaser.GameObjects.Graphics,
  centerX: number,
  centerY: number,
  size: number,
  alpha: number,
  tone: UpdateReadyTone
): void => {
  if (alpha <= 0) {
    graphics.setVisible(false);
    return;
  }
  graphics.setVisible(true).setAlpha(alpha);
  refreshStrokes ??= REFRESH_BODY.flatMap((d) => flattenSvgPath(d));
  const s = size / BUTTON_ICON_VIEWBOX;
  const ox = centerX - (size / 2);
  const oy = centerY - (size / 2);
  const map = (p: IconPoint): { x: number; y: number } => ({ x: ox + (p.x * s), y: oy + (p.y * s) });
  const accent = resolveUpdateReadyAccent(tone);
  const width = BUTTON_ICON_STROKE_UNITS * s;
  for (const stroke of refreshStrokes) {
    const pts = stroke.points.map(map);
    graphics.lineStyle(width, accent, 1);
    graphics.strokePoints(pts, stroke.closed, stroke.closed);
    graphics.fillStyle(accent, 1);
    for (const p of pts) {
      graphics.fillCircle(p.x, p.y, width / 2);
    }
  }
  // The spark keeps the set's spark ink (path core white) so the glyph reads as one of the family.
  graphics.fillStyle(cssHexToNumber(c['world.pathCore']), 1);
  const [cx, cy, r] = REFRESH_SPARK;
  graphics.fillPoints(resolveSparkPoints(cx, cy, r + (BUTTON_ICON_SPARK_STROKE_UNITS / 2)).map(map), true, true);
};

/** Draws an exclamation mark (bar + dot) centred on (cx, cy), `h` tall, in `color`. Graphics only (exact positions). */
const drawBang = (graphics: Phaser.GameObjects.Graphics, cx: number, cy: number, h: number, color: number, alpha: number): void => {
  const w = Math.max(1.6, h * 0.2);
  const barTop = cy - (h / 2);
  const barBottom = cy + (h * 0.16);
  graphics.lineStyle(w, color, alpha);
  graphics.lineBetween(cx, barTop + (w / 2), cx, barBottom);
  graphics.fillStyle(color, alpha);
  graphics.fillCircle(cx, barTop + (w / 2), w / 2);
  graphics.fillCircle(cx, barBottom, w / 2);
  graphics.fillCircle(cx, cy + (h / 2) - (w / 2), w / 2 + 0.15);
};

/**
 * The "!" badge on the Menu button's top-right corner. `centerX/centerY/size` = the toggle glyph frame.
 *   dot   solid tone disc with a dark "!" and a void keyline that separates it from the burger lines
 *   ring  tone "!" in a tone ring on the void, with a soft ring that pulses outward (still under Reduced Motion)
 *   chip  a small rounded chip on the void with a tone rim and "!" (the Neon edge chip shape)
 */
export const drawUpdateReadyBadge = (
  graphics: Phaser.GameObjects.Graphics,
  centerX: number,
  centerY: number,
  size: number,
  timeMs: number,
  reducedMotion: boolean,
  config: UpdateReadyPreviewConfig,
  alpha = 1
): void => {
  if (alpha <= 0.01) {
    return;
  }
  const accent = resolveUpdateReadyAccent(config.tone);
  const bx = Math.round(centerX + (size * 0.36));
  const by = Math.round(centerY - (size * 0.3));
  if (config.badge === 'dot') {
    const r = 6.5;
    graphics.fillStyle(VOID, alpha);
    graphics.fillCircle(bx, by, r + 2);
    graphics.fillStyle(accent, alpha);
    graphics.fillCircle(bx, by, r);
    drawBang(graphics, bx, by, 8, VOID, alpha);
    return;
  }
  if (config.badge === 'ring') {
    const r = 6.5;
    const phase = reducedMotion ? 0.35 : (timeMs % 1600) / 1600;
    graphics.lineStyle(1.5, accent, (1 - phase) * 0.55 * alpha);
    graphics.strokeCircle(bx, by, r + 1 + (phase * 6));
    graphics.fillStyle(VOID, alpha);
    graphics.fillCircle(bx, by, r + 1);
    graphics.fillStyle(accent, 0.14 * alpha);
    graphics.fillCircle(bx, by, r);
    graphics.lineStyle(1.5, accent, alpha);
    graphics.strokeCircle(bx, by, r);
    drawBang(graphics, bx, by, 7.5, accent, alpha);
    return;
  }
  const w = 13;
  const h = 15;
  const x = bx - (w / 2);
  const y = by - (h / 2);
  graphics.lineStyle(4, accent, 0.12 * alpha);
  graphics.strokeRoundedRect(x - 1, y - 1, w + 2, h + 2, 5);
  graphics.fillStyle(VOID, alpha);
  graphics.fillRoundedRect(x, y, w, h, 4);
  graphics.lineStyle(1.5, accent, alpha);
  graphics.strokeRoundedRect(x + 0.75, y + 0.75, w - 1.5, h - 1.5, 3.5);
  drawBang(graphics, bx, by, 8.5, accent, alpha);
};

// ---- the in-run two-tap arm (variant "arm"), the same rule as Reset level (legacyQuitConfirm.ts)
let armState: LegacyQuitConfirmState = IDLE_LEGACY_QUIT_CONFIRM_STATE;
export const isUpdateReadyArmed = (nowMs: number): boolean => isLegacyQuitConfirmArmed(armState, nowMs);
export const wouldUpdateReadyPressArm = (nowMs: number, movesMade: boolean): boolean => movesMade && !isLegacyQuitConfirmArmed(armState, nowMs);
/** Returns 'reload' when the press should apply the update now (no move made, or the second tap). */
export const pressUpdateReadyInRun = (nowMs: number, movesMade: boolean): 'armed' | 'reload' => {
  const press = pressLegacyQuitConfirm(armState, { movesMade, nowMs });
  armState = press.state;
  return press.outcome === 'armed' ? 'armed' : 'reload';
};

// ---- wiring helpers so MenuScene changes stay a few lines (each is the identity when the flag is absent)

/** Prepends the "Update ready" row (TOP of the list) when the preview is on for this screen. */
export const withUpdateReadyRow = <T extends { readonly id: string }>(
  items: readonly T[],
  screen: 'main' | 'play',
  nowMs: number
): readonly T[] => {
  const config = readUpdateReadyPreview();
  if (config === null || (screen === 'play' && config.run === 'hide')) {
    return items;
  }
  const armed = screen === 'play' && isUpdateReadyArmed(nowMs);
  const row = Object.freeze({
    disabled: false,
    id: UPDATE_READY_ROW_ID,
    label: armed ? UPDATE_READY_ARMED_LABEL : UPDATE_READY_LABEL,
    semanticAction: UPDATE_READY_LABEL,
    stateText: null
  }) as unknown as T;
  return [row, ...items];
};

/** Whether the "!" shows on this screen's Menu button. */
export const isUpdateReadyBadgeShown = (screen: 'main' | 'play'): boolean => {
  const config = readUpdateReadyPreview();
  return config !== null && (screen === 'main' || config.run === 'arm');
};

interface WrappableHost<TId extends string> {
  now(): number;
  reducedMotion(): boolean;
  textureKey(id: TId): string | null;
  drawIcon?(graphics: Phaser.GameObjects.Graphics, id: TId, centerX: number, centerY: number, size: number, alpha: number, lit: boolean): void;
  select(id: TId): void;
  requestRebuild(): void;
  keepOpenOnSelect?(id: TId): boolean;
  rowTone?(graphics: Phaser.GameObjects.Graphics, id: TId, rect: { left: number; top: number; width: number; height: number }, offsetY: number, alpha: number): string | null;
  toggleBadge?(graphics: Phaser.GameObjects.Graphics, size: number, time: number, alpha: number): boolean;
}

/** Adds the preview row's icon, tone, badge and action to a dropdown host; returns `host` untouched with the flag off. */
export const wrapUpdateReadyHost = <TId extends string, H extends WrappableHost<TId>>(
  host: H,
  screen: 'main' | 'play',
  movesMade: () => boolean
): H => {
  const config = readUpdateReadyPreview();
  if (config === null) {
    return host;
  }
  const isRow = (id: TId): boolean => (id as string) === UPDATE_READY_ROW_ID;
  const reload = (): void => { window.location.reload(); };
  return {
    ...host,
    drawIcon: (graphics, id, cx, cy, size, alpha, lit) => {
      if (isRow(id)) {
        drawUpdateReadyRefreshIcon(graphics, cx, cy, size, alpha, config.tone);
        return;
      }
      host.drawIcon?.(graphics, id, cx, cy, size, alpha, lit);
    },
    keepOpenOnSelect: (id) => (isRow(id)
      ? screen === 'play' && wouldUpdateReadyPressArm(host.now(), movesMade())
      : host.keepOpenOnSelect?.(id) ?? false),
    rowTone: (graphics, id, rect, offsetY, alpha) => {
      if (!isRow(id)) {
        return null;
      }
      drawUpdateReadyRowTone(graphics, rect, offsetY, alpha, config.tone);
      return resolveUpdateReadyAccentCss(config.tone);
    },
    select: (id) => {
      if (!isRow(id)) {
        host.select(id);
        return;
      }
      if (screen === 'main' || pressUpdateReadyInRun(host.now(), movesMade()) === 'reload') {
        reload();
        return;
      }
      host.requestRebuild();
      window.setTimeout(() => host.requestRebuild(), 3100);
    },
    textureKey: (id) => (isRow(id) ? null : host.textureKey(id)),
    toggleBadge: (graphics, size, time, alpha) => {
      if (!isUpdateReadyBadgeShown(screen)) {
        return false;
      }
      drawUpdateReadyBadge(graphics, 0, 0, size, time, host.reducedMotion(), config, alpha);
      return true;
    }
  };
};
