/**
 * MAZER-UI-095 / MAZER-UI-096: the ONE row model for both Menu dropdowns (Zac, 2026-11-19). Pure: no Phaser, no DOM,
 * no storage, no wall clock.
 *
 * The main menu and a played game open the same dropdown (legacyMenuDropdown.ts geometry, menuDropdownButtons.ts
 * wiring) with the same row words, the same order for the rows they share, the same Sound toggle and the same width.
 * Each screen adds its own rows to the shared three. ORDER (Zac 2026-12-03, "by most likely to be tapped ... settings on
 * the bottom and profile on top", picked separately for each screen: main D, in-game pause D):
 *
 *   main menu   Sound, Profile, Leaderboard, Guide, (Help), Settings, (online count)   (no pause: its X just closes)
 *   in a game   Sound, Reset level, Main menu, Guide, (Help), Settings                 (the dropdown IS the pause: its X is Resume)
 *
 * shared rows: Sound (tap toggle, On / Off on the row), Guide (out of Settings), Settings (the trimmed Settings sheet).
 *
 * Help (MAZER-ONB-001 family, Zac's placement pick A, 2026-11-26): while the Help flag is on (legacyHelpFlag.ts,
 * `?lab=help`, build default on in browsers) BOTH screens show a Help row right after Guide. It is kept out of the const lists
 * below on purpose, so with the flag off every list, label set and order is exactly as before.
 *
 * Online count (Zac 2026-12-03, pick C bottom row): the main menu's LAST row is a status line, "<n> online" beside a
 * pulsing dot (the header counter is gone). It is not a button, exists only while a count is known (>= 1), and is never
 * part of the in-game pause dropdown. It is kept out of the const lists, like Help.
 *
 * Update ready (MAZER-PWA-009, Zac's picks 2026-12-03): while a new version is waiting (legacyUpdateReady.ts) the main
 * menu's FIRST row is a gold "Update ready" notice; a tap reloads into the new build. Never in the in-game pause
 * dropdown (nothing shows during a run). Kept out of the const lists, like Help, so with no update waiting every list,
 * label set and order is exactly as before.
 *
 * Play-only rules (reset availability, two-tap arming, back steps) live in legacyPlayMenu.ts.
 */
import type { MailRowLook, MailRowPosition } from '../ui/mail/mailLook';
import type { LegacyMenuDropdownItem } from './legacyMenuDropdown';
import { LEGACY_QUIT_CONFIRM_ARMED_LABEL } from './legacyQuitConfirm';

export type LegacyMenuScreen = 'main' | 'play';

/** Rows both screens show (in the screens' own orders below). */
export const LEGACY_SHARED_MENU_ROW_IDS = ['sound', 'guide', 'settings'] as const;
/**
 * No Feedback row on either screen (Zac, 2026-11-25): Feedback is a rating that offers itself on main-menu entry from
 * level 50 (legacyRatingPrompt.ts), not a menu destination.
 *
 * Orders are literal on purpose (Zac 2026-12-03): most-tapped first, Settings last.
 */
export const LEGACY_MAIN_MENU_ROW_IDS = ['sound', 'profile', 'leaderboard', 'guide', 'settings'] as const;
export const LEGACY_PLAY_MENU_ROW_IDS = ['sound', 'reset-level', 'main-menu', 'guide', 'settings'] as const;

/** The Help row (both screens, right after Guide) while the Help flag is on. */
export const LEGACY_HELP_MENU_ROW_ID = 'help' as const;
export type LegacyHelpMenuRowId = typeof LEGACY_HELP_MENU_ROW_ID;

/** The "online now" status row: main menu only, last, a non-tappable line with the live dot, only while a count is known. */
export const LEGACY_ONLINE_MENU_ROW_ID = 'online' as const;
export type LegacyOnlineMenuRowId = typeof LEGACY_ONLINE_MENU_ROW_ID;

/** The "Update ready" notice row: main menu only, first, only while a new version is waiting. */
export const LEGACY_UPDATE_MENU_ROW_ID = 'update' as const;
export type LegacyUpdateMenuRowId = typeof LEGACY_UPDATE_MENU_ROW_ID;

/** MAZER-MSG-003 (walkthrough, `?lab=mail` only): the Mail row. Main menu only; its place and lit look are the options page's picks. */
export const LEGACY_MAIL_MENU_ROW_ID = 'mail' as const;
export type LegacyMailMenuRowId = typeof LEGACY_MAIL_MENU_ROW_ID;

export type LegacyMainMenuRowId =
  | (typeof LEGACY_MAIN_MENU_ROW_IDS)[number]
  | LegacyHelpMenuRowId
  | LegacyOnlineMenuRowId
  | LegacyUpdateMenuRowId
  | LegacyMailMenuRowId;
export type LegacyPlayMenuRowId = (typeof LEGACY_PLAY_MENU_ROW_IDS)[number] | LegacyHelpMenuRowId;
export type LegacyMenuRowId = LegacyMainMenuRowId | LegacyPlayMenuRowId;

