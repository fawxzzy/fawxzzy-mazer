/**
 * MAZER-PWA-010: headless proof of the "update ready" path on an installed app.
 *
 * Two real production builds (vite build, the real vite-plugin-pwa / Workbox worker): A and B, each with a distinct
 * marker line in main.ts, so B is a genuinely different precache manifest AND renames the lazy chunks. They are served
 * from one swappable, Vercel-like static root (no SPA fallback for /assets, must-revalidate, 404 text/plain: the same
 * headers mazer.fawxzzy.com answers) on `mazer-proof.localhost`, which Chromium resolves to loopback and treats as a
 * secure context but which the app does NOT treat as localhost, so the production service worker registers. The page
 * runs as an installed display (display-mode: standalone), so the install gate lets it boot as on a home-screen app.
 *
 * "Deploy" = swap the served root from A to B. "Resume" = the page goes hidden then visible (document.visibilityState
 * is overridden and visibilitychange dispatched, as the existing offline proof does), with the page clock moved past
 * the 60 s resume throttle (Date.now offset; no timers are faked).
 *
 * Scenarios (each in a fresh browser context = a fresh install of A):
 *   visible-at-menu  resume -> new app-sw.js fetched from B -> controllerchange -> gold row + Menu badge on the bare
 *                    main menu, page NOT reloaded; then STAGE 2: with B's worker in control the old page asks for its
 *                    old lazy chunks (what does the host answer, what does a Help tap do: before the stale-chunk
 *                    recovery it was a dead tap, now it reloads onto B, and the engine's error text is one the
 *                    recovery recognises as a failed fetch); then Help opens on B
 *   hidden-at-menu   same update while visible at the menu, then the app is hidden -> silent reload onto B (no tap)
 *   mid-run          update lands during a run -> no row, no reload (also not when hidden mid-run); the in-game pause's
 *                    Help keeps the run (no reload); back at the menu the row and badge appear; the tap loads B
 *   resume-throttle  a resume (and an `online` event) within 60 s of the boot check fetches no worker script; an
 *                    `online` event after the gap checks, and the update arrives with no app switch
 *
 * Waits are conditions (page state, server request log gone quiet, a frame), not fixed sleeps. The only fixed windows
 * left prove an ABSENCE (no worker fetch within 60 s; no reload while hidden mid-run) and are named as such.
 *
 * NOT covered: a failed mode select or in-flow notice chunk. The harness waits for the mode select prefetch (about
 * 1.2 s after the menu) to load under A before any claim, so the old page already holds it; a claim inside that 1.2 s
 * makes it fail and the recovery reloads from the bare menu with no tap (seen once while this harness still raced it),
 * but forcing that timing is a race, not a cheap deterministic check. The in-flow notice chunk has no cheap trigger. The recovery's rules for them are unit-tested
 * (tests/reset/pwa-010-update-path.test.ts); only the Help chunk failure is proven here end to end.
 *
 * Usage:
 *   node scripts/analysis/verify-update-path.mjs [--json] [--port=0] [--out=report.json] [--shots=<dir>]
 *        [--engines=chromium,webkit] [--dist-a=<dir> --dist-b=<dir>] [--keep]
 * Exit code 0 = every check passed, 1 = at least one failed, 2 = the script itself broke.
 *
 * Everything is headless. NOTHING here is a real phone, a really installed PWA or iOS Safari.
 */
