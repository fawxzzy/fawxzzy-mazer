import { describe, expect, test, vi } from 'vitest';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import {
  installMazerProductionServiceWorker,
  MAZER_SW_RESUME_UPDATE_MIN_INTERVAL_MS,
  MAZER_SW_VISIBLE_UPDATE_INTERVAL_MS
} from '../../src/boot/serviceWorkerLifecycle';
import {
  installMazerStaleChunkRecovery,
  isMazerStaleChunkFetchError,
  isMazerStaleChunkReloadSafe,
  MAZER_STALE_CHUNK_RELOAD_GUARD_KEY,
  MAZER_STALE_CHUNK_RELOAD_GUARD_MS,
  resolveMazerStaleChunkOutcome,
  type MazerStaleChunkRecoveryOutcome
} from '../../src/boot/staleChunkRecovery';

// MAZER-PWA-010: an installed app gets new builds without a relaunch. Proven end to end on two real builds by
// scripts/analysis/verify-update-path.mjs; these pin the two hardening changes it led to.

const settle = async (): Promise<void> => {
  await Promise.resolve();
  await Promise.resolve();
};

describe('more update-check triggers, one throttle (MAZER-PWA-010)', () => {
  const setupTriggers = async () => {
    const state = { visible: true, online: true, now: 5_000_000 };
    const visibility: Array<() => void> = [];
    const pageShow: Array<() => void> = [];
    const online: Array<() => void> = [];
    const timers: Array<{ listener: () => void; intervalMs: number }> = [];
    const update = vi.fn(async () => undefined);
    const onError = vi.fn();
    installMazerProductionServiceWorker({
      hostname: 'mazer.fawxzzy.com',
      readyState: 'complete',
      addLoadListener: vi.fn(),
      register: vi.fn(async () => ({ update })),
      resumeUpdate: {
        isVisible: () => state.visible,
        addVisibilityListener: (listener) => visibility.push(listener),
        now: () => state.now,
        addPageShowListener: (listener) => pageShow.push(listener),
        addOnlineListener: (listener) => online.push(listener),
        setRepeatingTimer: (listener, intervalMs) => timers.push({ listener, intervalMs }),
        isOnline: () => state.online
      }
    }, onError);
    // The boot check.
    await vi.waitFor(() => expect(update).toHaveBeenCalledOnce());
    const fire = async (listeners: Array<() => void>): Promise<void> => {
      listeners.forEach((listener) => listener());
      await settle();
    };
    return { fire, onError, online, pageShow, state, timers, update, visibility };
  };

  test('pageshow, online and the visible timer each check once the 60 s gap has passed', async () => {
    const { fire, online, pageShow, state, timers, update } = await setupTriggers();
    expect(pageShow).toHaveLength(1);
    expect(online).toHaveLength(1);
    expect(timers).toHaveLength(1);
    expect(timers[0]?.intervalMs).toBe(MAZER_SW_VISIBLE_UPDATE_INTERVAL_MS);

    state.now += MAZER_SW_RESUME_UPDATE_MIN_INTERVAL_MS;
    await fire(pageShow);
    await vi.waitFor(() => expect(update).toHaveBeenCalledTimes(2));

    state.now += MAZER_SW_RESUME_UPDATE_MIN_INTERVAL_MS;
    await fire(online);
    await vi.waitFor(() => expect(update).toHaveBeenCalledTimes(3));

    state.now += MAZER_SW_VISIBLE_UPDATE_INTERVAL_MS;
    await fire(timers.map((timer) => timer.listener));
    await vi.waitFor(() => expect(update).toHaveBeenCalledTimes(4));
  });

  test('all triggers share the one 60 s throttle with the resume check', async () => {
    const { fire, online, pageShow, state, timers, update, visibility } = await setupTriggers();
    state.now += MAZER_SW_RESUME_UPDATE_MIN_INTERVAL_MS;
    await fire(visibility);
    await vi.waitFor(() => expect(update).toHaveBeenCalledTimes(2));
    state.now += MAZER_SW_RESUME_UPDATE_MIN_INTERVAL_MS - 1;
    await fire(pageShow);
    await fire(online);
    await fire(timers.map((timer) => timer.listener));
    await fire(visibility);
    expect(update).toHaveBeenCalledTimes(2);
  });

  test('a hidden page never checks, whatever the trigger', async () => {
    const { fire, online, pageShow, state, timers, update } = await setupTriggers();
    state.visible = false;
    state.now += MAZER_SW_VISIBLE_UPDATE_INTERVAL_MS * 3;
    await fire(pageShow);
    await fire(online);
    await fire(timers.map((timer) => timer.listener));
    expect(update).toHaveBeenCalledOnce();
  });

  test('a failed check from a new trigger is silent (no cache warning)', async () => {
    const { fire, onError, online, state, update } = await setupTriggers();
    update.mockRejectedValueOnce(new Error('offline'));
    state.now += MAZER_SW_RESUME_UPDATE_MIN_INTERVAL_MS;
    await fire(online);
    await vi.waitFor(() => expect(update).toHaveBeenCalledTimes(2));
    await settle();
    expect(onError).not.toHaveBeenCalled();
  });

  test('an offline trigger does not use up the throttle: coming back online checks at once', async () => {
    const { fire, online, state, update, visibility } = await setupTriggers();
    state.now += MAZER_SW_RESUME_UPDATE_MIN_INTERVAL_MS;
    state.online = false;
    await fire(visibility);
    expect(update).toHaveBeenCalledOnce();
    state.now += 5_000;
    state.online = true;
    await fire(online);
    await vi.waitFor(() => expect(update).toHaveBeenCalledTimes(2));
  });

  test('a check that fails gives the throttle back, so the next trigger retries at once', async () => {
    const { fire, online, state, update, visibility } = await setupTriggers();
    update.mockRejectedValueOnce(new Error('Failed to update a ServiceWorker: network'));
    state.now += MAZER_SW_RESUME_UPDATE_MIN_INTERVAL_MS;
    await fire(visibility);
    await vi.waitFor(() => expect(update).toHaveBeenCalledTimes(2));
    await settle();
    state.now += 3_000;
    await fire(online);
    await vi.waitFor(() => expect(update).toHaveBeenCalledTimes(3));
    // That one succeeded, so the throttle holds again.
    await settle();
    state.now += 3_000;
    await fire(visibility);
    expect(update).toHaveBeenCalledTimes(3);
  });

  test('the visible timer is slow (10 to 15 minutes)', () => {
    expect(MAZER_SW_VISIBLE_UPDATE_INTERVAL_MS).toBeGreaterThanOrEqual(10 * 60_000);
    expect(MAZER_SW_VISIBLE_UPDATE_INTERVAL_MS).toBeLessThanOrEqual(15 * 60_000);
  });

  test('the extra triggers are optional (an older runtime without them still works)', async () => {
    const update = vi.fn(async () => undefined);
    installMazerProductionServiceWorker({
      hostname: 'mazer.fawxzzy.com',
      readyState: 'complete',
      addLoadListener: vi.fn(),
      register: vi.fn(async () => ({ update })),
      resumeUpdate: { isVisible: () => true, addVisibilityListener: vi.fn(), now: () => 0 }
    }, vi.fn());
    await vi.waitFor(() => expect(update).toHaveBeenCalledOnce());
  });
});

