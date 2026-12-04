import { describe, expect, test, vi } from 'vitest';
import {
  UPDATE_READY_LAB_STALE_STORAGE_KEY,
  bindMazerUpdateReadyReload,
  createUpdateReadyState,
  mazerUpdateReady,
  resolveMenuUpdateReadyShown,
  resolveUpdateReadyLabEnabled,
  shouldUpdateReadyRebuildMenu,
  type UpdateReadyLabStorage
} from '../../src/legacy-runtime/legacyUpdateReady';
import type { LegacyOverlayKind, LegacyRuntimeMode } from '../../src/legacy-runtime/legacyOverlayRouting';
import {
  LEGACY_MENU_ROW_LABELS,
  LEGACY_MENU_ROW_SEMANTIC_ACTIONS,
  buildLegacyMenuRows,
  resolveLegacyMenuRowIds,
  type LegacyMenuRowsState
} from '../../src/legacy-runtime/legacyMenuRows';
import { LEGACY_MENU_DROPDOWN_ITEMS, resolveLegacyMenuDropdownRowAlpha } from '../../src/legacy-runtime/legacyMenuDropdown';

// MAZER-PWA-009: the "Update ready" state, its lab switch, and the main-menu row it adds.

const memoryStorage = () => {
  const map = new Map<string, string>();
  return {
    getItem: vi.fn((key: string) => map.get(key) ?? null),
    map,
    removeItem: vi.fn((key: string) => { map.delete(key); }),
    setItem: vi.fn((key: string, value: string) => { map.set(key, value); })
  };
};

describe('update-ready state (MAZER-PWA-009)', () => {
  test('starts not ready; markReady flips it once and notifies every listener once', () => {
    const state = createUpdateReadyState({ reload: vi.fn() });
    const first = vi.fn();
    const second = vi.fn();
    state.subscribe(first);
    state.subscribe(second);
    expect(state.isReady()).toBe(false);
    expect(state.source()).toBeNull();
    state.markReady('service-worker');
    state.markReady('service-worker');
    state.markReady('lab');
    expect(state.isReady()).toBe(true);
    expect(state.source()).toBe('service-worker');
    expect(first).toHaveBeenCalledOnce();
    expect(first).toHaveBeenCalledWith(true);
    expect(second).toHaveBeenCalledOnce();
  });

  test('unsubscribe stops notifications, and a throwing listener does not block the others', () => {
    const state = createUpdateReadyState({ reload: vi.fn() });
    const gone = vi.fn();
    const after = vi.fn();
    const unsubscribe = state.subscribe(gone);
    state.subscribe(() => { throw new Error('broken listener'); });
    state.subscribe(after);
    unsubscribe();
    expect(() => state.markReady('lab')).not.toThrow();
    expect(gone).not.toHaveBeenCalled();
    expect(after).toHaveBeenCalledOnce();
  });

  test('applyUpdate reloads through the injected runtime only', () => {
    const reload = vi.fn();
    const state = createUpdateReadyState({ reload });
    state.applyUpdate();
    expect(reload).toHaveBeenCalledOnce();
  });

  test('the app instance reloads through the late-bound reload (a no-op until main.ts binds it)', () => {
    expect(() => mazerUpdateReady.applyUpdate()).not.toThrow();
    const reload = vi.fn();
    bindMazerUpdateReadyReload(reload);
    mazerUpdateReady.applyUpdate();
    expect(reload).toHaveBeenCalledOnce();
    bindMazerUpdateReadyReload(() => undefined);
  });

  test('the shown latch follows ready only while the panel is closed (no row shifts under a finger)', () => {
    expect(resolveMenuUpdateReadyShown({ panelShown: false, previous: false, ready: true })).toBe(true);
    expect(resolveMenuUpdateReadyShown({ panelShown: true, previous: false, ready: true })).toBe(false);
    expect(resolveMenuUpdateReadyShown({ panelShown: true, previous: true, ready: true })).toBe(true);
    expect(resolveMenuUpdateReadyShown({ panelShown: false, previous: true, ready: false })).toBe(false);
  });

  test('the signal rebuilds the UI only on the bare main menu: never mid-run, in the pause, or under an overlay', () => {
    const overlays: LegacyOverlayKind[] = ['none', 'options', 'pause', 'auth', 'confirm-progression-reset', 'leaderboard', 'mode-select'];
    for (const overlay of overlays) {
      expect(shouldUpdateReadyRebuildMenu({ mode: 'menu', overlay })).toBe(overlay === 'none');
      expect(shouldUpdateReadyRebuildMenu({ mode: 'play', overlay })).toBe(false);
    }
  });

  test('a signal that lands while the UI must not rebuild still shows the row and badge at the next rebuild', () => {
    // The scene's subscription, modelled: dirty only when the guard allows; closeOverlay()/enterMenuMode() always dirty.
    const scene: { mode: LegacyRuntimeMode; overlay: LegacyOverlayKind; uiDirty: boolean } = { mode: 'play', overlay: 'none', uiDirty: false };
    const state = createUpdateReadyState({ reload: vi.fn() });
    state.subscribe(() => {
      if (shouldUpdateReadyRebuildMenu(scene)) scene.uiDirty = true;
    });
    const rebuildMainMenu = (previous: boolean) => {
      const shown = resolveMenuUpdateReadyShown({ panelShown: false, previous, ready: state.isReady() });
      return { badge: shown, ids: resolveLegacyMenuRowIds('main', { updateReady: shown }) };
    };
    // Mid-run (and in the pause): no rebuild.
    scene.overlay = 'pause';
    state.markReady('service-worker');
    expect(scene.uiDirty).toBe(false);
    // Back on the menu (enterMenuMode dirties the UI): the row leads and the badge shows.
    scene.mode = 'menu';
    scene.overlay = 'none';
    scene.uiDirty = true;
    expect(rebuildMainMenu(false)).toEqual({ badge: true, ids: expect.arrayContaining(['update']) });
    expect(rebuildMainMenu(false).ids[0]).toBe('update');

    // Same with an overlay open in menu mode, then closed.
    const other = createUpdateReadyState({ reload: vi.fn() });
    const menuScene: { mode: LegacyRuntimeMode; overlay: LegacyOverlayKind; uiDirty: boolean } = { mode: 'menu', overlay: 'options', uiDirty: false };
    other.subscribe(() => {
      if (shouldUpdateReadyRebuildMenu(menuScene)) menuScene.uiDirty = true;
    });
    other.markReady('service-worker');
    expect(menuScene.uiDirty).toBe(false);
    expect(other.isReady()).toBe(true);
  });
});