import { existsSync, mkdirSync, mkdtempSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { chromium, webkit } from 'playwright';
import { makeCheck, summarizeChecks } from './lib/offline-shell-proof.mjs';
import {
  classifyChunkFetch,
  diffLazyChunks,
  findServiceWorkerScriptHits,
  isStaleChunkFetchMessage,
  parseUpdateProofArgs
} from './lib/update-path-proof.mjs';
import {
  MENU_PATH,
  attachRequestLog,
  buildVersion,
  gameReady,
  newContext,
  playReady,
  pollPage,
  publicOrigin,
  readServiceWorkerState,
  sleep,
  startServer
} from './verify-offline-shell.mjs';

/** Comfortably past MAZER_SW_RESUME_UPDATE_MIN_INTERVAL_MS (60 s). */
const RESUME_CLOCK_STEP_MS = 61_000;
const UPDATE_TIMEOUT_MS = 30_000;

// ---------------------------------------------------------------------------
// In-page instrumentation (init script: runs before the app on every load of the context)

const updateProofInitScript = () => {
  // Clock: Date.now() + an offset the proof can move (the app's resume throttle reads Date.now()).
  const realNow = Date.now.bind(Date);
  window.__proofClockOffsetMs = Number(sessionStorage.getItem('__proofClockOffsetMs') ?? '0');
  Date.now = () => realNow() + (window.__proofClockOffsetMs ?? 0);
  window.__proofAdvanceClock = (ms) => {
    window.__proofClockOffsetMs = (window.__proofClockOffsetMs ?? 0) + ms;
    sessionStorage.setItem('__proofClockOffsetMs', String(window.__proofClockOffsetMs));
  };
  // Visibility: a controllable document.visibilityState.
  let visibility = 'visible';
  Object.defineProperty(document, 'visibilityState', { configurable: true, get: () => visibility });
  Object.defineProperty(document, 'hidden', { configurable: true, get: () => visibility === 'hidden' });
  window.__proofSetVisibility = (next) => {
    visibility = next;
    document.dispatchEvent(new Event('visibilitychange'));
  };
  // Records.
  window.__proofControllerChanges = 0;
  window.__proofPreloadErrors = [];
  window.__proofRejections = [];
  if ('serviceWorker' in navigator) {
    navigator.serviceWorker.addEventListener('controllerchange', () => {
      window.__proofControllerChanges += 1;
    });
  }
  window.addEventListener('vite:preloadError', (event) => {
    const message = String(event.payload?.message ?? event.payload ?? 'preload error').slice(0, 200);
    window.__proofPreloadErrors.push(message);
    // Kept across a reload too, so the report can show what the old page saw just before the recovery reloaded it.
    const kept = JSON.parse(sessionStorage.getItem('__proofPreloadErrorsKept') ?? '[]');
    kept.push(message);
    sessionStorage.setItem('__proofPreloadErrorsKept', JSON.stringify(kept.slice(-10)));
  });
  window.addEventListener('unhandledrejection', (event) => {
    window.__proofRejections.push(String(event.reason?.message ?? event.reason ?? 'rejection').slice(0, 200));
  });
};

const readMenuState = (page) => page.evaluate(() => {
  const scene = window.__MAZER_GAME__?.scene.getScene('MenuScene');
  if (!scene) {
    return null;
  }
  const buttons = (scene.uiButtons ?? []).filter((button) => button?.label?.active !== false);
  return {
    marker: window.__MAZER_OFFLINE_PROOF_BUILD__ ?? null,
    mode: scene.mode ?? null,
    overlay: scene.overlay ?? null,
    updateShown: scene.menuUpdateReadyShown === true,
    panelOpen: scene.menuDropdown?.isShown?.() === true,
    controllerChanges: window.__proofControllerChanges ?? 0,
    controlled: Boolean(navigator.serviceWorker?.controller),
    buttonTexts: buttons.map((button) => button.text)
  };
});

/** Taps a scene UI button (by its text) with a real mouse click at its centre on the canvas. */
const tapButton = async (page, text) => {
  const point = await page.evaluate((wanted) => {
    const scene = window.__MAZER_GAME__?.scene.getScene('MenuScene');
    const button = (scene?.uiButtons ?? []).find((candidate) => candidate.text === wanted);
    const canvas = document.querySelector('canvas');
    if (!button || !canvas) {
      return null;
    }
    const rect = canvas.getBoundingClientRect();
    const scale = rect.width / window.__MAZER_GAME__.scale.width;
    return { x: rect.left + (button.bounds.centerX * scale), y: rect.top + (button.bounds.centerY * scale) };
  }, text);
  if (point === null) {
    throw new Error(`No button "${text}" on screen`);
  }
  await page.mouse.click(point.x, point.y);
  return point;
};

const openMenuPanel = async (page) => {
  const state = await readMenuState(page);
  if (!state?.panelOpen) {
    await tapButton(page, 'Menu');
  }
  await pollPage(page, () => window.__MAZER_GAME__?.scene.getScene('MenuScene')?.menuDropdown?.isShown?.() === true, 'menu panel open', { timeoutMs: 5000 });
  await waitForStableButtons(page);
};

const setVisibility = (page, visibility) => page.evaluate((next) => window.__proofSetVisibility(next), visibility);

/** Node-side condition wait (for things the page cannot see, like its own reload). Resolves true, or false on timeout. */
const waitFor = async (fn, { timeoutMs = 8000, everyMs = 100 } = {}) => {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    if (await fn()) {
      return true;
    }
    await sleep(everyMs);
  }
  return false;
};

/** Waits until the page has painted `count` more frames (the scene has handled what just happened). */
const nextFrames = (page, count = 2) => page.evaluate((frames) => new Promise((resolveFrames) => {
  let left = frames;
  const step = () => { left -= 1; if (left <= 0) { resolveFrames(true); } else { requestAnimationFrame(step); } };
  requestAnimationFrame(step);
}), count).catch(() => false);

/** Waits until the server has seen no new request for `quietMs` (install, precache and boot checks done). */
const waitForQuietServer = (server, { quietMs = 600, timeoutMs = 15_000 } = {}) => {
  let lastCount = server.state.hits.length;
  let lastChangeAt = Date.now();
  return waitFor(() => {
    if (server.state.hits.length !== lastCount) {
      lastCount = server.state.hits.length;
      lastChangeAt = Date.now();
    }
    return Date.now() - lastChangeAt >= quietMs;
  }, { timeoutMs });
};