describe('stale lazy chunk recovery (MAZER-PWA-010)', () => {
  const CHROMIUM_FETCH_ERROR = new TypeError('Failed to fetch dynamically imported module: https://mazer.fawxzzy.com/assets/helpMount-D5Fyu-Zj.js');

  // Survives a "reload": the same instance is handed to the next boot, as session storage would be.
  const memoryStorage = () => {
    const values = new Map<string, string>();
    return {
      getItem: (key: string) => values.get(key) ?? null,
      setItem: (key: string, value: string) => { values.set(key, value); },
      values
    };
  };
  // Safari private mode style: reads work, writes throw.
  const blockedStorage = () => ({
    getItem: () => null,
    setItem: () => { throw new DOMException('QuotaExceededError'); }
  });

  type SetupOptions = {
    storage?: Pick<Storage, 'getItem' | 'setItem'> | null;
    now?: number;
  };

  const setupRecovery = (options: SetupOptions = {}) => {
    const state = { online: true, safe: true, workerInPicture: true, now: options.now ?? 10_000_000 };
    let failListener: (error: unknown) => void = () => undefined;
    const reload = vi.fn();
    const markUpdateReady = vi.fn();
    const outcomes: MazerStaleChunkRecoveryOutcome[] = [];
    const storage = options.storage === undefined ? memoryStorage() : options.storage;
    installMazerStaleChunkRecovery({
      addImportFailureListener: (listener) => { failListener = listener; },
      isWorkerInPicture: () => state.workerInPicture,
      isOnline: () => state.online,
      isSafeToReload: () => state.safe,
      reload,
      markUpdateReady,
      now: () => state.now,
      storage,
      onOutcome: (outcome) => outcomes.push(outcome)
    });
    return { fail: (error: unknown = CHROMIUM_FETCH_ERROR) => failListener(error), markUpdateReady, outcomes, reload, state, storage };
  };

  test('a failed module fetch on a controlled page on the main menu reloads onto the new build', () => {
    const storage = memoryStorage();
    const { fail, outcomes, reload } = setupRecovery({ storage });
    fail();
    expect(reload).toHaveBeenCalledOnce();
    expect(outcomes).toEqual(['reload']);
    expect(storage.values.get(MAZER_STALE_CHUNK_RELOAD_GUARD_KEY)).toBe('10000000');
  });

  test('not on the safe menu (run, pause, Options, Account...): never reloads, the update is marked ready', () => {
    const { fail, markUpdateReady, outcomes, reload, state } = setupRecovery();
    state.safe = false;
    fail();
    expect(reload).not.toHaveBeenCalled();
    expect(markUpdateReady).toHaveBeenCalledOnce();
    expect(outcomes).toEqual(['marked-ready']);
  });

  test('offline failures are ignored (a reload would not help)', () => {
    const { fail, markUpdateReady, outcomes, reload, state } = setupRecovery();
    state.online = false;
    fail();
    expect(reload).not.toHaveBeenCalled();
    expect(markUpdateReady).not.toHaveBeenCalled();
    expect(outcomes).toEqual(['ignored-offline']);
  });

  test('no worker claim seen and the page not controlled: nothing happens (not an old build)', () => {
    const { fail, markUpdateReady, outcomes, reload, state } = setupRecovery();
    state.workerInPicture = false;
    fail();
    state.safe = false;
    fail();
    expect(reload).not.toHaveBeenCalled();
    expect(markUpdateReady).not.toHaveBeenCalled();
    expect(outcomes).toEqual(['ignored-not-stale', 'ignored-not-stale']);
  });

  test('a chunk that loaded and then threw (not a fetch failure) does nothing', () => {
    const { fail, markUpdateReady, outcomes, reload, state } = setupRecovery();
    fail(new ReferenceError('foo is not defined'));
    state.safe = false;
    fail(new Error('Cannot read properties of undefined'));
    fail(null);
    fail({ message: 'Failed to fetch dynamically imported module' });
    expect(reload).not.toHaveBeenCalled();
    expect(markUpdateReady).not.toHaveBeenCalled();
    expect(outcomes).toEqual(['ignored-not-stale', 'ignored-not-stale', 'ignored-not-stale', 'ignored-not-stale']);
  });

  test('each engine wording of a failed module fetch counts', () => {
    expect(isMazerStaleChunkFetchError(CHROMIUM_FETCH_ERROR)).toBe(true);
    expect(isMazerStaleChunkFetchError(new TypeError('error loading dynamically imported module: https://x/assets/a-12345678.js'))).toBe(true);
    expect(isMazerStaleChunkFetchError(new TypeError('Importing a module script failed.'))).toBe(true);
    expect(isMazerStaleChunkFetchError(new Error('Unable to preload CSS for /assets/a-12345678.css'))).toBe(true);
    expect(isMazerStaleChunkFetchError(new SyntaxError('Unexpected token <'))).toBe(false);
    expect(isMazerStaleChunkFetchError('Failed to fetch')).toBe(false);
  });

  test('no reload loop: two boots sharing storage, failing within the guard window, reload once', () => {
    const storage = memoryStorage();
    const first = setupRecovery({ storage, now: 10_000_000 });
    first.fail();
    // "Reload": a fresh install of the module on the next boot, with the same session storage.
    const second = setupRecovery({ storage, now: 10_000_000 + 2_000 });
    second.fail();
    expect(first.reload).toHaveBeenCalledOnce();
    expect(second.reload).not.toHaveBeenCalled();
    expect(second.outcomes).toEqual(['ignored-recent-reload']);
    // After the window a later deploy can recover again.
    const third = setupRecovery({ storage, now: 10_000_000 + MAZER_STALE_CHUNK_RELOAD_GUARD_MS + 1 });
    third.fail();
    expect(third.reload).toHaveBeenCalledOnce();
  });

  test('blocked storage: no automatic reload on any boot, only the Update ready row', () => {
    const storage = blockedStorage();
    for (let boot = 0; boot < 3; boot += 1) {
      const { fail, markUpdateReady, outcomes, reload } = setupRecovery({ storage, now: 10_000_000 + boot * 1_500 });
      fail();
      expect(reload).not.toHaveBeenCalled();
      expect(markUpdateReady).toHaveBeenCalledOnce();
      expect(outcomes).toEqual(['marked-ready']);
    }
  });

  test('no storage at all: no automatic reload, only the row', () => {
    const { fail, markUpdateReady, reload } = setupRecovery({ storage: null });
    fail();
    fail();
    expect(reload).not.toHaveBeenCalled();
    expect(markUpdateReady).toHaveBeenCalledTimes(2);
  });

  test('storage that accepts a write but cannot read it back counts as blocked', () => {
    const { fail, reload, markUpdateReady } = setupRecovery({ storage: { getItem: () => null, setItem: () => undefined } });
    fail();
    expect(reload).not.toHaveBeenCalled();
    expect(markUpdateReady).toHaveBeenCalledOnce();
  });

  test('a page reloads at most once even with working storage', () => {
    const { fail, reload, state } = setupRecovery();
    fail();
    state.now += MAZER_STALE_CHUNK_RELOAD_GUARD_MS * 10;
    fail();
    expect(reload).toHaveBeenCalledOnce();
  });

  test('a throwing storage or runtime never escapes into the import error path', () => {
    let fail: (error: unknown) => void = () => undefined;
    installMazerStaleChunkRecovery({
      addImportFailureListener: (listener) => { fail = listener; },
      isWorkerInPicture: () => true,
      isOnline: () => true,
      isSafeToReload: () => { throw new Error('scene gone'); },
      reload: vi.fn(),
      markUpdateReady: vi.fn(),
      now: () => 1,
      storage: { getItem: () => { throw new Error('blocked'); }, setItem: () => { throw new Error('blocked'); } }
    });
    expect(() => fail(CHROMIUM_FETCH_ERROR)).not.toThrow();
  });

  test('reload is only safe on the main menu with no overlay or the mode select open', () => {
    expect(isMazerStaleChunkReloadSafe({ mode: 'menu', overlay: 'none' })).toBe(true);
    expect(isMazerStaleChunkReloadSafe({ mode: 'menu', overlay: 'mode-select' })).toBe(true);
    for (const overlay of ['options', 'auth', 'leaderboard', 'confirm-progression-reset', 'pause', undefined]) {
      expect(isMazerStaleChunkReloadSafe({ mode: 'menu', overlay })).toBe(false);
    }
    expect(isMazerStaleChunkReloadSafe({ mode: 'play', overlay: 'none' })).toBe(false);
    expect(isMazerStaleChunkReloadSafe({ mode: undefined, overlay: 'none' })).toBe(false);
  });

  test('pure outcome table', () => {
    const base = { staleFetch: true, workerInPicture: true, online: true, safeToReload: true, now: 1_000_000, guard: { lastReloadAt: null }, reloadedThisPage: false };
    expect(resolveMazerStaleChunkOutcome(base)).toBe('reload');
    expect(resolveMazerStaleChunkOutcome({ ...base, staleFetch: false })).toBe('ignored-not-stale');
    expect(resolveMazerStaleChunkOutcome({ ...base, workerInPicture: false })).toBe('ignored-not-stale');
    expect(resolveMazerStaleChunkOutcome({ ...base, online: false })).toBe('ignored-offline');
    expect(resolveMazerStaleChunkOutcome({ ...base, safeToReload: false })).toBe('marked-ready');
    expect(resolveMazerStaleChunkOutcome({ ...base, guard: null })).toBe('marked-ready');
    expect(resolveMazerStaleChunkOutcome({ ...base, reloadedThisPage: true })).toBe('ignored-recent-reload');
    expect(resolveMazerStaleChunkOutcome({ ...base, guard: { lastReloadAt: base.now - MAZER_STALE_CHUNK_RELOAD_GUARD_MS + 1 } })).toBe('ignored-recent-reload');
    expect(resolveMazerStaleChunkOutcome({ ...base, guard: { lastReloadAt: base.now - MAZER_STALE_CHUNK_RELOAD_GUARD_MS } })).toBe('reload');
    // A clock that moved backwards does not block recovery forever.
    expect(resolveMazerStaleChunkOutcome({ ...base, guard: { lastReloadAt: base.now + 5_000 } })).toBe('reload');
  });
});

