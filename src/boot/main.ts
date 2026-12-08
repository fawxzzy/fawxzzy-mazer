import '../theme/themeBoot';
import Phaser from 'phaser';
import '../styles/base.css';
import {
  getLegacyAuthClient,
  isLegacyPasswordRecoveryRuntimeLocation
} from '../legacy-runtime/legacyAuth';
import {
  buildMazerAccountPortalUrl,
  buildMazerLegalUrl,
  captureAndScrubMazerOAuthCallback,
  consumeMazerOAuthCallback,
  isMazerOAuthCallbackRequest,
  recordMazerOAuthBootFailure,
  resolveMazerLegalRoute,
  type MazerOAuthClient
} from '../legacy-runtime/legacyAccountPortal';
import {
  MAZER_AUTH_RETURN_NOTICE_CATEGORY,
  captureAndScrubMazerAuthReturnNotice
} from '../legacy-runtime/legacyAuthReturnNotice';
import {
  captureAndScrubMazerAccountAction,
  holdMazerPendingAccountAction
} from '../legacy-runtime/legacyAccountActionHandoff';
import { bootstrapLegacyRemoteAccountStateForRoute } from '../legacy-runtime/legacyRemoteProgression';
import { runMazerAccountSignedOutAtBootInBrowser } from './accountActionBoot';
import { installMazerAccessibilitySurface } from './accessibilitySurface';
import { installLegacyControlHint } from '../render/legacyControlHintOverlay';
import { runBoundedAccountBootstrap } from './bootAccountBootstrap';
import { MAZER_BOOT_SPLASH_MAX_AFTER_GAME_CREATE_MS } from './bootSplash';
import { waitForMazerUiFonts } from './fontReadiness';
import { attachMazerGameToWindow, markMazerBootStatus } from './bootStatus';
import { showMazerBootErrorScreen } from './bootErrorScreen';
import { runMazerInstallGate, shouldRunMazerInstallGateForBoot } from './installGate';
import { runMazerSignedOutHandoffAtBoot } from './signedOutHandoffBoot';
import { runMazerOAuthContinuationAtBoot } from './oauthContinuationBoot';
import { initializeInstallSurface } from './installSurface';
import { createMazerPhaserConfig } from './phaserConfig';
import {
  installMazerProductionServiceWorker,
  installMazerServiceWorkerControllerReload,
  selectMazerBootArtUrls
} from './serviceWorkerLifecycle';
import {
  reportServiceWorkerCacheWarning,
  shouldWarnAboutServiceWorkerError,
  watchServiceWorkerInstallFailure
} from './serviceWorkerCacheWarning';
import { installMazerStaleChunkRecovery, isMazerStaleChunkReloadSafe } from './staleChunkRecovery';
import { installMazerViewportGeometry, syncMazerGameToViewport } from './viewportGeometry';
import {
  bindMazerUpdateReadyReload,
  mazerUpdateReady,
  resolveUpdateReadyLabEnabled
} from '../legacy-runtime/legacyUpdateReady';

const LOCALHOST_SW_RESET_KEY = 'mazer:localhost-sw-reset:v1';

const isLocalhostRuntime = (): boolean => {
  if (typeof window === 'undefined') {
    return false;
  }

  return ['localhost', '127.0.0.1', '::1'].includes(window.location.hostname);
};

const resetLocalhostServiceWorkers = async (): Promise<boolean> => {
  if (!isLocalhostRuntime() || !('serviceWorker' in navigator)) {
    return false;
  }

  let changed = false;
  const registrations = await navigator.serviceWorker.getRegistrations();
  for (const registration of registrations) {
    const scopeUrl = new URL(registration.scope);
    if (scopeUrl.origin !== window.location.origin) {
      continue;
    }

    changed = (await registration.unregister()) || changed;
  }

  if (!('caches' in window)) {
    return changed;
  }

  const cacheKeys = await window.caches.keys();
  for (const cacheKey of cacheKeys) {
    if (!cacheKey.includes('mazer') && !cacheKey.includes('workbox-precache')) {
      continue;
    }

    changed = (await window.caches.delete(cacheKey)) || changed;
  }

  return changed;
};

// Set once the Phaser game exists; the deferred-update reload (MAZER-PWA-006) asks it whether a run is active.
let gameForUpdateIdleCheck: Phaser.Game | null = null;