/** Waits until the on-screen buttons stop moving (panel slide-in done), so a tap lands where the button is. */
const waitForStableButtons = async (page) => {
  let previous = null;
  await waitFor(async () => {
    const current = await page.evaluate(() => JSON.stringify((window.__MAZER_GAME__?.scene.getScene('MenuScene')?.uiButtons ?? [])
      .filter((button) => button?.label?.active !== false)
      .map((button) => [button.text, Math.round(button.bounds?.centerX ?? 0), Math.round(button.bounds?.centerY ?? 0)]))).catch(() => null);
    const stable = current !== null && current === previous;
    previous = current;
    return stable;
  }, { timeoutMs: 5000, everyMs: 120 });
};

/** hidden -> visible, optionally moving the page clock first. */
const resume = async (page, advanceMs) => {
  if (advanceMs > 0) {
    await page.evaluate((ms) => window.__proofAdvanceClock(ms), advanceMs);
  }
  await setVisibility(page, 'hidden');
  await nextFrames(page);
  await setVisibility(page, 'visible');
};

// ---------------------------------------------------------------------------
// Scenario plumbing

const prepareInstalledA = async ({ browser, server, distA, label }) => {
  server.setDist(distA);
  const context = await newContext(browser, { display: 'standalone' });
  await context.addInitScript(updateProofInitScript);
  const log = attachRequestLog(context);
  const page = await context.newPage();
  log.watchPage(page);
  const navigations = [];
  page.on('framenavigated', (frame) => { if (frame === page.mainFrame()) { navigations.push(Date.now()); } });
  log.phase = `${label}:install-a`;
  await page.goto(`${publicOrigin(server.port)}${MENU_PATH}`, { waitUntil: 'load' });
  await gameReady(page);
  await pollPage(page, () => navigator.serviceWorker.controller !== null, 'build A controlling the page');
  // Let the first install finish (precache + boot-art warm-up) and the boot update() settle: the registration has an
  // active worker and nothing installing or waiting, and the server log has gone quiet.
  await pollPage(page, async () => {
    const registration = await navigator.serviceWorker.getRegistration();
    return Boolean(registration?.active && !registration.installing && !registration.waiting);
  }, 'first install settled');
  // The mode select prefetch (about 1.2 s after the menu) must have loaded under A: a claim before it makes that import
  // fail and the recovery reloads from the bare menu with no tap (intended, but it would race these scenarios). The
  // worker serves it from cache, so the server log cannot see it; the page's resource timing can.
  await pollPage(page, () => performance.getEntriesByType('resource').some((entry) => /\/assets\/modeSelectMount-[^/]+\.js$/.test(entry.name)), 'mode select prefetch loaded under A');
  await waitForQuietServer(server);
  await gameReady(page);
  const state = await readMenuState(page);
  return { context, page, log, navigations, startState: state };
};

/** Swaps the server to B, resumes past the throttle and waits for B's worker to claim the page. */
const deployBAndResume = async ({ session, server, distB }) => {
  const { page } = session;
  const before = (await readMenuState(page))?.controllerChanges ?? 0;
  const hitsBefore = server.state.hits.length;
  const navigationsBefore = session.navigations.length;
  server.setDist(distB);
  const startedAt = Date.now();
  await resume(page, RESUME_CLOCK_STEP_MS);
  await pollPage(page, (count) => (window.__proofControllerChanges ?? 0) > count, 'controllerchange after the resume check', { arg: before, timeoutMs: UPDATE_TIMEOUT_MS });
  const claimedMs = Date.now() - startedAt;
  // The app handles the claim (row, or a reload when that is its rule): wait for the new worker's precache to finish
  // downloading and the scene to paint.
  await waitForQuietServer(server, { quietMs: 500 });
  await nextFrames(page);
  return {
    claimedMs,
    swHits: findServiceWorkerScriptHits(server.state.hits, hitsBefore, distB),
    reloadedOnClaim: session.navigations.length > navigationsBefore,
    state: await readMenuState(page)
  };
};

const shoot = async (page, shotsDir, name, shots) => {
  if (!shotsDir) {
    return;
  }
  const path = join(shotsDir, `${name}.png`);
  await page.screenshot({ path, scale: 'css' });
  shots.push(path);
};

const waitForMarker = (page, marker, timeoutMs = UPDATE_TIMEOUT_MS) => pollPage(page, (wanted) => window.__MAZER_OFFLINE_PROOF_BUILD__ === wanted, `build ${marker} running in the page`, { arg: marker, timeoutMs });

