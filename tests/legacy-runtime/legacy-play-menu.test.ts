import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, test } from 'vitest';
import { LEGACY_DEFAULTS, copyLegacySettings } from '../../src/legacy-runtime/legacyDefaults';
import {
  LEGACY_GAME_TOGGLE_STORAGE_KEY,
  readLegacyGameToggleSettings,
  writeLegacyGameToggleSettings
} from '../../src/legacy-runtime/legacyGameTogglePreferences';
import {
  INITIAL_LEGACY_PAGE_VISIBILITY_STATE,
  resolveLegacyLifecycleHoldMs,
  shiftLegacyLifecycleAnchor
} from '../../src/legacy-runtime/legacyLifecycleHold';
import {
  CLOSED_LEGACY_MENU_DROPDOWN_STATE,
  LEGACY_MENU_DROPDOWN_ITEMS,
  LEGACY_MENU_DROPDOWN_PANEL_WIDTH_PX,
  LEGACY_MENU_DROPDOWN_ROW_HEIGHT_PX,
  LEGACY_MENU_DROPDOWN_STATE_RIGHT_INSET_PX,
  resolveLegacyMenuDropdownLayout,
  resolveLegacyMenuDropdownLinearProgress,
  resolveLegacyMenuDropdownTap,
  setLegacyMenuDropdownOpen
} from '../../src/legacy-runtime/legacyMenuDropdown';
import {
  LEGACY_MAIN_MENU_ROW_IDS,
  LEGACY_MENU_ROW_PANEL_WIDTH_PX,
  LEGACY_SHARED_MENU_ROW_IDS,
  buildLegacyMenuRows,
  isLegacyMenuRowToggle,
  resolveLegacyGuideCloseTarget,
  resolveLegacyMenuRowIds
} from '../../src/legacy-runtime/legacyMenuRows';
import { applyLegacyOverlayToggleField } from '../../src/legacy-runtime/legacyOverlayToggleFields';
import { resolveLegacyPauseCommand } from '../../src/legacy-runtime/legacyPauseLifecycle';
import {
  IDLE_LEGACY_PLAY_RESET_CONFIRM_STATE,
  LEGACY_PLAY_MENU_LABELS,
  LEGACY_PLAY_MENU_PANEL_WIDTH_PX,
  LEGACY_PLAY_MENU_RESET_ARMED_LABEL,
  LEGACY_PLAY_MENU_RESUME_ACTION,
  LEGACY_PLAY_MENU_RESUME_LABEL,
  LEGACY_PLAY_MENU_ROW_IDS,
  LEGACY_PLAY_MENU_TOGGLE_ACTION,
  buildLegacyPlayMenuRows,
  resolveLegacyPlayMenuBack,
  resolveLegacyPlayMenuOpenView,
  resolveLegacyPlayResetAvailability,
  shouldLegacyPlayMenuStayOpen,
  wouldLegacyPlayMenuPressArm
} from '../../src/legacy-runtime/legacyPlayMenu';
import {
  LEGACY_QUIT_CONFIRM_ARMED_LABEL,
  LEGACY_QUIT_CONFIRM_TIMEOUT_MS,
  pressLegacyQuitConfirm
} from '../../src/legacy-runtime/legacyQuitConfirm';
import { LEGACY_SETTINGS_MOVED_TO_MENU_ROW_IDS, buildLegacySettingsSheetModel } from '../../src/legacy-runtime/legacySettingsSheetPlan';

const read = (path: string): string => readFileSync(resolve(process.cwd(), path), 'utf8').replace(/\r\n?/g, '\n');
const SCENE = read('src/scenes/MenuScene.ts');
const sceneMethod = (signature: string): string => {
  const start = SCENE.indexOf(signature);
  expect(start, signature).toBeGreaterThanOrEqual(0);
  return SCENE.slice(start, SCENE.indexOf('\n  }\n', start));
};

const rows = (overrides: Partial<Parameters<typeof buildLegacyPlayMenuRows>[0]> = {}) => buildLegacyPlayMenuRows({
  quitArmed: false,
  resetArmed: false,
  resetAvailable: true,
  soundEnabled: true,
  ...overrides
});

const memoryStorage = () => {
  const map = new Map<string, string>();
  return {
    getItem: (key: string) => map.get(key) ?? null,
    setItem: (key: string, value: string) => { map.set(key, value); }
  };
};

const MAIN_ROWS_SIGNED_OUT = [...LEGACY_MAIN_MENU_ROW_IDS];
const PLAY_ROWS_SIGNED_OUT = [...LEGACY_PLAY_MENU_ROW_IDS];