const isGameIdleForUpdate = (): boolean => {
  // MenuScene keeps its run state in a private `mode` ('menu' when no run is active); anything unknown counts as busy.
  const scene = gameForUpdateIdleCheck?.scene.getScene('MenuScene') as unknown as { mode?: string } | null | undefined;
  return scene?.mode === 'menu';
};

// MAZER-PWA-010: a stale-chunk recovery reload is allowed on the main menu with no overlay or the mode select open,
// read live at failure time (Options, Account, Leaderboard and the reset confirm never reload).
const isMenuSafeForStaleChunkReload = (): boolean => {
  const scene = gameForUpdateIdleCheck?.scene.getScene('MenuScene') as unknown as { mode?: unknown; overlay?: unknown } | null | undefined;
  return isMazerStaleChunkReloadSafe({ mode: scene?.mode, overlay: scene?.overlay });
};

// MAZER-PWA-009: set by the service worker lifecycle when a real update starts waiting (null for the lab switch).
let lifecycleReloadNow: (() => void) | null = null;

const readUpdateReadyLabFromWindow = (): boolean => {
  let search: string | null = null;
  let storage: Storage | null = null;
  try {
    search = window.location.search;
    storage = window.localStorage;
  } catch {
    // Location or storage blocked: storage is only used to remove the stale remembered value.
  }
  return resolveUpdateReadyLabEnabled({ search, storage });
};

const registerProductionServiceWorker = (): void => {
  installMazerProductionServiceWorker({
    hostname: window.location.hostname,
    readyState: document.readyState,
    addLoadListener: (listener) => window.addEventListener('load', listener, { once: true }),
    register: 'serviceWorker' in navigator
      ? async (scriptUrl) => {
        const registration = await navigator.serviceWorker.register(scriptUrl);
        // MAZER-UI-030: a worker whose install (precache download) fails is the offline-cache warning.
        watchServiceWorkerInstallFailure(registration, () => reportServiceWorkerCacheWarning('service worker install failed'));
        return registration;
      }
      : null,
    resumeUpdate: {
      isVisible: () => document.visibilityState === 'visible',
      addVisibilityListener: (listener) => document.addEventListener('visibilitychange', listener),
      now: () => Date.now(),
      // MAZER-PWA-010: more chances to see a new build, all visible-only and 60 s apart (serviceWorkerLifecycle.ts).
      addPageShowListener: (listener) => window.addEventListener('pageshow', listener),
      addOnlineListener: (listener) => window.addEventListener('online', listener),
      isOnline: () => navigator.onLine !== false,
      setRepeatingTimer: (listener, intervalMs) => {
        window.setInterval(listener, intervalMs);
      }
    }
  }, (message) => {
    markMazerBootStatus('service-worker-error', message);
    if (shouldWarnAboutServiceWorkerError(navigator.onLine)) {
      reportServiceWorkerCacheWarning(message);
    }
  });

  if (!isLocalhostRuntime() && 'serviceWorker' in navigator) {
    installMazerServiceWorkerControllerReload({
      controlledAtBoot: navigator.serviceWorker.controller !== null,
      addControllerChangeListener: (listener) => navigator.serviceWorker.addEventListener('controllerchange', listener),
      reload: () => window.location.reload(),
      deferReload: {
        isHidden: () => document.visibilityState === 'hidden',
        isSafeToReload: isGameIdleForUpdate,
        addHiddenListener: (listener) => document.addEventListener('visibilitychange', listener)
      },
      // MAZER-PWA-009: the waiting update shows as the main menu's gold "Update ready" row and the Menu badge.
      // The lifecycle's reloadNow marks it applied first, so the row's tap and the deferred hidden reload never both fire.
      onUpdatePending: (reloadNow) => {
        lifecycleReloadNow = reloadNow;
        mazerUpdateReady.markReady('service-worker');
      },
      warmBootArt: () => {
        // First install: the worker now controls this page, so re-requesting the boot art through it (the browser's
        // HTTP cache answers the network part) fills the offline runtime cache without reloading the page.
        const names = performance.getEntriesByType('resource').map((entry) => entry.name);
        for (const url of selectMazerBootArtUrls(names, window.location.origin)) {
          void fetch(url).catch(() => undefined);
        }
      }
    });
    // MAZER-PWA-010: once a new worker has claimed this page the old build's on-demand chunks are gone; a failed module
    // fetch reloads onto the new build from the bare main menu instead of leaving a dead tap (staleChunkRecovery.ts).
    let workerClaimSeen = false;
    navigator.serviceWorker.addEventListener('controllerchange', () => {
      workerClaimSeen = true;
    });
    installMazerStaleChunkRecovery({
      addImportFailureListener: (listener) => window.addEventListener('vite:preloadError', (event) => {
        listener((event as Event & { payload?: unknown }).payload);
      }),
      isWorkerInPicture: () => workerClaimSeen || navigator.serviceWorker.controller !== null,
      isOnline: () => navigator.onLine !== false,
      isSafeToReload: isMenuSafeForStaleChunkReload,
      reload: () => (lifecycleReloadNow ?? (() => window.location.reload()))(),
      markUpdateReady: () => mazerUpdateReady.markReady('stale-chunk'),
      now: () => Date.now(),
      storage: (() => {
        try {
          return window.sessionStorage;
        } catch {
          return null;
        }
      })()
    });
  }
};