// ---------------------------------------------------------------------------
// Scenarios

const runResumeThrottleAndOnline = async ({ browser, server, distA, distB, engine, checks }) => {
  const session = await prepareInstalledA({ browser, server, distA, label: `${engine}:throttle` });
  const { page } = session;
  // The first install's own claim counts one controllerchange; only changes after it are updates.
  const changesAtStart = session.startState?.controllerChanges ?? 0;
  const hitsBefore = server.state.hits.length;
  server.setDist(distB);
  await resume(page, 0);
  await page.evaluate(() => window.dispatchEvent(new Event('online')));
  // ABSENCE window (fixed on purpose): nothing may fetch the worker script within it.
  await sleep(3000);
  const hits = findServiceWorkerScriptHits(server.state.hits, hitsBefore, distB);
  const state = await readMenuState(page);
  checks.push(makeCheck(`${engine}:resume-within-60s-does-not-check`, hits.length === 0 && state.controllerChanges === changesAtStart && state.marker === 'A',
    `worker script fetches from B after an early resume + online event: ${hits.length}; controllerchange after install=${state.controllerChanges - changesAtStart}; marker=${state.marker}`));
  // MAZER-PWA-010 trigger: coming back online (no app switch) checks once the 60 s gap has passed.
  await page.evaluate((ms) => window.__proofAdvanceClock(ms), RESUME_CLOCK_STEP_MS);
  await page.evaluate(() => window.dispatchEvent(new Event('online')));
  const claimed = await pollPage(page, (count) => (window.__proofControllerChanges ?? 0) > count, 'controllerchange after the online check', { arg: changesAtStart, timeoutMs: UPDATE_TIMEOUT_MS }).then(() => true, () => false);
  await pollPage(page, () => window.__MAZER_GAME__?.scene.getScene('MenuScene')?.menuUpdateReadyShown === true, 'row shown after the online check', { timeoutMs: 5000 }).catch(() => undefined);
  const after = await readMenuState(page);
  checks.push(makeCheck(`${engine}:online-event-checks-for-update`, claimed && findServiceWorkerScriptHits(server.state.hits, hitsBefore, distB).length >= 1 && after.updateShown && after.marker === 'A',
    `controllerchange after the online event=${claimed}; row shown=${after.updateShown}; marker=${after.marker}`));
  await session.context.close();
};