describe('MAZER-UI-095 / MAZER-UI-096 one row model for both Menu dropdowns (legacyMenuRows.ts)', () => {
  test('both screens share Sound, Guide, Settings; the main menu adds Profile, Leaderboard; a game adds Reset level, Main menu (no Feedback row, Zac 2026-11-25)', () => {
    expect([...LEGACY_SHARED_MENU_ROW_IDS].sort()).toEqual(['guide', 'settings', 'sound']);
    for (const id of LEGACY_SHARED_MENU_ROW_IDS) {
      expect(LEGACY_MAIN_MENU_ROW_IDS).toContain(id);
      expect(LEGACY_PLAY_MENU_ROW_IDS).toContain(id);
    }
    const main = buildLegacyMenuRows('main', { soundEnabled: true });
    expect(main.some((row) => row.id === ('reset-level' as string) || row.id === ('main-menu' as string))).toBe(false);
    const play = buildLegacyMenuRows('play', { soundEnabled: true });
    expect(play.some((row) => row.id === ('profile' as string) || row.id === ('leaderboard' as string))).toBe(false);
    // The shared rows are identical objects-by-value on both screens.
    for (const id of LEGACY_SHARED_MENU_ROW_IDS) {
      expect(main.find((row) => row.id === id), id).toEqual(play.find((row) => row.id === id));
    }
  });

  test('Zac 2026-12-03 main-menu order (pick D): Sound, Profile, Leaderboard, Guide, Settings last; Profile on top half, Settings at the bottom', () => {
    expect(LEGACY_MAIN_MENU_ROW_IDS).toEqual(['sound', 'profile', 'leaderboard', 'guide', 'settings']);
    const main = buildLegacyMenuRows('main', { soundEnabled: true });
    expect(main.map((row) => row.label)).toEqual(['Sound', 'Profile', 'Leaderboard', 'Guide', 'Settings']);
    // Profile keeps the retired corner button's published name so QA harnesses keep finding it.
    expect(main.map((row) => row.semanticAction)).toEqual(['Sound', 'Account', 'Leaderboard', 'Guide', 'Settings']);
  });

  test('Zac 2026-12-03 online count (pick C): the main menu\'s LAST row, after Settings, only while a count is known (>= 1)', () => {
    const withHelp = { helpAvailable: true, soundEnabled: true } as const;
    for (const state of [{ soundEnabled: true }, withHelp]) {
      const known = resolveLegacyMenuRowIds('main', { ...state, onlineText: '7' });
      expect(known.at(-1)).toBe('online');
      expect(known.at(-2)).toBe('settings');
      // No row and no gap while the count is unknown (signed out, idle, below 1): the list is exactly the plain one.
      for (const unknown of [undefined, null, '']) {
        expect(resolveLegacyMenuRowIds('main', { ...state, onlineText: unknown })).toEqual(resolveLegacyMenuRowIds('main', state));
        expect(resolveLegacyMenuRowIds('main', { ...state, onlineText: unknown })).not.toContain('online');
      }
    }
    const rowsWithCount = buildLegacyMenuRows('main', { onlineText: '7', soundEnabled: true });
    const online = rowsWithCount.at(-1)!;
    expect(online.label).toBe('7 online');
    expect(online.info).toBe(true);
    expect(online.disabled).toBe(false);
    expect(online.stateText).toBeNull();
    // Only the status row is flagged; every other row keeps its exact shape.
    expect(rowsWithCount.slice(0, -1).some((row) => 'info' in row)).toBe(false);
    expect(buildLegacyMenuRows('main', { onlineText: '1.2k', soundEnabled: true }).at(-1)!.label).toBe('1.2k online');
  });

  test('the in-game pause dropdown never shows the online row, even if a count is passed', () => {
    for (const screenState of [{ soundEnabled: true }, { helpAvailable: true, soundEnabled: true }]) {
      expect(resolveLegacyMenuRowIds('play', { ...screenState, onlineText: '7' })).not.toContain('online');
      expect(buildLegacyMenuRows('play', { ...screenState, onlineText: '7' }).map((row) => row.id)).not.toContain('online');
    }
    expect(LEGACY_PLAY_MENU_ROW_IDS).not.toContain('online');
    expect(LEGACY_MAIN_MENU_ROW_IDS).not.toContain('online');
  });

  test('the online row is inert: a tap on it is a tap on the panel (nothing happens, the panel stays)', () => {
    const items = buildLegacyMenuRows('main', { onlineText: '7', soundEnabled: true });
    const layout = resolveLegacyMenuDropdownLayout({
      items,
      toggleFrame: { height: 36, left: 336, top: 70, width: 36 },
      toggleHit: { height: 56, left: 326, top: 60, width: 56 },
      viewport: { height: 844, width: 390 }
    });
    const onlineRow = layout.rows.at(-1)!;
    expect(onlineRow.item.id).toBe('online');
    const tap = resolveLegacyMenuDropdownTap(layout, { x: onlineRow.rect.left + (onlineRow.rect.width / 2), y: onlineRow.centerY });
    expect(tap).toEqual({ kind: 'panel' });
    // A normal row beside it still reports its id.
    const settings = layout.rows.find((row) => row.item.id === 'settings')!;
    expect(resolveLegacyMenuDropdownTap(layout, { x: settings.rect.left + (settings.rect.width / 2), y: settings.centerY })).toEqual({ id: 'settings', kind: 'row' });
  });

  test('main menu: Sound shows On / Off the same way; Profile drops out while the account service is unavailable', () => {
    expect(buildLegacyMenuRows('main', { soundEnabled: false }).find((row) => row.id === 'sound')!.stateText).toBe('Off');
    expect(buildLegacyMenuRows('main', { soundEnabled: true }).find((row) => row.id === 'sound')!.stateText).toBe('On');
    expect(resolveLegacyMenuRowIds('main', { profileAvailable: false })).toEqual(['sound', 'leaderboard', 'guide', 'settings']);
    expect(resolveLegacyMenuRowIds('main', { profileAvailable: true })).toEqual(MAIN_ROWS_SIGNED_OUT);
    expect(resolveLegacyMenuRowIds('play', { profileAvailable: false })).toEqual(PLAY_ROWS_SIGNED_OUT);
    expect(buildLegacyMenuRows('main', { soundEnabled: true }).every((row) => row.disabled === false)).toBe(true);
    // The default item list the dropdown geometry falls back to is the main menu's list.
    expect(LEGACY_MENU_DROPDOWN_ITEMS.map((item) => item.id)).toEqual(MAIN_ROWS_SIGNED_OUT);
  });

  test('Zac 2026-11-25: no Feedback row on either dropdown, signed in or not (the rating offers itself on main-menu entry)', () => {
    for (const id of [...LEGACY_MAIN_MENU_ROW_IDS, ...LEGACY_PLAY_MENU_ROW_IDS]) {
      expect(id).not.toBe('feedback');
    }
    const labels = [
      ...buildLegacyMenuRows('main', { soundEnabled: true }),
      ...buildLegacyPlayMenuRows({ quitArmed: false, resetArmed: false, resetAvailable: true, soundEnabled: true })
    ].flatMap((item) => [item.label, item.semanticAction]);
    expect(labels.join(' ')).not.toMatch(/feedback/i);
  });

  test('Sound is the only toggle row on either screen (the panel stays open on it)', () => {
    expect([...LEGACY_MAIN_MENU_ROW_IDS, ...LEGACY_PLAY_MENU_ROW_IDS].filter(isLegacyMenuRowToggle)).toEqual(['sound', 'sound']);
  });

  test('Guide close: back to the Menu it came from (paused dropdown in a game, plain main menu), else back to Settings', () => {
    expect(resolveLegacyGuideCloseTarget({ openedFromMenu: true, screen: 'play' })).toBe('menu-dropdown');
    expect(resolveLegacyGuideCloseTarget({ openedFromMenu: true, screen: 'main' })).toBe('main-menu');
    expect(resolveLegacyGuideCloseTarget({ openedFromMenu: false, screen: 'main' })).toBe('settings-sheet');
  });

  test('both Settings sheets lost Guide and Sound and show the same three settings (main adds its Account section)', () => {
    expect(LEGACY_SETTINGS_MOVED_TO_MENU_ROW_IDS).toEqual(['how-to-play', 'sound']);
    const menu = buildLegacySettingsSheetModel('menu', { signedIn: true });
    const pause = buildLegacySettingsSheetModel('pause');
    const groupIds = (model: typeof menu) => model.sections.find((section) => section.id === 'settings')!.rows.map((row) => row.id);
    expect(groupIds(menu)).toEqual(['reduce-motion', 'haptics', 'floating-anchor', 'dark-mode']);
    expect(groupIds(pause)).toEqual(['reduce-motion', 'haptics', 'floating-anchor', 'dark-mode']);
    const allMenuIds = menu.sections.flatMap((section) => section.rows.map((row) => row.id));
    for (const moved of LEGACY_SETTINGS_MOVED_TO_MENU_ROW_IDS) {
      expect(allMenuIds, moved).not.toContain(moved);
    }
  });
});

