/**
 * MAZER-UI-095 / MAZER-UI-096: the ONE row model for both Menu dropdowns (Zac, 2026-11-19). Pure: no Phaser, no DOM,
 * no storage, no wall clock.
 *
 * The main menu and a played game open the same dropdown (legacyMenuDropdown.ts geometry, menuDropdownButtons.ts
 * wiring) with the same row words, the same order for the rows they share, the same Sound toggle and the same width.
 * Sound and Guide are NOT rows any more (Zac 2026-12-09, header icon buttons): while the dropdown is open the Guide "?" and
 * the Sound speaker sit as two chips left of the toggle (legacyMenuQuickButtons.ts), and tapping one runs the same pick a
 * row did (Sound flips in place, Guide opens the Guide). They keep their ids, labels and semantic actions here. ORDER of the
 * rows (Zac 2026-12-03 "by most likely to be tapped", revised 2026-12-09: Settings and Help below a hairline divider):
 *
 *   main menu   (Mail), Profile, Leaderboard | Settings, (Help)    (no pause: its X just closes)
 *   in a game   Reset level, Main menu | Settings, (Help)          (the dropdown IS the pause: its X is Resume)
 *
 * Settings is the trimmed Settings sheet. The hairline sits above Settings (`LEGACY_MENU_DIVIDER_BEFORE_ROW_ID`).
 *
 * Help (MAZER-ONB-001 family): while the Help flag is on (legacyHelpFlag.ts, `?lab=help`, build default on in browsers)
 * BOTH screens show a Help row directly below Settings (Zac 2026-12-09; it used to follow Guide). It is kept out of the
 * const lists below on purpose, so with the flag off every list, label set and order is exactly as before.
 *
 * Online count (Zac 2026-12-08, picks 1B + 2B): NOT a Menu row any more. The one "<n> online" counter moved to the
 * Leaderboard sheet's header (legacyLeaderboardOnlineCounter.ts, render/leaderboardSheetHeaderView.ts); neither
 * dropdown shows it (it was the main menu's last row, pick C of 2026-12-03).
 *
 * Update ready (MAZER-PWA-009, Zac's picks 2026-12-03): while a new version is waiting (legacyUpdateReady.ts) the main
 * menu's FIRST row is a gold "Update ready" notice; a tap reloads into the new build. Never in the in-game pause
 * dropdown (nothing shows during a run). Kept out of the const lists, like Help, so with no update waiting every list,
 * label set and order is exactly as before.
 *
 * Play-only rules (reset availability, two-tap arming, back steps) live in legacyPlayMenu.ts.
 */
import type { LegacyMenuDropdownItem } from './legacyMenuDropdown';
import { LEGACY_MENU_QUICK_IDS, type LegacyMenuQuickId } from './legacyMenuQuickButtons';
import { LEGACY_QUIT_CONFIRM_ARMED_LABEL } from './legacyQuitConfirm';

export type LegacyMenuScreen = 'main' | 'play';

/** Actions both screens offer: the two header icon buttons plus the Settings row. */
export const LEGACY_SHARED_MENU_ROW_IDS = ['sound', 'guide', 'settings'] as const;
/** The header icon buttons (left to right, the last sits next to the toggle). Ordinary row ids, but never listed as rows. */
export { LEGACY_MENU_QUICK_IDS, type LegacyMenuQuickId };
/** The hairline divider sits directly above this row: it separates the screen's own rows from Settings and Help. */
export const LEGACY_MENU_DIVIDER_BEFORE_ROW_ID = 'settings' as const;
/**
 * No Feedback row on either screen (Zac, 2026-11-25): Feedback is a rating that offers itself on main-menu entry from
 * level 50 (legacyRatingPrompt.ts), not a menu destination.
 *
 * Orders are literal on purpose (Zac 2026-12-03): most-tapped first, Settings last.
 */
export const LEGACY_MAIN_MENU_ROW_IDS = ['profile', 'leaderboard', 'settings'] as const;
export const LEGACY_PLAY_MENU_ROW_IDS = ['reset-level', 'main-menu', 'settings'] as const;

/** The Help row (both screens, directly below Settings) while the Help flag is on. */
export const LEGACY_HELP_MENU_ROW_ID = 'help' as const;
export type LegacyHelpMenuRowId = typeof LEGACY_HELP_MENU_ROW_ID;