const runVisibleAtMenu = async ({ browser, server, distA, distB, engine, checks, findings, evidence, shotsDir, shots, lazyChunks }) => {
  const session = await prepareInstalledA({ browser, server, distA, label: `${engine}:visible` });
  const { page, log } = session;
  const origin = publicOrigin(server.port);
  checks.push(makeCheck(`${engine}:a-installed-controlled-no-row`, session.startState?.marker === 'A' && session.startState.controlled && !session.startState.updateShown && session.navigations.length === 1,
    `marker=${session.startState?.marker} controlled=${session.startState?.controlled} rowShown=${session.startState?.updateShown} mainFrameNavigations=${session.navigations.length}`));

  log.phase = `${engine}:visible:deploy-b`;
  const update = await deployBAndResume({ session, server, distB });
  checks.push(makeCheck(`${engine}:resume-fetches-new-worker-script`, update.swHits.length >= 1,
    `/app-sw.js fetched from build B ${update.swHits.length} time(s) after the resume`));
  checks.push(makeCheck(`${engine}:controllerchange-without-reload`, update.state.controllerChanges >= 1 && !update.reloadedOnClaim && update.state.marker === 'A',
    `controllerchange=${update.state.controllerChanges} ${update.claimedMs} ms after the resume; reloaded=${update.reloadedOnClaim}; marker still ${update.state.marker}`));
  await pollPage(page, () => window.__MAZER_GAME__?.scene.getScene('MenuScene')?.menuUpdateReadyShown === true, 'update row shown', { timeoutMs: 5000 }).catch(() => undefined);
  const closedState = await readMenuState(page);
  await shoot(page, shotsDir, `${engine}-1-visible-menu-badge`, shots);
  await openMenuPanel(page);
  const panelState = await readMenuState(page);
  await shoot(page, shotsDir, `${engine}-2-visible-menu-update-row`, shots);
  checks.push(makeCheck(`${engine}:row-and-badge-on-bare-menu`, closedState.updateShown && panelState.buttonTexts.includes('Update ready') && panelState.marker === 'A',
    `menuUpdateReadyShown=${closedState.updateShown}; panel rows=${JSON.stringify(panelState.buttonTexts)}`));

  // STAGE 2: the old page (A's code in memory) under B's worker. What do its lazy chunk URLs answer now?
  log.phase = `${engine}:visible:stale-chunks`;
  const chunkProbe = await page.evaluate(async (chunks) => {
    const cacheKeys = [];
    for (const name of await caches.keys()) {
      for (const request of await (await caches.open(name)).keys()) {
        cacheKeys.push(new URL(request.url).pathname);
      }
    }
    const results = [];
    for (const chunk of chunks) {
      if (chunk.a === null) {
        continue;
      }
      const url = `/assets/${chunk.a}`;
      let status = null;
      let contentType = null;
      let error = null;
      try {
        const response = await fetch(url);
        status = response.status;
        contentType = response.headers.get('content-type');
      } catch (caught) {
        error = String(caught?.message ?? caught);
      }
      results.push({ base: chunk.base, url, renamed: chunk.renamed, inCacheStorage: cacheKeys.includes(url), status, contentType, error });
    }
    return results;
  }, lazyChunks);
  const classified = chunkProbe.map((entry) => ({ ...entry, outcome: classifyChunkFetch(entry) }));

  // What the player sees: tap Help (its sheet is the helpMount chunk, loaded on demand).
  const helpBefore = await page.evaluate(() => ({
    rejections: window.__proofRejections.length,
    preloadErrors: window.__proofPreloadErrors.length
  }));
  const navigationsBeforeHelp = session.navigations.length;
  const helpRowPresent = panelState.buttonTexts.includes('Help');
  let helpOutcome = { tapped: false };
  if (helpRowPresent) {
    await tapButton(page, 'Help');
    // Whichever comes first: the page reloads, or the sheet is in the DOM (the launcher reports open while its chunk is
    // still loading, so it is not a signal); the timeout is the "dead tap" case.
    await waitFor(async () => session.navigations.length > navigationsBeforeHelp
      || await page.evaluate(() => document.querySelector('[class*="help" i], [data-mazer-help], [id*="help" i]') !== null).catch(() => false), { timeoutMs: 8000 });
    if (session.navigations.length > navigationsBeforeHelp) {
      await gameReady(page);
    }
    helpOutcome = await page.evaluate(() => {
      const scene = window.__MAZER_GAME__?.scene.getScene('MenuScene');
      return {
        tapped: true,
        launcherOpen: scene?.helpLauncher?.isOpen?.() === true,
        sheetInDom: document.querySelector('[class*="help" i], [data-mazer-help], [id*="help" i]') !== null,
        marker: window.__MAZER_OFFLINE_PROOF_BUILD__ ?? null,
        preloadErrors: window.__proofPreloadErrors.slice(),
        preloadErrorsKept: JSON.parse(sessionStorage.getItem('__proofPreloadErrorsKept') ?? '[]'),
        rejections: window.__proofRejections.slice()
      };
    }).catch((error) => ({ tapped: true, evaluateError: String(error.message).slice(0, 160) }));
    helpOutcome.reloaded = session.navigations.length > navigationsBeforeHelp;
  }
  await shoot(page, shotsDir, `${engine}-3-after-help-tap`, shots);
  const staleRenamed = classified.filter((entry) => entry.renamed);
  const staleBroken = staleRenamed.filter((entry) => entry.outcome !== 'ok');
  evidence[`${engine}:staleChunks`] = { chunks: classified, help: { rowPresent: helpRowPresent, ...helpOutcome, preloadErrorsBefore: helpBefore.preloadErrors } };
  // A fact-finding check: it PASSES when the probe ran and reports what it saw; the finding line says whether it broke.
  checks.push(makeCheck(`${engine}:stage2-stale-chunk-probe-ran`, classified.length > 0 && helpRowPresent,
    `${classified.length} lazy chunks probed; renamed by the deploy: ${staleRenamed.length}; not loadable after the claim: ${staleBroken.map((entry) => `${entry.base}=${entry.outcome}(${entry.status})`).join(', ') || 'none'}`));
  const helpDead = helpOutcome.tapped && !helpOutcome.reloaded && helpOutcome.launcherOpen !== true && !helpOutcome.sheetInDom;
  checks.push(makeCheck(`${engine}:help-tap-after-claim-is-never-dead`, !helpDead,
    `Help tap on the old page: sheet=${helpOutcome.sheetInDom} launcherOpen=${helpOutcome.launcherOpen} reloaded=${helpOutcome.reloaded} marker=${helpOutcome.marker} preload errors seen (kept across the reload)=${JSON.stringify(helpOutcome.preloadErrorsKept ?? [])}`));
  // The recovery only acts on a failed FETCH: the error this engine really raised must be one of the known wordings.
  const keptErrors = helpOutcome.preloadErrorsKept ?? helpOutcome.preloadErrors ?? [];
  checks.push(makeCheck(`${engine}:stale-help-error-is-a-recognised-fetch-failure`, keptErrors.length > 0 && keptErrors.every(isStaleChunkFetchMessage),
    `preload errors on the old page: ${JSON.stringify(keptErrors)}`));
  findings.push(`${engine} stage 2: after B's worker claimed the old page, its old lazy chunk URLs answered ${classified.map((entry) => `${entry.base}:${entry.outcome}${entry.status === null ? '' : `/${entry.status}`}${entry.inCacheStorage ? ' (still cached)' : ''}`).join(', ')}. Help tap: ${helpDead ? 'nothing happened (dead tap)' : helpOutcome.reloaded ? 'the page reloaded onto the new build' : 'the sheet opened'}.`);

  // The row's tap loads B (if the Help tap already reloaded onto B, this part is already proven by that reload).
  if (!helpOutcome.reloaded) {
    const state = await readMenuState(page);
    if (state.overlay === 'none' && state.mode === 'menu') {
      await openMenuPanel(page);
      log.phase = `${engine}:visible:tap-update`;
      const navigationsBeforeTap = session.navigations.length;
      await tapButton(page, 'Update ready');
      await waitForMarker(page, 'B');
      await gameReady(page);
      const after = await readMenuState(page);
      checks.push(makeCheck(`${engine}:row-tap-loads-b`, after.marker === 'B' && session.navigations.length > navigationsBeforeTap && !after.updateShown,
        `marker after tap=${after.marker}; rowShown after reload=${after.updateShown}`));
    }
  } else {
    await waitForMarker(page, 'B');
    await gameReady(page);
  }
  // On B, Help works (the chunk names now match the worker's precache).
  const bState = await readMenuState(page);
  if (bState.marker === 'B') {
    await openMenuPanel(page);
    await tapButton(page, 'Help');
    const opened = await pollPage(page, () => window.__MAZER_GAME__?.scene.getScene('MenuScene')?.helpLauncher?.isOpen?.() === true
      && document.querySelector('[class*="help" i], [data-mazer-help], [id*="help" i]') !== null, 'Help sheet open on B', { timeoutMs: 8000 }).then(() => true, () => false);
    await shoot(page, shotsDir, `${engine}-4-b-help-open`, shots);
    checks.push(makeCheck(`${engine}:help-opens-on-b`, opened, `Help sheet opened after the update: ${opened}`));
  }
  checks.push(makeCheck(`${engine}:visible-no-page-errors`, log.pageErrors.length === 0, `page errors: ${JSON.stringify(log.pageErrors.slice(0, 5))}`));
  await session.context.close();
};

