import type Phaser from 'phaser';
import {
  MENU_DROPDOWN_ACCENT,
  MENU_DROPDOWN_FOREGROUND,
  MENU_DROPDOWN_PANEL_FILL,
  MENU_DROPDOWN_PANEL_FILL_ALPHA
} from './menuDropdownArt';
import { LEGACY_MENU_QUICK_CHIP_PX, type LegacyMenuQuickRect } from '../legacy-runtime/legacyMenuQuickButtons';

/**
 * The plate behind a Menu quick button (the Guide "?" and Sound speaker chips that sit left of the Menu toggle while it
 * is open; Zac 2026-12-09, "chips + sound tint"). Phaser Graphics only (exact positions). The glyph itself is the row
 * icon the host already paints (menuRowIcons.ts), so a quick button and the row it replaced can never drift apart.
 *
 * Each chip is the panel's glass (near-opaque dark fill + accent keyline) so it reads as part of the same control. Sound
 * adds an on/off tint: on lights the keyline and a faint accent fill; off dims the plate and the glyph. Guide has no
 * on/off meaning (`on` null) and always reads "on".
 */
export const MENU_QUICK_CHIP_RADIUS_PX = 12;
/** Glyph alpha while a Sound chip reads "off". */
export const MENU_QUICK_OFF_GLYPH_ALPHA = 0.55;

export interface MenuQuickPlatePlan {
  readonly fillAlpha: number;
  readonly fillColor: number;
  readonly keylineAlpha: number;
  readonly keylineColor: number;
  readonly glyphAlpha: number;
}

/** Pure: what the plate looks like for a pressed state and on/off state (null = no on/off meaning, e.g. Guide) at fade `alpha`. */
export const resolveMenuQuickPlatePlan = (
  lit: boolean,
  on: boolean | null,
  alpha: number
): MenuQuickPlatePlan => {
  const off = on === false;
  return {
    fillAlpha: (lit ? 0.18 : (on === true ? 0.1 : MENU_DROPDOWN_PANEL_FILL_ALPHA)) * alpha,
    fillColor: lit || on === true ? MENU_DROPDOWN_ACCENT : MENU_DROPDOWN_PANEL_FILL,
    glyphAlpha: (off ? MENU_QUICK_OFF_GLYPH_ALPHA : 1) * alpha,
    keylineAlpha: (lit ? 0.95 : (off ? 0.28 : (on === true ? 0.85 : 0.62))) * alpha,
    keylineColor: off && !lit ? MENU_DROPDOWN_FOREGROUND : MENU_DROPDOWN_ACCENT
  };
};

/** Paints the plate centred on `rect` shifted by `offsetX`; the caller clears the graphics first. */
export const drawMenuQuickButtonPlate = (
  graphics: Phaser.GameObjects.Graphics,
  rect: LegacyMenuQuickRect,
  offsetX: number,
  lit: boolean,
  on: boolean | null,
  alpha: number
): void => {
  if (alpha <= 0.01) {
    return;
  }
  const plan = resolveMenuQuickPlatePlan(lit, on, alpha);
  const size = LEGACY_MENU_QUICK_CHIP_PX;
  const left = rect.left + ((rect.width - size) / 2) + offsetX;
  const top = rect.top + ((rect.height - size) / 2);
  graphics.fillStyle(plan.fillColor, plan.fillAlpha);
  graphics.fillRoundedRect(left, top, size, size, MENU_QUICK_CHIP_RADIUS_PX);
  // Half-px inset keeps the 1 px keyline on whole device pixels at DPR 1 and 3 (same as the panel).
  graphics.lineStyle(1, plan.keylineColor, plan.keylineAlpha);
  graphics.strokeRoundedRect(left + 0.5, top + 0.5, size - 1, size - 1, MENU_QUICK_CHIP_RADIUS_PX);
};
