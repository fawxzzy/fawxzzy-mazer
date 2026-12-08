// MAZER-PWA-010: recover from a lazy chunk that no longer exists.
//
// Proof (scripts/analysis/verify-update-path.mjs, two real builds): a deploy renames every on-demand chunk (Help sheet,
// rating popup, mode select, in-flow notice) because they import the renamed entry chunk. With skipWaiting + clientsClaim
// the new worker claims the open page at once and removes the old build's precache, and the host has no old files, so the
// OLD page's `import('/assets/helpMount-<old>.js')` gets a 404 and its launcher swallows it: the player taps Help and
// nothing happens until the app reloads.
//
// A failed import (Vite's `vite:preloadError`, which every on-demand import in the build fires before it rejects) is read
// as "this page is an old build" ONLY when both hold:
//   - a worker is in the picture: it claimed this page during this page life, or the page is controlled
//   - the error is a failed FETCH of the module (each engine's own wording, MAZER_STALE_CHUNK_FETCH_ERROR_PATTERNS), not
//     a chunk that loaded and then threw
// Anything else does nothing. When it is an old build:
//   - offline: ignored (the import failed for lack of network; a reload would not help and could land on nothing)
//   - main menu with no overlay or the mode select open (isMazerStaleChunkReloadSafe; never a run, the pause, Options,
//     Account, Leaderboard or the reset confirm): reload now onto the new build
//   - anywhere else: no reload; the update is marked ready so the main menu's "Update ready" row is there when the player
//     gets back, and the deferred hidden + idle reload (MAZER-PWA-006) still applies when the worker lifecycle saw it
// Two imports start without a tap (the mode select prefetch about 1.2 s after the menu shows, the rating popup on the
// return to the menu), so a reload can happen on the bare main menu with no tap: the same moment the deferred update
// already treats as safe.
//
// Loop guard: a reload for this reason is written to session storage (MAZER_STALE_CHUNK_RELOAD_GUARD_KEY) and read back
// BEFORE reloading; a second one within MAZER_STALE_CHUNK_RELOAD_GUARD_MS is skipped. When storage is missing or blocked
// (the write cannot be read back) there is no reload at all, only the Update ready row, because an in-memory flag dies
// with the reload and a chunk that fails on every boot would reload forever. Nothing is prevented: the import's own
// rejection still reaches its launcher, which keeps closing what it opened.
//
// Pure: no DOM globals; boot/main.ts injects the runtime.

import type { LegacyOverlayKind } from '../legacy-runtime/legacyOverlayRouting';

export const MAZER_STALE_CHUNK_RELOAD_GUARD_KEY = 'mazer.staleChunkReload.v1';
/** A second stale-chunk reload within this window is skipped (the first one did not fix it). */
export const MAZER_STALE_CHUNK_RELOAD_GUARD_MS = 60_000;

/** A module that could not be FETCHED: Chromium, Firefox, WebKit wording, and Vite's own CSS preload failure. */
export const MAZER_STALE_CHUNK_FETCH_ERROR_PATTERNS: readonly RegExp[] = [
  /Failed to fetch dynamically imported module/i,
  /error loading dynamically imported module/i,
  /Importing a module script failed/i,
  /Unable to preload CSS/i
];

export const isMazerStaleChunkFetchError = (error: unknown): boolean => {
  let message = '';
  try {
    message = error instanceof Error ? error.message : typeof error === 'string' ? error : '';
  } catch {
    return false;
  }
  return MAZER_STALE_CHUNK_FETCH_ERROR_PATTERNS.some((pattern) => pattern.test(message));
};

/** Overlays a recovery reload may close: none, or the mode select (its own chunk is one of the lazy ones). */
export const MAZER_STALE_CHUNK_RELOAD_OVERLAYS: readonly LegacyOverlayKind[] = ['none', 'mode-select'];

/** Main menu with nothing over it, or the mode select open. Unknown values count as busy. */
export const isMazerStaleChunkReloadSafe = (input: { readonly mode: unknown; readonly overlay: unknown }): boolean =>
  input.mode === 'menu' && (MAZER_STALE_CHUNK_RELOAD_OVERLAYS as readonly unknown[]).includes(input.overlay);

export type MazerStaleChunkRecoveryOutcome =
  | 'ignored-not-stale'
  | 'ignored-offline'
  | 'ignored-recent-reload'
  | 'reload'
  | 'marked-ready';