const runHiddenAtMenu = async ({ browser, server, distA, distB, engine, checks }) => {
  const session = await prepareInstalledA({ browser, server, distA, label: `${engine}:hidden` });
  const { page } = session;
  const update = await deployBAndResume({ session, server, distB });
  const navigationsBefore = session.navigations.length;
  const hiddenAt = Date.now();
  await setVisibility(page, 'hidden');
  await waitForMarker(page, 'B');
  const reloadMs = Date.now() - hiddenAt;
  await gameReady(page);
  const after = await readMenuState(page);
  checks.push(makeCheck(`${engine}:hidden-at-menu-reloads-silently`, update.state.marker === 'A' && session.navigations.length > navigationsBefore && after.marker === 'B' && !after.updateShown,
    `row shown before hide=${update.state.updateShown}; reloaded onto ${after.marker} ${reloadMs} ms after hide, no tap; row after reload=${after.updateShown}`));
  await session.context.close();
};

const runMidRun = async ({ browser, server, distA, distB, engine, checks, findings, evidence, shotsDir, shots }) => {
  const session = await prepareInstalledA({ browser, server, distA, label: `${engine}:midrun` });
  const { page } = session;
  const started = await page.evaluate(() => window.__MAZER_QA__.startPlayMode());
  await playReady(page);
  const update = await deployBAndResume({ session, server, distB });
  await shoot(page, shotsDir, `${engine}-5-midrun-after-claim`, shots);
  const navigationsBefore = session.navigations.length;
  await setVisibility(page, 'hidden');
  // ABSENCE window (fixed on purpose): no reload may happen while hidden mid-run.
  await sleep(2500);
  await setVisibility(page, 'visible');
  await nextFrames(page);
  const afterHide = await readMenuState(page);
  checks.push(makeCheck(`${engine}:mid-run-shows-nothing-and-keeps-the-run`, started?.accepted === true && update.state.mode === 'play' && !update.state.updateShown
    && !update.state.buttonTexts.includes('Update ready') && session.navigations.length === navigationsBefore && afterHide.marker === 'A' && afterHide.mode === 'play',
  `mode at claim=${update.state.mode}; rowShown=${update.state.updateShown}; reloaded while hidden mid-run=${session.navigations.length > navigationsBefore}; marker=${afterHide.marker}`));
  // Help from the in-game pause (mid-run) after the claim: its chunk is gone too. A reload here would lose the run, so
  // the recovery must NOT reload; record what the player sees.
  let pauseHelp = { tapped: false };
  if (afterHide.buttonTexts.includes('Help')) {
    const navigationsBeforeHelp = session.navigations.length;
    const preloadErrorsBefore = await page.evaluate(() => window.__proofPreloadErrors.length);
    await tapButton(page, 'Help');
    // The import fails (preload error) or the sheet opens; then let any reload the recovery would start begin.
    await pollPage(page, (count) => window.__proofPreloadErrors.length > count
      || document.querySelector('[class*="help" i], [data-mazer-help], [id*="help" i]') !== null, 'pause Help settled', { arg: preloadErrorsBefore, timeoutMs: 8000 }).catch(() => undefined);
    await waitForQuietServer(server, { quietMs: 500 });
    await nextFrames(page);
    const state = await readMenuState(page);
    pauseHelp = {
      tapped: true,
      reloaded: session.navigations.length > navigationsBeforeHelp,
      sheet: await page.evaluate(() => window.__MAZER_GAME__?.scene.getScene('MenuScene')?.helpLauncher?.isOpen?.() === true),
      mode: state.mode,
      marker: state.marker
    };
    checks.push(makeCheck(`${engine}:mid-run-help-failure-keeps-the-run`, !pauseHelp.reloaded && pauseHelp.marker === 'A' && pauseHelp.mode === 'play',
      `pause Help tap after the claim: reloaded=${pauseHelp.reloaded} sheet=${pauseHelp.sheet} mode=${pauseHelp.mode} marker=${pauseHelp.marker}`));
    findings.push(`${engine} mid-run: Help from the in-game pause after the claim ${pauseHelp.sheet ? 'opened' : 'shows no sheet (its chunk is gone and a reload would lose the run)'}; the Update ready row waits at the main menu.`);
  }
  evidence[`${engine}:midRunPauseHelp`] = pauseHelp;
  // Back to the menu through the pause sheet's "Main menu" row when it is on screen, else the scene's own enterMenuMode.
  const beforeHome = await readMenuState(page);
  if (beforeHome.buttonTexts.includes('Main menu')) {
    await tapButton(page, 'Main menu');
    await pollPage(page, () => window.__MAZER_GAME__?.scene.getScene('MenuScene')?.mode === 'menu', 'back at the menu', { timeoutMs: 5000 }).catch(() => undefined);
  }
  if ((await readMenuState(page)).mode !== 'menu') {
    await page.evaluate(() => window.__MAZER_GAME__.scene.getScene('MenuScene').enterMenuMode());
  }
  await pollPage(page, () => {
    const scene = window.__MAZER_GAME__?.scene.getScene('MenuScene');
    return scene?.mode === 'menu' && scene.menuUpdateReadyShown === true;
  }, 'row ready back at the menu', { timeoutMs: 10_000 }).catch(() => undefined);
  await waitForStableButtons(page);
  const atMenu = await readMenuState(page);
  await shoot(page, shotsDir, `${engine}-6-midrun-back-at-menu-badge`, shots);
  await openMenuPanel(page);
  const panel = await readMenuState(page);
  await shoot(page, shotsDir, `${engine}-7-midrun-back-at-menu-row`, shots);
  checks.push(makeCheck(`${engine}:row-appears-back-at-menu`, atMenu.mode === 'menu' && atMenu.updateShown && panel.buttonTexts.includes('Update ready'),
    `mode=${atMenu.mode} rowShown=${atMenu.updateShown} rows=${JSON.stringify(panel.buttonTexts)}`));
  if (panel.buttonTexts.includes('Update ready')) {
    await tapButton(page, 'Update ready');
    await waitForMarker(page, 'B');
    // The marker is set before the menu scene exists on the new page; read the state once B has booted.
    await gameReady(page);
    const after = await readMenuState(page);
    checks.push(makeCheck(`${engine}:mid-run-row-tap-loads-b`, after.marker === 'B', `marker after tap=${after.marker}`));
  }
  await session.context.close();
};

