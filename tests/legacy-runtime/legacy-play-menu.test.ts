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
  LEGACY_MENU_DIVIDER_BEFORE_ROW_ID,
  LEGACY_MENU_QUICK_IDS,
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
  test('both screens share the Guide and Sound header chips and the Settings row; the main menu adds Profile, Leaderboard; a game adds Reset level, Main menu (no Feedback row, Zac 2026-11-25)', () => {
    expect([...LEGACY_SHARED_MENU_ROW_IDS].sort()).toEqual(['guide', 'settings', 'sound']);
    expect([...LEGACY_MENU_QUICK_IDS]).toEqual(['guide', 'sound']);
    // Sound and Guide are chips, never rows (Zac 2026-12-09); Settings is on both lists.
    for (const id of LEGACY_MENU_QUICK_IDS) {
      expect(LEGACY_MAIN_MENU_ROW_IDS).not.toContain(id);
      expect(LEGACY_PLAY_MENU_ROW_IDS).not.toContain(id);
    }
    expect(LEGACY_MAIN_MENU_ROW_IDS).toContain('settings');
    expect(LEGACY_PLAY_MENU_ROW_IDS).toContain('settings');
    const main = buildLegacyMenuRows('main', { soundEnabled: true });
    expect(main.some((row) => row.id === ('reset-level' as string) || row.id === ('main-menu' as string))).toBe(false);
    const play = buildLegacyMenuRows('play', { soundEnabled: true });
    expect(play.some((row) => row.id === ('profile' as string) || row.id === ('leaderboard' as string))).toBe(false);
    // Settings is the identical row on both screens.
    expect(main.find((row) => row.id === 'settings')).toEqual(play.find((row) => row.id === 'settings'));
    // Neither screen lists Sound or Guide as a row any more.
    for (const rowsOfScreen of [main, play]) {
      expect(rowsOfScreen.some((row) => row.id === 'sound' || row.id === 'guide')).toBe(false);
    }
  });

  test('Zac 2026-12-09 main-menu rows: Profile, Leaderboard, then Settings (below the hairline) last; Sound and Guide are header chips', () => {
    expect(LEGACY_MAIN_MENU_ROW_IDS).toEqual(['profile', 'leaderboard', 'settings']);
    const main = buildLegacyMenuRows('main', { soundEnabled: true });
    expect(main.map((row) => row.label)).toEqual(['Profile', 'Leaderboard', 'Settings']);
    // Profile keeps the retired corner button's published name so QA harnesses keep finding it.
    expect(main.map((row) => row.semanticAction)).toEqual(['Account', 'Leaderboard', 'Settings']);
    // The hairline sits directly above Settings.
    expect(LEGACY_MENU_DIVIDER_BEFORE_ROW_ID).toBe('settings');
  });

  test('Zac 2026-12-08 (picks 1B + 2B): no "<n> online" row in either dropdown; the count lives on the Leaderboard sheet header', () => {
    for (const state of [{ soundEnabled: true }, { helpAvailable: true, soundEnabled: true }, { soundEnabled: true, updateReady: true }]) {
      for (const screen of ['main', 'play'] as const) {
        expect(resolveLegacyMenuRowIds(screen, state)).not.toContain('online');
        expect(buildLegacyMenuRows(screen, state).some((row) => /online/i.test(row.label))).toBe(false);
      }
      // Settings ends the list, or Help directly below it when Help is on (Zac 2026-12-09).
      expect(resolveLegacyMenuRowIds('main', state).at(-1)).toBe(state.helpAvailable === true ? 'help' : 'settings');
    }
    expect(LEGACY_PLAY_MENU_ROW_IDS).not.toContain('online');
    expect(LEGACY_MAIN_MENU_ROW_IDS).not.toContain('online');
    // No row carries the info flag any more (it only existed on the online row).
    expect(buildLegacyMenuRows('main', { helpAvailable: true, soundEnabled: true }).some((row) => 'info' in row)).toBe(false);
    // The row model no longer exports the online id or takes a count.
    expect(read('src/legacy-runtime/legacyMenuRows.ts')).not.toContain('LEGACY_ONLINE_MENU_ROW_ID');
    expect(read('src/legacy-runtime/legacyMenuRows.ts')).not.toContain('onlineText');
  });

  test('an info row (generic capability, unused since 2026-12-08) stays inert: a tap on it is a tap on the panel', () => {
    const items = buildLegacyMenuRows('main', { soundEnabled: true }).map((row) => (row.id === 'settings' ? { ...row, info: true } : row));
    const layout = resolveLegacyMenuDropdownLayout({
      items,
      toggleFrame: { height: 36, left: 336, top: 70, width: 36 },
      toggleHit: { height: 56, left: 326, top: 60, width: 56 },
      viewport: { height: 844, width: 390 }
    });
    const infoRow = layout.rows.find((row) => row.item.id === 'settings')!;
    expect(resolveLegacyMenuDropdownTap(layout, { x: infoRow.rect.left + (infoRow.rect.width / 2), y: infoRow.centerY })).toEqual({ kind: 'panel' });
    // A normal row beside it still reports its id.
    const leaderboard = layout.rows.find((row) => row.item.id === 'leaderboard')!;
    expect(resolveLegacyMenuDropdownTap(layout, { x: leaderboard.rect.left + (leaderboard.rect.width / 2), y: leaderboard.centerY })).toEqual({ id: 'leaderboard', kind: 'row' });
  });

  test('main menu: Profile drops out while the account service is unavailable; no row carries a state word', () => {
    expect(resolveLegacyMenuRowIds('main', { profileAvailable: false })).toEqual(['leaderboard', 'settings']);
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

  test('Sound is the only toggle (its chip flips in place and the panel stays open); no row is a toggle', () => {
    expect([...LEGACY_MENU_QUICK_IDS].filter(isLegacyMenuRowToggle)).toEqual(['sound']);
    expect([...LEGACY_MAIN_MENU_ROW_IDS, ...LEGACY_PLAY_MENU_ROW_IDS].filter(isLegacyMenuRowToggle)).toEqual([]);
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
  test('Zac 2026-12-09 pause rows: Reset level, Main menu, Settings last (below the hairline), with those words (no Feedback); Sound and Guide are header chips', () => {
    expect(LEGACY_PLAY_MENU_ROW_IDS).toEqual(['reset-level', 'main-menu', 'settings']);
    expect(rows().map((row) => row.id)).toEqual(PLAY_ROWS_SIGNED_OUT);
    expect(rows().map((row) => row.label)).toEqual(['Reset level', 'Main menu', 'Settings']);
    expect(rows().map((row) => row.semanticAction)).toEqual(['Reset level', 'Main menu', 'Settings']);
    expect(Object.isFrozen(rows()[0])).toBe(true);
  });

  test('the closed button is Menu (same word as the main menu toggle); the open X is Resume to QA, with no visible word beside it', () => {
    expect(LEGACY_PLAY_MENU_TOGGLE_ACTION).toBe('Menu');
    expect(LEGACY_PLAY_MENU_RESUME_ACTION).toBe('Resume');
    const toggle = sceneMethod('private buildLegacyPlayMenuOverlay(').match(/toggle: \{[\s\S]*?\n      \},/)?.[0] ?? '';
    expect(toggle).toContain('openAction: LEGACY_PLAY_MENU_RESUME_ACTION');
    expect(toggle).not.toContain('openLabel');
  });

  test('no row carries a state word (Sound is a chip: its On / Off lives in the chip name and tint)', () => {
    for (const soundEnabled of [true, false]) {
      for (const row of rows({ soundEnabled })) {
        expect(row.stateText, row.id).toBeNull();
      }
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
      reset: 'Reset level', main: 'Main menu', settings: 'Settings'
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
    const mainMenu = layout.rows.find((row) => row.item.id === 'main-menu')!;
    expect(resolveLegacyMenuDropdownTap(layout, { x: mainMenu.rect.left + 20, y: mainMenu.rect.top + 20 })).toEqual({ id: 'main-menu', kind: 'row' });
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

  test('Zac 2026-12-08 online count: no dropdown feed; the presence tick repaints the Leaderboard header counter in place', () => {
    // Neither dropdown build passes a count any more.
    const build = sceneMethod('private buildLegacyMenuDropdownButtons(');
    expect(build).not.toContain('onlineText');
    expect(build).not.toContain('order:');
    expect(SCENE).not.toContain('onlineRowText');
    expect(SCENE).not.toContain('resolveOnlineRowText');
    // The tick keeps presence running whatever is open (so the count is known when the sheet opens) and repaints the
    // one counter in place: never a UI rebuild for a count step (it would tear down the list's scroll gesture).
    const tick = sceneMethod('private tickLegacyPresence(');
    expect(tick).toContain("this.presence.setSignedIn(this.authSnapshot.status === 'authenticated');");
    expect(tick).toContain('this.refreshLegacyLeaderboardOnlineCounter(time);');
    expect(tick).not.toContain('uiDirty');
    const refresh = sceneMethod('private refreshLegacyLeaderboardOnlineCounter(');
    expect(refresh).not.toContain('uiDirty');
    expect(refresh).toContain("if (this.overlay !== 'leaderboard' || !counter.refresh(this.presence.frame(time, reducedMotion), time, reducedMotion)) {");
    // Built with the sheet and painted at once, so a known count shows on the first frame.
    const sheet = sceneMethod('private buildLeaderboardOverlay(');
    expect(sheet).toContain('this.leaderboardOnlineCounter = LeaderboardOnlineCounterView.create(host, plan.online, colors);');
    expect(sheet).toContain('this.refreshLegacyLeaderboardOnlineCounter(this.time.now);');
    const close = sceneMethod('private closeOverlay(');
    expect(close).toContain("this.overlay = 'none';");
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
    // The header counter (view, placement, per-frame draw) is gone for good; no lab flags came with it.
    expect(SCENE).not.toContain('drawLegacyMenuPresenceCounter');
    expect(SCENE).not.toContain('PresenceCounterView');
    expect(SCENE).not.toContain('presenceView');
    expect(SCENE).not.toContain('resolveLegacyPresenceCounterPlacement');
    expect(SCENE).not.toContain('LEGACY_MENU_LAB');
    // The generic info row capability stays inert (no row uses it today).
    const dropdown = read('src/render/menuDropdownButtons.ts');
    expect(dropdown).toContain('const inert = disabled || info;');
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
    for (const id of [...LEGACY_MAIN_MENU_ROW_IDS, ...LEGACY_PLAY_MENU_ROW_IDS, ...LEGACY_MENU_QUICK_IDS]) {
      expect(icons).toMatch(new RegExp(`'?${id}'?: \\{`));
    }
  });
});