describe('MAZER-UI-095 in-game Menu rows (legacyPlayMenu.ts)', () => {
  test('Zac 2026-12-03 pause order (pick D): Sound, Reset level, Main menu, Guide, Settings last, with those words (no Feedback)', () => {
    expect(LEGACY_PLAY_MENU_ROW_IDS).toEqual(['sound', 'reset-level', 'main-menu', 'guide', 'settings']);
    expect(rows().map((row) => row.id)).toEqual(PLAY_ROWS_SIGNED_OUT);
    expect(rows().map((row) => row.label)).toEqual(['Sound', 'Reset level', 'Main menu', 'Guide', 'Settings']);
    expect(rows().map((row) => row.semanticAction)).toEqual(['Sound', 'Reset level', 'Main menu', 'Guide', 'Settings']);
    expect(Object.isFrozen(rows()[0])).toBe(true);
  });

  test('the closed button is Menu (same word as the main menu toggle); the open X is Resume, in words', () => {
    expect(LEGACY_PLAY_MENU_TOGGLE_ACTION).toBe('Menu');
    expect(LEGACY_PLAY_MENU_RESUME_ACTION).toBe('Resume');
    expect(LEGACY_PLAY_MENU_RESUME_LABEL).toBe('Resume');
  });

  test('Sound shows its state as On / Off on the row; the label never changes', () => {
    const on = rows({ soundEnabled: true }).find((row) => row.id === 'sound')!;
    const off = rows({ soundEnabled: false }).find((row) => row.id === 'sound')!;
    expect([on.label, on.stateText]).toEqual(['Sound', 'On']);
    expect([off.label, off.stateText]).toEqual(['Sound', 'Off']);
    for (const row of rows().filter((entry) => entry.id !== 'sound')) {
      expect(row.stateText, row.id).toBeNull();
    }
  });

  test('Reset level is disabled with no live maze to reset; armed rows read "Tap again to ..."', () => {
    expect(resolveLegacyPlayResetAvailability({ levelGenerating: false, resetPending: false, runCompleted: false })).toBe(true);
    expect(resolveLegacyPlayResetAvailability({ levelGenerating: false, resetPending: false, runCompleted: true })).toBe(false);
    expect(resolveLegacyPlayResetAvailability({ levelGenerating: false, resetPending: true, runCompleted: false })).toBe(false);
    expect(resolveLegacyPlayResetAvailability({ levelGenerating: true, resetPending: false, runCompleted: false })).toBe(false);
    expect(rows({ resetAvailable: false }).find((row) => row.id === 'reset-level')!.disabled).toBe(true);
    expect(rows().every((row) => row.disabled === false)).toBe(true);
    expect(rows({ resetArmed: true }).find((row) => row.id === 'reset-level')!.label).toBe(LEGACY_PLAY_MENU_RESET_ARMED_LABEL);
    expect(LEGACY_PLAY_MENU_RESET_ARMED_LABEL).toBe('Tap again to reset');
    // a disabled row never shows an armed label
    expect(rows({ resetArmed: true, resetAvailable: false }).find((row) => row.id === 'reset-level')!.label).toBe('Reset level');
    expect(rows({ quitArmed: true }).find((row) => row.id === 'main-menu')!.label).toBe(LEGACY_QUIT_CONFIRM_ARMED_LABEL);
    // the published name stays the row's own while it is armed
    expect(rows({ quitArmed: true, resetArmed: true }).map((row) => row.semanticAction)).toEqual(Object.values({
      sound: 'Sound', reset: 'Reset level', main: 'Main menu', guide: 'Guide', settings: 'Settings'
    }));
  });

  test('Reset confirmation: no move = one tap; after a move the first tap arms for 3 s and the second resets', () => {
    const fresh = pressLegacyQuitConfirm(IDLE_LEGACY_PLAY_RESET_CONFIRM_STATE, { movesMade: false, nowMs: 1000 });
    expect(fresh.outcome).toBe('quit');
    const first = pressLegacyQuitConfirm(IDLE_LEGACY_PLAY_RESET_CONFIRM_STATE, { movesMade: true, nowMs: 1000 });
    expect(first.outcome).toBe('armed');
    const second = pressLegacyQuitConfirm(first.state, { movesMade: true, nowMs: 1000 + LEGACY_QUIT_CONFIRM_TIMEOUT_MS - 1 });
    expect(second.outcome).toBe('quit');
    const late = pressLegacyQuitConfirm(first.state, { movesMade: true, nowMs: 1000 + LEGACY_QUIT_CONFIRM_TIMEOUT_MS + 1 });
    expect(late.outcome).toBe('armed');
    expect(wouldLegacyPlayMenuPressArm(IDLE_LEGACY_PLAY_RESET_CONFIRM_STATE, { movesMade: true, nowMs: 0 })).toBe(true);
    expect(wouldLegacyPlayMenuPressArm(first.state, { movesMade: true, nowMs: 1000 })).toBe(false);
    expect(wouldLegacyPlayMenuPressArm(IDLE_LEGACY_PLAY_RESET_CONFIRM_STATE, { movesMade: false, nowMs: 0 })).toBe(false);
  });

  test('which picks leave the panel open: Sound always; Reset level / Main menu only on the arming tap', () => {
    const idle = IDLE_LEGACY_PLAY_RESET_CONFIRM_STATE;
    const armed = pressLegacyQuitConfirm(idle, { movesMade: true, nowMs: 50 }).state;
    const at = (input: Partial<Parameters<typeof shouldLegacyPlayMenuStayOpen>[1]>) => ({
      movesMade: true, nowMs: 100, quitState: idle, resetState: idle, ...input
    });
    expect(shouldLegacyPlayMenuStayOpen('sound', at({}))).toBe(true);
    expect(shouldLegacyPlayMenuStayOpen('sound', at({ movesMade: false }))).toBe(true);
    expect(shouldLegacyPlayMenuStayOpen('settings', at({}))).toBe(false);
    expect(shouldLegacyPlayMenuStayOpen('guide', at({}))).toBe(false);
    expect(shouldLegacyPlayMenuStayOpen('reset-level', at({}))).toBe(true);
    expect(shouldLegacyPlayMenuStayOpen('reset-level', at({ resetState: armed }))).toBe(false);
    expect(shouldLegacyPlayMenuStayOpen('reset-level', at({ movesMade: false }))).toBe(false);
    expect(shouldLegacyPlayMenuStayOpen('main-menu', at({}))).toBe(true);
    expect(shouldLegacyPlayMenuStayOpen('main-menu', at({ quitState: armed }))).toBe(false);
  });

  test('back closes the Guide first, then resumes from the dropdown and from the Settings sheet; only a rotate opens straight on the sheet', () => {
    expect(resolveLegacyPlayMenuBack({ guideOpen: true, view: 'menu' })).toBe('close-guide');
    expect(resolveLegacyPlayMenuBack({ guideOpen: true, view: 'settings' })).toBe('close-guide');
    expect(resolveLegacyPlayMenuBack({ guideOpen: false, view: 'settings' })).toBe('resume');
    expect(resolveLegacyPlayMenuBack({ guideOpen: false, view: 'menu' })).toBe('resume');
    expect(resolveLegacyPlayMenuOpenView('menu')).toBe('menu');
    expect(resolveLegacyPlayMenuOpenView('page-leave')).toBe('menu');
    expect(resolveLegacyPlayMenuOpenView('rotate')).toBe('settings');
  });

  test('Esc / scrim / browser back in a paused run closes the pause overlay, which also disarms Reset level and Main menu', () => {
    const scene = read('src/scenes/MenuScene.ts');
    const back = scene.slice(scene.indexOf('  private handleBackAction(): void {'));
    const resume = back.indexOf("resolveLegacyPlayMenuBack({ guideOpen: false, view: this.playMenuView }) === 'resume'");
    expect(resume).toBeGreaterThan(0);
    // The Guide closes first (an Esc on the Guide never resumes), and no branch steps Settings back to the dropdown.
    expect(back.indexOf('this.closeLegacyGuideSheet();')).toBeLessThan(resume);
    expect(back).not.toContain("this.playMenuView = 'menu'");
    expect(back.slice(resume, resume + 220)).toContain('this.closeOverlay();');
    // closeOverlay drops both armed two-tap states, so one Esc on an armed dropdown resumes cleanly (never a stuck "Tap again").
    const close = scene.slice(scene.indexOf('  private closeOverlay(): void {'));
    expect(close.slice(0, 200)).toContain('this.quitConfirmState = IDLE_LEGACY_QUIT_CONFIRM_STATE;');
    expect(close.slice(0, 260)).toContain('this.playResetConfirmState = IDLE_LEGACY_PLAY_RESET_CONFIRM_STATE;');
  });

  test('the Settings sheet the Settings row opens no longer has Guide, Sound or Main menu', () => {
    const ids = buildLegacySettingsSheetModel('pause').sections.flatMap((section) => section.rows.map((row) => row.id));
    expect(ids).toEqual(['resume', 'reduce-motion', 'haptics', 'floating-anchor', 'dark-mode']);
    expect(LEGACY_PLAY_MENU_LABELS.guide).toBe('Guide');
  });
});

