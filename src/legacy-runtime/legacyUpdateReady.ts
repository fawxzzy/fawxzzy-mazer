// MAZER-PWA-009: "a new version is waiting" for the main menu (Zac's picks 2026-12-03: A1 gold row, B2 ring-pulse badge,
// C-B nothing during a run).
//
// The SIGNAL is the MAZER-PWA-006 deferred-update moment in src/boot/serviceWorkerLifecycle.ts: a controllerchange on a
// page that was ALREADY controlled (a deploy while the app stays open), never the first install, never on localhost (no
// worker registers there). serviceWorkerLifecycle calls `onUpdatePending` once at that moment and boot/main.ts forwards
// it here with `markReady('service-worker')`. The deferred auto-reload (page hidden AND no run) keeps working unchanged:
// this state only adds a way for the player to load the new build sooner from the main menu.
//
// Ready never goes back to false in a session: a run in progress shows nothing (the Menu scene only reads this on the
// main menu), and the row and badge are there when the player comes back. Tapping the row reloads.
//
// Lab switch `?lab=update-ready` forces the ready state so QA and a phone can see the row and badge without a real
// deploy. Per page load ONLY: read from the current URL, never written to or read from storage, so it can never stick
// (the installed app has no address bar to type `?lab=off`). The row's tap reloads with the same query, so the row comes
// back after its own reload; the plain URL shows nothing. `?lab=off` wins over a second lab value. An earlier build
// remembered it in localStorage (`mazer.lab.update-ready.v1`): that value is ignored and removed on the next load
// (never on a Level Preview route, which writes no real storage). Harmless: the row's tap just reloads.
//
// Pure: no Phaser, no DOM globals in the model. The reload is an injected runtime; storage access is inside try/catch.

import { isLegacyLevelPreviewRoute } from './legacyLevelPreview';
import type { LegacyOverlayKind, LegacyRuntimeMode } from './legacyOverlayRouting';

// 'stale-chunk' (MAZER-PWA-010): an on-demand chunk of this build is gone from the host (src/boot/staleChunkRecovery.ts).
export type UpdateReadySource = 'service-worker' | 'lab' | 'stale-chunk';

export interface UpdateReadyRuntime {
  /** Loads the new build (window.location.reload in the app). */
  reload: () => void;
}

export interface UpdateReadyState {
  isReady(): boolean;
  /** What made it ready first (null while not ready). */
  source(): UpdateReadySource | null;
  /** Listener runs once per change (false -> true); returns the unsubscribe. A listener that throws is skipped. */
  subscribe(listener: (ready: boolean) => void): () => void;
  /** Idempotent: only the first call changes anything and notifies. */
  markReady(source: UpdateReadySource): void;
  /** The row's tap: reload into the new build through the runtime. */
  applyUpdate(): void;
}

export const createUpdateReadyState = (runtime: UpdateReadyRuntime): UpdateReadyState => {
  let readySource: UpdateReadySource | null = null;
  const listeners = new Set<(ready: boolean) => void>();
  return {
    isReady: () => readySource !== null,
    source: () => readySource,
    subscribe: (listener) => {
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    },
    markReady: (source) => {
      if (readySource !== null) {
        return;
      }
      readySource = source;
      for (const listener of [...listeners]) {
        try {
          listener(true);
        } catch {
          // One broken listener must not stop the others (or the boot path that called markReady).
        }
      }
    },
    applyUpdate: () => {
      runtime.reload();
    }
  };
};

let appReload: () => void = () => undefined;

/**
 * The app's one instance (boot/main.ts feeds it, MenuScene reads it). Its reload is late-bound by main.ts
 * (`bindMazerUpdateReadyReload`), so this module never touches `window`; unbound (node, tests) a tap does nothing.
 */
export const mazerUpdateReady: UpdateReadyState = createUpdateReadyState({ reload: () => appReload() });

export const bindMazerUpdateReadyReload = (reload: () => void): void => {
  appReload = reload;
};

/**
 * Whether the main menu shows the row and badge on this build. The value only follows `ready` while the dropdown panel
 * is closed: if the signal lands while the panel is open, the rows do not shift under a finger; the next rebuild after
 * the panel closes picks it up (the badge appears, the row is there on the next open).
 */
export const resolveMenuUpdateReadyShown = (input: {
  readonly ready: boolean;
  readonly panelShown: boolean;
  readonly previous: boolean;
}): boolean => (input.panelShown ? input.previous : input.ready);

/**
 * Whether the update signal should rebuild the Menu scene's UI right now: only on the bare main menu. During a run, in
 * the in-game pause, or with an overlay open (an Options slider drag, a leaderboard scroll) a rebuild would tear the UI
 * down mid-gesture, the same hazard the online row guards against. Nothing is lost: ready stays true, and closeOverlay()
 * and the return to the menu both rebuild, which is when the row and badge appear.
 */
export const shouldUpdateReadyRebuildMenu = (input: {
  readonly mode: LegacyRuntimeMode;
  readonly overlay: LegacyOverlayKind;
}): boolean => input.mode === 'menu' && input.overlay === 'none';

// ---- lab switch (?lab=update-ready): per page load, from the URL only

export const UPDATE_READY_LAB_QUERY_PARAM = 'lab';
export const UPDATE_READY_LAB_QUERY_ON = 'update-ready';
export const UPDATE_READY_LAB_QUERY_OFF = 'off';
/** Written by the first MAZER-PWA-009 build (it made the switch stick). Only ever removed now, never read. */
export const UPDATE_READY_LAB_STALE_STORAGE_KEY = 'mazer.lab.update-ready.v1';

export type UpdateReadyLabStorage = Pick<Storage, 'removeItem'>;

export interface UpdateReadyLabResolveOptions {
  /** `window.location.search` (with or without the leading `?`) or parsed params. */
  readonly search?: string | URLSearchParams | null;
  /** The REAL storage, used only to remove the stale remembered value. Omit when unavailable. */
  readonly storage?: UpdateReadyLabStorage | null;
}

const toSearchParams = (search?: string | URLSearchParams | null): URLSearchParams => {
  if (search instanceof URLSearchParams) {
    return search;
  }
  if (typeof search !== 'string' || search.length === 0) {
    return new URLSearchParams();
  }
  try {
    return new URLSearchParams(search.startsWith('?') ? search.slice(1) : search);
  } catch {
    return new URLSearchParams();
  }
};

const clearStaleStoredLab = (storage: UpdateReadyLabResolveOptions['storage']): void => {
  if (!storage) {
    return;
  }
  try {
    storage.removeItem(UPDATE_READY_LAB_STALE_STORAGE_KEY);
  } catch {
    // Blocked storage: nothing to clean, and the value is never read anyway.
  }
};

/**
 * Is the lab switch on for THIS load? Decided by the URL alone (`?lab=off` wins); nothing is remembered. Also removes
 * the value an earlier build stored, except on a Level Preview route.
 */
export const resolveUpdateReadyLabEnabled = (options: UpdateReadyLabResolveOptions = {}): boolean => {
  const params = toSearchParams(options.search);
  if (!isLegacyLevelPreviewRoute(params)) {
    clearStaleStoredLab(options.storage);
  }
  const labValues = params.getAll(UPDATE_READY_LAB_QUERY_PARAM);
  return !labValues.includes(UPDATE_READY_LAB_QUERY_OFF) && labValues.includes(UPDATE_READY_LAB_QUERY_ON);
};