// ---------------------------------------------------------------------------

const ENGINES = { chromium, webkit };

const runEngine = async ({ engine, server, distA, distB, checks, findings, evidence, shotsDir, shots, lazyChunks, log }) => {
  let browser;
  try {
    browser = await ENGINES[engine].launch({ headless: true });
  } catch (error) {
    checks.push(makeCheck(`${engine}:browser-launch`, false, String(error.message).split('\n')[0]));
    return;
  }
  try {
    // WebKit: find out first whether this build of it registers a service worker at all on this origin.
    if (engine === 'webkit') {
      const probe = await browser.newContext();
      const page = await probe.newPage();
      await page.goto(`${publicOrigin(server.port)}/favicon.ico`).catch(() => undefined);
      const support = await page.evaluate(() => ({ secure: window.isSecureContext, sw: 'serviceWorker' in navigator })).catch((error) => ({ error: String(error.message).slice(0, 160) }));
      await probe.close();
      evidence.webkitSupport = support;
      if (!support.sw) {
        findings.push(`webkit: not run. Playwright WebKit on this machine has no service worker on ${publicOrigin(server.port)} (${JSON.stringify(support)}); iOS behaviour stays unverified.`);
        return;
      }
    }
    const shared = { browser, server, distA, distB, engine, checks, findings, evidence, shotsDir, shots, lazyChunks };
    log(`[${engine}] resume within 60 s, then the online trigger ...`);
    await runResumeThrottleAndOnline(shared);
    log(`[${engine}] update while visible at the menu (+ stale chunks) ...`);
    await runVisibleAtMenu(shared);
    log(`[${engine}] update, then hidden at the menu ...`);
    await runHiddenAtMenu(shared);
    log(`[${engine}] update mid-run ...`);
    await runMidRun(shared);
  } catch (error) {
    checks.push(makeCheck(`${engine}:scenarios-completed`, false, String(error.message).split('\n')[0].slice(0, 300)));
  } finally {
    await browser.close().catch(() => {});
  }
};

