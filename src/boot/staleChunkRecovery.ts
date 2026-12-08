// MAZER-PWA-010: recover from a lazy chunk that no longer exists.
//
// Proof (scripts/analysis/verify-update-path.mjs, two real builds): a deploy renames every on-demand chunk (Help sheet,
// rating popup, mode select, in-flow notice) because they import the renamed entry chunk. With skipWaiting + clientsClaim
// the new worker claims the open page at once and removes the old build's precache, and the host has no old files, so the
// OLD page's `import('/assets/helpMount-<old>.js')` gets a 404 and its launcher swallows it: the player taps Help and
// nothing happens until the app reloads.
//
// A failed import (Vite's `vite:preloadError`, which every on-demand import in the build fires before it rejects) is
// therefore read as "this page is an old build":
//   - offline: ignored (the import failed for lack of network; a reload would not help and could land on nothing)
//   - on the bare main menu (no run, the same idle check the deferred update uses): reload now onto the new build
//   - anywhere else (a run, the in-game pause): no reload, run state is not restored after one; the update is marked
//     ready so the main menu's "Update ready" row is there when the player gets back, and the deferred hidden + idle
//     reload (MAZER-PWA-006) still applies when the worker lifecycle saw the update
// A reload for this reason is remembered for MAZER_STALE_CHUNK_RELOAD_GUARD_MS (session storage), so a host that is
// really missing a file cannot put the app in a reload loop. The import's own rejection still reaches its launcher
// (nothing is prevented), which keeps closing what it opened as before.
//
// Pure: no DOM globals; boot/main.ts injects the runtime.

export const MAZER_STALE_CHUNK_RELOAD_GUARD_KEY = 'mazer.staleChunkReload.v1';
/** A second stale-chunk reload within this window is skipped (the first one did not fix it). */
export const MAZER_STALE_CHUNK_RELOAD_GUARD_MS = 60_000;

export type MazerStaleChunkRecoveryOutcome = 'ignored-offline' | 'ignored-recent-reload' | 'reload' | 'marked-ready';

export interface MazerStaleChunkRecoveryRuntime {
  /** Subscribes to the failed-import signal (window 'vite:preloadError' in the app). */
  addImportFailureListener: (listener: () => void) => void;
  isOnline: () => boolean;
  /** Bare main menu, no run (boot/main.ts isGameIdleForUpdate). */
  isSafeToReload: () => boolean;
  /** Loads the new build (the update-ready reload, which marks a pending worker update applied first). */
  reload: () => void;
  /** Makes the main menu offer "Update ready". Idempotent. */
  markUpdateReady: () => void;
  now: () => number;
  /** Session storage for the loop guard; null when unavailable (then a reload is never repeated in this page life). */
  storage: Pick<Storage, 'getItem' | 'setItem'> | null;
  /** Optional: told what each failure led to (boot status / diagnostics). */
  onOutcome?: (outcome: MazerStaleChunkRecoveryOutcome) => void;
}

const readGuard = (storage: MazerStaleChunkRecoveryRuntime['storage']): number | null => {
  if (!storage) {
    return null;
  }
  try {
    const value = Number(storage.getItem(MAZER_STALE_CHUNK_RELOAD_GUARD_KEY));
    return Number.isFinite(value) && value > 0 ? value : null;
  } catch {
    return null;
  }
};

const writeGuard = (storage: MazerStaleChunkRecoveryRuntime['storage'], at: number): void => {
  try {
    storage?.setItem(MAZER_STALE_CHUNK_RELOAD_GUARD_KEY, String(at));
  } catch {
    // Blocked storage: the in-memory flag below still stops a second reload in this page life.
  }
};

export const resolveMazerStaleChunkOutcome = (input: {
  readonly online: boolean;
  readonly safeToReload: boolean;
  readonly now: number;
  readonly lastReloadAt: number | null;
  readonly reloadedThisPage: boolean;
}): MazerStaleChunkRecoveryOutcome => {
  if (!input.online) {
    return 'ignored-offline';
  }
  if (!input.safeToReload) {
    return 'marked-ready';
  }
  const recent = input.reloadedThisPage
    || (input.lastReloadAt !== null && input.now - input.lastReloadAt >= 0 && input.now - input.lastReloadAt < MAZER_STALE_CHUNK_RELOAD_GUARD_MS);
  return recent ? 'ignored-recent-reload' : 'reload';
};

export const installMazerStaleChunkRecovery = (runtime: MazerStaleChunkRecoveryRuntime): void => {
  let reloadedThisPage = false;
  runtime.addImportFailureListener(() => {
    let outcome: MazerStaleChunkRecoveryOutcome;
    try {
      outcome = resolveMazerStaleChunkOutcome({
        lastReloadAt: readGuard(runtime.storage),
        now: runtime.now(),
        online: runtime.isOnline(),
        reloadedThisPage,
        safeToReload: runtime.isSafeToReload()
      });
      if (outcome === 'reload') {
        reloadedThisPage = true;
        writeGuard(runtime.storage, runtime.now());
        runtime.reload();
      } else if (outcome === 'marked-ready') {
        runtime.markUpdateReady();
      }
    } catch {
      // Recovery is extra: a throw here must never break the import's own error path.
      return;
    }
    try {
      runtime.onOutcome?.(outcome);
    } catch {
      // Diagnostics only.
    }
  });
};