describe('MAZER-UI-095 pause, reset and sound semantics', () => {
  test('pause is exact: while the dropdown (overlay "pause") is up the run clock anchor moves by exactly the paused time', () => {
    let nowMs = 10_000;
    let playStartedAtMs: number | null = 4_000;
    const elapsed = () => nowMs - playStartedAtMs!;
    const frame = (deltaMs: number, overlay: string) => {
      nowMs += deltaMs;
      const holdMs = resolveLegacyLifecycleHoldMs({
        frameDeltaMs: deltaMs,
        mode: 'play',
        overlay,
        pageVisibility: INITIAL_LEGACY_PAGE_VISIBILITY_STATE
      });
      playStartedAtMs = shiftLegacyLifecycleAnchor(playStartedAtMs, holdMs);
    };
    frame(16, 'none');
    const beforeOpen = elapsed();
    // open the Menu and leave it up for a ragged 7.3 s of frames
    for (const delta of [17, 33, 8, 250, 17, 7000, 16]) {
      frame(delta, 'pause');
      expect(elapsed()).toBe(beforeOpen);
    }
    // Resume: the very next frame advances by just that frame, no jump
    frame(16, 'none');
    expect(elapsed()).toBe(beforeOpen + 16);
    expect(shiftLegacyLifecycleAnchor(null, 500)).toBeNull();
  });

  test('Reset level is the existing reset-player command: back to this maze start, trail is just the start, overlay closes, same level', () => {
    const start = { x: 1, y: 7 };
    const result = resolveLegacyPauseCommand('reset-player', start, [start, { x: 2, y: 7 }, { x: 3, y: 7 }]);
    expect(result).toEqual({ closesOverlay: true, enterMenu: false, nextPlayer: start, nextTrail: [start] });
    expect(result.nextPlayer).not.toBe(start);
    // Resume changes nothing but the overlay.
    expect(resolveLegacyPauseCommand('resume', start)).toEqual({ closesOverlay: true, enterMenu: false, nextPlayer: null, nextTrail: null });
  });

  test('Sound toggles through the same settings field and persists to the same game-toggle storage', () => {
    const storage = memoryStorage();
    const startOn = { ...copyLegacySettings(LEGACY_DEFAULTS), soundEnabled: true };
    const offResult = applyLegacyOverlayToggleField(startOn, 'soundEnabled');
    expect(offResult.settings.soundEnabled).toBe(false);
    expect([offResult.affectsBackdrop, offResult.affectsBoardStatic, offResult.affectsBoardDynamic]).toEqual([false, false, false]);
    writeLegacyGameToggleSettings(storage, offResult.settings);
    expect(storage.getItem(LEGACY_GAME_TOGGLE_STORAGE_KEY)).not.toBeNull();
    expect(readLegacyGameToggleSettings(storage).soundEnabled).toBe(false);
    expect(rows({ soundEnabled: readLegacyGameToggleSettings(storage).soundEnabled }).find((row) => row.id === 'sound')!.stateText).toBe('Off');
    const onResult = applyLegacyOverlayToggleField(offResult.settings, 'soundEnabled');
    writeLegacyGameToggleSettings(storage, onResult.settings);
    expect(readLegacyGameToggleSettings(storage).soundEnabled).toBe(true);
  });
});

