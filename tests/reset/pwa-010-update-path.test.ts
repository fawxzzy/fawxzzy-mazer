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
    const state = { visible: true, now: 5_000_000 };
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
        setRepeatingTimer: (listener, intervalMs) => timers.push({ listener, intervalMs })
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
  const memoryStorage = () => {
    const values = new Map<string, string>();
    return {
      getItem: (key: string) => values.get(key) ?? null,
      setItem: (key: string, value: string) => { values.set(key, value); },
      values
    };
  };

  const setupRecovery = (options: { storage?: ReturnType<typeof memoryStorage> | null } = {}) => {
    const state = { online: true, safe: true, now: 10_000_000 };
    let fail: () => void = () => undefined;
    const reload = vi.fn();
    const markUpdateReady = vi.fn();
    const outcomes: MazerStaleChunkRecoveryOutcome[] = [];
    const storage = options.storage === undefined ? memoryStorage() : options.storage;
    installMazerStaleChunkRecovery({
      addImportFailureListener: (listener) => { fail = listener; },
      isOnline: () => state.online,
      isSafeToReload: () => state.safe,
      reload,
      markUpdateReady,
      now: () => state.now,
      storage,
      onOutcome: (outcome) => outcomes.push(outcome)
    });
    return { fail: () => fail(), markUpdateReady, outcomes, reload, state, storage };
  };

  test('a failed import on the bare main menu reloads onto the new build', () => {
    const { fail, outcomes, reload, storage } = setupRecovery();
    fail();
    expect(reload).toHaveBeenCalledOnce();
    expect(outcomes).toEqual(['reload']);
    expect(storage?.values.get(MAZER_STALE_CHUNK_RELOAD_GUARD_KEY)).toBe('10000000');
  });

  test('mid-run (or any non-idle state) never reloads: the update is marked ready for the main menu', () => {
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

  test('no reload loop: a second failure within the guard window does nothing, after it reloads again', () => {
    const storage = memoryStorage();
    storage.setItem(MAZER_STALE_CHUNK_RELOAD_GUARD_KEY, String(10_000_000 - 1_000));
    const { fail, outcomes, reload, state } = setupRecovery({ storage });
    fail();
    expect(reload).not.toHaveBeenCalled();
    state.now += MAZER_STALE_CHUNK_RELOAD_GUARD_MS;
    fail();
    expect(reload).toHaveBeenCalledOnce();
    expect(outcomes).toEqual(['ignored-recent-reload', 'reload']);
  });

  test('without storage a page still reloads at most once', () => {
    const { fail, reload, state } = setupRecovery({ storage: null });
    fail();
    state.now += MAZER_STALE_CHUNK_RELOAD_GUARD_MS * 10;
    fail();
    expect(reload).toHaveBeenCalledOnce();
  });

  test('a throwing storage or runtime never escapes into the import error path', () => {
    let fail: () => void = () => undefined;
    installMazerStaleChunkRecovery({
      addImportFailureListener: (listener) => { fail = listener; },
      isOnline: () => true,
      isSafeToReload: () => { throw new Error('scene gone'); },
      reload: vi.fn(),
      markUpdateReady: vi.fn(),
      now: () => 1,
      storage: { getItem: () => { throw new Error('blocked'); }, setItem: () => { throw new Error('blocked'); } }
    });
    expect(() => fail()).not.toThrow();
  });

  test('pure outcome table', () => {
    const base = { online: true, safeToReload: true, now: 1_000_000, lastReloadAt: null, reloadedThisPage: false };
    expect(resolveMazerStaleChunkOutcome(base)).toBe('reload');
    expect(resolveMazerStaleChunkOutcome({ ...base, online: false })).toBe('ignored-offline');
    expect(resolveMazerStaleChunkOutcome({ ...base, safeToReload: false })).toBe('marked-ready');
    expect(resolveMazerStaleChunkOutcome({ ...base, reloadedThisPage: true })).toBe('ignored-recent-reload');
    expect(resolveMazerStaleChunkOutcome({ ...base, lastReloadAt: base.now - MAZER_STALE_CHUNK_RELOAD_GUARD_MS + 1 })).toBe('ignored-recent-reload');
    expect(resolveMazerStaleChunkOutcome({ ...base, lastReloadAt: base.now - MAZER_STALE_CHUNK_RELOAD_GUARD_MS })).toBe('reload');
    // A clock that moved backwards does not block recovery forever.
    expect(resolveMazerStaleChunkOutcome({ ...base, lastReloadAt: base.now + 5_000 })).toBe('reload');
  });
});

describe('main.ts wiring (MAZER-PWA-010)', () => {
  const main = readFileSync(resolve(__dirname, '../../src/boot/main.ts'), 'utf8');

  test('the extra update triggers are wired to the window', () => {
    expect(main).toContain("window.addEventListener('pageshow', listener)");
    expect(main).toContain("window.addEventListener('online', listener)");
    expect(main).toContain('window.setInterval(listener, intervalMs)');
  });

  test('stale chunk recovery listens to vite:preloadError, uses the idle check and the update-ready reload', () => {
    expect(main).toContain('installMazerStaleChunkRecovery({');
    expect(main).toContain("window.addEventListener('vite:preloadError', listener)");
    expect(main).toContain('isSafeToReload: isGameIdleForUpdate');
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
