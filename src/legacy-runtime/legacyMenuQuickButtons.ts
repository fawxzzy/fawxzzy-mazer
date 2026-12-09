/**
 * Menu quick buttons (Zac, 2026-12-08 ask, picks 2026-12-09): Sound and Guide leave the dropdown rows and become two icon
 * chips that sit in the header row, to the LEFT of the Menu toggle, only while the dropdown is open. Left to right: Guide
 * (the "?"), Sound, then the toggle (X). Both the main menu and the in-game pause dropdown use them.
 *
 * Pure: no Phaser, no DOM, no storage, no wall clock. Every value is a whole css px (Phaser CANVAS floors Images/Text).
 */
import { LEGACY_MIN_HIT_TARGET_PX } from './legacyHitTarget';

/** Display order, left to right (the last one sits next to the toggle). Both ids are ordinary Menu action ids. */
export const LEGACY_MENU_QUICK_IDS = ['guide', 'sound'] as const;
export type LegacyMenuQuickId = (typeof LEGACY_MENU_QUICK_IDS)[number];

/** Touch target of one quick button (the 44 px floor). */
export const LEGACY_MENU_QUICK_HIT_PX = LEGACY_MIN_HIT_TARGET_PX;
/** The little spacing between the buttons and between the nearest button and the toggle's touch target. */
export const LEGACY_MENU_QUICK_GAP_PX = 8;
/** Drawn size of a chip (the touch target stays 44). */
export const LEGACY_MENU_QUICK_CHIP_PX = 40;
/** The buttons slide this far toward the toggle while they fade in. */
export const LEGACY_MENU_QUICK_SLIDE_PX = 10;

export interface LegacyMenuQuickRect {
  readonly left: number;
  readonly top: number;
  readonly width: number;
  readonly height: number;
}

export interface LegacyMenuQuickEntry<TId extends string = LegacyMenuQuickId> {
  readonly id: TId;
  readonly rect: LegacyMenuQuickRect;
}

export interface LegacyMenuQuickLayoutInput<TId extends string = LegacyMenuQuickId> {
  /** Display order, left to right. */
  readonly ids: readonly TId[];
  /** Left edge of everything the toggle owns (its touch target). */
  readonly anchorLeft: number;
  /** The toggle's touch target: the buttons share its top and height so the whole header row lines up. */
  readonly toggleHit: LegacyMenuQuickRect;
}

/** The buttons, right to left from the anchor, one gap apart. */
export const resolveLegacyMenuQuickLayout = <TId extends string = LegacyMenuQuickId>(
  input: LegacyMenuQuickLayoutInput<TId>
): readonly LegacyMenuQuickEntry<TId>[] => {
  const height = Math.max(LEGACY_MENU_QUICK_HIT_PX, Math.round(input.toggleHit.height));
  const top = Math.round(input.toggleHit.top + ((input.toggleHit.height - height) / 2));
  const entries: LegacyMenuQuickEntry<TId>[] = [];
  let right = Math.round(input.anchorLeft) - LEGACY_MENU_QUICK_GAP_PX;
  for (let index = input.ids.length - 1; index >= 0; index -= 1) {
    const left = right - LEGACY_MENU_QUICK_HIT_PX;
    entries.unshift({ id: input.ids[index]!, rect: { height, left, top, width: LEGACY_MENU_QUICK_HIT_PX } });
    right = left - LEGACY_MENU_QUICK_GAP_PX;
  }
  return entries;
};

const clamp01 = (value: number): number => Math.max(0, Math.min(1, value));

/** Fade-in alpha at panel progress 0..1: the button next to the toggle appears first, the farthest one a beat later. */
export const resolveLegacyMenuQuickAlpha = (progress: number, index: number, count: number): number => (
  clamp01((progress * 2.2) - ((count - 1 - index) * 0.25))
);

/**
 * Alpha of what the open header would otherwise sit behind, at fully open: a ghost, not gone (Zac 2026-12-09, "ghost
 * wordmark"). The main menu's MAZER wordmark AND its Tap to Play button both use this one floor and the one resolver
 * below, so the two fade in lockstep with the panel and nothing sits behind the chips or the panel.
 */
export const LEGACY_MENU_TITLE_DIM_FLOOR = 0.16;

/** Pure: the alpha of the wordmark and the Tap to Play button at panel progress 0..1, easing from 1 (closed) to the floor (fully open). */
export const resolveLegacyMenuTitleDimAlpha = (progress: number): number => (
  1 - ((1 - LEGACY_MENU_TITLE_DIM_FLOOR) * clamp01(progress))
);

/** Whole-px horizontal offset while sliding in (positive = still toward the toggle). 0 - x keeps a settled button at +0. */
export const resolveLegacyMenuQuickSlideOffset = (progress: number): number => (
  Math.round((1 - clamp01(progress)) * LEGACY_MENU_QUICK_SLIDE_PX)
);