describe('MAZER-UI-095 shared dropdown geometry (legacyMenuDropdown.ts generics)', () => {
  const viewport = { height: 844, width: 390 };
  const toggleHit = { height: 56, left: 326, top: 60, width: 56 };
  const toggleFrame = { height: 36, left: 336, top: 70, width: 36 };
  const layout = resolveLegacyMenuDropdownLayout({
    items: rows({ resetAvailable: false }),
    panelWidth: LEGACY_PLAY_MENU_PANEL_WIDTH_PX,
    safeArea: { left: 0, right: 0 },
    toggleFrame,
    toggleHit,
    viewport
  });

  test('the in-game panel has the shared width, inside the viewport, and every row is a 44 px touch target with a right state column', () => {
    expect(layout.panel.width).toBe(LEGACY_PLAY_MENU_PANEL_WIDTH_PX);
    expect(LEGACY_PLAY_MENU_PANEL_WIDTH_PX).toBe(LEGACY_MENU_DROPDOWN_PANEL_WIDTH_PX);
    expect(LEGACY_MENU_DROPDOWN_PANEL_WIDTH_PX).toBe(LEGACY_MENU_ROW_PANEL_WIDTH_PX);
    expect(layout.panel.left).toBeGreaterThanOrEqual(0);
    expect(layout.panel.left + layout.panel.width).toBeLessThanOrEqual(viewport.width);
    expect(layout.panel.top).toBeGreaterThan(toggleFrame.top + toggleFrame.height - 1);
    expect(layout.rows.map((row) => row.item.id)).toEqual(PLAY_ROWS_SIGNED_OUT);
    for (const row of layout.rows) {
      expect(row.rect.height).toBeGreaterThanOrEqual(44);
      expect(row.rect.height).toBe(LEGACY_MENU_DROPDOWN_ROW_HEIGHT_PX);
      expect(row.stateRight).toBe(row.rect.left + row.rect.width - LEGACY_MENU_DROPDOWN_STATE_RIGHT_INSET_PX);
    }
    expect(layout.toggle.width).toBeGreaterThanOrEqual(44);
    expect(layout.toggle.height).toBeGreaterThanOrEqual(44);
  });

  test('taps: the X is the toggle (Resume), a disabled row is swallowed as the panel, outside is outside', () => {
    expect(resolveLegacyMenuDropdownTap(layout, { x: toggleHit.left + 5, y: toggleHit.top + 5 })).toEqual({ kind: 'toggle' });
    const reset = layout.rows.find((row) => row.item.id === 'reset-level')!;
    expect(resolveLegacyMenuDropdownTap(layout, { x: reset.rect.left + 20, y: reset.rect.top + 20 })).toEqual({ kind: 'panel' });
    const sound = layout.rows.find((row) => row.item.id === 'sound')!;
    expect(resolveLegacyMenuDropdownTap(layout, { x: sound.rect.left + 20, y: sound.rect.top + 20 })).toEqual({ id: 'sound', kind: 'row' });
    expect(resolveLegacyMenuDropdownTap(layout, { x: 5, y: viewport.height - 5 })).toEqual({ kind: 'outside' });
  });

  test('the main menu panel has the same width, row height and state column (MAZER-UI-096)', () => {
    const main = resolveLegacyMenuDropdownLayout({ items: buildLegacyMenuRows('main', { soundEnabled: false }), toggleFrame, toggleHit, viewport });
    expect(main.panel.width).toBe(layout.panel.width);
    expect(main.rows.map((row) => row.item.id)).toEqual(MAIN_ROWS_SIGNED_OUT);
    for (const [index, row] of main.rows.entries()) {
      expect(row.rect.height).toBe(LEGACY_MENU_DROPDOWN_ROW_HEIGHT_PX);
      if (index < 3) {
        expect(row.rect).toEqual(layout.rows[index]!.rect);
        expect(row.stateRight).toBe(layout.rows[index]!.stateRight);
      }
    }
    expect(main.toggle).toEqual(layout.toggle);
  });

  test('reduced motion: the panel is fully open (and fully closed) on the same frame, no slide', () => {
    const opened = setLegacyMenuDropdownOpen(CLOSED_LEGACY_MENU_DROPDOWN_STATE, true, 1000, true);
    expect(resolveLegacyMenuDropdownLinearProgress(opened, 1000, true)).toBe(1);
    const closed = setLegacyMenuDropdownOpen(opened, false, 1001, true);
    expect(resolveLegacyMenuDropdownLinearProgress(closed, 1001, true)).toBe(0);
    // with motion it animates
    const animated = setLegacyMenuDropdownOpen(CLOSED_LEGACY_MENU_DROPDOWN_STATE, true, 1000, false);
    expect(resolveLegacyMenuDropdownLinearProgress(animated, 1050, false)).toBeLessThan(1);
  });
});

