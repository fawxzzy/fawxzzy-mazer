/**
 * The ONE "online now" counter, on the Leaderboard sheet (Zac's picks 1B + 2B, 2026-12-08). It moved out of the main
 * Menu dropdown (where it was the last row, pick C of 2026-12-03) and sits at the right end of the sheet's header block,
 * on the mode eyebrow's centre line:
 *
 *   ENDLESS                                 ● 12 online
 *   Highest level reached
 *
 * Rules:
 *  - Global, not per mode: the same count on every mode tab (presence counts players in the game, not on a board).
 *  - Only on a loaded board body (view.showsOnlineCount); hidden on signed-out, gate, loading, empty and failure bodies.
 *  - Never 0 or unknown: the calm display model (legacyPresenceDisplay.ts) eases, fades and holds the last value for a
 *    5 s grace; this module only turns its frame into text and draws nothing while the frame is hidden.
 *  - Updates in place on the presence tick: the scene never rebuilds the sheet for a count step (a rebuild would tear
 *    down the list's scroll gesture).
 *  - Reduce Motion: no fade and no pulse (the display frame is already instant; the dot alpha is steady).
 *
 * Pure: no Phaser, no DOM, no network. Widths are measured by the caller and passed in.
 */
import { formatOnline } from './legacyPresenceContract';
import type { PresenceDisplayFrame } from './legacyPresenceDisplay';
import {
  LEGACY_PRESENCE_DOT_DIAMETER_PX,
  LEGACY_PRESENCE_DOT_GAP_PX,
  LEGACY_PRESENCE_WORD
} from './legacyPresenceCounterLayout';

/** Gap between the bold number and the word "online". */
export const LEGACY_LEADERBOARD_ONLINE_WORD_GAP_PX = 4;
/** Phaser object name prefix for QA lookups (`<name>-number`, `<name>-word`, `<name>-dot`). */
export const LEGACY_LEADERBOARD_ONLINE_NAME = 'leaderboard-online-counter';

export interface LegacyLeaderboardOnlineDisplay {
  readonly visible: boolean;
  /** formatOnline text (`7`, `1.2k`), null while hidden. */
  readonly countText: string | null;
  /** Fade alpha from the display frame (1 under Reduce Motion). */
  readonly alpha: number;
}

const HIDDEN: LegacyLeaderboardOnlineDisplay = Object.freeze({ alpha: 0, countText: null, visible: false });

/** What the counter shows for a presence frame: nothing unless the frame is visible with a count of at least 1. */
export const resolveLegacyLeaderboardOnlineDisplay = (
  frame: Pick<PresenceDisplayFrame, 'alpha' | 'value' | 'visible'>
): LegacyLeaderboardOnlineDisplay => {
  if (!frame.visible || frame.value === null || !(frame.alpha > 0)) {
    return HIDDEN;
  }
  const countText = formatOnline(frame.value);
  if (countText === null) {
    return HIDDEN;
  }
  return { alpha: Math.min(1, frame.alpha), countText, visible: true };
};

export interface LegacyLeaderboardOnlineCounterLayout {
  readonly left: number;
  readonly dot: { readonly centerX: number; readonly centerY: number; readonly radius: number };
  readonly numberLeft: number;
  /** Null when only the dot and number fit inside `maxWidth`. */
  readonly wordLeft: number | null;
  readonly right: number;
}

/**
 * Right-aligned layout: dot, number, word, ending exactly at `right`. When the whole group is wider than `maxWidth`
 * the word is dropped (dot + number stay), so the counter never grows into the eyebrow on its left.
 */
export const layoutLegacyLeaderboardOnlineCounter = (input: {
  readonly right: number;
  readonly centerY: number;
  readonly maxWidth: number;
  readonly numberWidth: number;
  readonly wordWidth: number;
}): LegacyLeaderboardOnlineCounterLayout => {
  const diameter = LEGACY_PRESENCE_DOT_DIAMETER_PX;
  const numberWidth = Math.max(0, input.numberWidth);
  const wordWidth = Math.max(0, input.wordWidth);
  const withWord = diameter + LEGACY_PRESENCE_DOT_GAP_PX + numberWidth + LEGACY_LEADERBOARD_ONLINE_WORD_GAP_PX + wordWidth;
  const showWord = withWord <= input.maxWidth;
  const total = showWord ? withWord : diameter + LEGACY_PRESENCE_DOT_GAP_PX + numberWidth;
  // Whole css px: the texts are Images under roundPixels (floored), the dot is Graphics (exact).
  const left = Math.round(input.right - total);
  const numberLeft = left + diameter + LEGACY_PRESENCE_DOT_GAP_PX;
  return {
    dot: { centerX: left + (diameter / 2), centerY: input.centerY, radius: diameter / 2 },
    left,
    numberLeft,
    right: Math.round(input.right),
    wordLeft: showWord ? Math.round(numberLeft + numberWidth + LEGACY_LEADERBOARD_ONLINE_WORD_GAP_PX) : null
  };
};

export const LEGACY_LEADERBOARD_ONLINE_WORD = LEGACY_PRESENCE_WORD;