describe('main.ts wiring (MAZER-PWA-010)', () => {
  const main = readFileSync(resolve(__dirname, '../../src/boot/main.ts'), 'utf8');

  test('the extra update triggers are wired to the window', () => {
    expect(main).toContain("window.addEventListener('pageshow', listener)");
    expect(main).toContain("window.addEventListener('online', listener)");
    expect(main).toContain('isOnline: () => navigator.onLine !== false');
    expect(main).toContain('window.setInterval(listener, intervalMs)');
  });

  test('stale chunk recovery reads the error, the claim, the live menu overlay, and reloads through the update-ready reload', () => {
    expect(main).toContain('installMazerStaleChunkRecovery({');
    expect(main).toContain("window.addEventListener('vite:preloadError', (event) => {");
    expect(main).toContain('.payload);');
    expect(main).toContain('isWorkerInPicture: () => workerClaimSeen || navigator.serviceWorker.controller !== null');
    expect(main).toContain('isSafeToReload: isMenuSafeForStaleChunkReload');
    expect(main).toContain('isMazerStaleChunkReloadSafe({ mode: scene?.mode, overlay: scene?.overlay })');
    expect(main).toContain('reload: () => (lifecycleReloadNow ?? (() => window.location.reload()))()');
    expect(main).toContain("mazerUpdateReady.markReady('stale-chunk')");
    // It must not swallow the import's own rejection (the launchers still close what they opened).
    expect(main).not.toMatch(/vite:preloadError[\s\S]{0,200}preventDefault/);
  });

  test('skipWaiting and clientsClaim stay on (the update design is unchanged)', () => {
    const viteConfig = readFileSync(resolve(__dirname, '../../vite.config.ts'), 'utf8');
    expect(viteConfig).toMatch(/skipWaiting:\s*true/);
    expect(viteConfig).toMatch(/clientsClaim:\s*true/);
  });
});