const boot = async (): Promise<void> => {
  const passwordRecoveryRouteRequested = isLegacyPasswordRecoveryRuntimeLocation(window.location);
  const oauthCallbackRequested = !passwordRecoveryRouteRequested
    && isMazerOAuthCallbackRequest(window.location);
  const oauthCallback = oauthCallbackRequested
    ? captureAndScrubMazerOAuthCallback(window.location, window.history)
    : null;
  // Auth Surface v2: the account host sends a stopped sign-in back with ?notice=expired|unavailable. Read it once,
  // strip it from the address bar (like code/state above) and hold its line for the signed-out status box. A callback
  // on the same URL wins (its outcome is the more specific story); unknown values show nothing.
  const authReturnNotice = passwordRecoveryRouteRequested
    ? null
    : captureAndScrubMazerAuthReturnNotice(window.location, window.history, { ignore: oauthCallbackRequested });
  if (authReturnNotice !== null) {
    recordMazerOAuthBootFailure(MAZER_AUTH_RETURN_NOTICE_CATEGORY[authReturnNotice]);
  }
  // MAZER-UI-100: the account page's Sign out / Reset progress hand back with ?accountAction=. Read once and strip
  // it; `signed-out` only counts when the page came from the account host, `reset-progress` waits for MenuScene.
  const accountAction = passwordRecoveryRouteRequested
    ? null
    : captureAndScrubMazerAccountAction(window.location, window.history, {
      ignore: oauthCallbackRequested,
      referrer: document.referrer
    });
  holdMazerPendingAccountAction(accountAction);
  markMazerBootStatus('boot-start');
  // Start the UI font fetch immediately (it is also <link rel=preload>ed in
  // index.html) so it overlaps with the install gate / account bootstrap;
  // only the Phaser.Game creation below waits on it, and only up to a bound.
  const uiFontReady = waitForMazerUiFonts();
  const legalRoute = resolveMazerLegalRoute(window.location.pathname);
  let game: Phaser.Game | null = null;

  if (legalRoute !== null) {
    window.location.replace(buildMazerLegalUrl(legalRoute));
    markMazerBootStatus('shared-account-redirect');
    return;
  }

  if (passwordRecoveryRouteRequested) {
    window.location.replace(buildMazerAccountPortalUrl('reset-password'));
    markMazerBootStatus('shared-account-redirect');
    return;
  }

  // Subscribe to beforeinstallprompt / appinstalled as early as boot allows so
  // the event is captured even when it fires before the gate is evaluated.
  initializeInstallSurface(window);
  const viewportGeometry = installMazerViewportGeometry();

  if (isLocalhostRuntime()) {
    const changed = await resetLocalhostServiceWorkers();
    const reloadAlreadyRequested = window.sessionStorage.getItem(LOCALHOST_SW_RESET_KEY) === '1';

    if (changed && !reloadAlreadyRequested) {
      markMazerBootStatus('reload-requested');
      window.sessionStorage.setItem(LOCALHOST_SW_RESET_KEY, '1');
      window.location.reload();
      return;
    }

    window.sessionStorage.removeItem(LOCALHOST_SW_RESET_KEY);
  }

  // MAZER-PWA-007: the install gate runs BEFORE anything else that Mazer does with the URL. In a browser tab
  // nothing in the query string or hash lifts it (no previewLevel, autoSignIn, authFixture or OAuth callback
  // exemption), and a callback that lands in a non-installed tab is NOT exchanged: the gate shows instead, so a
  // browser tab never ends up holding a Mazer session. Only local development (localhost, unless
  // ?forceInstallGate=1) and the legal / password-recovery routes (which redirected above) skip it. The gate
  // only resolves when the page itself is an installed display context; installed launches resolve at once.
  const forceInstallGate = new URLSearchParams(window.location.search).get('forceInstallGate') === '1';
  if (shouldRunMazerInstallGateForBoot({
    forceInstallGate,
    isLocalhostRuntime: isLocalhostRuntime(),
    legalRouteRequested: legalRoute !== null,
    passwordRecoveryRequested: passwordRecoveryRouteRequested
  })) {
    markMazerBootStatus('install-gate-checking');
    // The gate overlay replaces the splash; it is up for as long as this is a
    // browser tab (see installPolicy.ts), and only resolves when standalone.
    await runMazerInstallGate(document, {
      onBlocked: () => markMazerBootStatus('splash-removed')
    });
  }

  if (oauthCallback !== null) {
    // The only stage whose splash says "Signing you in": a callback token
    // exchange (bounded by MAZER_OAUTH_TOKEN_TIMEOUT_MS) is really running.
    markMazerBootStatus('oauth-exchange');
    const oauthResult = await consumeMazerOAuthCallback(oauthCallback, async () => (
      await getLegacyAuthClient() as unknown as MazerOAuthClient | null
    ));
    // A sign-in started from the profile icon continues to the shared account page.
    await runMazerOAuthContinuationAtBoot(oauthResult, {
      assign: (url) => window.location.assign(url),
      clearTimer: (handle) => clearTimeout(handle),
      lifecycle: window,
      markRedirecting: () => markMazerBootStatus('shared-account-redirect'),
      setTimer: (handler, timeoutMs) => setTimeout(handler, timeoutMs)
    });
  }

  if (accountAction === 'signed-out') {
    // MAZER-UI-100: the account session is already gone; end Mazer's own (local only, no host bounce).
    await runMazerAccountSignedOutAtBootInBrowser();
  }

  // MAZER-ACCT-040: a signed-out launch goes straight to the account host's sign-in
  // page, before Phaser exists. Signed-in, bypass and failure cases fall through.
  await runMazerSignedOutHandoffAtBoot(oauthCallbackRequested, authReturnNotice !== null);

  // Bounded: a slow or failing remote account bootstrap must never keep the
  // player on a blank page. The game starts on cached / guest state instead.
  markMazerBootStatus('account-bootstrap');
  await runBoundedAccountBootstrap({
    bootstrap: () => bootstrapLegacyRemoteAccountStateForRoute(window.location.search),
    onFailure: (error) => {
      console.warn('[mazer] account bootstrap failed; starting on cached state', error);
    }
  });
  // Phaser rasterizes Text once, so the face must be ready before the first
  // Text exists. Bounded (MAZER_FONT_READY_TIMEOUT_MS): never throws, never hangs.
  await uiFontReady;
  // MAZER-PWA-009: the "Update ready" row reloads through here; ?lab=update-ready (this load only, never stored) forces
  // the ready state so QA and a phone can see the row and badge without a real deploy. Before the game exists, so the
  // first main menu already shows it.
  bindMazerUpdateReadyReload(() => (lifecycleReloadNow ?? (() => window.location.reload()))());
  if (readUpdateReadyLabFromWindow()) {
    mazerUpdateReady.markReady('lab');
  }
  markMazerBootStatus('game-creating');
  game = new Phaser.Game(createMazerPhaserConfig(viewportGeometry.getSnapshot().fullBleed));
  attachMazerGameToWindow(game);
  installMazerAccessibilitySurface(document, game.canvas);
  installLegacyControlHint(window, game);
  viewportGeometry.subscribe((geometry) => {
    if (game) {
      syncMazerGameToViewport(game, geometry);
    }
  });
  gameForUpdateIdleCheck = game;
  registerProductionServiceWorker();
  markMazerBootStatus('game-created');
  // Bounded: if MenuScene never reports in, the splash still comes off so the
  // canvas (or whatever it is showing) is never hidden indefinitely.
  window.setTimeout(() => {
    if (window.__MAZER_BOOT_STATUS__?.splashRemoved !== true) {
      markMazerBootStatus('splash-removed');
    }
  }, MAZER_BOOT_SPLASH_MAX_AFTER_GAME_CREATE_MS);
};

void boot().catch((error: unknown) => {
  const message = error instanceof Error ? error.message : String(error);
  markMazerBootStatus('error', message);
  // Auth Surface v2: say it did not load and offer Try again, never a blank page.
  showMazerBootErrorScreen();
  throw error;
});