/** The "Update ready" notice row: main menu only, first, only while a new version is waiting. */
export const LEGACY_UPDATE_MENU_ROW_ID = 'update' as const;
export type LegacyUpdateMenuRowId = typeof LEGACY_UPDATE_MENU_ROW_ID;

/** MAZER-MSG-003: the Mail row. Main menu only (never during a run), first of the shared rows, just below Update ready. */
export const LEGACY_MAIL_MENU_ROW_ID = 'mail' as const;
export type LegacyMailMenuRowId = typeof LEGACY_MAIL_MENU_ROW_ID;

export type LegacyMainMenuRowId =
  | (typeof LEGACY_MAIN_MENU_ROW_IDS)[number]
  | LegacyMenuQuickId
  | LegacyHelpMenuRowId
  | LegacyUpdateMenuRowId
  | LegacyMailMenuRowId;
export type LegacyPlayMenuRowId = (typeof LEGACY_PLAY_MENU_ROW_IDS)[number] | LegacyMenuQuickId | LegacyHelpMenuRowId;
export type LegacyMenuRowId = LegacyMainMenuRowId | LegacyPlayMenuRowId;

export const LEGACY_MENU_ROW_LABELS: Readonly<Record<LegacyMenuRowId, string>> = Object.freeze({
  guide: 'Guide',
  help: 'Help',
  leaderboard: 'Leaderboard',
  mail: 'Mail',
  'main-menu': 'Main menu',
  profile: 'Profile',
  'reset-level': 'Reset level',
  settings: 'Settings',
  sound: 'Sound',
  update: 'Update ready'
});

/**
 * Names published to visual QA (stable while a row's label changes to its armed text). Profile keeps 'Account', the
 * name of the retired corner button, so harnesses keep finding it.
 */
export const LEGACY_MENU_ROW_SEMANTIC_ACTIONS: Readonly<Record<LegacyMenuRowId, string>> = Object.freeze({
  guide: 'Guide',
  help: 'Help',
  leaderboard: 'Leaderboard',
  mail: 'Mail',
  'main-menu': 'Main menu',
  profile: 'Account',
  'reset-level': 'Reset level',
  settings: 'Settings',
  sound: 'Sound',
  update: 'Update ready'
});

export const LEGACY_MENU_SOUND_ON_LABEL = 'On';
export const LEGACY_MENU_SOUND_OFF_LABEL = 'Off';
export const LEGACY_MENU_RESET_ARMED_LABEL = 'Tap again to reset';
/**
 * One width for both panels (was 176 px on the main menu): fits "Tap again to reset" and "Leaderboard" plus the
 * Sound state word on one line.
 */
export const LEGACY_MENU_ROW_PANEL_WIDTH_PX = 216;

export interface LegacyMenuRowsState {
  /** Kept for every caller's shape; the Sound chip (not a row) shows it. */
  readonly soundEnabled: boolean;
  /** Main menu: Profile is dropped while the account service is unavailable. Default true. */
  readonly profileAvailable?: boolean;
  /** Both screens: the Help row directly below Settings (the Help flag, legacyHelpFlag.ts). Default false. */
  readonly helpAvailable?: boolean;
  /** In a game: Reset level is drawn dim and ignores taps when false. Default true. */
  readonly resetAvailable?: boolean;
  readonly resetArmed?: boolean;
  readonly quitArmed?: boolean;
  /** Main menu only: a new version is waiting, so the gold "Update ready" row leads the list. Default false. */
  readonly updateReady?: boolean;
  /** Main menu only: shows the Mail row, lit while `unread`. Absent/null = no Mail row (the play dropdown never has one). */
  readonly mailRow?: { readonly unread: boolean } | null;
}