export const LEGACY_MENU_ROW_LABELS: Readonly<Record<LegacyMenuRowId, string>> = Object.freeze({
  guide: 'Guide',
  help: 'Help',
  leaderboard: 'Leaderboard',
  mail: 'Mail',
  'main-menu': 'Main menu',
  online: 'Online',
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
  online: 'Online now',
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
  readonly soundEnabled: boolean;
  /** Main menu: Profile is dropped while the account service is unavailable. Default true. */
  readonly profileAvailable?: boolean;
  /** Both screens: the Help row right after Guide (the Help flag, legacyHelpFlag.ts). Default false. */
  readonly helpAvailable?: boolean;
  /** In a game: Reset level is drawn dim and ignores taps when false. Default true. */
  readonly resetAvailable?: boolean;
  readonly resetArmed?: boolean;
  readonly quitArmed?: boolean;
  /**
   * Main menu only: the live count text (formatOnline: `7`, `1.2k`) for the last "<n> online" status row. Null, empty
   * or absent = count unknown (signed out, idle, below 1): no row and no gap. Ignored on the in-game pause dropdown.
   */
  readonly onlineText?: string | null;
  /** Main menu only: a new version is waiting, so the gold "Update ready" row leads the list. Default false. */
  readonly updateReady?: boolean;
  /** Main menu only (walkthrough lab): shows the Mail row at `position`, lit with `look` while `unread`. Absent = no Mail row. */
  readonly mailRow?: { readonly position: MailRowPosition; readonly look: MailRowLook; readonly unread: boolean } | null;
}

type LegacyRowAvailability = Pick<LegacyMenuRowsState, 'profileAvailable' | 'helpAvailable' | 'onlineText' | 'updateReady' | 'mailRow'>;
export function resolveLegacyMenuRowIds(screen: 'main', state?: LegacyRowAvailability): readonly LegacyMainMenuRowId[];
export function resolveLegacyMenuRowIds(screen: 'play', state?: LegacyRowAvailability): readonly LegacyPlayMenuRowId[];
export function resolveLegacyMenuRowIds(
  screen: LegacyMenuScreen,
  state: LegacyRowAvailability = {}
): readonly LegacyMenuRowId[] {
  const ids: readonly LegacyMenuRowId[] = screen === 'play' ? LEGACY_PLAY_MENU_ROW_IDS : LEGACY_MAIN_MENU_ROW_IDS;
  const shown = ids.filter((id) => id !== 'profile' || screen === 'play' || state.profileAvailable !== false);
  const withHelp = state.helpAvailable !== true
    ? shown
    : shown.flatMap((id): LegacyMenuRowId[] => (id === 'guide' ? [id, LEGACY_HELP_MENU_ROW_ID] : [id]));
  // MAZER-MSG-003 hook (walkthrough): the Mail row at its picked place. top = first of the shared rows, mid = right after
  // Leaderboard, low = right above Settings. Main menu only.
  const mailAt = screen === 'main' ? state.mailRow?.position : undefined;
  const withMail = mailAt === undefined
    ? withHelp
    : mailAt === 'top'
      ? [LEGACY_MAIL_MENU_ROW_ID as LegacyMenuRowId, ...withHelp]
      : withHelp.flatMap((id): LegacyMenuRowId[] => (
        (mailAt === 'mid' && id === 'leaderboard') ? [id, LEGACY_MAIL_MENU_ROW_ID]
          : (mailAt === 'low' && id === 'settings') ? [LEGACY_MAIL_MENU_ROW_ID, id]
            : [id]
      ));
  // The online status row: main menu only, always last, only while a count is known.
  const showOnlineRow = screen === 'main' && typeof state.onlineText === 'string' && state.onlineText.length > 0;
  const withOnline = showOnlineRow ? [...withMail, LEGACY_ONLINE_MENU_ROW_ID] : withMail;
  // The update notice: main menu only, always first, only while a new version is waiting.
  return screen === 'main' && state.updateReady === true ? [LEGACY_UPDATE_MENU_ROW_ID, ...withOnline] : withOnline;
}

const buildRow = <TId extends LegacyMenuRowId>(id: TId, state: LegacyMenuRowsState): LegacyMenuDropdownItem<TId> => {
  let label = LEGACY_MENU_ROW_LABELS[id];
  let stateText: string | null = null;
  let disabled = false;
  let info = false;
  if (id === 'online') {
    label = `${state.onlineText ?? ''} online`;
    info = true;
  } else if (id === 'sound') {
    stateText = state.soundEnabled ? LEGACY_MENU_SOUND_ON_LABEL : LEGACY_MENU_SOUND_OFF_LABEL;
  } else if (id === 'reset-level') {
    const available = state.resetAvailable !== false;
    disabled = !available;
    if (state.resetArmed === true && available) {
      label = LEGACY_MENU_RESET_ARMED_LABEL;
    }
  } else if (id === 'main-menu' && state.quitArmed === true) {
    label = LEGACY_QUIT_CONFIRM_ARMED_LABEL;
  }
  const item: LegacyMenuDropdownItem<TId> = { disabled, id, label, semanticAction: LEGACY_MENU_ROW_SEMANTIC_ACTIONS[id], stateText };
  // The info flag only exists on the online row and the notice flag only on the update row, so every other row is
  // byte-for-byte today's row.
  if (info) {
    return Object.freeze({ ...item, info });
  }
  if (id === LEGACY_MAIL_MENU_ROW_ID && state.mailRow) {
    return Object.freeze({ ...item, mail: { look: state.mailRow.look, unread: state.mailRow.unread } });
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