export interface MazerStaleChunkRecoveryRuntime {
  /** Subscribes to the failed-import signal (window 'vite:preloadError' in the app); the listener gets the error. */
  addImportFailureListener: (listener: (error: unknown) => void) => void;
  /** A worker claimed this page during this page life, or the page is controlled. */
  isWorkerInPicture: () => boolean;
  isOnline: () => boolean;
  /** Read live at failure time: isMazerStaleChunkReloadSafe over the Menu scene's mode and overlay. */
  isSafeToReload: () => boolean;
  /** Loads the new build (the update-ready reload, which marks a pending worker update applied first). */
  reload: () => void;
  /** Makes the main menu offer "Update ready". Idempotent. */
  markUpdateReady: () => void;
  now: () => number;
  /** Session storage for the loop guard; null or blocked means no automatic reload ever (only the row). */
  storage: Pick<Storage, 'getItem' | 'setItem'> | null;
  /** Optional: told what each failure led to (diagnostics). */
  onOutcome?: (outcome: MazerStaleChunkRecoveryOutcome) => void;
}

type GuardRead = { readonly usable: false } | { readonly usable: true; readonly lastReloadAt: number | null };

const readGuard = (storage: MazerStaleChunkRecoveryRuntime['storage']): GuardRead => {
  if (!storage) {
    return { usable: false };
  }
  try {
    const raw = storage.getItem(MAZER_STALE_CHUNK_RELOAD_GUARD_KEY);
    const value = Number(raw);
    return { usable: true, lastReloadAt: raw !== null && Number.isFinite(value) && value > 0 ? value : null };
  } catch {
    return { usable: false };
  }
};

/** Writes the guard and reads it back; false when it would not survive the reload. */
const writeGuard = (storage: MazerStaleChunkRecoveryRuntime['storage'], at: number): boolean => {
  if (!storage) {
    return false;
  }
  try {
    storage.setItem(MAZER_STALE_CHUNK_RELOAD_GUARD_KEY, String(at));
    return storage.getItem(MAZER_STALE_CHUNK_RELOAD_GUARD_KEY) === String(at);
  } catch {
    return false;
  }
};

export const resolveMazerStaleChunkOutcome = (input: {
  readonly staleFetch: boolean;
  readonly workerInPicture: boolean;
  readonly online: boolean;
  readonly safeToReload: boolean;
  readonly now: number;
  /** null = storage missing or blocked: never reload. */
  readonly guard: { readonly lastReloadAt: number | null } | null;
  readonly reloadedThisPage: boolean;
}): MazerStaleChunkRecoveryOutcome => {
  if (!input.staleFetch || !input.workerInPicture) {
    return 'ignored-not-stale';
  }
  if (!input.online) {
    return 'ignored-offline';
  }
  if (!input.safeToReload || input.guard === null) {
    return 'marked-ready';
  }
  const last = input.guard.lastReloadAt;
  const recent = input.reloadedThisPage
    || (last !== null && input.now - last >= 0 && input.now - last < MAZER_STALE_CHUNK_RELOAD_GUARD_MS);
  return recent ? 'ignored-recent-reload' : 'reload';
};

export const installMazerStaleChunkRecovery = (runtime: MazerStaleChunkRecoveryRuntime): void => {
  let reloadedThisPage = false;
  runtime.addImportFailureListener((error) => {
    let outcome: MazerStaleChunkRecoveryOutcome;
    try {
      const staleFetch = isMazerStaleChunkFetchError(error);
      const workerInPicture = staleFetch && runtime.isWorkerInPicture();
      const guard = readGuard(runtime.storage);
      outcome = resolveMazerStaleChunkOutcome({
        guard: guard.usable ? { lastReloadAt: guard.lastReloadAt } : null,
        now: runtime.now(),
        online: runtime.isOnline(),
        reloadedThisPage,
        safeToReload: workerInPicture && runtime.isSafeToReload(),
        staleFetch,
        workerInPicture
      });
      if (outcome === 'reload' && !writeGuard(runtime.storage, runtime.now())) {
        // The guard would not survive the reload: a chunk failing on every boot would loop. Offer the row instead.
        outcome = 'marked-ready';
      }
      if (outcome === 'reload') {
        reloadedThisPage = true;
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