describe('?lab=update-ready switch (per page load, URL only)', () => {
  test('off by default; on with the query; NEVER stored, so the plain URL afterwards shows nothing', () => {
    const storage = memoryStorage();
    expect(resolveUpdateReadyLabEnabled({ search: '', storage })).toBe(false);
    expect(resolveUpdateReadyLabEnabled({ search: '?lab=update-ready', storage })).toBe(true);
    expect(storage.setItem).not.toHaveBeenCalled();
    expect(storage.getItem).not.toHaveBeenCalled();
    expect(storage.map.size).toBe(0);
    expect(resolveUpdateReadyLabEnabled({ search: '', storage })).toBe(false);
  });

  test("the row's reload keeps the query, so the row comes back while the URL still asks for it", () => {
    const storage = memoryStorage();
    expect(resolveUpdateReadyLabEnabled({ search: '?lab=update-ready', storage })).toBe(true);
    expect(resolveUpdateReadyLabEnabled({ search: '?lab=update-ready', storage })).toBe(true);
    expect(resolveUpdateReadyLabEnabled({ search: new URLSearchParams('lab=update-ready'), storage })).toBe(true);
  });

  test('a value an earlier build stored is ignored and removed on the next load', () => {
    const storage = memoryStorage();
    storage.map.set(UPDATE_READY_LAB_STALE_STORAGE_KEY, '1');
    storage.map.set('mazer.lab.help.v1', '1');
    expect(resolveUpdateReadyLabEnabled({ search: '', storage })).toBe(false);
    expect(storage.map.has(UPDATE_READY_LAB_STALE_STORAGE_KEY)).toBe(false);
    expect(storage.removeItem).toHaveBeenCalledWith(UPDATE_READY_LAB_STALE_STORAGE_KEY);
    // Only its own key: other lab switches keep their stored values.
    expect(storage.map.get('mazer.lab.help.v1')).toBe('1');
    expect(resolveUpdateReadyLabEnabled({ search: '', storage })).toBe(false);
  });

  test('?lab=off wins over a second lab value (and also clears the stale value)', () => {
    const storage = memoryStorage();
    storage.map.set(UPDATE_READY_LAB_STALE_STORAGE_KEY, '1');
    expect(resolveUpdateReadyLabEnabled({ search: '?lab=update-ready&lab=off', storage })).toBe(false);
    expect(resolveUpdateReadyLabEnabled({ search: 'lab=off&lab=update-ready', storage })).toBe(false);
    expect(resolveUpdateReadyLabEnabled({ search: '?lab=off', storage })).toBe(false);
    expect(storage.map.size).toBe(0);
  });

  test('another lab value (help) does not turn it on', () => {
    const storage = memoryStorage();
    storage.map.set(UPDATE_READY_LAB_STALE_STORAGE_KEY, '1');
    expect(resolveUpdateReadyLabEnabled({ search: '?lab=help', storage })).toBe(false);
  });

  test('a Level Preview route honours the query but never touches storage', () => {
    const storage = memoryStorage();
    storage.map.set(UPDATE_READY_LAB_STALE_STORAGE_KEY, '1');
    expect(resolveUpdateReadyLabEnabled({ search: '?previewLevel=3&lab=update-ready', storage })).toBe(true);
    expect(resolveUpdateReadyLabEnabled({ search: '?previewLevel=3', storage })).toBe(false);
    expect(storage.removeItem).not.toHaveBeenCalled();
    expect(storage.setItem).not.toHaveBeenCalled();
  });

  test('blocked or missing storage is harmless', () => {
    const throwing: UpdateReadyLabStorage = {
      removeItem: () => { throw new Error('blocked'); }
    };
    expect(resolveUpdateReadyLabEnabled({ search: '?lab=update-ready', storage: throwing })).toBe(true);
    expect(resolveUpdateReadyLabEnabled({ search: '', storage: throwing })).toBe(false);
    expect(resolveUpdateReadyLabEnabled({ search: '?lab=update-ready', storage: null })).toBe(true);
    expect(resolveUpdateReadyLabEnabled()).toBe(false);
  });

  test('the lab switch does not change the real-signal state: a service-worker ready stays ready with no lab query', () => {
    const state = createUpdateReadyState({ reload: vi.fn() });
    expect(resolveUpdateReadyLabEnabled({ search: '' })).toBe(false);
    state.markReady('service-worker');
    expect(state.isReady()).toBe(true);
    expect(state.source()).toBe('service-worker');
    expect(resolveMenuUpdateReadyShown({ panelShown: false, previous: false, ready: state.isReady() })).toBe(true);
  });
});