const main = async () => {
  const args = parseUpdateProofArgs(process.argv.slice(2));
  const log = (message) => { if (!args.json) { console.log(message); } else { console.error(message); } };
  const workDir = mkdtempSync(join(tmpdir(), 'mazer-update-path-proof-'));
  const distA = args.distA === null ? join(workDir, 'build-a') : resolve(args.distA);
  const distB = args.distB === null ? join(workDir, 'build-b') : resolve(args.distB);
  const shotsDir = args.shotsDir === null ? null : resolve(args.shotsDir);
  if (shotsDir) {
    mkdirSync(shotsDir, { recursive: true });
  }
  const checks = [];
  const findings = [];
  const evidence = {};
  const shots = [];
  let server = null;
  try {
    if (args.distA === null) {
      log('Building A (marker A) ...');
      await buildVersion(distA, 'A');
      log('Building B (marker B) ...');
      await buildVersion(distB, 'B');
    }
    if (!existsSync(join(distA, 'app-sw.js')) || !existsSync(join(distB, 'app-sw.js'))) {
      throw new Error('Both builds must contain app-sw.js');
    }
    const lazyChunks = diffLazyChunks(readdirSync(join(distA, 'assets')), readdirSync(join(distB, 'assets')));
    evidence.lazyChunks = lazyChunks;
    checks.push(makeCheck('builds-differ-in-lazy-chunks', lazyChunks.length > 0 && lazyChunks.every((chunk) => chunk.a !== null && chunk.b !== null) && lazyChunks.some((chunk) => chunk.renamed),
      lazyChunks.map((chunk) => `${chunk.base}: ${chunk.a} -> ${chunk.b}`).join('; ')));
    server = await startServer(distA, args.port);
    evidence.origin = publicOrigin(server.port);
    for (const engine of args.engines) {
      await runEngine({ engine, server, distA, distB, checks, findings, evidence, shotsDir, shots, lazyChunks, log });
    }
  } finally {
    if (server) { await server.close().catch(() => {}); }
    if (!args.keep && args.distA === null) {
      rmSync(workDir, { recursive: true, force: true });
    }
  }

  const summary = summarizeChecks(checks);
  const report = {
    script: 'scripts/analysis/verify-update-path.mjs',
    card: 'MAZER-PWA-010',
    headlessOnly: true,
    notVerified: ['real phone or tablet', 'a really installed PWA (home screen)', 'iOS Safari / WebKit service-worker lifecycle on a device', 'a real OS hide/resume (visibility is simulated)', 'the production host mazer.fawxzzy.com'],
    summary,
    checks,
    findings,
    screenshots: shots,
    evidence
  };
  if (args.outFile) {
    mkdirSync(dirname(resolve(args.outFile)), { recursive: true });
    writeFileSync(resolve(args.outFile), `${JSON.stringify(report, null, 2)}\n`);
  }
  if (args.json) {
    console.log(JSON.stringify(report, null, 2));
  } else {
    console.log('');
    for (const check of checks) {
      console.log(`${check.pass ? 'PASS' : 'FAIL'}  ${check.id}\n      ${check.detail}`);
    }
    console.log(`\n${summary.passed}/${summary.total} checks passed`);
    console.log('\nFindings:');
    for (const finding of findings) { console.log(`  - ${finding}`); }
    if (shots.length > 0) { console.log(`\nScreenshots:\n${shots.map((path) => `  ${path}`).join('\n')}`); }
  }
  process.exitCode = summary.pass ? 0 : 1;
};

if (import.meta.url === pathToFileURL(process.argv[1] ?? '').href) {
  main().catch((error) => {
    console.error(error);
    process.exitCode = 2;
  });
}