type LegacyRowAvailability = Pick<LegacyMenuRowsState, 'profileAvailable' | 'helpAvailable' | 'updateReady' | 'mailRow'>;
export function resolveLegacyMenuRowIds(screen: 'main', state?: LegacyRowAvailability): readonly LegacyMainMenuRowId[];
export function resolveLegacyMenuRowIds(screen: 'play', state?: LegacyRowAvailability): readonly LegacyPlayMenuRowId[];
export function resolveLegacyMenuRowIds(
  screen: LegacyMenuScreen,
  state: LegacyRowAvailability = {}
): readonly LegacyMenuRowId[] {
  const ids: readonly LegacyMenuRowId[] = screen === 'play' ? LEGACY_PLAY_MENU_ROW_IDS : LEGACY_MAIN_MENU_ROW_IDS;
  const shown = ids.filter((id) => id !== 'profile' || screen === 'play' || state.profileAvailable !== false);
  // Help sits directly below Settings, the last row.
  const withHelp = state.helpAvailable !== true ? shown : [...shown, LEGACY_HELP_MENU_ROW_ID];
  // MAZER-MSG-003: the Mail row leads the shared rows (Update ready, when shown, still sits above it). Main menu only.
  const withMail = screen === 'main' && state.mailRow ? [LEGACY_MAIL_MENU_ROW_ID as LegacyMenuRowId, ...withHelp] : withHelp;
  // The update notice: main menu only, always first, only while a new version is waiting.
  return screen === 'main' && state.updateReady === true ? [LEGACY_UPDATE_MENU_ROW_ID, ...withMail] : withMail;
}

const buildRow = <TId extends LegacyMenuRowId>(id: TId, state: LegacyMenuRowsState): LegacyMenuDropdownItem<TId> => {
  let label = LEGACY_MENU_ROW_LABELS[id];
  const stateText: string | null = null;
  let disabled = false;
  // Sound is a header chip now, never a row: its On / Off lives in the chip's name (menuQuickButtonInput.ts), not a state column.
  if (id === 'reset-level') {
    const available = state.resetAvailable !== false;
    disabled = !available;
    if (state.resetArmed === true && available) {
      label = LEGACY_MENU_RESET_ARMED_LABEL;
    }
  } else if (id === 'main-menu' && state.quitArmed === true) {
    label = LEGACY_QUIT_CONFIRM_ARMED_LABEL;
  }
  const item: LegacyMenuDropdownItem<TId> = { disabled, id, label, semanticAction: LEGACY_MENU_ROW_SEMANTIC_ACTIONS[id], stateText };
  // The notice flag only exists on the update row and the mail flag only on the Mail row, so every other row is byte-for-byte today's row.
  if (id === LEGACY_MAIL_MENU_ROW_ID && state.mailRow) {
    return Object.freeze({ ...item, mail: { unread: state.mailRow.unread } });
  }
  return Object.freeze(id === LEGACY_UPDATE_MENU_ROW_ID ? { ...item, notice: true } : item);
};

export function buildLegacyMenuRows(screen: 'main', state: LegacyMenuRowsState): readonly LegacyMenuDropdownItem<LegacyMainMenuRowId>[];
export function buildLegacyMenuRows(screen: 'play', state: LegacyMenuRowsState): readonly LegacyMenuDropdownItem<LegacyPlayMenuRowId>[];
export function buildLegacyMenuRows(
  screen: LegacyMenuScreen,
  state: LegacyMenuRowsState
): readonly LegacyMenuDropdownItem<LegacyMenuRowId>[] {
  const ids: readonly LegacyMenuRowId[] = screen === 'play'
    ? resolveLegacyMenuRowIds('play', state)
    : resolveLegacyMenuRowIds('main', state);
  return Object.freeze(ids.map((id) => buildRow(id, state)));
}

/** Sound is a toggle, not a destination: on either screen a tap flips it and the panel stays open to show On / Off. */
export const isLegacyMenuRowToggle = (id: LegacyMenuRowId): boolean => id === 'sound';

/**
 * Where the Guide's Close / back goes. Opened from a Menu row it returns to where that Menu was: the paused dropdown in
 * a game, the plain main menu (closing the Settings overlay it borrowed) on the main menu. Opened from inside a
 * Settings sheet it returns to that sheet.
 */
export const resolveLegacyGuideCloseTarget = (input: {
  readonly screen: LegacyMenuScreen;
  readonly openedFromMenu: boolean;
}): 'menu-dropdown' | 'main-menu' | 'settings-sheet' => {
  if (!input.openedFromMenu) {
    return 'settings-sheet';
  }
  return input.screen === 'play' ? 'menu-dropdown' : 'main-menu';
};