describe('"Update ready" menu row (A1)', () => {
  const full: LegacyMenuRowsState = { helpAvailable: true, onlineText: '3 online', profileAvailable: true, soundEnabled: true };

  test('leads the MAIN dropdown only while ready, above Sound, with its own label and QA action', () => {
    const ids = resolveLegacyMenuRowIds('main', { ...full, updateReady: true });
    expect(ids[0]).toBe('update');
    expect(ids[1]).toBe('sound');
    expect(ids.slice(1)).toEqual(resolveLegacyMenuRowIds('main', full));
    const row = buildLegacyMenuRows('main', { ...full, updateReady: true })[0]!;
    expect(row).toMatchObject({ id: 'update', label: 'Update ready', notice: true, semanticAction: 'Update ready' });
    expect(row.disabled).toBe(false);
    expect(row.info).toBeUndefined();
    expect(Object.isFrozen(row)).toBe(true);
    expect(LEGACY_MENU_ROW_LABELS.update).toBe('Update ready');
    expect(LEGACY_MENU_ROW_SEMANTIC_ACTIONS.update).toBe('Update ready');
  });

  test('never in the in-game dropdown (C-B: nothing during a run)', () => {
    expect(buildLegacyMenuRows('play', { ...full, updateReady: true })).toEqual(buildLegacyMenuRows('play', full));
    expect(resolveLegacyMenuRowIds('play', { ...full, updateReady: true })).not.toContain('update');
  });

  test('not ready: every list, label and order is identical to before (no notice flag anywhere)', () => {
    for (const state of [full, { soundEnabled: false }, { helpAvailable: true, soundEnabled: true }]) {
      expect(buildLegacyMenuRows('main', { ...state, updateReady: false })).toEqual(buildLegacyMenuRows('main', state));
    }
    const rows = buildLegacyMenuRows('main', { ...full, updateReady: true });
    for (const other of rows.slice(1)) {
      expect('notice' in other).toBe(false);
    }
    expect(LEGACY_MENU_DROPDOWN_ITEMS.map((item) => item.id)).not.toContain('update');
  });

  test('7 and 8 rows (update + base) still fade to full brightness, the last row included', () => {
    const seven = buildLegacyMenuRows('main', { helpAvailable: true, profileAvailable: true, soundEnabled: true, updateReady: true });
    const eight = buildLegacyMenuRows('main', { ...full, updateReady: true });
    expect(seven).toHaveLength(7);
    expect(eight).toHaveLength(8);
    for (const rows of [seven, eight]) {
      rows.forEach((_row, index) => {
        expect(resolveLegacyMenuDropdownRowAlpha(1, index, rows.length)).toBe(1);
      });
      // Staggered on the way in: the update row leads, the last row trails but is not stuck dim.
      expect(resolveLegacyMenuDropdownRowAlpha(0.3, 0, rows.length)).toBeGreaterThan(resolveLegacyMenuDropdownRowAlpha(0.3, rows.length - 1, rows.length));
    }
  });
});