describe('MAZER-UI-095 MenuScene wiring (source)', () => {
  test('the corner cog is replaced by the Menu button on the same pause touch route (no drag can start from it)', () => {
    expect(SCENE).not.toContain('drawLegacySettingsCogControl');
    expect(SCENE).toContain('this.drawLegacyPlayMenuControl(controls.pause, time);');
    // the touch route that opens it is the existing pause control (src/input-human/touch.ts is untouched)
    expect(SCENE).toContain("if (control === 'pause') {\n      this.openOverlay('pause');");
    expect(sceneMethod('private drawLegacyPlayMenuControl(')).toContain('this.prefersLegacyReducedMotion()');
  });

  test('the dropdown is the pause overlay: X / tap-outside resume through RESUME_RUN, Reset through RESET_RUN', () => {
    const create = sceneMethod('private createLegacyPlayMenu(');
    expect(create).toContain("this.dispatchUiBridgeCommand({ type: 'RESUME_RUN' }, () => this.applyLegacyPauseCommand('resume'));");
    expect(sceneMethod('private resolveLegacyMenuDropdownSharedHost<')).toContain('reducedMotion: () => this.prefersLegacyReducedMotion(),');
    expect(sceneMethod('private isLegacyPlayMenuDropdownView(')).toContain("this.overlay === 'pause'");
    expect(sceneMethod('private pressLegacyPlayResetLevel(')).toContain(
      "this.dispatchUiBridgeCommand({ type: 'RESET_RUN' }, () => this.applyLegacyPauseCommand('reset-player'));"
    );
    expect(sceneMethod('private selectLegacyPlayMenuRow(')).toContain("this.applyOverlayToggleFieldChange('soundEnabled');");
    expect(sceneMethod('private selectLegacyPlayMenuRow(')).toContain('this.pressLegacyQuitToMenu();');
  });

  test('the Resume X sits under the closed Menu button: the press that resumed is swallowed by the play-control handler (no instant reopen)', () => {
    expect(sceneMethod('private createLegacyPlayMenu(')).toContain('this.playMenuDismissedAtMs = this.time.now;');
    expect(sceneMethod('private handleLegacyPlayTouchControl(')).toMatch(
      /this\.time\.now === this\.playMenuDismissedAtMs\) \{\s+return true;\s+\}[\s\S]*?if \(control === 'pause'\)/
    );
  });

  test('MAZER-UI-096 main menu: rows from the shared model; Guide opens on the Settings overlay and returns; Sound flips in place; no pause', () => {
    expect(sceneMethod('private buildLegacyMenuDropdownButtons(')).toContain("buildLegacyMenuRows('main', {");
    const create = sceneMethod('private createLegacyMenuDropdown(');
    expect(create).toContain('keepOpenOnSelect: (id) => isLegacyMenuRowToggle(id),');
    expect(create).not.toContain('dismissed:');
    const select = sceneMethod('private selectLegacyMainMenuRow(');
    expect(select).toMatch(/case 'guide':[\s\S]*?this\.settingsGuideOpen = true;\n\s+this\.guideOpenedFromMenu = true;/);
    expect(select).toContain("this.applyOverlayToggleFieldChange('soundEnabled');");
    expect(select).not.toContain('reset-player');
    expect(select).not.toContain('pressLegacyQuitToMenu');
    const close = sceneMethod('private closeLegacyGuideSheet(');
    expect(close).toContain('resolveLegacyGuideCloseTarget({');
    expect(close).toContain("if (target === 'main-menu' && this.overlay === 'options') {\n      this.handleBackAction();");
  });

  test('Zac 2026-12-03 online count: the scene feeds the dropdown\'s last row, the pause build never does, and the header counter is gone', () => {
    // Main menu: the live text is a scene field the presence tick keeps in step (rebuilds the UI when it changes).
    const build = sceneMethod('private buildLegacyMenuDropdownButtons(');
    expect(build).toContain('onlineText: this.onlineRowText,');
    expect(build).not.toContain('order:');
    // The rebuild is guarded: with an overlay open (options slider drag, leaderboard scroll) a count step must not tear the
    // UI down mid-gesture. The text is stored either way and closeOverlay() rebuilds with the latest value.
    const tick = sceneMethod('private tickLegacyPresence(');
    expect(tick).toContain("this.onlineRowText = text;\n        if (this.overlay === 'none') {\n          this.uiDirty = true;\n        }");
    expect(tick.match(/uiDirty = true/g)).toHaveLength(1);
    expect(tick).toContain("if (this.mode === 'menu') {");
    const close = sceneMethod('private closeOverlay(');
    expect(close).toContain("this.overlay = 'none';");
    expect(close.match(/this\.uiDirty = true;/g)?.length).toBeGreaterThanOrEqual(2);
    expect(sceneMethod('private resolveOnlineRowText(')).toContain('frame.visible && frame.value !== null ? formatOnline(frame.value) : null');
    // MAZER-PWA-009: the update-ready signal follows the same rule (bare main menu only); closeOverlay() above and
    // enterMenuMode() rebuild later, and the main build reads the ready state at that rebuild.
    expect(SCENE).toContain(
      'mazerUpdateReady.subscribe(() => {\n      if (shouldUpdateReadyRebuildMenu({ mode: this.mode, overlay: this.overlay })) {\n        this.uiDirty = true;\n      }\n    })'
    );
    expect(SCENE).not.toContain('mazerUpdateReady.subscribe(() => { this.uiDirty = true; })');
    // Back from a run: enterMenuMode() installs the menu maze through applyGenerationRequest(), which always dirties the UI.
    expect(sceneMethod('private enterMenuMode(')).toContain("reason: 'menu-return',");
    expect(sceneMethod('private applyGenerationRequest(')).toMatch(/this\.uiDirty = true;\n\s+this\.armLegacyMenuStaticDrawStage\(\);/);
    expect(sceneMethod('private buildLegacyMenuDropdownButtons(')).toContain('ready: mazerUpdateReady.isReady()');
    // In-game pause: no online text anywhere in its row build.
    const create = sceneMethod('private createLegacyPlayMenu(');
    expect(create).not.toContain('onlineText');
    expect(create).not.toContain('onlineRowText');
    // The header counter (view, placement, per-frame draw) is gone for good; no lab flags came with it.
    expect(SCENE).not.toContain('drawLegacyMenuPresenceCounter');
    expect(SCENE).not.toContain('PresenceCounterView');
    expect(SCENE).not.toContain('presenceView');
    expect(SCENE).not.toContain('resolveLegacyPresenceCounterPlacement');
    expect(SCENE).not.toContain('LEGACY_MENU_LAB');
    // The dot is the shared presence-dot draw, in the icon slot, never an icon, never interactive.
    const dropdown = read('src/render/menuDropdownButtons.ts');
    expect(dropdown).toContain('const inert = disabled || info;');
    expect(dropdown).toContain('drawPresenceDot(dotGraphics,');
    expect(dropdown).toContain('if (!info) {');
    expect(dropdown).toContain('resolveLegacyMenuDropdownRowAlpha(progress, index, layout.rows.length)');
  });

  test('both dropdowns are built from one shared host; every row icon comes from the one registry (menuRowIcons.ts)', () => {
    const shared = sceneMethod('private resolveLegacyMenuDropdownSharedHost<');
    expect(shared).toContain('drawMenuRowVectorIcon(');
    expect(shared).toContain('this.resolveLegacyMenuRowIconTexture(id)');
    expect(sceneMethod('private resolveLegacyMenuRowIconTexture(')).toContain('MENU_ROW_ICON_SOURCES[id]');
    expect(sceneMethod('private createLegacyPlayMenu(')).toContain('...this.resolveLegacyMenuDropdownSharedHost<LegacyPlayMenuRowId>(),');
    expect(sceneMethod('private createLegacyMenuDropdown(')).toContain('...this.resolveLegacyMenuDropdownSharedHost<LegacyMainMenuRowId>(),');
    expect(SCENE).not.toContain('textures: Record<LegacyMenuDropdownItemId');
    const icons = read('src/render/menuRowIcons.ts');
    for (const id of [...LEGACY_MAIN_MENU_ROW_IDS, ...LEGACY_PLAY_MENU_ROW_IDS]) {
      expect(icons).toMatch(new RegExp(`'?${id}'?: \\{`));
    }
  });
});
