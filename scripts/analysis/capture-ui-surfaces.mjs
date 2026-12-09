import { execFileSync } from 'node:child_process';
import { writeFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { chromium } from 'playwright';
import {
  DEFAULT_BASE_URL,
  DEFAULT_PREVIEW_TIMEOUT_MS,
  REPO_ROOT,
  STACK_ROOT,
  ensureDir,
  normalizeBaseUrl,
  parseCliArgs,
  parseIntegerArg,
  resolveSessionId
} from '../visual/common.mjs';
import { launchPreviewServer, stopPreviewServer } from '../visual/preview-server.mjs';
import {
  assertVisualScreenContract,
  buildVisualScreenContract
} from '../visual/screen-contract.mjs';

const SCRIPT_PATH = fileURLToPath(import.meta.url);
const isDirectRun = process.argv[1] && resolve(process.argv[1]) === SCRIPT_PATH;

const RUNTIME_DIAGNOSTICS_ATTRIBUTE = 'data-mazer-runtime-diagnostics';
const VISUAL_DIAGNOSTICS_ATTRIBUTE = 'data-mazer-visual-diagnostics';
const STORAGE_KEY = 'mazer.game-toggles.v1';
const WRAP_TOPOLOGY_PROGRESSION_STORAGE_KEY = 'mazer.progression.v1:user:runtime-diagnostics-auth-fixture';
const DEFAULT_ARTIFACT_ROOT = resolve(STACK_ROOT, 'tmp', 'captures', 'mazer-ui-surfaces');
const DEFAULT_LABEL = 'ui-surfaces';
const DEFAULT_ROUTE = '/?content=core-only&theme=aurora&runtimeDiagnostics=1';
const DEFAULT_VIEWPORT = Object.freeze({ width: 405, height: 958 });
const DEFAULT_TRANSITION_VIEWPORTS = Object.freeze({
  initial: Object.freeze({ width: 360, height: 720 }),
  desktop: Object.freeze({ width: 1440, height: 900 }),
  endpoint: Object.freeze({ width: 405, height: 958 })
});
const DEFAULT_DEVICE_SCALE_FACTOR = 2;
const DEFAULT_TIMEOUT_MS = 30_000;
// L6: semanticAction/text of the one main-menu button (LEGACY_MENU_DROPDOWN_TOGGLE_ACTION in legacyMenuDropdown.ts).
export const MENU_DROPDOWN_TOGGLE_ACTION = 'Menu';
// These numeric values are the live Phaser aliases for the Precision Arcade
// registry. Keep this proof independent of stylesheet-only tokens so it
// validates the actual canvas material players see.
const EXPECTED_PLAYER_CORE_COLOR = 0x39f58a;
const EXPECTED_GOAL_CORE_COLOR = 0xff405d;
const EXPECTED_TRAIL_SHINE_COLOR = 0xf1faf6;
const EXPECTED_TRAIL_SHINE_EDGE_COLOR = 0xe9fff1;
const INLINE_STATE_TEXT_LABELS = Object.freeze([
  'High Contrast',
  'Camera Follow',
  'Control Style',
  'Smart Steering',
  'Reduce motion',
  'Haptics'
]);
// MAZER-ACCT-043: Mazer keeps no account screen. The forced signed-out state is the failure fallback of the hand-off
// (MenuScene buildAuthOverlay, drawn from legacyAccountStatusState.ts): the app icon, the MAZER kicker and Mazer title,
// ONE line or notice and ONE `Sign in` button (Auth Surface v2, 2026-11-15). The button is the only label the
// structure exposes.
const AUTH_EXPECTED_LABELS = Object.freeze([
  'Sign in'
]);

const buildExpectedTextLabelDescriptors = (expectedLabels) => (
  expectedLabels.map((expectedLabel) => ({
    allowStateSuffix: INLINE_STATE_TEXT_LABELS.includes(expectedLabel),
    expectedLabel
  }))
);

export const matchesExpectedTextLabel = (actualLabel, expectedLabel) => (
  actualLabel === expectedLabel
  || (
    INLINE_STATE_TEXT_LABELS.includes(expectedLabel)
    && typeof actualLabel === 'string'
    && actualLabel.startsWith(`${expectedLabel}: `)
    && actualLabel.slice(expectedLabel.length + 2).trim().length > 0
  )
);

const runNpmCommand = (args) => {
  if (process.platform === 'win32') {
    execFileSync('cmd.exe', ['/d', '/s', '/c', ['npm', ...args].join(' ')], {
      cwd: REPO_ROOT,
      stdio: 'inherit'
    });
    return;
  }

  execFileSync('npm', args, { cwd: REPO_ROOT, stdio: 'inherit' });
};

const getCommitSha = () => {
  try {
    return execFileSync('git', ['rev-parse', 'HEAD'], { cwd: REPO_ROOT, encoding: 'utf8' }).trim();
  } catch {
    return 'unknown';
  }
};

const isWorktreeDirty = () => {
  try {
    return execFileSync('git', ['status', '--porcelain'], { cwd: REPO_ROOT, encoding: 'utf8' }).trim().length > 0;
  } catch {
    return false;
  }
};

const readJsonAttribute = async (page, attribute) => page.evaluate((attr) => {
  const raw = document.documentElement.getAttribute(attr);
  if (!raw) {
    return null;
  }

  try {
    return JSON.parse(raw);
  } catch {
    return null;
  }
}, attribute);

export const readDiagnostics = async (page) => ({
  runtime: await readJsonAttribute(page, RUNTIME_DIAGNOSTICS_ATTRIBUTE),
  visual: await readJsonAttribute(page, VISUAL_DIAGNOSTICS_ATTRIBUTE)
});

// Richer variant used ONLY on the failure-explanation path (readDiagnostics'
// plain {runtime, visual} contract above is relied on by every passing
// caller and stays untouched). Missing, malformed-JSON, and
// present-but-wrong-shape (valid JSON that isn't a plain object -- e.g. the
// attribute holding a bare string or array) are genuinely different causes
// and are reported as such, instead of all three collapsing into the same
// `null`.
const readAttributePresence = async (page, attribute) => page.evaluate((attr) => {
  const raw = document.documentElement.getAttribute(attr);
  if (raw === null) {
    return { parsed: null, presence: 'absent' };
  }
  let parsed;
  try {
    parsed = JSON.parse(raw);
  } catch (error) {
    return { parseError: error instanceof Error ? error.message : String(error), parsed: null, presence: 'malformed-json' };
  }
  if (parsed === null || typeof parsed !== 'object' || Array.isArray(parsed)) {
    return { parsed: null, presence: 'invalid-shape' };
  }
  return { parsed, presence: 'present' };
}, attribute);

const readDiagnosticsPresence = async (page) => {
  const runtimeAttr = await readAttributePresence(page, RUNTIME_DIAGNOSTICS_ATTRIBUTE);
  const visualAttr = await readAttributePresence(page, VISUAL_DIAGNOSTICS_ATTRIBUTE);
  return {
    runtime: runtimeAttr.parsed,
    runtimePresence: runtimeAttr.presence,
    visual: visualAttr.parsed,
    visualPresence: visualAttr.presence
  };
};

// Defensive coercion for a diagnostics-supplied list: only a genuine array
// survives, and only its genuine-object entries are kept. A malformed
// payload (wrong type entirely, or an array mixed with non-object entries)
// must degrade to "no usable labels" here, never throw -- this is the exact
// same tolerance the browser-side waitForFunction predicates already give
// the identical field (each wrapped in try/catch, treating any shape error
// as "not ready yet"), so the failure-explaining path cannot disagree with
// the passing-path check about what counts as valid. See
// 'evaluateSurfaceReadiness tolerates malformed diagnostic shapes exactly
// like the browser-side predicates' in ui-surface-capture-script.test.mjs
// for the parity coverage.
const toTextLabelEntries = (textLabels) => (
  Array.isArray(textLabels)
    ? textLabels.filter((entry) => entry !== null && typeof entry === 'object')
    : []
);

const isFiniteBounds = (bounds) => (
  bounds
  && Number.isFinite(bounds.left)
  && Number.isFinite(bounds.right)
  && Number.isFinite(bounds.top)
  && Number.isFinite(bounds.bottom)
  && Number.isFinite(bounds.width)
  && Number.isFinite(bounds.height)
);

const isUsableInViewportBounds = (bounds, viewport, minimumSize = 16) => (
  isFiniteBounds(bounds)
  && Number.isFinite(viewport?.width)
  && Number.isFinite(viewport?.height)
  && bounds.width >= minimumSize
  && bounds.height >= minimumSize
  && bounds.left >= 0
  && bounds.top >= 0
  && bounds.right <= viewport.width
  && bounds.bottom <= viewport.height
);

// Pure, Node-side re-check used ONLY to explain a waitForSurface timeout --
// the actual wait above stays browser-side (page.waitForFunction, checked
// every animation frame) for speed. On timeout this re-evaluates the exact
// same clauses against one final diagnostics read so the thrown error can
// say WHICH clause was still false, instead of a single opaque "timed out"
// with no way to tell missing/malformed diagnostics apart from a wrong
// mode/overlay or unsettled play geometry. Mirrors
// evaluateAuthenticatedFixtureReadiness's clauses/failedClauses/state shape.
export const evaluateSurfaceReadiness = ({
  runtime = null,
  runtimePresence = runtime !== null ? 'present' : 'absent',
  visual = null,
  visualPresence = visual !== null ? 'present' : 'absent',
  expectedLabels = [],
  mode,
  overlay,
  requireSettledPlayGeometry = true
}) => {
  const board = visual?.board?.bounds;
  const actualMode = visual?.runtime?.mode ?? null;
  const actualOverlay = visual?.runtime?.overlay ?? null;
  // Starting a game changes the mode before the next layout publication.
  // Do not treat that transitional diagnostics frame as settled play UI.
  const playGeometrySettled = !requireSettledPlayGeometry
    || mode !== 'play'
    || overlay !== 'none'
    || (
      Number.isFinite(board?.left)
      && Number.isFinite(board?.top)
      && Number.isFinite(board?.right)
      && Number.isFinite(board?.bottom)
      && visual?.runtime?.playLifecycle?.inputLocked === false
    );
  const actualLabels = toTextLabelEntries(visual?.textLabels).map((entry) => entry.text);
  const missingLabels = expectedLabels.filter((expectedLabel) => (
    !actualLabels.some((actualLabel) => matchesExpectedTextLabel(actualLabel, expectedLabel))
  ));

  const clauses = {
    hasRuntimeDiagnostics: runtimePresence === 'present',
    hasVisualDiagnostics: visualPresence === 'present',
    modeMatches: actualMode === mode,
    overlayMatches: actualOverlay === overlay,
    playGeometrySettled,
    labelsPresent: missingLabels.length === 0
  };

  return {
    clauses,
    failedClauses: Object.entries(clauses).filter(([, passed]) => !passed).map(([clause]) => clause),
    ready: Object.values(clauses).every(Boolean),
    state: {
      actualLabels,
      actualMode,
      actualOverlay,
      board: board ?? null,
      expectedLabels,
      expectedMode: mode,
      expectedOverlay: overlay,
      inputLocked: visual?.runtime?.playLifecycle?.inputLocked ?? null,
      missingLabels,
      runtimePresence,
      visualPresence
    }
  };
};

const isPlaywrightTimeoutError = (error) => error instanceof Error && error.name === 'TimeoutError';

export const waitForSurface = async (page, {
  expectedLabels = [],
  mode,
  overlay,
  requireSettledPlayGeometry = true,
  timeoutMs = DEFAULT_TIMEOUT_MS
}) => {
  const throwSurfaceReadinessTimeout = async (cause, originalError) => {
    // The original timeout is the real failure being reported. Diagnosing
    // it is best-effort: if the diagnosis itself throws for any reason (a
    // future diagnostics-shape change this function hasn't been taught
    // about, a closed page, anything), that must become supplementary
    // evidence alongside the original error, never a replacement for it --
    // a broken failure reporter must not hide the failure it was trying to
    // report.
    let evidence;
    try {
      const diagnostics = await readDiagnosticsPresence(page);
      const evaluation = evaluateSurfaceReadiness({
        ...diagnostics,
        expectedLabels,
        mode,
        overlay,
        requireSettledPlayGeometry
      });
      evidence = {
        cause,
        clauses: evaluation.clauses,
        failedClauses: evaluation.failedClauses,
        lastState: evaluation.state,
        timeoutMs
      };
    } catch (diagnosisError) {
      evidence = {
        cause,
        diagnosisError: diagnosisError instanceof Error ? diagnosisError.message : String(diagnosisError),
        timeoutMs
      };
    }
    const error = new Error(
      `Surface readiness timed out: ${JSON.stringify(evidence)}`,
      originalError ? { cause: originalError } : undefined
    );
    error.code = 'SURFACE_READINESS_TIMEOUT';
    error.evidence = evidence;
    throw error;
  };

  try {
    await page.waitForFunction(
      ({ runtimeAttribute, visualAttribute, mode: expectedMode, overlay: expectedOverlay, requireSettledPlayGeometry }) => {
        const runtimeRaw = document.documentElement.getAttribute(runtimeAttribute);
        const visualRaw = document.documentElement.getAttribute(visualAttribute);
        if (!runtimeRaw || !visualRaw) {
          return false;
        }

        try {
          // Actually parse and shape-check runtimeRaw, not just require it
          // non-empty: this predicate's own decision only ever reads from
          // the parsed visual payload's nested .runtime, so a malformed
          // runtimeRaw (present but not valid JSON, or valid JSON that
          // isn't a plain object) previously passed straight through the
          // truthiness check above with its content never inspected --
          // disagreeing with evaluateSurfaceReadiness's own
          // hasRuntimeDiagnostics clause, which does require it parseable.
          // Reproduced: a broken '{broken', a bare '"not an object"', or
          // '[]'/'null' all satisfied the old check while every one of them
          // would report hasRuntimeDiagnostics: false on the failure path.
          const runtime = JSON.parse(runtimeRaw);
          if (runtime === null || typeof runtime !== 'object' || Array.isArray(runtime)) {
            return false;
          }
          const visual = JSON.parse(visualRaw);
          const board = visual?.board?.bounds;
          // Starting a game changes the mode before the next layout publication.
          // Do not capture that transitional diagnostics frame as active play UI.
          const playGeometrySettled = !requireSettledPlayGeometry
            || expectedMode !== 'play'
            || expectedOverlay !== 'none'
            || (
              Number.isFinite(board?.left)
              && Number.isFinite(board?.top)
              && Number.isFinite(board?.right)
              && Number.isFinite(board?.bottom)
              && visual?.runtime?.playLifecycle?.inputLocked === false
            );
          return visual?.runtime?.mode === expectedMode
            && visual?.runtime?.overlay === expectedOverlay
            && playGeometrySettled;
        } catch {
          return false;
        }
      },
      {
        runtimeAttribute: RUNTIME_DIAGNOSTICS_ATTRIBUTE,
        visualAttribute: VISUAL_DIAGNOSTICS_ATTRIBUTE,
         mode,
         overlay,
         requireSettledPlayGeometry
      },
      { timeout: timeoutMs }
    );
  } catch (error) {
    if (!isPlaywrightTimeoutError(error)) {
      throw error;
    }
    await throwSurfaceReadinessTimeout('mode-overlay-geometry', error);
  }
  if (expectedLabels.length > 0) {
    const expectedLabelDescriptors = buildExpectedTextLabelDescriptors(expectedLabels);
    try {
      await page.waitForFunction(
        ({ expected, visualAttribute }) => {
          const raw = document.documentElement.getAttribute(visualAttribute);
          if (!raw) {
            return false;
          }

          try {
            const visual = JSON.parse(raw);
            // Same tolerance as evaluateSurfaceReadiness's toTextLabelEntries
            // (that helper can't be imported across the page.evaluate
            // boundary, so this stays a parallel inline check, verified
            // to agree by a parity test) -- a non-array or malformed
            // textLabels degrades to "no labels yet", not a thrown error.
            const rawLabels = Array.isArray(visual?.textLabels) ? visual.textLabels : [];
            const labels = rawLabels
              .filter((entry) => entry !== null && typeof entry === 'object')
              .map((entry) => entry.text);
            return expected.every(({ allowStateSuffix, expectedLabel }) => labels.some((actualLabel) => (
              actualLabel === expectedLabel
              || (
                allowStateSuffix
                && typeof actualLabel === 'string'
                && actualLabel.startsWith(`${expectedLabel}: `)
                && actualLabel.slice(expectedLabel.length + 2).trim().length > 0
              )
            )));
          } catch {
            return false;
          }
        },
        {
          expected: expectedLabelDescriptors,
          visualAttribute: VISUAL_DIAGNOSTICS_ATTRIBUTE
        },
        { timeout: timeoutMs }
      );
    } catch (error) {
      if (!isPlaywrightTimeoutError(error)) {
        throw error;
      }
      await throwSurfaceReadinessTimeout('labels', error);
    }
  }
  return readDiagnostics(page);
};

const waitForVisualBuildSettled = async (page, { requireReadableTitle = false, timeoutMs = DEFAULT_TIMEOUT_MS } = {}) => {
  await page.waitForFunction(
    ({ requireReadableTitle: shouldRequireReadableTitle, visualAttribute }) => {
      const raw = document.documentElement.getAttribute(visualAttribute);
      if (!raw) {
        return false;
      }

      try {
        const visual = JSON.parse(raw);
        const drawStage = visual?.runtime?.generation?.drawStage;
        const drawSettled = drawStage?.complete === true || drawStage?.lifecyclePhase === 'settled';
        if (!drawSettled) {
          return false;
        }
        if (visual?.runtime?.mode === 'play') {
          return drawSettled && visual?.runtime?.playLifecycle?.inputLocked === false;
        }
        if (!shouldRequireReadableTitle || visual?.runtime?.mode !== 'menu' || visual?.runtime?.overlay !== 'none') {
          return true;
        }
        return visual?.title?.visible === true && visual?.title?.progressPercent >= 95;
      } catch {
        return false;
      }
    },
    {
      requireReadableTitle,
      visualAttribute: VISUAL_DIAGNOSTICS_ATTRIBUTE
    },
    { timeout: timeoutMs }
  );
};

const exerciseReducedMotionPreferenceChange = async (page, timeoutMs) => {
  const readPreference = async () => page.evaluate((visualAttribute) => {
    const raw = document.documentElement.getAttribute(visualAttribute);
    if (!raw) {
      return null;
    }
    try {
      const visual = JSON.parse(raw);
      return visual?.accessibility?.reducedMotion ?? null;
    } catch {
      return null;
    }
  }, VISUAL_DIAGNOSTICS_ATTRIBUTE);
  const waitForPreference = async (expected) => page.waitForFunction(
    ({ expectedReducedMotion, visualAttribute }) => {
      const raw = document.documentElement.getAttribute(visualAttribute);
      if (!raw) {
        return false;
      }
      try {
        return JSON.parse(raw)?.accessibility?.reducedMotion === expectedReducedMotion;
      } catch {
        return false;
      }
    },
    { expectedReducedMotion: expected, visualAttribute: VISUAL_DIAGNOSTICS_ATTRIBUTE },
    { timeout: timeoutMs }
  );

  const initial = await readPreference();
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await waitForPreference(true);
  const reduced = await readPreference();
  await page.emulateMedia({ reducedMotion: 'no-preference' });
  await waitForPreference(false);
  const restored = await readPreference();
  return { initial, reduced, restored };
};

const summarizeAuthenticatedFixtureButton = (button) => ({
  active: button ? button.active !== false : false,
  activeDeclared: typeof button?.active === 'boolean',
  geometry: button?.bounds ? {
    bottom: button.bounds.bottom ?? null,
    finite: isFiniteBounds(button.bounds),
    height: button.bounds.height ?? null,
    left: button.bounds.left ?? null,
    right: button.bounds.right ?? null,
    top: button.bounds.top ?? null,
    width: button.bounds.width ?? null
  } : { finite: false },
  iconOnly: button?.iconOnly === true,
  semanticAction: typeof button?.semanticAction === 'string' ? button.semanticAction : null,
  text: typeof button?.text === 'string' ? button.text : null
});

const findAuthenticatedFixtureAction = (buttons, semanticAction, fallbackText) => (
  buttons.find((button) => button?.semanticAction === semanticAction)
  ?? buttons.find((button) => (
    (button?.semanticAction === undefined || button?.semanticAction === null)
    && button?.text === fallbackText
  ))
  ?? null
);

export const evaluateAuthenticatedFixtureReadiness = ({ runtime = null, visual = null } = {}) => {
  const buttons = Array.isArray(visual?.buttons) ? visual.buttons : [];
  const start = findAuthenticatedFixtureAction(buttons, 'Start', 'Start');
  // L6 (Menu A): on the main menu Settings lives in the dropdown, so the one Menu button stands in for it.
  const settings = findAuthenticatedFixtureAction(buttons, 'Settings', 'Settings')
    ?? findAuthenticatedFixtureAction(buttons, MENU_DROPDOWN_TOGGLE_ACTION, MENU_DROPDOWN_TOGGLE_ACTION);
  const startState = summarizeAuthenticatedFixtureButton(start);
  const settingsState = summarizeAuthenticatedFixtureButton(settings);
  const clauses = {
    authenticated: runtime?.auth?.status === 'authenticated',
    menuMode: visual?.runtime?.mode === 'menu',
    noOverlay: visual?.runtime?.overlay === 'none',
    settingsAction: Boolean(settings)
      && settingsState.active
      && settingsState.iconOnly
      && settingsState.geometry.finite,
    startAction: Boolean(start)
      && startState.active
      && !startState.iconOnly
      && startState.geometry.finite
  };

  return {
    clauses,
    failedClauses: Object.entries(clauses)
      .filter(([, passed]) => !passed)
      .map(([clause]) => clause),
    ready: Object.values(clauses).every(Boolean),
    state: {
      authStatus: runtime?.auth?.status ?? null,
      buttons: {
        settings: settingsState,
        start: startState
      },
      mode: visual?.runtime?.mode ?? null,
      overlay: visual?.runtime?.overlay ?? null
    }
  };
};

export const waitForAuthenticatedFixtureReady = async (page, {
  now = () => Date.now(),
  pollIntervalMs = 50,
  readDiagnosticsFn = readDiagnostics,
  timeoutMs = DEFAULT_TIMEOUT_MS,
  waitFn = (delayMs) => page.waitForTimeout(delayMs)
} = {}) => {
  const startedAt = now();
  let evaluation;

  do {
    evaluation = evaluateAuthenticatedFixtureReadiness(await readDiagnosticsFn(page));
    if (evaluation.ready) {
      return evaluation;
    }
    if (now() - startedAt >= timeoutMs) {
      break;
    }
    await waitFn(Math.max(0, Math.min(pollIntervalMs, timeoutMs)));
  } while (true);

  const evidence = {
    clauses: evaluation.clauses,
    failedClauses: evaluation.failedClauses,
    lastState: evaluation.state,
    timeoutMs
  };
  const error = new Error(
    `Authenticated fixture readiness timed out: ${JSON.stringify(evidence)}`
  );
  error.code = 'AUTHENTICATED_FIXTURE_READINESS_TIMEOUT';
  error.evidence = evidence;
  throw error;
};

const findFirstVisibleHomeAction = (buttons, semanticAction) => (
  buttons.find((button) => button?.semanticAction === semanticAction) ?? null
);

export const evaluateStandaloneFirstVisibleHomeReadiness = ({
  accountSurface = null,
  beforeViewportRevision = null,
  diagnostics = null,
  interactions = [],
  standalone = false,
  viewport = null,
  viewportRevision = null
} = {}) => {
  const buttons = Array.isArray(diagnostics?.visual?.buttons) ? diagnostics.visual.buttons : [];
  const summarizeAction = (semanticAction) => summarizeAuthenticatedFixtureButton(
    findFirstVisibleHomeAction(buttons, semanticAction)
  );
  const actions = {
    account: summarizeAction('Account'),
    leaderboard: summarizeAction('Leaderboard'),
    settings: summarizeAction('Settings'),
    start: summarizeAction('Start')
  };
  const boardBounds = diagnostics?.visual?.board?.bounds;
  const clauses = {
    accountAction: actions.account.semanticAction === 'Account'
      && accountSurface?.active === true
      && accountSurface?.visible === true
      && accountSurface?.inputEnabled === true
      && isUsableInViewportBounds(accountSurface?.bounds, viewport),
    authenticated: diagnostics?.runtime?.auth?.status === 'authenticated',
    leaderboardAction: actions.leaderboard.active && actions.leaderboard.geometry.finite,
    mazeVisible: isFiniteBounds(boardBounds),
    menuMode: diagnostics?.visual?.runtime?.mode === 'menu',
    noInteractions: Array.isArray(interactions) && interactions.length === 0,
    noOverlay: diagnostics?.visual?.runtime?.overlay === 'none',
    settingsAction: actions.settings.active && actions.settings.iconOnly && actions.settings.geometry.finite,
    standalone,
    startAction: actions.start.active && !actions.start.iconOnly && actions.start.geometry.finite,
    titleReadable: diagnostics?.visual?.title?.visible === true
      && diagnostics.visual.title.progressPercent >= 95,
    viewportRevisionAdvanced: Number.isInteger(beforeViewportRevision)
      && Number.isInteger(viewportRevision)
      && viewportRevision === beforeViewportRevision + 1
  };

  return {
    clauses,
    failedClauses: Object.entries(clauses)
      .filter(([, passed]) => !passed)
      .map(([clause]) => clause),
    ready: Object.values(clauses).every(Boolean),
    state: {
      accountSurface,
      actions,
      authStatus: diagnostics?.runtime?.auth?.status ?? null,
      beforeViewportRevision,
      boardBounds: boardBounds ?? null,
      mode: diagnostics?.visual?.runtime?.mode ?? null,
      interactions: Array.isArray(interactions) ? interactions : null,
      overlay: diagnostics?.visual?.runtime?.overlay ?? null,
      standalone,
      title: diagnostics?.visual?.title ?? null,
      viewport,
      viewportRevision
    }
  };
};

const installStandaloneFirstVisibleHarness = async (page) => {
  await page.addInitScript(() => {
    const nativeMatchMedia = window.matchMedia.bind(window);
    window.__MAZER_FIRST_VISIBLE_INTERACTIONS__ = [];
    const recordInteraction = (event) => {
      if (event.isTrusted !== true) {
        return;
      }
      window.__MAZER_FIRST_VISIBLE_INTERACTIONS__.push({
        key: typeof event.key === 'string' ? event.key : null,
        type: event.type,
        x: Number.isFinite(event.clientX) ? event.clientX : null,
        y: Number.isFinite(event.clientY) ? event.clientY : null
      });
    };
    window.addEventListener('pointerdown', recordInteraction, true);
    window.addEventListener('keydown', recordInteraction, true);
    window.__MAZER_SIMULATED_HIDDEN__ = true;
    Object.defineProperty(document, 'hidden', {
      configurable: true,
      get: () => Boolean(window.__MAZER_SIMULATED_HIDDEN__)
    });
    Object.defineProperty(document, 'visibilityState', {
      configurable: true,
      get: () => window.__MAZER_SIMULATED_HIDDEN__ ? 'hidden' : 'visible'
    });
    Object.defineProperty(navigator, 'standalone', {
      configurable: true,
      get: () => true
    });
    window.matchMedia = (query) => {
      if (query !== '(display-mode: standalone)') {
        return nativeMatchMedia(query);
      }
      return {
        addEventListener: () => {},
        addListener: () => {},
        dispatchEvent: () => true,
        matches: true,
        media: query,
        onchange: null,
        removeEventListener: () => {},
        removeListener: () => {}
      };
    };
  });
};

const setStandaloneEquivalentVisibility = async (page, hidden) => {
  await page.evaluate((value) => {
    window.__MAZER_SIMULATED_HIDDEN__ = value;
    document.dispatchEvent(new Event('visibilitychange'));
  }, hidden);
};

const readStandaloneFirstVisibleHomeState = async (page, beforeViewportRevision) => {
  const [diagnostics, runtimeState] = await Promise.all([
    readDiagnostics(page),
    page.evaluate(() => {
      const scenes = window.__MAZER_GAME__?.scene?.getScenes?.(true) ?? [];
      const menuScene = scenes.find((scene) => Array.isArray(scene?.uiButtons));
      const accountButton = menuScene?.uiButtons?.find(
        (button) => button?.semanticAction === 'Account'
      );
      const accountBackground = accountButton?.background;
      const accountBounds = accountBackground?.getBounds?.();
      const root = document.documentElement;
      return {
        accountSurface: accountBackground && accountBounds ? {
          active: accountBackground.active === true,
          bounds: {
            bottom: accountBounds.bottom,
            height: accountBounds.height,
            left: accountBounds.left,
            right: accountBounds.right,
            top: accountBounds.top,
            width: accountBounds.width
          },
          inputEnabled: accountBackground.input?.enabled === true,
          visible: accountBackground.visible === true
        } : null,
        interactions: Array.isArray(window.__MAZER_FIRST_VISIBLE_INTERACTIONS__)
          ? [...window.__MAZER_FIRST_VISIBLE_INTERACTIONS__]
          : null,
        standalone: window.matchMedia('(display-mode: standalone)').matches
          || navigator.standalone === true,
        viewport: {
          height: root.clientHeight,
          width: root.clientWidth
        },
        viewportRevision: window.__MAZER_VIEWPORT_GEOMETRY__?.revision ?? null
      };
    })
  ]);
  return evaluateStandaloneFirstVisibleHomeReadiness({
    accountSurface: runtimeState.accountSurface,
    beforeViewportRevision,
    diagnostics,
    interactions: runtimeState.interactions,
    standalone: runtimeState.standalone,
    viewport: runtimeState.viewport,
    viewportRevision: runtimeState.viewportRevision
  });
};

const waitForStandaloneFirstVisibleHomeReady = async (page, {
  beforeViewportRevision,
  timeoutMs = DEFAULT_TIMEOUT_MS
}) => {
  const startedAt = Date.now();
  let evaluation;
  do {
    evaluation = await readStandaloneFirstVisibleHomeState(page, beforeViewportRevision);
    if (evaluation.ready) {
      return evaluation;
    }
    if (Date.now() - startedAt >= timeoutMs) {
      break;
    }
    await page.waitForTimeout(50);
  } while (true);

  const error = new Error(
    `Standalone first-visible home readiness timed out: ${JSON.stringify(evaluation)}`
  );
  error.code = 'STANDALONE_FIRST_VISIBLE_HOME_TIMEOUT';
  error.evidence = evaluation;
  throw error;
};

const resolveRoute = ({ authFixture, route = DEFAULT_ROUTE, label, mazeSeed }) => {
  const url = new URL(route, 'http://local.test');
  if (!url.searchParams.has('runtimeDiagnostics')) {
    url.searchParams.set('runtimeDiagnostics', '1');
  }
  if (typeof authFixture === 'string' && authFixture.length > 0) {
    url.searchParams.set('authFixture', authFixture);
  }
  if (typeof mazeSeed === 'string' && mazeSeed.length > 0) {
    url.searchParams.set('mazeSeed', mazeSeed);
  }
  if (!url.searchParams.has('v')) {
    url.searchParams.set('v', `${label}-${Date.now()}`);
  }

  return `${url.pathname}${url.search}`;
};

export const resolveCaptureTarget = ({
  authFixture,
  firstVisibleHomeOnly = false,
  label = DEFAULT_LABEL,
  mazeSeed,
  route = DEFAULT_ROUTE
} = {}) => {
  const resolvedAuthFixture = firstVisibleHomeOnly
    ? 'authenticated'
    : typeof authFixture === 'string' ? authFixture : undefined;

  return {
    authFixture: resolvedAuthFixture,
    route: resolveRoute({
      authFixture: resolvedAuthFixture,
      route,
      label,
      mazeSeed
    })
  };
};

const resolveRouteWithParams = (route, params) => {
  const url = new URL(route, 'http://local.test');
  for (const [key, value] of Object.entries(params)) {
    if (value === null || value === undefined) {
      url.searchParams.delete(key);
      continue;
    }
    url.searchParams.set(key, String(value));
  }

  return `${url.pathname}${url.search}`;
};

const parseViewport = (value) => {
  if (typeof value !== 'string') {
    return DEFAULT_VIEWPORT;
  }

  const match = value.match(/^(\d+)x(\d+)$/i);
  if (!match) {
    return DEFAULT_VIEWPORT;
  }

  return {
    width: Number.parseInt(match[1], 10),
    height: Number.parseInt(match[2], 10)
  };
};

// MAZER-MOTION-002: a real tap starts a short eased cover (Start, overlay open/close). Every capture or assertion that
// follows a real tap waits for it to finish, deterministically through the QA hook, instead of sleeping or relaxing a check.
// Without the QA surface (runtimeDiagnostics off) there is nothing to read, so this returns at once.
export const waitOutUiTransition = async (page, timeoutMs = 3000) => {
  try {
    // Phaser takes the pointer event on its next game step, so let two frames pass before reading the flag.
    await page.evaluate(() => new Promise((resolve) => {
      requestAnimationFrame(() => requestAnimationFrame(() => resolve(undefined)));
    }));
    await page.waitForFunction(
      () => window.__MAZER_QA__?.isUiTransitionActive?.() !== true,
      null,
      { timeout: timeoutMs }
    );
  } catch (error) {
    // A tap that hands off to another page (the Account button navigates to the portal) destroys the execution
    // context mid-wait: that is the hand-off working, not a cover left on screen, so it is not an error here.
    if (!/Execution context was destroyed|navigation/i.test(String(error?.message ?? error))) {
      throw error;
    }
  }
};

export const clickPoint = async (page, point, label) => {
  if (!point || !Number.isFinite(point.x) || !Number.isFinite(point.y)) {
    throw new Error(`Missing click point for ${label}.`);
  }

  await page.mouse.click(point.x, point.y);
  await waitOutUiTransition(page);
};

export const openOptionsOverlayViaQa = async (page, timeoutMs) => {
  await page.waitForFunction(
    () => Boolean(window.__MAZER_QA__?.openSettingsOverlay),
    {},
    { timeout: timeoutMs }
  );
  const result = await page.evaluate(() => {
    const api = window.__MAZER_QA__;
    return api?.openSettingsOverlay
      ? api.openSettingsOverlay()
      : {
          accepted: false,
          mode: null,
          overlay: null,
          reason: 'missing-qa-surface'
        };
  });
  if (result?.accepted !== true) {
    throw new Error(`Unable to open Settings through QA bridge: ${result?.reason ?? 'unknown'}`);
  }
  await page.waitForTimeout(Math.min(timeoutMs, 500));
};

const openPauseOverlayViaQa = async (page, timeoutMs) => {
  await page.waitForFunction(
    () => Boolean(window.__MAZER_QA__?.openPauseOverlay),
    {},
    { timeout: timeoutMs }
  );
  const result = await page.evaluate(() => {
    const api = window.__MAZER_QA__;
    return api?.openPauseOverlay
      ? api.openPauseOverlay()
      : {
          accepted: false,
          mode: null,
          overlay: null,
          reason: 'missing-qa-surface'
        };
  });
  if (result?.accepted !== true) {
    throw new Error(`Unable to open Pause through QA bridge: ${result?.reason ?? 'unknown'}`);
  }
  await page.waitForTimeout(Math.min(timeoutMs, 500));
};

const PLAY_TRAIL_SEED_MOVES = Object.freeze([
  'move_right',
  'move_down',
  'move_left',
  'move_up'
]);

const seedPlayTrailForVisualProof = async (
  page,
  { expectTrailShineEnabled = true, timeoutMs = DEFAULT_TIMEOUT_MS } = {}
) => {
  await page.waitForFunction(
    () => Boolean(window.__MAZER_QA__?.movePlayPlayer),
    {},
    { timeout: timeoutMs }
  );

  const result = await page.evaluate((moves) => {
    const api = window.__MAZER_QA__;
    if (!api?.movePlayPlayer) {
      return {
        accepted: false,
        move: null,
        reason: 'missing-qa-surface'
      };
    }

    const attempts = [];
    for (const move of moves) {
      const moveResult = api.movePlayPlayer(move);
      attempts.push({
        accepted: moveResult?.accepted === true,
        lifecycleLocked: moveResult?.lifecycleLocked === true,
        move,
        reason: moveResult?.reason ?? null
      });
      if (moveResult?.accepted === true) {
        return {
          accepted: true,
          move,
          reason: moveResult.reason ?? null,
          attempts
        };
      }
    }

    return {
      accepted: false,
      move: null,
      reason: 'no-cardinal-move-accepted',
      attempts
    };
  }, PLAY_TRAIL_SEED_MOVES);

  if (!result.accepted) {
    throw new Error(`Unable to seed play trail for visual proof: ${result.reason ?? 'unknown'}; attempts=${JSON.stringify(result.attempts ?? [])}`);
  }

  await page.waitForFunction(
    ({ expectTrailShineEnabled: expected, visualAttribute }) => {
      const raw = document.documentElement.getAttribute(visualAttribute);
      if (!raw) {
        return false;
      }

      try {
        const visual = JSON.parse(raw);
        return visual?.markerStyle?.trailShineEnabled === expected;
      } catch {
        return false;
      }
    },
    {
      expectTrailShineEnabled,
      visualAttribute: VISUAL_DIAGNOSTICS_ATTRIBUTE
    },
    { timeout: timeoutMs }
  );

  return result;
};

const captureSurface = async ({
  page,
  outputDir,
  expectedLabels = [],
  id,
  mode,
  overlay,
  route,
  skipWait = false,
  timeoutMs,
  viewport
}) => {
  const diagnostics = skipWait ? await readDiagnostics(page) : await waitForSurface(page, {
    expectedLabels,
    mode,
    overlay,
    timeoutMs
  });
  const screenContract = buildVisualScreenContract({
    expectedRoute: route,
    actualUrl: page.url(),
    expectedMode: mode,
    expectedOverlay: overlay,
    viewport,
    diagnostics: diagnostics.visual
  });
  assertVisualScreenContract(screenContract);
  const screenshotPath = resolve(outputDir, `${id}.png`);
  const nativeInputs = await page.$$eval('[data-mazer-auth-input]', (inputs) => inputs.map((input) => {
    const bounds = input.getBoundingClientRect();
    return {
      field: input.getAttribute('data-mazer-auth-input') ?? '',
      placeholder: input.getAttribute('placeholder') ?? '',
      valueLength: input.value.length,
      bounds: {
        bottom: bounds.bottom,
        height: bounds.height,
        left: bounds.left,
        right: bounds.right,
        top: bounds.top,
        width: bounds.width
      }
    };
  }));
  await page.evaluate(() => new Promise((resolvePaint) => {
    window.requestAnimationFrame(() => {
      window.requestAnimationFrame(resolvePaint);
    });
  }));
  await page.screenshot({ path: screenshotPath, fullPage: false });
  return {
    id,
    screenshotPath,
    diagnostics,
    nativeInputs,
    actualUrl: page.url(),
    screenContract
  };
};

const openAuthOverlayFromMenu = async (page, timeoutMs) => {
  let lastError = null;
  for (let attempt = 0; attempt < 3; attempt += 1) {
    const diagnostics = await readDiagnostics(page);
    const buttons = getMenuButtonPoints(diagnostics.visual);
    await clickPoint(page, buttons.login, 'Login');
    try {
      await waitForSurface(page, {
        expectedLabels: AUTH_EXPECTED_LABELS,
        mode: 'menu',
        overlay: 'auth',
        timeoutMs: Math.min(timeoutMs, 10_000)
      });
      return;
    } catch (error) {
      lastError = error;
      await page.waitForTimeout(150);
    }
  }
  throw lastError ?? new Error('Unable to open auth overlay from menu.');
};

const toSurfaceState = (capture) => ({
  mode: capture.diagnostics.visual?.runtime?.mode ?? capture.diagnostics.runtime?.surface?.mode,
  overlay: capture.diagnostics.visual?.runtime?.overlay ?? capture.diagnostics.runtime?.surface?.overlay,
  board: capture.diagnostics.visual?.board,
  layout: capture.diagnostics.visual?.layout,
  progressionBadge: capture.diagnostics.visual?.progressionBadge,
  title: capture.diagnostics.visual?.title,
  buttons: capture.diagnostics.visual?.buttons,
  overlayUi: capture.diagnostics.visual?.overlayUi,
  nativeInputs: capture.nativeInputs,
  textLabels: capture.diagnostics.visual?.textLabels,
  touchControls: capture.diagnostics.visual?.touchControls,
  screenContract: capture.screenContract
});

const waitForViewportGeometry = async (page, viewport, timeoutMs = DEFAULT_TIMEOUT_MS) => {
  await page.waitForFunction(
    ({ visualAttribute, width, height }) => {
      const raw = document.documentElement.getAttribute(visualAttribute);
      if (!raw) {
        return false;
      }

      try {
        const visual = JSON.parse(raw);
        const gameScale = window.__MAZER_GAME__?.scale;
        return visual?.viewport?.width === width
          && visual?.viewport?.height === height
          && gameScale?.width === width
          && gameScale?.height === height;
      } catch {
        return false;
      }
    },
    {
      visualAttribute: VISUAL_DIAGNOSTICS_ATTRIBUTE,
      width: viewport.width,
      height: viewport.height
    },
    { timeout: timeoutMs }
  );
};

const stableBoardDiagnostics = (board) => board ? {
  bounds: board.bounds ?? null,
  renderBounds: board.renderBounds ?? null,
  renderSafeInset: board.renderSafeInset ?? null,
  safeBounds: board.safeBounds ?? null,
  pathVisualStyle: board.pathVisualStyle ?? null,
  tileSize: board.tileSize ?? null,
  topCenterNotch: board.topCenterNotch ?? null
} : null;

const stableTransitionDiagnostics = (surface) => ({
  board: stableBoardDiagnostics(surface.board),
  layout: surface.layout ?? null,
  mode: surface.mode ?? null,
  overlay: surface.overlay ?? null,
  touchControls: surface.touchControls ?? null
});

const collectTransitionLayoutIssues = (surfaceId, surface, viewport) => [
  ...collectTextBoundsIssues(surfaceId, surface, viewport),
  ...collectNativeInputBoundsIssues(surfaceId, surface, viewport),
  ...collectTextOverlapIssues(surfaceId, surface)
];

const captureViewportTransition = async ({
  id,
  mode,
  overlay,
  page,
  route,
  timeoutMs,
  transition
}) => {
  const captureEndpoint = async (name, viewport) => {
    await page.setViewportSize(viewport);
    await waitForViewportGeometry(page, viewport, timeoutMs);
    // Auth and modal overlays intentionally freeze or lock gameplay. Their
    // viewport proof is ready when the requested surface and geometry are ready;
    // waiting for active gameplay settlement would make those valid states time out.
    if (overlay === 'none') {
      await waitForVisualBuildSettled(page, { timeoutMs });
    }
    const capture = await captureSurface({
      page,
      outputDir: transition.outputDir,
      expectedLabels: [],
      id: `${id}-transition-${name}`,
      mode,
      overlay,
      route,
      timeoutMs,
      viewport
    });
    const surface = toSurfaceState(capture);
    return {
      name,
      viewport,
      diagnostics: stableTransitionDiagnostics(surface),
      nativeInputs: surface.nativeInputs,
      layoutIssues: collectTransitionLayoutIssues(id, surface, viewport),
      screenshotPath: capture.screenshotPath
    };
  };

  const initial = await captureEndpoint('initial', transition.initial);
  const desktop = await captureEndpoint('desktop', transition.desktop);
  const restored = await captureEndpoint('restored', transition.initial);
  const endpoint = await captureEndpoint('endpoint', transition.endpoint);
  await page.setViewportSize(transition.initial);
  await waitForViewportGeometry(page, transition.initial, timeoutMs);
  if (overlay === 'none') {
    await waitForVisualBuildSettled(page, { timeoutMs });
  }

  return {
    initial,
    desktop,
    restored,
    endpoint,
    restoredDiagnosticsMatch: JSON.stringify(initial.diagnostics) === JSON.stringify(restored.diagnostics),
    layoutIssues: [initial, desktop, restored, endpoint]
      .flatMap((entry) => entry.layoutIssues.map((issue) => `${entry.name}:${issue}`))
  };
};

const seedPreferences = async (page, preferences) => {
  await page.addInitScript(({ storageKey, value }) => {
    window.localStorage.setItem(storageKey, JSON.stringify(value));
  }, {
    storageKey: STORAGE_KEY,
    value: preferences
  });
};

export const getVisualButtonPoint = (visual, text) => {
  const button = (visual?.buttons ?? []).find((entry) => entry?.text === text && isFiniteBounds(entry?.bounds));
  if (!button) {
    return null;
  }

  return {
    x: Math.round(button.bounds.centerX),
    y: Math.round(button.bounds.centerY)
  };
};

// L6 (Menu A): the main menu's Settings / Profile (semanticAction 'Account') / Leaderboard entries are rows of
// the dropdown behind the one Menu button. Returns the row's centre, opening the dropdown with a real click
// first when the row is not on screen yet. Anything already visible (e.g. the in-play Settings cog) is used as is.
export const revealMenuDropdownActionPoint = async (page, semanticAction, { timeoutMs = DEFAULT_TIMEOUT_MS } = {}) => {
  const findPoint = (visual) => {
    const button = (visual?.buttons ?? []).find((entry) => (
      (entry?.semanticAction === semanticAction || entry?.text === semanticAction)
      && entry?.active !== false
      && isFiniteBounds(entry?.bounds)
    ));
    return button ? { x: Math.round(button.bounds.centerX), y: Math.round(button.bounds.centerY) } : null;
  };
  let point = findPoint((await readDiagnostics(page)).visual);
  if (point) {
    return point;
  }
  const togglePoint = getVisualButtonPoint((await readDiagnostics(page)).visual, MENU_DROPDOWN_TOGGLE_ACTION);
  await clickPoint(page, togglePoint, MENU_DROPDOWN_TOGGLE_ACTION);
  const deadline = Date.now() + timeoutMs;
  while (!point && Date.now() < deadline) {
    point = findPoint((await readDiagnostics(page)).visual);
    if (!point) {
      await page.waitForTimeout(100);
    }
  }
  return point;
};

const hasVisualButton = (surface, text, { iconOnly = null } = {}) => (
  (surface?.buttons ?? []).some((button) => (
    button?.text === text
    && isFiniteBounds(button?.bounds)
    && (iconOnly === null || button?.iconOnly === iconOnly)
  ))
);

const getMenuButtonPoints = (visual) => ({
  login: getVisualButtonPoint(visual, 'Login') ?? {
    x: Math.round(visual?.layout?.centerButtonX ?? 0),
    y: Math.round(visual?.layout?.centerButtonY ?? 0)
  },
  start: getVisualButtonPoint(visual, 'Start') ?? {
    x: Math.round(visual?.layout?.leftButtonX ?? 0),
    y: Math.round(visual?.layout?.leftButtonY ?? 0)
  },
  options: getVisualButtonPoint(visual, 'Settings') ?? {
    x: Math.round(visual?.layout?.rightButtonX ?? 0),
    y: Math.round(visual?.layout?.rightButtonY ?? 0)
  }
});

const collectTextLabels = (surface) => (
  surface?.textLabels ?? surface?.diagnostics?.visual?.textLabels ?? []
).map((entry) => entry.text);

const collectTextLabelEntries = (surface) => (
  surface?.textLabels ?? surface?.diagnostics?.visual?.textLabels ?? []
);

const collectNativeInputEntries = (surface) => (
  surface?.nativeInputs ?? []
);

export const hasExpectedTextLabels = (actualLabels, expectedLabels) => (
  expectedLabels.every((expectedLabel) => (
    actualLabels.some((actualLabel) => matchesExpectedTextLabel(actualLabel, expectedLabel))
  ))
);

export const hasTextLabels = (surface, expectedLabels) => {
  const labels = collectTextLabels(surface);
  return hasExpectedTextLabels(labels, expectedLabels);
};

// The forced signed-out state is the failure fallback (MAZER-ACCT-043), restyled by Auth Surface v2 (2026-11-15): the
// MAZER kicker, the `Mazer` title, one line (`Sign in to play.` or a copy-matrix notice), ONE `Sign in` (or in-flight
// `Signing in…`) button, and still no account title, rail, legal row, password / sign-up wording or guest / skip /
// close / back action.
export const evaluateAuthStatusAnatomy = (surface) => {
  const labels = collectTextLabels(surface);
  const buttonTexts = (surface?.buttons ?? []).map((button) => button?.text);
  const failures = [];
  const retryCount = buttonTexts.filter((text) => text === 'Sign in' || text === 'Signing in…').length;
  if (retryCount !== 1) {
    failures.push(`retry-button-count=${retryCount}`);
  }
  if (buttonTexts.length !== retryCount) {
    failures.push('extra-buttons-present');
  }
  if (labels.some((label) => typeof label === 'string' && /^(welcome|welcome back|account)$/i.test(label))) {
    failures.push('account-title-or-marker-present');
  }
  if (labels.some((label) => typeof label === 'string' && /sign up|create account|log in|password|username|privacy|terms/i.test(label))) {
    failures.push('account-wording-present');
  }
  if (buttonTexts.some((text) => typeof text === 'string' && /guest|skip|later|close|back/i.test(text))) {
    failures.push('forbidden-guest-skip-close-or-back-action');
  }
  return { failures, pass: failures.length === 0 };
};

// Settings is ONE shared sheet (menu + pause, PR #386): a title, the Reduce Motion and Haptics rows, each with a description line under it (Trail Fade, Trail Shine and Animated Background were removed in MAZER-UI-026; the zoom slider on 2026-11-06) and,
// in the menu context, an Account section. Every label below is a row label in
// src/legacy-runtime/legacySettingsSheetPlan.ts; tests/reset/ui-surface-capture-script.test.mjs
// asserts each one still exists in buildLegacySettingsSheetModel, so a renamed or
// removed row fails a test instead of silently going stale here. The header
// affordance (Close pill / `Back to menu` row) is deliberately NOT listed: it is
// owned by the sheet header and changes independently of the rows.
// MAZER-UI-095/096: the `How to play` and Sound rows left the sheet for the Menu dropdown (legacyMenuRows.ts).
const OPTIONS_BASE_EXPECTED_LABELS = Object.freeze([
  'Reduce motion',
  'Haptics'
]);

// The Guide opened from the main-menu dropdown's Guide row (legacyGuideContent.ts, MAZER-UI-096).
// Title, one heading per guide row and the fixed `Got it` footer. Cross-checked
// against LEGACY_GUIDE_ROWS / LEGACY_GUIDE_TITLE / LEGACY_GUIDE_CLOSE_LABEL by the
// same test file.
const OPTIONS_GUIDE_EXPECTED_LABELS = Object.freeze([
  'How to play',
  'Goal',
  'Start',
  'You',
  'Move',
  'Your trail',
  'Wrap',
  'Switch',
  'Locked star',
  'Modes',
  'Online',
  'Menu',
  'Update',
  'Mail',
  'In a maze',
  'Sound',
  'Got it'
]);
const OPTIONS_GUIDE_OPEN_LABEL = 'Guide';
const OPTIONS_GUIDE_CLOSE_LABEL = 'Got it';
// The Guide body scrolls on a short viewport and rows scrolled out of the body
// are not painted, so only the fixed frame (title + `Got it` footer) is
// guaranteed everywhere; the full row set is required when the body fits.
const OPTIONS_GUIDE_FRAME_LABELS = Object.freeze([
  OPTIONS_GUIDE_EXPECTED_LABELS[0],
  OPTIONS_GUIDE_CLOSE_LABEL
]);
export const resolveOptionsGuideRequiredLabels = (surface) => (
  surface?.overlayUi?.scroll?.enabled === true
    ? OPTIONS_GUIDE_FRAME_LABELS
    : OPTIONS_GUIDE_EXPECTED_LABELS
);

// MAZER-UI-095: pausing opens the in-game Menu dropdown (legacyMenuRows.ts play rows), not the old Paused card.
// The rows are dropdown buttons (visual.buttons), not overlay text labels; the Settings row opens the trimmed
// sheet, whose toggles are asserted after a real click.
const PAUSE_MENU_EXPECTED_ROWS = Object.freeze([
  'Reset level',
  'Main menu',
  'Settings'
]);
// Zac 2026-12-09: Guide and Sound are icon chips in the header row (left of the X), published by their own names.
const PAUSE_MENU_EXPECTED_QUICK = Object.freeze([
  'Guide',
  'Sound'
]);
const waitForMenuRowLabels = async (page, rows, timeoutMs) => {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    const buttons = (await readDiagnostics(page)).visual?.buttons ?? [];
    const drawn = rows.every((row) => buttons.some((button) => (
      (button?.text === row || button?.semanticAction === row) && isFiniteBounds(button?.labelBounds)
    )));
    if (drawn) {
      return;
    }
    await page.waitForTimeout(100);
  }
  throw new Error(`In-game Menu rows did not finish drawing (timeout ${timeoutMs}ms).`);
};
const hasMenuRowButtons = (surface, rows) => rows.every((row) => (
  (surface?.buttons ?? surface?.diagnostics?.visual?.buttons ?? []).some((button) => (
    (button?.text === row || button?.semanticAction === row) && isFiniteBounds(button?.bounds)
  ))
));
const PAUSE_SETTINGS_EXPECTED_LABELS = Object.freeze([
  'Reduce motion',
  'Haptics'
]);

// Bottom of the Settings sheet (menu context, signed in). MAZER-UI-100 moved Reset
// progress and Sign out to the account page (reached from Profile), so the sheet
// ends on the Settings group and fits without scrolling on every supported phone.
// 'Haptics' is a Settings group row that is on screen at the bottom of the sheet.
// Cross-checked against buildLegacySettingsSheetModel('menu', { signedIn: true }).
const OPTIONS_BOTTOM_EXPECTED_LABELS = Object.freeze([
  'Haptics'
]);

const isAuthGatedMenuSurface = (surface) => (
  hasVisualButton(surface, 'Login')
  && !hasVisualButton(surface, 'Start')
);

const getPauseButtonPoint = (visual) => {
  const pause = visual?.touchControls?.controls?.pause;
  return pause
    ? { x: Math.round(pause.centerX), y: Math.round(pause.centerY) }
    : null;
};

// Clicks "Enter Endless" when the mode-select selector is open (a no-op when the tap was swallowed or play started).
// Look D (2026-11-25): the selector is a DOM layer over the canvas that opens centred on Endless; its Play button is
// [data-mode-select-play].
export const chooseEndlessIfModeSelectOpen = async (page, { timeoutMs = 700 } = {}) => {
  try {
    await page.waitForFunction((attribute) => {
      try {
        return JSON.parse(document.documentElement.getAttribute(attribute) ?? 'null')?.runtime?.overlay === 'mode-select';
      } catch {
        return false;
      }
    }, VISUAL_DIAGNOSTICS_ATTRIBUTE, { timeout: timeoutMs });
  } catch {
    return false;
  }
  // The sheet ignores taps for its input guard window (LEGACY_MODE_SELECT_INPUT_GUARD_MS = 250) after it opens.
  await page.waitForTimeout(350);
  const play = page.locator('[data-mode-select-play]:not([disabled])');
  try {
    await play.waitFor({ state: 'visible', timeout: 3_000 });
  } catch {
    return false;
  }
  await play.click();
  return true;
};

// The menu intro locks input for a short, timing-dependent window after a
// reload; a Start tap that lands inside it is ignored. Re-tap (bounded) until
// the app actually reports play mode, so a swallowed tap is not mistaken for a
// product failure. Fails loudly if play never starts.
export const clickStartUntilPlay = async (page, point, { attempts = 6, settleMs = 1500 } = {}) => {
  for (let attempt = 1; attempt <= attempts; attempt += 1) {
    await clickPoint(page, point, 'Start');
    // MAZER-MODE-002: Play opens the mode-select sheet; choose Endless (the only playable card) to start the run.
    await chooseEndlessIfModeSelectOpen(page);
    try {
      await page.waitForFunction((attribute) => {
        try {
          return JSON.parse(document.documentElement.getAttribute(attribute) ?? 'null')?.runtime?.mode === 'play';
        } catch {
          return false;
        }
      }, VISUAL_DIAGNOSTICS_ATTRIBUTE, { timeout: settleMs });
      return attempt;
    } catch {
      // Not in play yet: the tap was swallowed by the intro input lock; retry.
    }
  }
  throw new Error(`Start did not enter play mode after ${attempts} taps.`);
};

const clickVisualButton = async (page, label, timeoutMs) => {
  const diagnostics = await readDiagnostics(page);
  const point = getVisualButtonPoint(diagnostics.visual, label);
  if (!point) {
    throw new Error(`Missing ${label} control (timeout ${timeoutMs}ms).`);
  }
  await clickPoint(page, point, label);
};

// MAZER-UI-096: the Guide is a row of the main-menu dropdown, not of the Settings sheet. Leave Settings through its
// Back to menu row, then open the Guide through the real dropdown row (the same overlay hosts it).
const openGuideFromOptions = async (page, timeoutMs) => {
  await clickVisualButton(page, 'Back to menu', timeoutMs);
  await waitForSurface(page, { expectedLabels: [], mode: 'menu', overlay: 'none', timeoutMs });
  const guidePoint = await revealMenuDropdownActionPoint(page, OPTIONS_GUIDE_OPEN_LABEL, { timeoutMs });
  if (!guidePoint) {
    throw new Error(`Missing ${OPTIONS_GUIDE_OPEN_LABEL} menu row (timeout ${timeoutMs}ms).`);
  }
  await clickPoint(page, guidePoint, OPTIONS_GUIDE_OPEN_LABEL);
  await waitForSurface(page, {
    expectedLabels: OPTIONS_GUIDE_FRAME_LABELS,
    mode: 'menu',
    overlay: 'options',
    timeoutMs
  });
};

// Got it returns to the main menu it was opened from; Settings is reopened for the scroll-to-bottom capture.
const closeGuideToOptions = async (page, timeoutMs) => {
  await clickVisualButton(page, OPTIONS_GUIDE_CLOSE_LABEL, timeoutMs);
  await waitForSurface(page, { expectedLabels: [], mode: 'menu', overlay: 'none', timeoutMs });
  await openOptionsOverlayViaQa(page, timeoutMs);
  await waitForSurface(page, {
    expectedLabels: OPTIONS_BASE_EXPECTED_LABELS,
    mode: 'menu',
    overlay: 'options',
    timeoutMs
  });
};

// Overlay-exit controls the Settings sheet header may expose, in preference
// order: the sheet's own back affordance (`backChevron` diagnostics, the Close
// pill today) and the labelled buttons the header can carry instead (a
// `Back to menu` primary row in the menu context). Resolving through the live
// diagnostics keeps this proof independent of which one a given build ships.
const OVERLAY_EXIT_BUTTON_LABELS = Object.freeze(['Back to menu', 'Close']);

export const resolveOverlayExitPoint = (visual) => {
  const bounds = visual?.overlayUi?.backChevron;
  if (isFiniteBounds(bounds)) {
    return { x: Math.round(bounds.centerX), y: Math.round(bounds.centerY) };
  }
  for (const label of OVERLAY_EXIT_BUTTON_LABELS) {
    const point = getVisualButtonPoint(visual, label);
    if (point) {
      return point;
    }
  }
  return null;
};

const closeOverlayToMenu = async (page, timeoutMs) => {
  const diagnostics = await readDiagnostics(page);
  const point = resolveOverlayExitPoint(diagnostics.visual);
  if (!point) {
    throw new Error('Missing Back control for overlay close.');
  }

  await clickPoint(page, point, 'Back');
  await waitForSurface(page, { mode: 'menu', overlay: 'none', timeoutMs });
};

const createCheck = (id, passed, detail) => ({
  id,
  passed: passed === true,
  detail
});

// Chrome's "preloaded ... but not used within a few seconds" hint for the
// self-hosted UI font (index.html <link rel=preload>) fires only on a warm
// second navigation. This harness always makes one (the signed-out auth capture
// is followed by a reload under the authenticated fixture): the font is then
// already in the HTTP cache, the document's @font-face is satisfied without
// consuming the preload entry, and Chrome reports the preload as unused although
// the font loads and renders (document.fonts reports it loaded). Cold first loads
// are clean, and with the preload removed the hint disappears, so the preload
// itself is correct and stays: it moves the font fetch ahead of the large JS
// chunks on a real first visit. Only that one URL is ignored.
const isIgnorableConsoleMessage = (message) => (
  message.type === 'warning'
  && typeof message.text === 'string'
  && (
    message.text.includes('WebGL: CONTEXT_LOST_WEBGL')
    || (
      message.text.includes('preloaded using link preload but not used')
      && message.text.includes('/fonts/space-grotesk/space-grotesk-latin-wght-normal.woff2')
    )
  )
);

export const scrollOverlayToBottom = async (page, { timeoutMs = DEFAULT_TIMEOUT_MS } = {}) => {
  const before = await readDiagnostics(page);
  const scroll = before.visual?.overlayUi?.scroll;
  if (
    scroll?.enabled !== true
    || !Number.isFinite(scroll.maxOffset)
    || scroll.maxOffset <= 0
    || !isFiniteBounds(scroll.viewport)
  ) {
    return before;
  }

  const dragStartY = scroll.track.bottom - 2;
  const dragEndY = scroll.track.top + 2;
  const dragDistance = Math.max(1, dragStartY - dragEndY);
  const desktopViewport = (before.visual?.viewport?.width ?? 0) >= 720;
  if (desktopViewport) {
    await page.mouse.move(scroll.viewport.centerX, scroll.viewport.centerY);
    const wheelDelta = Math.max(scroll.maxOffset * 4, dragDistance);
    await page.mouse.wheel(0, wheelDelta);
    await page.mouse.wheel(0, wheelDelta);
    await page.waitForTimeout(200);
    const desktopAfter = await readDiagnostics(page);
    if ((desktopAfter.visual?.overlayUi?.scroll?.offset ?? 0) < scroll.maxOffset - 1) {
      throw new Error(`Desktop overlay wheel did not reach bottom: offset=${desktopAfter.visual?.overlayUi?.scroll?.offset ?? 0} max=${scroll.maxOffset}`);
    }
  } else {
    const dragCount = Math.max(1, Math.ceil(scroll.maxOffset / dragDistance));
    for (let index = 0; index < dragCount; index += 1) {
      await page.mouse.move(scroll.track.centerX, dragStartY);
      await page.mouse.down();
      await page.mouse.move(scroll.track.centerX, dragEndY, { steps: 8 });
      await page.mouse.up();
    }
  }
  await page.waitForFunction(
    ({ visualAttribute }) => {
      const raw = document.documentElement.getAttribute(visualAttribute);
      if (!raw) {
        return false;
      }

      try {
        const visual = JSON.parse(raw);
        const current = visual?.overlayUi?.scroll;
        return current?.enabled === true
          && Number.isFinite(current?.maxOffset)
          && Number.isFinite(current?.offset)
          && current.offset >= current.maxOffset - 1;
      } catch {
        return false;
      }
    },
    { visualAttribute: VISUAL_DIAGNOSTICS_ATTRIBUTE },
    { timeout: timeoutMs }
  );
  return readDiagnostics(page);
};

const collectTextBoundsIssues = (surfaceId, surface, viewport) => {
  if (surface?.skipped === true) {
    return [];
  }

  const tolerance = 1.5;
  return collectTextLabelEntries(surface)
    .flatMap((entry) => {
      const text = typeof entry?.text === 'string' ? entry.text.replace(/\s+/g, ' ').trim() : '';
      const label = text.length > 0 ? text : '<empty>';
      const bounds = entry?.bounds;
      if (!isFiniteBounds(bounds) || bounds.width <= 0 || bounds.height <= 0) {
        return [`${surfaceId}:${label}:missing-or-empty-bounds`];
      }
      const escaped = [];
      if (bounds.left < -tolerance) {
        escaped.push(`left=${bounds.left.toFixed(1)}`);
      }
      if (bounds.right > viewport.width + tolerance) {
        escaped.push(`right=${bounds.right.toFixed(1)}>${viewport.width}`);
      }
      if (bounds.top < -tolerance) {
        escaped.push(`top=${bounds.top.toFixed(1)}`);
      }
      if (bounds.bottom > viewport.height + tolerance) {
        escaped.push(`bottom=${bounds.bottom.toFixed(1)}>${viewport.height}`);
      }
      return escaped.length > 0 ? [`${surfaceId}:${label}:${escaped.join(',')}`] : [];
    });
};

const collectNativeInputBoundsIssues = (surfaceId, surface, viewport) => {
  if (surface?.skipped === true) {
    return [];
  }

  const tolerance = 1.5;
  return collectNativeInputEntries(surface)
    .flatMap((entry) => {
      const label = entry?.field || entry?.placeholder || '<input>';
      const bounds = entry?.bounds;
      if (!isFiniteBounds(bounds) || bounds.width <= 0 || bounds.height <= 0) {
        return [`${surfaceId}:${label}:missing-or-empty-native-bounds`];
      }
      const escaped = [];
      if (bounds.left < -tolerance) {
        escaped.push(`left=${bounds.left.toFixed(1)}`);
      }
      if (bounds.right > viewport.width + tolerance) {
        escaped.push(`right=${bounds.right.toFixed(1)}>${viewport.width}`);
      }
      if (bounds.top < -tolerance) {
        escaped.push(`top=${bounds.top.toFixed(1)}`);
      }
      if (bounds.bottom > viewport.height + tolerance) {
        escaped.push(`bottom=${bounds.bottom.toFixed(1)}>${viewport.height}`);
      }
      return escaped.length > 0 ? [`${surfaceId}:${label}:${escaped.join(',')}`] : [];
    });
};

const rectIntersectionArea = (a, b) => {
  if (!isFiniteBounds(a) || !isFiniteBounds(b)) {
    return 0;
  }

  const width = Math.max(0, Math.min(a.right, b.right) - Math.max(a.left, b.left));
  const height = Math.max(0, Math.min(a.bottom, b.bottom) - Math.max(a.top, b.top));
  return width * height;
};

const normalizeLabelText = (entry) => (
  typeof entry?.text === 'string' ? entry.text.replace(/\s+/g, ' ').trim() : ''
);

const collectTextOverlapIssues = (surfaceId, surface) => {
  if (surface?.skipped === true) {
    return [];
  }

  const entries = collectTextLabelEntries(surface)
    .filter((entry) => normalizeLabelText(entry).length > 0 && isFiniteBounds(entry?.bounds));
  const issues = [];
  for (let leftIndex = 0; leftIndex < entries.length; leftIndex += 1) {
    for (let rightIndex = leftIndex + 1; rightIndex < entries.length; rightIndex += 1) {
      const left = entries[leftIndex];
      const right = entries[rightIndex];
      const leftText = normalizeLabelText(left);
      const rightText = normalizeLabelText(right);
      const overlapArea = rectIntersectionArea(left.bounds, right.bounds);
      if (overlapArea <= 2) {
        continue;
      }

      const smallestArea = Math.max(1, Math.min(
        left.bounds.width * left.bounds.height,
        right.bounds.width * right.bounds.height
      ));
      const overlapRatio = overlapArea / smallestArea;
      if (overlapRatio < 0.08) {
        continue;
      }

      const sameText = leftText === rightText;
      const nearSamePosition = Math.abs(left.bounds.left - right.bounds.left) < 2
        && Math.abs(left.bounds.top - right.bounds.top) < 2;
      if (sameText && nearSamePosition) {
        continue;
      }

      issues.push(`${surfaceId}:${leftText}<->${rightText}:overlap=${overlapRatio.toFixed(2)}`);
    }
  }
  return issues;
};

export const collectMenuControlSpacingIssues = (surface) => {
  if (surface?.skipped === true || surface?.mode !== 'menu' || surface?.overlay !== 'none') {
    return [];
  }

  const playerLevel = surface.progressionBadge?.bounds;
  const settings = (surface.buttons ?? []).find((button) => button?.text === 'Settings' && button?.iconOnly === true);
  const issues = [];
  if (isFiniteBounds(playerLevel)) {
    issues.push('menu:player-level-glyph-visible');
  }
  if (!isFiniteBounds(settings?.bounds)) {
    issues.push('menu:missing-settings-control');
  } else if (settings.bounds.width < 36 || settings.bounds.height < 36) {
    issues.push(`menu:settings-target=${settings.bounds.width.toFixed(1)}x${settings.bounds.height.toFixed(1)}<36`);
  }
  return issues;
};

const collectProgressionBadgeGeometryIssues = (surfaceId, surface, viewport) => {
  if (surface?.skipped === true || surface?.overlay !== 'none' || surface?.mode !== 'play') {
    return [];
  }

  const badge = surface.progressionBadge?.bounds;
  const board = surface.board?.bounds;
  // The persistent corner badge was deliberately retired in favor of the
  // between-maze level announcer. Its diagnostics remain as null-compatible
  // legacy fields; absence is the expected current contract.
  if (!isFiniteBounds(badge)) {
    return [];
  }
  if (!isFiniteBounds(board)) {
    return [`${surfaceId}:missing-board-bounds`];
  }

  const issues = [];
  if (badge.left < -1 || badge.right > viewport.width + 1 || badge.top < -1 || badge.bottom > viewport.height + 1) {
    issues.push(`${surfaceId}:progression-badge-outside-viewport`);
  }

  if (badge.width > board.width + 1) {
    issues.push(`${surfaceId}:progression-badge-width=${badge.width.toFixed(1)}>board=${board.width.toFixed(1)}`);
  }
  const pause = surface.touchControls?.controls?.pause;
  if (isFiniteBounds(pause) && pause.left - badge.right < 8) {
    issues.push(`${surfaceId}:progression-badge-to-pause-gap=${(pause.left - badge.right).toFixed(1)}<8`);
  }
  return issues;
};

// The shared Settings sheet (pause since 2026-11-06, menu Settings since PR #386)
// is a fixed card whenever its body fits: its diagnostics report
// scroll.enabled=false with a null viewport (applyLegacySheetScroll clears the
// rail state). That is only accepted for a sheet surface (options or pause,
// bottom variants included) that still reports real card panel bounds. When the
// body does not fit the sheet scrolls and reports enabled=true, which falls
// through to the strict viewport/track/thumb requirements below. Any other
// surface keeps the strict scroll-viewport requirements.
export const isFixedCardWithoutScroll = (surfaceId, surface) => (
  /^(pause|options)(-bottom)?$/.test(String(surfaceId))
  && isFiniteBounds(surface?.overlayUi?.panel) === true
  && surface?.overlayUi?.scroll?.enabled !== true
  && (surface?.overlayUi?.scroll?.viewport ?? null) === null
);

const collectOverlayScrollAffordanceIssues = (surfaceId, surface) => {
  if (surface?.skipped === true || isFixedCardWithoutScroll(surfaceId, surface)) {
    return [];
  }

  const scroll = surface.overlayUi?.scroll;
  if (!scroll) {
    return [`${surfaceId}:missing-scroll-diagnostics`];
  }

  const requiredRects = scroll.enabled === true
    ? [
      ['viewport', scroll.viewport],
      ['track', scroll.track],
      ['thumb', scroll.thumb]
    ]
    : [['viewport', scroll.viewport]];
  const rectIssues = requiredRects.flatMap(([name, rect]) => {
    if (!isFiniteBounds(rect) || rect.width <= 0 || rect.height <= 0) {
      return [`${surfaceId}:${name}:missing-or-empty-scroll-rect`];
    }
    return [];
  });
  if (rectIssues.length > 0) {
    return rectIssues;
  }

  if (scroll.enabled !== true) {
    return [];
  }

  const trackContainsThumb = scroll.thumb.top >= scroll.track.top - 1.5
    && scroll.thumb.bottom <= scroll.track.bottom + 1.5
    && scroll.thumb.left >= scroll.track.left - 4
    && scroll.thumb.right <= scroll.track.right + 4;
  return trackContainsThumb
    ? []
    : [`${surfaceId}:thumb-outside-track`];
};

const collectOverlayScrollBottomIssues = (surfaceId, surface, expectedLabels) => {
  if (surface?.skipped === true) {
    return [];
  }

  const scroll = surface.overlayUi?.scroll;
  if (!scroll || !Number.isFinite(scroll.maxOffset) || !Number.isFinite(scroll.offset)) {
    return [`${surfaceId}:missing-scroll-bottom-diagnostics`];
  }
  if (scroll.enabled !== true && scroll.maxOffset === 0) {
    return hasTextLabels(surface, expectedLabels)
      ? []
      : [`${surfaceId}:non-scrollable-missing-labels=${expectedLabels.join(',')}`];
  }
  if (scroll.enabled !== true) {
    return [`${surfaceId}:missing-scroll-bottom-diagnostics`];
  }
  if (scroll.offset < scroll.maxOffset - 1) {
    return [`${surfaceId}:offset=${scroll.offset.toFixed(1)}<max=${scroll.maxOffset.toFixed(1)}`];
  }
  return hasTextLabels(surface, expectedLabels)
    ? []
    : [`${surfaceId}:missing-bottom-labels=${expectedLabels.join(',')}`];
};

const collectButtonLabelContainmentIssues = (surfaceId, surface) => (surface?.buttons ?? []).flatMap((button) => {
  if (button?.iconOnly === true) {
    return [];
  }
  if (!isFiniteBounds(button?.bounds) || !isFiniteBounds(button?.labelBounds)) {
    return [`${surfaceId}:${button?.text ?? 'unknown'}:missing-button-label-bounds`];
  }
  const edgeTolerance = 1.5;
  const issues = button.labelBounds.left < button.bounds.left - edgeTolerance
    || button.labelBounds.right > button.bounds.right + edgeTolerance
    || button.labelBounds.top < button.bounds.top - edgeTolerance
    || button.labelBounds.bottom > button.bounds.bottom + edgeTolerance
    ? [`${surfaceId}:${button.text}:label-outside-button`]
    : [];
  const horizontalInset = Math.max(10, Math.min(28, button.bounds.width * 0.1));
  const paddedActionLabels = new Set([
    'Account',
    'Create Account',
    'Forgot Password?',
    'Log out',
    'Login',
    'Menu',
    'Settings',
    'Reset',
    'Reset Progress',
    'Start'
  ]);
  if (paddedActionLabels.has(button.text) && (
    button.labelBounds.left < button.bounds.left + horizontalInset
    || button.labelBounds.right > button.bounds.right - horizontalInset
  )) {
    issues.push(`${surfaceId}:${button.text}:label-inside-padding`);
  }
  const actionLabels = new Set([
    'Account',
    'Back',
    'Create Account',
    'Forgot Password?',
    'Log out',
    'Login',
    'Sign in',
    'Try again',
    'Menu',
    'Settings',
    'Reset',
    'Reset Progress',
    'Start'
  ]);
  if (actionLabels.has(button.text)) {
    const buttonCenterY = (button.bounds.top + button.bounds.bottom) / 2;
    const labelCenterY = (button.labelBounds.top + button.labelBounds.bottom) / 2;
    if (Math.abs(labelCenterY - buttonCenterY) > 6) {
      issues.push(`${surfaceId}:${button.text}:label-center-delta=${(labelCenterY - buttonCenterY).toFixed(1)}`);
    }
  }
  return issues;
});

const collectButtonLabelFillIssues = (surfaceId, surface) => (surface?.buttons ?? []).flatMap((button) => {
  if (button?.iconOnly === true) {
    return [];
  }
  const actionLabels = new Set([
    'Account',
    'Create Account',
    'Forgot Password?',
    'Log out',
    'Login',
    'Sign in',
    'Try again',
    'Menu',
    'Settings',
    'Reset',
    'Reset Progress',
    'Start'
  ]);
  if (!actionLabels.has(button?.text)) {
    return [];
  }
  if (!isFiniteBounds(button?.bounds) || !Number.isFinite(button?.labelFontSize)) {
    return [`${surfaceId}:${button?.text ?? 'unknown'}:missing-button-label-font-size`];
  }
  const lengthRatio = button.text.length >= 12 ? 0.28 : button.text.length >= 8 ? 0.33 : 0.38;
  const minimumFontSize = Math.min(24, Math.floor(button.bounds.height * lengthRatio));
  return button.labelFontSize + 0.01 < minimumFontSize
    ? [`${surfaceId}:${button.text}:label-font-size=${button.labelFontSize}<${minimumFontSize}`]
    : [];
});

const collectOverlayScrollCueTextIssues = (surfaceId, surface) => {
  if (surface?.skipped === true || isFixedCardWithoutScroll(surfaceId, surface)) {
    return [];
  }
  const scroll = surface?.overlayUi?.scroll;
  const viewport = scroll?.viewport;
  const track = scroll?.track;
  if (!scroll || !isFiniteBounds(viewport)) {
    return [`${surfaceId}:missing-scroll-cue-diagnostics`];
  }
  if (scroll.enabled !== true) {
    return [];
  }
  if (!isFiniteBounds(track)) {
    return [`${surfaceId}:missing-scroll-cue-track`];
  }
  const cueBounds = {
    left: track.left - 5,
    right: track.right + 5,
    top: viewport.top,
    bottom: viewport.bottom
  };
  return collectTextLabelEntries(surface).flatMap((entry) => {
    const bounds = entry?.bounds;
    if (!isFiniteBounds(bounds) || bounds.bottom <= viewport.top || bounds.top >= viewport.bottom) {
      return [];
    }
    const overlapsCueGutter = bounds.right > cueBounds.left && bounds.left < cueBounds.right;
    const crossesTopCue = scroll.topFadeAlpha > 0
      && bounds.top <= cueBounds.top + 3
      && bounds.bottom >= cueBounds.top + 1;
    const crossesBottomCue = scroll.bottomFadeAlpha > 0
      && bounds.top <= cueBounds.bottom - 1
      && bounds.bottom >= cueBounds.bottom - 3;
    return overlapsCueGutter && (crossesTopCue || crossesBottomCue)
      ? [`${surfaceId}:${entry.text}:text-crosses-scroll-edge-cue`]
      : [];
  });
};

// The Guide is a sub-view of the Settings sheet (PR #386): `guidePanel` is the
// guide card and only exists while the Guide is open. The captured Guide surface
// must therefore report it, and every label on it except the header Close pill
// (which sits above the card by design) must stay inside the card. When the
// guide body scrolls (short viewports) rows scrolled entirely out of the card
// are masked, so only labels that overlap the card vertically are judged.
export const collectGuideTextContainmentIssues = (surfaceId, surface) => {
  if (!surface || surface.skipped === true) {
    return [];
  }
  const guide = surface.overlayUi?.guidePanel;
  if (!isFiniteBounds(guide)) {
    return [`${surfaceId}:missing-guide-panel-bounds`];
  }
  const scroll = surface.overlayUi?.scroll;
  const scrollViewport = scroll?.enabled === true && isFiniteBounds(scroll.viewport) ? scroll.viewport : null;
  return collectTextLabelEntries(surface)
    .filter((entry) => String(entry?.text ?? '') !== 'Close')
    .flatMap((entry) => {
      const bounds = entry?.bounds;
      if (!isFiniteBounds(bounds)) {
        return [`${surfaceId}:${entry?.text ?? 'unknown'}:missing-guide-label-bounds`];
      }
      if (scrollViewport !== null && (bounds.bottom <= guide.top || bounds.top >= guide.bottom)) {
        return [];
      }
      const edgeTolerance = 1.5;
      return bounds.left < guide.left - edgeTolerance
        || bounds.right > guide.right + edgeTolerance
        || bounds.top < guide.top - edgeTolerance
        || bounds.bottom > guide.bottom + edgeTolerance
        ? [`${surfaceId}:${entry.text}:outside-guide-panel`]
        : [];
    });
};

const seedTopologyFixture = async (page, fixture) => {
  if (fixture !== 'wrap-enabled') {
    return;
  }

  await page.addInitScript(({ storageKey }) => {
    window.localStorage.setItem(storageKey, JSON.stringify({
      version: 1,
      aiRunnerBaselineVersion: 3,
      updatedAt: null,
      tracks: {
        player: { targetComplexity: 70 },
        'ai-runner': { targetComplexity: 70 }
      }
    }));
  }, {
    storageKey: WRAP_TOPOLOGY_PROGRESSION_STORAGE_KEY
  });
};

const collectWrapTopologyDiagnosticIssues = (surfaceId, surface, { requirePairs = false } = {}) => {
  const maze = surface?.generation?.maze;
  if (maze?.source === 'menu-snapshot') {
    return [];
  }

  const diagnostics = maze?.wrapTopologyDiagnostics;
  if (!diagnostics) {
    return [`${surfaceId}:missing-wrap-topology-diagnostics`];
  }

  const issues = [];
  if (diagnostics.contractVersion !== 'legacy-wrap-topology-v1') {
    issues.push(`${surfaceId}:contract=${diagnostics.contractVersion ?? 'missing'}`);
  }
  if (diagnostics.graphPolicy !== 'playable-wrap-aware' || diagnostics.solutionPathPolicy !== 'direct-floor') {
    issues.push(`${surfaceId}:policies=${diagnostics.graphPolicy ?? 'missing'}/${diagnostics.solutionPathPolicy ?? 'missing'}`);
  }
  if (diagnostics.graphTopologyValid !== true) {
    issues.push(`${surfaceId}:graphTopologyValid=${diagnostics.graphTopologyValid ?? 'missing'}`);
  }
  if (diagnostics.horizontal?.requiredSatisfied !== true || diagnostics.vertical?.requiredSatisfied !== true) {
    issues.push(`${surfaceId}:requiredAxesUnsatisfied`);
  }
  if (requirePairs && ((diagnostics.horizontal?.pairCount ?? 0) < 1 || (diagnostics.vertical?.pairCount ?? 0) < 1)) {
    issues.push(`${surfaceId}:requiredPairs=${diagnostics.horizontal?.pairCount ?? 'missing'}/${diagnostics.vertical?.pairCount ?? 'missing'}`);
  }
  if ((diagnostics.horizontal?.unpairedEndpointCount ?? -1) !== 0 || (diagnostics.vertical?.unpairedEndpointCount ?? -1) !== 0) {
    issues.push(`${surfaceId}:unpairedEndpoints=${diagnostics.horizontal?.unpairedEndpointCount ?? 'missing'}/${diagnostics.vertical?.unpairedEndpointCount ?? 'missing'}`);
  }
  if ((diagnostics.cornerBorderFloorCount ?? -1) !== 0 || (diagnostics.inwardDisconnectedEndpointCount ?? -1) !== 0) {
    issues.push(`${surfaceId}:unsafeEndpoints=${diagnostics.cornerBorderFloorCount ?? 'missing'}/${diagnostics.inwardDisconnectedEndpointCount ?? 'missing'}`);
  }
  if (diagnostics.solutionRouteAudit?.validCompletedRoute !== true || diagnostics.solutionRouteAudit?.lowerBoundSatisfied !== true) {
    issues.push(`${surfaceId}:solutionRouteAuditFailed`);
  }
  return issues;
};

const collectCyberArcadeMaterialIssues = (surfaceId, surface) => {
  if (surface?.skipped === true) {
    return [];
  }

  const material = surface?.materialSystem;
  if (!material) {
    return [`${surfaceId}:missing-material-system`];
  }

  const issues = [];
  const expectedRoles = [
    'background',
    'maze',
    'path',
    'trail',
    'player',
    'title',
    'border',
    'button',
    'compass',
    'overlay'
  ];
  const missingRoles = expectedRoles.filter((role) => !material.surfaceRoles?.includes(role));
  if (material.version !== 'mazer-precision-arcade-material-v2') {
    issues.push(`${surfaceId}:version=${material.version ?? 'missing'}`);
  }
  if (material.iconTarget !== 'public/icons/mazer-app-icon.png') {
    issues.push(`${surfaceId}:iconTarget=${material.iconTarget ?? 'missing'}`);
  }
  if (material.iconQualityTargetVersion !== 'mazer-icon-quality-target-v3') {
    issues.push(`${surfaceId}:iconQualityTargetVersion=${material.iconQualityTargetVersion ?? 'missing'}`);
  }
  if (material.iconTargetSha256 !== '91764e546b8c1488b3d48baeda927ae18600b088178e190244fb9d8ce35e2440') {
    issues.push(`${surfaceId}:iconTargetSha256=${material.iconTargetSha256 ?? 'missing'}`);
  }
  if (missingRoles.length > 0) {
    issues.push(`${surfaceId}:missingRoles=${missingRoles.join(',')}`);
  }
  if (
    material.geometry?.fillAlignment !== 'integer-logical-pixels'
    || material.geometry?.strokeAlignment !== 'half-pixel-centered'
    || material.geometry?.backingScale !== 'dpr-aware-capped-2'
    || material.geometry?.sharedPanelBounds !== 'snapped-at-draw-boundary'
    || material.geometry?.textTextureResolution !== 1
    || material.geometry?.textTransformOwner !== 'game-canvas-only'
  ) {
    issues.push(`${surfaceId}:geometry=${JSON.stringify(material.geometry ?? null)}`);
  }
  return issues;
};

const buildSurfaceChecks = ({
  consoleMessages,
  includeOverlayBottom = true,
  pageErrors,
  preferenceFixture,
  reducedMotion = false,
  requirePlayTrailSeed = true,
  requireTopologyDiagnostics = true,
  requireWrapPairs = false,
  surfaces,
  viewport
}) => {
  const hasLabels = (surface, expectedLabels) => hasTextLabels(surface, expectedLabels);
  const hasLabelsAcross = (surfaceGroup, expectedLabels) => {
    const labels = surfaceGroup.flatMap((surface) => collectTextLabels(surface));
    return hasExpectedTextLabels(labels, expectedLabels);
  };
  const labelDetail = (surface) => collectTextLabels(surface)
    .join(', ');
  const authGated = surfaces.menu.authGated === true;
  const optionsBottomExpectedLabels = OPTIONS_BOTTOM_EXPECTED_LABELS;
  const textBoundsIssues = [
    ...collectTextBoundsIssues('menu', surfaces.menu, viewport),
    ...collectTextBoundsIssues('auth', surfaces.auth, viewport),
    ...collectTextBoundsIssues('options', surfaces.options, viewport),
    ...collectTextBoundsIssues('options-bottom', surfaces.optionsBottom, viewport),
    ...collectTextBoundsIssues('options-guide', surfaces.optionsGuide, viewport),
    ...collectTextBoundsIssues('play', surfaces.play, viewport),
    ...collectTextBoundsIssues('pause', surfaces.pause, viewport),
    ...collectTextBoundsIssues('pause-bottom', surfaces.pauseBottom, viewport)
  ];
  const nativeInputBoundsIssues = [
    ...collectNativeInputBoundsIssues('menu', surfaces.menu, viewport),
    ...collectNativeInputBoundsIssues('auth', surfaces.auth, viewport),
    ...collectNativeInputBoundsIssues('options', surfaces.options, viewport),
    ...collectNativeInputBoundsIssues('options-bottom', surfaces.optionsBottom, viewport),
    ...collectNativeInputBoundsIssues('options-guide', surfaces.optionsGuide, viewport),
    ...collectNativeInputBoundsIssues('play', surfaces.play, viewport),
    ...collectNativeInputBoundsIssues('pause', surfaces.pause, viewport),
    ...collectNativeInputBoundsIssues('pause-bottom', surfaces.pauseBottom, viewport)
  ];
  const textOverlapIssues = [
    ...collectTextOverlapIssues('menu', surfaces.menu),
    ...collectTextOverlapIssues('auth', surfaces.auth),
    ...collectTextOverlapIssues('options', surfaces.options),
    ...collectTextOverlapIssues('options-bottom', surfaces.optionsBottom),
    ...collectTextOverlapIssues('options-guide', surfaces.optionsGuide),
    ...collectTextOverlapIssues('play', surfaces.play),
    ...collectTextOverlapIssues('pause', surfaces.pause),
    ...collectTextOverlapIssues('pause-bottom', surfaces.pauseBottom)
  ];
  const controlSpacingIssues = [
    ...collectMenuControlSpacingIssues(surfaces.menu)
  ];
  const badgeGeometryIssues = [
    ...collectProgressionBadgeGeometryIssues('play', surfaces.play, viewport)
  ];
  const overlayScrollIssues = [
    ...collectOverlayScrollAffordanceIssues('options', surfaces.options),
    ...collectOverlayScrollAffordanceIssues('pause', surfaces.pause)
  ];
  const overlayScrollBottomIssues = includeOverlayBottom ? [
    ...collectOverlayScrollBottomIssues('options-bottom', surfaces.optionsBottom, optionsBottomExpectedLabels),
    ...collectOverlayScrollBottomIssues('pause-bottom', surfaces.pauseBottom, [])
  ] : [];
  const overlayScrollFadeTextIssues = [
    ...collectOverlayScrollCueTextIssues('options', surfaces.options),
    ...collectOverlayScrollCueTextIssues('options-bottom', surfaces.optionsBottom),
    ...collectOverlayScrollCueTextIssues('pause', surfaces.pause),
    ...collectOverlayScrollCueTextIssues('pause-bottom', surfaces.pauseBottom)
  ];
  const buttonLabelContainmentIssues = [
    ...collectButtonLabelContainmentIssues('menu', surfaces.menu),
    ...collectButtonLabelContainmentIssues('auth', surfaces.auth),
    ...collectButtonLabelContainmentIssues('options', surfaces.options),
    ...collectButtonLabelContainmentIssues('options-bottom', surfaces.optionsBottom),
    ...collectButtonLabelContainmentIssues('options-guide', surfaces.optionsGuide),
    ...collectButtonLabelContainmentIssues('play', surfaces.play),
    ...collectButtonLabelContainmentIssues('pause', surfaces.pause),
    ...collectButtonLabelContainmentIssues('pause-bottom', surfaces.pauseBottom)
  ];
  const buttonLabelFillIssues = [
    ...collectButtonLabelFillIssues('menu', surfaces.menu),
    ...collectButtonLabelFillIssues('auth', surfaces.auth),
    ...collectButtonLabelFillIssues('options', surfaces.options),
    ...collectButtonLabelFillIssues('options-bottom', surfaces.optionsBottom),
    ...collectButtonLabelFillIssues('play', surfaces.play),
    ...collectButtonLabelFillIssues('pause', surfaces.pause),
    ...collectButtonLabelFillIssues('pause-bottom', surfaces.pauseBottom)
  ];
  const guideTextContainmentIssues = [
    ...collectGuideTextContainmentIssues('options-guide', surfaces.optionsGuide)
  ];
  const wrapTopologyDiagnosticIssues = requireTopologyDiagnostics ? [
    ...collectWrapTopologyDiagnosticIssues('menu', surfaces.menu, { requirePairs: requireWrapPairs }),
    ...collectWrapTopologyDiagnosticIssues('play', surfaces.play, { requirePairs: requireWrapPairs })
  ] : [];
  const materialSystemIssues = Object.entries(surfaces).flatMap(([surfaceId, surface]) => (
    collectCyberArcadeMaterialIssues(surfaceId, surface)
  ));
  const menuTitle = surfaces.menu.title;
  const badgeFitIssues = [
    ['play', surfaces.play]
  ].flatMap(([id, surface]) => {
    const badge = surface.progressionBadge;
    if (!badge?.text) {
      return [];
    }
    const issues = badge.textFits !== true
      ? [`${id}:progressionBadge textFits=${badge.textFits}`]
      : [];
    const minimumFontSize = isFiniteBounds(badge.bounds)
      ? Math.min(15, Math.floor(badge.bounds.height * 0.21))
      : 13;
    if (!Number.isFinite(badge.textFontSize) || badge.textFontSize + 0.01 < minimumFontSize) {
      issues.push(`${id}:progressionBadge fontSize=${badge.textFontSize ?? 'missing'}<${minimumFontSize}`);
    }
    return issues;
  });
  const surfaceChecks = [
    createCheck(
      'menu-surface',
      surfaces.menu.mode === 'menu' && surfaces.menu.overlay === 'none',
      `menu mode=${surfaces.menu.mode ?? 'missing'} overlay=${surfaces.menu.overlay ?? 'missing'}`
    ),
    createCheck(
      'options-surface',
      surfaces.options.mode === 'menu' && surfaces.options.overlay === 'options',
      `options mode=${surfaces.options.mode ?? 'missing'} overlay=${surfaces.options.overlay ?? 'missing'}`
    ),
    createCheck(
      'auth-surface',
      surfaces.auth.captured === true
        ? surfaces.auth.mode === 'menu' && surfaces.auth.overlay === 'auth'
        : surfaces.auth.skipped === true,
      surfaces.auth.captured === true
        ? `auth mode=${surfaces.auth.mode ?? 'missing'} overlay=${surfaces.auth.overlay ?? 'missing'}`
        : `skipped=${surfaces.auth.skipped === true} reason=${surfaces.auth.reason ?? 'missing'}`
    ),
    createCheck(
      'play-surface',
      surfaces.play.mode === 'play' && surfaces.play.overlay === 'none',
      `play mode=${surfaces.play.mode ?? 'missing'} overlay=${surfaces.play.overlay ?? 'missing'}`
    ),
    createCheck(
      'pause-surface',
      surfaces.pause.mode === 'play' && surfaces.pause.overlay === 'pause',
      `pause mode=${surfaces.pause.mode ?? 'missing'} overlay=${surfaces.pause.overlay ?? 'missing'}`
    )
  ];
  const pathStyleSurfaceIds = ['menu', 'options', 'play', 'pause'];
  const pathStyleChecks = pathStyleSurfaceIds.map((id) => createCheck(
    `${id}-path-style`,
    surfaces[id].board?.pathVisualStyle === 'corridor',
    `${id} pathVisualStyle=${surfaces[id].board?.pathVisualStyle ?? 'missing'} expected=corridor`
  ));
  const trailShineChecks = ['menu', 'play'].map((id) => createCheck(
    `${id}-trail-shine-white`,
    !requirePlayTrailSeed || (
      surfaces[id].markerStyle?.trailShineColor === EXPECTED_TRAIL_SHINE_COLOR
      && surfaces[id].markerStyle?.trailShineEdgeColor === EXPECTED_TRAIL_SHINE_EDGE_COLOR
    ),
    requirePlayTrailSeed
      ? `shine=${surfaces[id].markerStyle?.trailShineColor ?? 'missing'} edge=${surfaces[id].markerStyle?.trailShineEdgeColor ?? 'missing'}`
      : 'skipped for focused topology proof'
  ));
  const playChecks = [
    createCheck(
      'play-player-green',
      surfaces.play.markerStyle?.playerCoreColor === EXPECTED_PLAYER_CORE_COLOR,
      `playerCoreColor=${surfaces.play.markerStyle?.playerCoreColor ?? 'missing'}`
    ),
    createCheck(
      'play-goal-red',
      surfaces.play.markerStyle?.goalCoreColor === EXPECTED_GOAL_CORE_COLOR,
      `goalCoreColor=${surfaces.play.markerStyle?.goalCoreColor ?? 'missing'}`
    ),
    createCheck(
      'play-stick-controls',
      surfaces.play.touchControls?.visible === true && surfaces.play.touchControls?.controlMode === 'stick',
      `visible=${surfaces.play.touchControls?.visible ?? 'missing'} controlMode=${surfaces.play.touchControls?.controlMode ?? 'missing'}`
    ),
    createCheck(
      'play-trail-shine-seeded-on',
      !requirePlayTrailSeed || surfaces.play.markerStyle?.trailShineEnabled === !reducedMotion,
      requirePlayTrailSeed
        ? `trailShineEnabled=${surfaces.play.markerStyle?.trailShineEnabled ?? 'missing'} expected=${!reducedMotion}`
        : 'skipped for focused topology proof'
    ),
    ...(reducedMotion ? [
      createCheck(
        'reduced-motion-rendering',
        surfaces.menu.markerStyle?.trailShineEnabled === false
          && surfaces.play.markerStyle?.trailShineEnabled === false
          && surfaces.play.hud?.compassSpinActive === false,
        `menuTrail=${surfaces.menu.markerStyle?.trailShineEnabled ?? 'missing'} playTrail=${surfaces.play.markerStyle?.trailShineEnabled ?? 'missing'} compassSpin=${surfaces.play.hud?.compassSpinActive ?? 'missing'}`
      )
    ] : [])
  ];
  const textChecks = [
    createCheck(
      'menu-text-labels',
      authGated
        ? hasLabels(surfaces.menu, ['Login']) && hasVisualButton(surfaces.menu, 'Settings', { iconOnly: true })
        : hasVisualButton(surfaces.menu, 'Start') && hasVisualButton(surfaces.menu, 'Settings', { iconOnly: true }),
      `labels=${labelDetail(surfaces.menu)}`
    ),
    createCheck(
      'menu-title-readable',
      menuTitle?.visible === true && menuTitle?.progressPercent >= 95,
      `visible=${menuTitle?.visible ?? 'missing'} progress=${menuTitle?.progressPercent ?? 'missing'}`
    ),
    createCheck(
      'options-text-labels',
      hasLabels(surfaces.options, OPTIONS_BASE_EXPECTED_LABELS)
        && !hasLabels(surfaces.options, ['Game Toggles', 'Maze Scale', 'Camera Scale']),
      `labels=${labelDetail(surfaces.options)}`
    ),
    createCheck(
      'options-guide-text-labels',
      !includeOverlayBottom
        ? surfaces.optionsGuide?.skipped === true
        : hasLabels(surfaces.optionsGuide, resolveOptionsGuideRequiredLabels(surfaces.optionsGuide)),
      !includeOverlayBottom
        ? 'skipped for viewport-transition proof'
        : `labels=${labelDetail(surfaces.optionsGuide)}`
    ),
    createCheck(
      'auth-text-labels',
      surfaces.auth.captured === true
        ? hasLabels(surfaces.auth, AUTH_EXPECTED_LABELS)
        : surfaces.auth.skipped === true,
      surfaces.auth.captured === true
        ? `labels=${labelDetail(surfaces.auth)}`
        : `skipped=${surfaces.auth.skipped === true} reason=${surfaces.auth.reason ?? 'missing'}`
    ),
    createCheck(
      'auth-welcome-anatomy',
      surfaces.auth.captured === true
        ? evaluateAuthStatusAnatomy(surfaces.auth).pass
        : surfaces.auth.skipped === true,
      surfaces.auth.captured === true
        ? `failures=${evaluateAuthStatusAnatomy(surfaces.auth).failures.join(',') || 'none'}`
        : `skipped=${surfaces.auth.skipped === true} reason=${surfaces.auth.reason ?? 'missing'}`
    ),
    createCheck(
      'options-bottom-account-action',
      !includeOverlayBottom
        ? surfaces.optionsBottom.skipped === true
        : hasLabels(surfaces.optionsBottom, optionsBottomExpectedLabels),
      !includeOverlayBottom
        ? 'skipped for viewport-transition proof'
        : authGated
        ? `skipped=${surfaces.optionsBottom.skipped === true}`
        : `labels=${labelDetail(surfaces.optionsBottom)}`
    ),
    createCheck(
      'fresh-session-defaults',
      preferenceFixture !== 'fresh' || !includeOverlayBottom || hasLabelsAcross(
        [surfaces.pause, surfaces.pauseBottom],
        [
          'Full maze view.',
          'Trail stays.',
          'Slow white shine.',
          'Moving background.',
          'Darker contrast.',
          'Shifts 1 tile at walls.',
          'Drag the stick to move.',
          'Move Speed',
          '30%'
        ]
      ),
      preferenceFixture !== 'fresh'
        ? 'not requested'
        : !includeOverlayBottom
        ? 'skipped for viewport-transition proof'
        : `pause=${labelDetail(surfaces.pause)}; pause-bottom=${labelDetail(surfaces.pauseBottom)}`
    ),
    createCheck(
      'play-settings-cog',
      isFiniteBounds(surfaces.play?.touchControls?.controls?.pause)
        && !hasLabels(surfaces.play, ['PAUSE', 'RESET']),
      `settingsCog=${isFiniteBounds(surfaces.play?.touchControls?.controls?.pause)}; labels=${labelDetail(surfaces.play)}`
    ),
    createCheck(
      'pause-text-labels',
      hasMenuRowButtons(surfaces.pause, PAUSE_MENU_EXPECTED_ROWS)
        && hasMenuRowButtons(surfaces.pause, PAUSE_MENU_EXPECTED_QUICK)
        && !hasLabels(surfaces.pause, ['Game Toggles'])
        && !hasLabels(surfaces.pause, ['GUIDE'])
        && (!includeOverlayBottom || hasLabels(surfaces.pauseBottom, PAUSE_SETTINGS_EXPECTED_LABELS)),
      `rows=${(surfaces.pause?.buttons ?? []).map((button) => button?.text).join(', ')}; labels=${labelDetail(surfaces.pause)}; settings-open=${includeOverlayBottom ? labelDetail(surfaces.pauseBottom) : 'skipped for viewport-transition proof'}`
    ),
    createCheck(
      'mobile-text-label-bounds',
      textBoundsIssues.length === 0,
      textBoundsIssues.length === 0 ? 'all active text labels stay inside viewport' : textBoundsIssues.join('; ')
    ),
    createCheck(
      'mobile-native-input-bounds',
      nativeInputBoundsIssues.length === 0,
      nativeInputBoundsIssues.length === 0 ? 'active native inputs stay inside viewport' : nativeInputBoundsIssues.join('; ')
    ),
    createCheck(
      'mobile-text-overlap',
      textOverlapIssues.length === 0,
      textOverlapIssues.length === 0 ? 'active text labels do not collide' : textOverlapIssues.join('; ')
    ),
    createCheck(
      'mobile-control-spacing',
      controlSpacingIssues.length === 0,
      controlSpacingIssues.length === 0 ? 'menu keeps the player level out of its header and exposes a 36px-or-larger Settings target' : controlSpacingIssues.join('; ')
    ),
    createCheck(
      'mobile-badge-text-fit',
      badgeFitIssues.length === 0,
      badgeFitIssues.length === 0 ? 'the active-play level glyph fits its chrome' : badgeFitIssues.join('; ')
    ),
    createCheck(
      'progression-badge-geometry',
      badgeGeometryIssues.length === 0,
      badgeGeometryIssues.length === 0 ? 'the active-play level glyph respects the maze width, viewport, and cog lane' : badgeGeometryIssues.join('; ')
    ),
    createCheck(
      'mobile-overlay-scroll-affordance',
      overlayScrollIssues.length === 0,
      overlayScrollIssues.length === 0 ? 'options and pause expose truthful scroll viewports and enabled rails' : overlayScrollIssues.join('; ')
    ),
    createCheck(
      'mobile-overlay-scroll-reachability',
      overlayScrollBottomIssues.length === 0,
      overlayScrollBottomIssues.length === 0 ? 'options and pause bottom controls are reached through real scroll input' : overlayScrollBottomIssues.join('; ')
    ),
    createCheck(
      'overlay-scroll-edge-cue-text-clearance',
      overlayScrollFadeTextIssues.length === 0,
      overlayScrollFadeTextIssues.length === 0 ? 'scroll edge cues stay clear of text' : overlayScrollFadeTextIssues.join('; ')
    ),
    createCheck(
      'button-label-containment',
      buttonLabelContainmentIssues.length === 0,
      buttonLabelContainmentIssues.length === 0 ? 'button labels remain inside their interactive chrome' : buttonLabelContainmentIssues.join('; ')
    ),
    createCheck(
      'button-label-fill',
      buttonLabelFillIssues.length === 0,
      buttonLabelFillIssues.length === 0 ? 'action labels fill their chrome while retaining padding' : buttonLabelFillIssues.join('; ')
    ),
    createCheck(
      'guide-text-containment',
      guideTextContainmentIssues.length === 0,
      guideTextContainmentIssues.length === 0 ? 'guide copy remains inside the guide panel' : guideTextContainmentIssues.join('; ')
    ),
    createCheck(
      'wrap-topology-diagnostics',
      wrapTopologyDiagnosticIssues.length === 0,
      !requireTopologyDiagnostics
        ? 'skipped for focused material and layout proof'
        : wrapTopologyDiagnosticIssues.length === 0
        ? 'generated menu/play topology is paired, connected, and route-lower-bound valid'
        : wrapTopologyDiagnosticIssues.join('; ')
    ),
    createCheck(
      'cyber-arcade-material-system',
      materialSystemIssues.length === 0,
      materialSystemIssues.length === 0
        ? 'all captured surfaces publish the icon-aligned material and pixel-geometry contract'
        : materialSystemIssues.join('; ')
    )
  ];
  const runtimeChecks = [
    createCheck(
      'console-clean',
      consoleMessages.length === 0,
      `${consoleMessages.length} console warnings/errors`
    ),
    createCheck(
      'page-errors-clean',
      pageErrors.length === 0,
      `${pageErrors.length} page errors`
    )
  ];

  return [
    ...surfaceChecks,
    ...pathStyleChecks,
    ...trailShineChecks,
    ...playChecks,
    ...textChecks,
    ...runtimeChecks
  ];
};

const buildViewportTransitionChecks = (transitions) => Object.entries(transitions ?? {}).flatMap(([surfaceId, transition]) => [
  createCheck(
    `${surfaceId}-transition-restored-diagnostics`,
    transition.restoredDiagnosticsMatch === true,
    transition.restoredDiagnosticsMatch === true
      ? 'canonical diagnostics restored after desktop transition'
      : 'canonical diagnostics changed after desktop transition'
  ),
  createCheck(
    `${surfaceId}-transition-layout`,
    transition.layoutIssues.length === 0,
    transition.layoutIssues.length === 0
      ? 'no text/input bounds or text collisions across transition endpoints'
      : transition.layoutIssues.join('; ')
  )
]);

const buildMarkdownReport = (summary) => {
  const checkRows = summary.checks
    .map((check) => `| ${check.id} | ${check.passed ? 'pass' : 'fail'} | ${check.detail.replace(/\|/g, '\\|')} |`)
    .join('\n');

  return [
    `# ${summary.label}`,
    '',
    `- Pass: ${summary.pass ? 'yes' : 'no'}`,
    `- Target: ${summary.targetUrl}`,
    `- Viewport: ${summary.viewport.width}x${summary.viewport.height} @ ${summary.deviceScaleFactor}x DPR`,
    `- Auth fixture: ${summary.authFixture ?? 'none'}`,
    `- Preference fixture: ${summary.preferenceFixture ?? 'seeded-proof-state'}`,
    `- Topology fixture: ${summary.topologyFixture ?? 'none'}`,
    `- Repo commit: ${summary.repo.commit}`,
    `- Dirty worktree: ${summary.repo.dirty ? 'yes' : 'no'}`,
    '',
    '## Checks',
    '',
    '| Check | Result | Detail |',
    '| --- | --- | --- |',
    checkRows,
    '',
    '## Screenshots',
    '',
    `![Menu](${summary.screenshots.menu})`,
    '',
    summary.screenshots.auth
      ? `![Auth](${summary.screenshots.auth})`
      : '_Auth capture skipped because the captured session is already authenticated._',
    '',
    summary.screenshots.options
      ? `![Settings](${summary.screenshots.options})`
      : '_Settings capture skipped because the menu is auth-gated in the captured session._',
    '',
    summary.screenshots.optionsBottom
      ? `![Settings bottom](${summary.screenshots.optionsBottom})`
      : '_Settings bottom capture skipped because the menu is auth-gated in the captured session._',
    '',
    summary.screenshots.optionsGuide
      ? `![Settings guide](${summary.screenshots.optionsGuide})`
      : '_Settings guide capture skipped for the viewport-transition proof._',
    '',
    `![Play](${summary.screenshots.play})`,
    '',
    `![Pause](${summary.screenshots.pause})`,
    '',
    `![Pause bottom](${summary.screenshots.pauseBottom})`,
    ''
  ].join('\n');
};

// The failure-path counterpart to buildMarkdownReport above -- same overall
// shape (a short fact list, then detail sections), extended rather than
// replaced, so a broken run still produces a report shaped like the one a
// reviewer already knows how to read instead of an unfamiliar new format.
export const buildFailureMarkdownReport = (failureSummary) => {
  const { failure } = failureSummary;
  const completedRows = failure.completedSteps.length > 0
    ? failure.completedSteps.map((step) => `- ${step}`).join('\n')
    : '_none_';
  const notRunRows = failure.notRunSteps.length > 0
    ? failure.notRunSteps.map((step) => `- ${step}`).join('\n')
    : '_none_';
  const evidenceBlock = failure.evidence
    ? `\`\`\`json\n${JSON.stringify(failure.evidence, null, 2)}\n\`\`\``
    : '_No structured expected-vs-observed evidence was attached to this error (it did not carry an `.evidence` field) -- see the raw error message/stack below instead._';

  return [
    `# ${failureSummary.label}`,
    '',
    '- Pass: no',
    '- Result: FAILED (harness did not complete)',
    `- Target: ${failureSummary.targetUrl}`,
    `- Failed step: ${failure.failedStep}`,
    `- Repo commit: ${failure.buildIdentity.commit}`,
    `- Dirty worktree: ${failure.buildIdentity.dirty ? 'yes' : 'no'}`,
    `- Console warnings/errors: ${failure.consoleMessages.length}`,
    `- Page errors: ${failure.pageErrors.length}`,
    '',
    '## Completed surfaces',
    '',
    completedRows,
    '',
    '## Not-run surfaces (never reached)',
    '',
    notRunRows,
    '',
    '## Failed step: expected vs. last observed',
    '',
    evidenceBlock,
    '',
    '## Error',
    '',
    `\`\`\`\n${failure.error.name ?? 'Error'}: ${failure.error.message}\n${failure.error.stack ?? ''}\n\`\`\``,
    '',
    failure.diagnosisError ? `_Diagnosing this failure also hit its own error and could not attach full evidence: ${failure.diagnosisError}_\n` : '',
    '## Failure screenshot',
    '',
    // Taken moments AFTER the expected-vs-observed evidence above was read
    // (the error still has to propagate out of waitForSurface and up to
    // this function's own catch block first) -- not a guaranteed
    // same-render-frame pairing, the same honest limit already noted for
    // the evidence-package screenshot/diagnostics pairing elsewhere in this
    // repo. A real, observed case of this gap: the evidence can show
    // overlay:'none' at the moment of timeout while the screenshot taken
    // slightly later already shows the overlay fully rendered, if the
    // underlying transition completed in between the two reads.
    failure.screenshotPath
      ? `_Captured shortly after the evidence above was read, not the same frame -- the page can visibly change in between (e.g. a transition finishing) while this remains the best available look at the failure state._\n\n![Failure state](${failure.screenshotPath})`
      : `_No failure screenshot could be captured${failure.screenshotError ? ` (${failure.screenshotError})` : ' (no page was available at the point of failure)'}._`,
    ''
  ].join('\n');
};

export const runUiSurfaceCapture = async (options = {}) => {
  const label = options.label ?? DEFAULT_LABEL;
  const sessionId = resolveSessionId(options.sessionId);
  const artifactRoot = resolve(options.artifactRoot ?? DEFAULT_ARTIFACT_ROOT);
  const outputDir = resolve(artifactRoot, sessionId);
  const baseUrl = normalizeBaseUrl(options.baseUrl ?? DEFAULT_BASE_URL);
  const transition = options.transition
    ? {
      ...DEFAULT_TRANSITION_VIEWPORTS,
      ...options.transition,
      outputDir
    }
    : null;
  const viewport = transition?.initial ?? options.viewport ?? DEFAULT_VIEWPORT;
  const deviceScaleFactor = options.deviceScaleFactor ?? DEFAULT_DEVICE_SCALE_FACTOR;
  const timeoutMs = options.timeoutMs ?? DEFAULT_TIMEOUT_MS;
  const firstVisibleHomeOnly = options.firstVisibleHomeOnly === true;
  const captureTarget = resolveCaptureTarget({
    authFixture: options.authFixture,
    firstVisibleHomeOnly,
    label,
    mazeSeed: options.mazeSeed,
    route: options.route
  });
  const { authFixture, route } = captureTarget;
  const preferenceFixture = typeof options.preferenceFixture === 'string' ? options.preferenceFixture : undefined;
  const topologyFixture = typeof options.topologyFixture === 'string' ? options.topologyFixture : undefined;
  const consoleMessages = [];
  const pageErrors = [];

  // Ordered plan for this specific invocation's config, used only to report
  // "not yet reached" steps on a genuine failure -- never to gate normal
  // execution, which stays exactly as it already was below.
  const plannedSteps = firstVisibleHomeOnly
    ? ['boot', 'initial-diagnostics', '01-standalone-first-visible-home', 'writing-report']
    : [
      'boot',
      'initial-diagnostics',
      ...(authFixture !== 'authenticated' ? ['02-auth'] : []),
      '01-menu',
      '02-options',
      ...(transition ? [] : ['02-options-bottom']),
      '03-play',
      '04-pause',
      ...(transition ? [] : ['04-pause-bottom']),
      'writing-report'
    ];
  const completedSteps = [];
  let currentStep = 'boot';
  // Hoisted out of the try block below so a failure-path screenshot can
  // still be attempted after an error inside it -- a plain `const page =`
  // declared inside try is not visible to a sibling catch block.
  let page = null;

  await ensureDir(outputDir);

  if (!options.skipBuild) {
    runNpmCommand(['run', 'build']);
  }

  const preview = options.useExistingServer
    ? null
    : await launchPreviewServer({
      requestedBaseUrl: baseUrl,
      previewTimeoutMs: options.previewTimeoutMs ?? DEFAULT_PREVIEW_TIMEOUT_MS
    });

  const resolvedBaseUrl = preview?.baseUrl ?? baseUrl;
  const targetUrl = new URL(route, resolvedBaseUrl).toString();
  const browser = await chromium.launch({ headless: options.headless !== false });

  try {
    const mobileViewport = viewport.width < 720;
    const context = await browser.newContext({
      deviceScaleFactor,
      hasTouch: transition ? false : mobileViewport,
      isMobile: transition ? false : mobileViewport,
      reducedMotion: options.reducedMotion ? 'reduce' : 'no-preference',
      viewport
    });
    page = await context.newPage();
    if (firstVisibleHomeOnly) {
      await installStandaloneFirstVisibleHarness(page);
    }
    page.on('console', (message) => {
      const entry = {
        type: message.type(),
        text: message.text()
      };
      if (['error', 'warning'].includes(entry.type) && !isIgnorableConsoleMessage(entry)) {
        consoleMessages.push(entry);
      }
    });
    page.on('pageerror', (error) => {
      pageErrors.push(error.message);
    });

    if (preferenceFixture !== 'fresh') {
      await seedPreferences(page, {
        controlMode: 'stick',
        darkMode: false,
        movementSpeed: 0.38,
        toggleCameraFollow: true
      });
    }
    await seedTopologyFixture(page, topologyFixture);

    await page.goto(targetUrl, { waitUntil: 'networkidle', timeout: timeoutMs });
    if (firstVisibleHomeOnly) {
      currentStep = 'initial-diagnostics';
      await page.waitForFunction(() => Number.isInteger(window.__MAZER_VIEWPORT_GEOMETRY__?.revision), null, {
        timeout: timeoutMs
      });
      const beforeViewportRevision = await page.evaluate(
        () => window.__MAZER_VIEWPORT_GEOMETRY__?.revision ?? null
      );
      await setStandaloneEquivalentVisibility(page, false);
      let readiness = await waitForStandaloneFirstVisibleHomeReady(page, {
        beforeViewportRevision,
        timeoutMs
      });
      await waitForVisualBuildSettled(page, {
        requireReadableTitle: true,
        timeoutMs
      });
      completedSteps.push('initial-diagnostics');
      currentStep = '01-standalone-first-visible-home';
      const menu = await captureSurface({
        page,
        outputDir,
        expectedLabels: [],
        id: '01-standalone-first-visible-home',
        mode: 'menu',
        overlay: 'none',
        route,
        skipWait: true,
        timeoutMs,
        viewport
      });
      readiness = await readStandaloneFirstVisibleHomeState(page, beforeViewportRevision);
      if (!readiness.ready) {
        const error = new Error(
          `Standalone first-visible home changed before capture completed: ${JSON.stringify(readiness)}`
        );
        error.code = 'STANDALONE_FIRST_VISIBLE_HOME_CHANGED';
        error.evidence = readiness;
        throw error;
      }
      completedSteps.push('01-standalone-first-visible-home');
      currentStep = 'writing-report';
      const checks = [
        ...Object.entries(readiness.clauses).map(([id, passed]) => createCheck(
          `standalone-first-visible-${id}`,
          passed,
          JSON.stringify(readiness.state)
        )),
        createCheck('console-clean', consoleMessages.length === 0, `${consoleMessages.length} console warnings/errors`),
        createCheck('page-errors-clean', pageErrors.length === 0, `${pageErrors.length} page errors`)
      ];
      const summary = {
        pass: checks.every((check) => check.passed),
        label,
        sessionId,
        targetUrl,
        viewport,
        deviceScaleFactor,
        authFixture,
        firstVisibleHomeOnly: true,
        interactionTransitions: readiness.state.interactions,
        repo: {
          commit: getCommitSha(),
          dirty: isWorktreeDirty()
        },
        screenshots: { menu: menu.screenshotPath },
        surfaces: { menu: toSurfaceState(menu) },
        readiness,
        checks,
        consoleMessages,
        pageErrors
      };
      const summaryPath = resolve(outputDir, 'summary.json');
      const reportPath = resolve(outputDir, 'report.md');
      summary.reportPath = reportPath;
      await writeFile(summaryPath, `${JSON.stringify(summary, null, 2)}\n`, 'utf8');
      await writeFile(reportPath, `${[
        '# Mazer standalone first-visible home proof',
        '',
        `- Result: ${summary.pass ? 'PASS' : 'FAIL'}`,
        `- Viewport: ${viewport.width}x${viewport.height} @ ${deviceScaleFactor}x DPR`,
        `- Viewport revision: ${readiness.state.beforeViewportRevision} -> ${readiness.state.viewportRevision}`,
        `- Interaction transitions: ${summary.interactionTransitions.length}`,
        `- Console warnings/errors: ${consoleMessages.length}`,
        `- Page errors: ${pageErrors.length}`,
        '',
        `![Standalone first-visible home](${summary.screenshots.menu})`,
        ''
      ].join('\n')}\n`, 'utf8');
      return { ...summary, summaryPath };
    }
    currentStep = 'initial-diagnostics';
    let initialDiagnostics;
    if (authFixture === 'authenticated') {
      await waitForAuthenticatedFixtureReady(page, { timeoutMs });
      await waitForVisualBuildSettled(page, {
        requireReadableTitle: true,
        timeoutMs
      });
      initialDiagnostics = await readDiagnostics(page);
    } else {
      // The signed-out auth gate intentionally freezes the game before its
      // ambient board build can settle. Wait for the auth surface itself;
      // requiring gameplay settlement here would contradict the product gate.
      initialDiagnostics = await waitForSurface(page, {
        expectedLabels: AUTH_EXPECTED_LABELS,
        mode: 'menu',
        overlay: 'auth',
        timeoutMs
      });
    }
    completedSteps.push(currentStep);
    const startsAtAuthOverlay = initialDiagnostics.visual?.runtime?.mode === 'menu'
      && initialDiagnostics.visual?.runtime?.overlay === 'auth';
    currentStep = '02-auth';
    const authSurface = startsAtAuthOverlay
      ? await (async () => {
        const captured = await captureSurface({
          page,
          outputDir,
          expectedLabels: AUTH_EXPECTED_LABELS,
          id: '02-auth',
          mode: 'menu',
          overlay: 'auth',
          route,
          timeoutMs,
          viewport
        });
        captured.transition = transition
          ? await captureViewportTransition({
            id: '02-auth', mode: 'menu', overlay: 'auth', page, route, timeoutMs, transition
        })
          : null;
        // Guest entry is not a product path. After preserving the signed-out
        // auth capture, reload under the existing diagnostics-only authenticated
        // fixture so the remaining menu/play surfaces can be inspected without
        // creating or mutating any provider account.
        const authenticatedUrl = new URL(targetUrl);
        authenticatedUrl.searchParams.set('runtimeDiagnostics', '1');
        authenticatedUrl.searchParams.set('authFixture', 'authenticated');
        await page.goto(authenticatedUrl.toString(), { waitUntil: 'domcontentloaded' });
        await waitForSurface(page, { mode: 'menu', overlay: 'none', timeoutMs });
        return captured;
      })()
      : {
        diagnostics: { runtime: null, visual: null },
        screenContract: null,
        screenshotPath: null,
        skipped: true,
        reason: 'already-authenticated'
      };
    if (startsAtAuthOverlay) {
      completedSteps.push('02-auth');
    }
    const reducedMotionToggle = options.reducedMotion
      ? null
      : await exerciseReducedMotionPreferenceChange(page, timeoutMs);
    // Restoring the operating-system motion preference redraws the canvas UI.
    // Wait for that redraw before inferring the guest Login/Start action from
    // the diagnostic surface or driving any route transition.
    await waitForVisualBuildSettled(page, {
      requireReadableTitle: true,
      timeoutMs
    });
    currentStep = '01-menu';
    const menu = await captureSurface({
      page,
      outputDir,
      expectedLabels: [],
      id: '01-menu',
      mode: 'menu',
      overlay: 'none',
      route,
      timeoutMs,
      viewport
    });
    const menuTransition = transition
      ? await captureViewportTransition({
        id: '01-menu', mode: 'menu', overlay: 'none', page, route, timeoutMs, transition
      })
      : null;
    completedSteps.push('01-menu');
    const authGatedMenu = isAuthGatedMenuSurface(menu.diagnostics.visual);
    const optionsBottomExpectedLabels = OPTIONS_BOTTOM_EXPECTED_LABELS;
    const currentMenuDiagnostics = transition ? await readDiagnostics(page) : menu.diagnostics;
    const menuButtons = getMenuButtonPoints(currentMenuDiagnostics.visual);
    await waitForVisualBuildSettled(page, { timeoutMs });
    let optionsBottomSurface = null;
    let optionsGuideSurface = null;
    currentStep = '02-options';
    const optionsSurface = await (async () => {
        await waitForVisualBuildSettled(page, { timeoutMs });
        const optionsCaptureExpectedLabels = [...OPTIONS_BASE_EXPECTED_LABELS];
        // The separate live-auth-persistence soak drives the real control.
        // This capture is a deterministic visual-state harness, so it uses the
        // existing diagnostics bridge for every fixture.
        await openOptionsOverlayViaQa(page, timeoutMs);
        const captured = await captureSurface({
          page,
          outputDir,
          expectedLabels: optionsCaptureExpectedLabels,
          id: '02-options',
          mode: 'menu',
          overlay: 'options',
          route,
          // A signed-out capture reloads through the deterministic authenticated
          // fixture before reaching Settings. Its diagnostics were already
          // authenticated and settled above, just like an explicitly requested
          // authenticated fixture, so read the surface directly and let the
          // report retain any label drift as a failed evidence clause.
          skipWait: authFixture === 'authenticated' || startsAtAuthOverlay,
          timeoutMs,
          viewport
        });
        captured.transition = transition
          ? await captureViewportTransition({
            id: '02-options', mode: 'menu', overlay: 'options', page, route, timeoutMs, transition
          })
          : null;
        // The Guide: open it through the real main-menu dropdown Guide row, capture
        // it, then return through its `Got it` footer and reopen Settings for the
        // scroll-to-bottom capture below (MAZER-UI-096).
        if (transition) {
          optionsGuideSurface = { diagnostics: { runtime: null, visual: null }, nativeInputs: [], screenContract: null, skipped: true };
        } else {
          currentStep = '02-options-guide';
          await openGuideFromOptions(page, timeoutMs);
          optionsGuideSurface = await captureSurface({
            page,
            outputDir,
            expectedLabels: OPTIONS_GUIDE_FRAME_LABELS,
            id: '02-options-guide',
            mode: 'menu',
            overlay: 'options',
            route,
            timeoutMs,
            viewport
          });
          await closeGuideToOptions(page, timeoutMs);
        }
        if (transition) {
          optionsBottomSurface = {
            diagnostics: { runtime: null, visual: null },
            nativeInputs: [],
            screenContract: null,
            skipped: true
          };
        } else {
          const optionsScrollResult = await scrollOverlayToBottom(page, { timeoutMs });
          currentStep = '02-options-bottom';
          optionsBottomSurface = optionsScrollResult.visual?.overlayUi?.scroll?.enabled === true
            ? await captureSurface({
              page,
              outputDir,
              expectedLabels: optionsBottomExpectedLabels,
              id: '02-options-bottom',
              mode: 'menu',
              overlay: 'options',
              route,
              skipWait: true,
              timeoutMs,
              viewport
            })
            : { ...captured, diagnostics: optionsScrollResult };
        }
        await closeOverlayToMenu(page, timeoutMs);
        return captured;
      })();
    completedSteps.push('02-options');
    if (!transition) {
      completedSteps.push('02-options-bottom');
      completedSteps.push('02-options-guide');
    }

    const playRoute = authGatedMenu
      ? resolveRouteWithParams(route, { authFixture: 'authenticated' })
      : route;
    await waitForVisualBuildSettled(page, { timeoutMs });
    await clickStartUntilPlay(page, menuButtons.start);
    await waitForVisualBuildSettled(page, { timeoutMs });
    const playTrailSeed = options.skipPlayTrailSeed
      ? {
        accepted: false,
        attemptedMoves: 0,
        reason: 'focused-topology-proof',
        skipped: true
      }
      : await seedPlayTrailForVisualProof(page, {
        expectTrailShineEnabled: !options.reducedMotion,
        timeoutMs
      });
    currentStep = '03-play';
    const play = await captureSurface({
      page,
      outputDir,
      expectedLabels: [],
      id: '03-play',
      mode: 'play',
      overlay: 'none',
      route: playRoute,
      timeoutMs,
      viewport
    });
    const playTransition = transition
      ? await captureViewportTransition({
        id: '03-play', mode: 'play', overlay: 'none', page, route: playRoute, timeoutMs, transition
      })
      : null;
    completedSteps.push('03-play');

    currentStep = '04-pause';
    await openPauseOverlayViaQa(page, timeoutMs);
    // The in-game Menu rows fade in one after another; capture once every row label is drawn (labelBounds set).
    await waitForMenuRowLabels(page, [...PAUSE_MENU_EXPECTED_ROWS, ...PAUSE_MENU_EXPECTED_QUICK], timeoutMs);
    const pause = await captureSurface({
      page,
      outputDir,
      expectedLabels: [],
      id: '04-pause',
      mode: 'play',
      overlay: 'pause',
      route: playRoute,
      timeoutMs,
      viewport
    });
    const pauseTransition = transition
      ? await captureViewportTransition({
        id: '04-pause', mode: 'play', overlay: 'pause', page, route: playRoute, timeoutMs, transition
      })
      : null;
    completedSteps.push('04-pause');
    currentStep = '04-pause-bottom';
    const pauseBottomSurface = transition
      ? { diagnostics: { runtime: null, visual: null }, nativeInputs: [], screenContract: null, skipped: true }
      : await (async () => {
        // Open the in-game Menu's Settings row with a real click so the bottom
        // capture proves the trimmed sheet's toggles render.
        const pauseSettingsPoint = getVisualButtonPoint(pause.diagnostics.visual, 'Settings');
        await clickPoint(page, pauseSettingsPoint, 'Pause Settings');
        await waitForSurface(page, {
          expectedLabels: PAUSE_SETTINGS_EXPECTED_LABELS,
          mode: 'play',
          overlay: 'pause',
          timeoutMs
        });
        await scrollOverlayToBottom(page, { timeoutMs });
        return captureSurface({
          page,
          outputDir,
          expectedLabels: [],
          id: '04-pause-bottom',
          mode: 'play',
          overlay: 'pause',
          route: playRoute,
          skipWait: true,
          timeoutMs,
          viewport
        });
      })();
    completedSteps.push('04-pause-bottom');
    currentStep = 'writing-report';

    const surfaces = {
      menu: {
        mode: menu.diagnostics.visual?.runtime?.mode ?? menu.diagnostics.runtime?.surface?.mode,
        overlay: menu.diagnostics.visual?.runtime?.overlay ?? menu.diagnostics.runtime?.surface?.overlay,
        board: menu.diagnostics.visual?.board,
        layout: menu.diagnostics.visual?.layout,
        markerStyle: menu.diagnostics.visual?.markerStyle,
        progressionBadge: menu.diagnostics.visual?.progressionBadge,
        menuAiProgressionBadge: menu.diagnostics.visual?.menuAiProgressionBadge,
        title: menu.diagnostics.visual?.title,
        generation: menu.diagnostics.runtime?.generation,
        buttons: menu.diagnostics.visual?.buttons,
        nativeInputs: menu.nativeInputs,
        textLabels: menu.diagnostics.visual?.textLabels,
        screenContract: menu.screenContract,
        authGated: authGatedMenu,
        authStatus: menu.diagnostics.runtime?.auth?.status ?? null,
        materialSystem: menu.diagnostics.visual?.materialSystem
      },
      auth: startsAtAuthOverlay ? {
        captured: true,
        mode: authSurface.diagnostics.visual?.runtime?.mode ?? authSurface.diagnostics.runtime?.surface?.mode,
        overlay: authSurface.diagnostics.visual?.runtime?.overlay ?? authSurface.diagnostics.runtime?.surface?.overlay,
        board: authSurface.diagnostics.visual?.board,
        layout: authSurface.diagnostics.visual?.layout,
        progressionBadge: authSurface.diagnostics.visual?.progressionBadge,
        title: authSurface.diagnostics.visual?.title,
        nativeInputs: authSurface.nativeInputs,
        buttons: authSurface.diagnostics.visual?.buttons,
        textLabels: authSurface.diagnostics.visual?.textLabels,
        screenContract: authSurface.screenContract,
        materialSystem: authSurface.diagnostics.visual?.materialSystem
      } : {
        captured: false,
        skipped: true,
        reason: 'already-authenticated',
        screenContract: null,
        nativeInputs: [],
        textLabels: []
      },
      options: {
        mode: optionsSurface.diagnostics.visual?.runtime?.mode ?? optionsSurface.diagnostics.runtime?.surface?.mode,
        overlay: optionsSurface.diagnostics.visual?.runtime?.overlay ?? optionsSurface.diagnostics.runtime?.surface?.overlay,
        board: optionsSurface.diagnostics.visual?.board,
        layout: optionsSurface.diagnostics.visual?.layout,
        progressionBadge: optionsSurface.diagnostics.visual?.progressionBadge,
        title: optionsSurface.diagnostics.visual?.title,
        overlayUi: optionsSurface.diagnostics.visual?.overlayUi,
        buttons: optionsSurface.diagnostics.visual?.buttons,
        nativeInputs: optionsSurface.nativeInputs,
        textLabels: optionsSurface.diagnostics.visual?.textLabels,
        screenContract: optionsSurface.screenContract,
        materialSystem: optionsSurface.diagnostics.visual?.materialSystem
      },
      optionsBottom: {
        skipped: optionsBottomSurface.skipped === true,
        reason: optionsBottomSurface.reason ?? null,
        mode: optionsBottomSurface.diagnostics.visual?.runtime?.mode ?? optionsBottomSurface.diagnostics.runtime?.surface?.mode,
        overlay: optionsBottomSurface.diagnostics.visual?.runtime?.overlay ?? optionsBottomSurface.diagnostics.runtime?.surface?.overlay,
        overlayUi: optionsBottomSurface.diagnostics.visual?.overlayUi,
        buttons: optionsBottomSurface.diagnostics.visual?.buttons,
        nativeInputs: optionsBottomSurface.nativeInputs,
        textLabels: optionsBottomSurface.diagnostics.visual?.textLabels,
        screenContract: optionsBottomSurface.screenContract,
        materialSystem: optionsBottomSurface.diagnostics.visual?.materialSystem
      },
      optionsGuide: {
        skipped: optionsGuideSurface.skipped === true,
        reason: optionsGuideSurface.reason ?? null,
        mode: optionsGuideSurface.diagnostics.visual?.runtime?.mode ?? optionsGuideSurface.diagnostics.runtime?.surface?.mode,
        overlay: optionsGuideSurface.diagnostics.visual?.runtime?.overlay ?? optionsGuideSurface.diagnostics.runtime?.surface?.overlay,
        overlayUi: optionsGuideSurface.diagnostics.visual?.overlayUi,
        buttons: optionsGuideSurface.diagnostics.visual?.buttons,
        nativeInputs: optionsGuideSurface.nativeInputs,
        textLabels: optionsGuideSurface.diagnostics.visual?.textLabels,
        screenContract: optionsGuideSurface.screenContract,
        materialSystem: optionsGuideSurface.diagnostics.visual?.materialSystem
      },
      play: {
        mode: play.diagnostics.visual?.runtime?.mode ?? play.diagnostics.runtime?.surface?.mode,
        overlay: play.diagnostics.visual?.runtime?.overlay ?? play.diagnostics.runtime?.surface?.overlay,
        board: play.diagnostics.visual?.board,
        layout: play.diagnostics.visual?.layout,
        markerStyle: play.diagnostics.visual?.markerStyle,
        hud: play.diagnostics.visual?.hud,
        progressionBadge: play.diagnostics.visual?.progressionBadge,
        title: play.diagnostics.visual?.title,
        generation: play.diagnostics.runtime?.generation,
        nativeInputs: play.nativeInputs,
        textLabels: play.diagnostics.visual?.textLabels,
        touchControls: play.diagnostics.visual?.touchControls,
        buttons: play.diagnostics.visual?.buttons,
        screenContract: play.screenContract,
        materialSystem: play.diagnostics.visual?.materialSystem
      },
      pause: {
        mode: pause.diagnostics.visual?.runtime?.mode ?? pause.diagnostics.runtime?.surface?.mode,
        overlay: pause.diagnostics.visual?.runtime?.overlay ?? pause.diagnostics.runtime?.surface?.overlay,
        board: pause.diagnostics.visual?.board,
        layout: pause.diagnostics.visual?.layout,
        progressionBadge: pause.diagnostics.visual?.progressionBadge,
        title: pause.diagnostics.visual?.title,
        overlayUi: pause.diagnostics.visual?.overlayUi,
        buttons: pause.diagnostics.visual?.buttons,
        nativeInputs: pause.nativeInputs,
        textLabels: pause.diagnostics.visual?.textLabels,
        screenContract: pause.screenContract,
        materialSystem: pause.diagnostics.visual?.materialSystem
      },
      pauseBottom: {
        skipped: pauseBottomSurface.skipped === true,
        reason: pauseBottomSurface.reason ?? null,
        mode: pauseBottomSurface.diagnostics.visual?.runtime?.mode ?? pauseBottomSurface.diagnostics.runtime?.surface?.mode,
        overlay: pauseBottomSurface.diagnostics.visual?.runtime?.overlay ?? pauseBottomSurface.diagnostics.runtime?.surface?.overlay,
        overlayUi: pauseBottomSurface.diagnostics.visual?.overlayUi,
        buttons: pauseBottomSurface.diagnostics.visual?.buttons,
        nativeInputs: pauseBottomSurface.nativeInputs,
        textLabels: pauseBottomSurface.diagnostics.visual?.textLabels,
        screenContract: pauseBottomSurface.screenContract,
        materialSystem: pauseBottomSurface.diagnostics.visual?.materialSystem
      }
    };
    const screenshots = {
      menu: menu.screenshotPath,
      auth: authSurface.screenshotPath,
      options: optionsSurface.screenshotPath,
      optionsBottom: optionsBottomSurface?.screenshotPath ?? null,
      optionsGuide: optionsGuideSurface?.screenshotPath ?? null,
      play: play.screenshotPath,
      pause: pause.screenshotPath,
      pauseBottom: pauseBottomSurface.screenshotPath
    };
    const transitions = transition ? {
      menu: menuTransition,
      ...(startsAtAuthOverlay ? { auth: authSurface.transition } : {}),
      options: optionsSurface.transition,
      play: playTransition,
      pause: pauseTransition
    } : null;
    const checks = buildSurfaceChecks({
      consoleMessages,
      includeOverlayBottom: !transition,
      pageErrors,
      preferenceFixture,
      reducedMotion: options.reducedMotion,
      requirePlayTrailSeed: !options.skipPlayTrailSeed,
      requireTopologyDiagnostics: !options.skipTopologyDiagnostics,
      requireWrapPairs: topologyFixture === 'wrap-enabled',
      surfaces,
      targetUrl,
      viewport
    });
    if (reducedMotionToggle !== null) {
      checks.push(createCheck(
        'reduced-motion-preference-change',
        reducedMotionToggle.initial === false
          && reducedMotionToggle.reduced === true
          && reducedMotionToggle.restored === false,
        JSON.stringify(reducedMotionToggle)
      ));
    }
    checks.push(...buildViewportTransitionChecks(transitions));
    const summary = {
      pass: checks.every((check) => check.passed),
      label,
      sessionId,
      targetUrl,
      viewport,
      deviceScaleFactor,
      transition: transition ? {
        initial: transition.initial,
        desktop: transition.desktop,
        endpoint: transition.endpoint,
        surfaces: transitions
      } : null,
      authFixture: authFixture ?? null,
      preferenceFixture: preferenceFixture ?? null,
      reducedMotionToggle,
      topologyFixture: topologyFixture ?? null,
      playTrailSeed,
      repo: {
        commit: getCommitSha(),
        dirty: isWorktreeDirty()
      },
      screenshots,
      surfaces,
      checks,
      consoleMessages,
      pageErrors
    };
    const summaryPath = resolve(outputDir, 'summary.json');
    const reportPath = resolve(outputDir, 'report.md');
    summary.reportPath = reportPath;
    await writeFile(summaryPath, `${JSON.stringify(summary, null, 2)}\n`, 'utf8');
    await writeFile(reportPath, `${buildMarkdownReport(summary)}\n`, 'utf8');

    return {
      ...summary,
      summaryPath
    };
  } catch (error) {
    // A genuine harness failure must still retain a report: the failed
    // step/route, expected-vs-observed evidence (already attached by
    // waitForSurface/waitForAuthenticatedFixtureReady when the error came
    // from one of those), completed/failed/not-run surface accounting,
    // build identity, sanitized error detail, and a best-effort screenshot.
    // Every piece below is independently best-effort: if gathering or
    // writing any one of them throws, that must become supplementary
    // evidence, never something that replaces or swallows the original
    // error being reported -- the whole point of this block is that a
    // broken failure reporter must not turn a real failure into a false
    // pass or a silent, evidence-free crash.
    let screenshotPath = null;
    let screenshotError = null;
    if (page) {
      try {
        screenshotPath = resolve(outputDir, 'failure.png');
        await page.screenshot({ path: screenshotPath, fullPage: false });
      } catch (captureError) {
        screenshotPath = null;
        screenshotError = captureError instanceof Error ? captureError.message : String(captureError);
      }
    }

    const failedStepIndex = plannedSteps.indexOf(currentStep);
    const notRunSteps = failedStepIndex === -1
      ? plannedSteps.filter((step) => !completedSteps.includes(step))
      : plannedSteps.slice(failedStepIndex + 1);

    const failure = {
      buildIdentity: {
        commit: getCommitSha(),
        dirty: isWorktreeDirty()
      },
      code: error?.code ?? null,
      completedSteps,
      diagnosisError: null,
      error: {
        message: error instanceof Error ? error.message : String(error),
        name: error instanceof Error ? error.name : null,
        stack: error instanceof Error ? error.stack : null
      },
      evidence: error?.evidence ?? null,
      failedStep: currentStep,
      notRunSteps,
      pageErrors,
      consoleMessages,
      screenshotError,
      screenshotPath
    };

    const failureSummary = {
      pass: false,
      label,
      sessionId,
      targetUrl,
      authFixture: authFixture ?? null,
      failure
    };

    try {
      const summaryPath = resolve(outputDir, 'summary.json');
      const reportPath = resolve(outputDir, 'report.md');
      failureSummary.summaryPath = summaryPath;
      failureSummary.reportPath = reportPath;
      await writeFile(summaryPath, `${JSON.stringify(failureSummary, null, 2)}\n`, 'utf8');
      await writeFile(reportPath, `${buildFailureMarkdownReport(failureSummary)}\n`, 'utf8');
    } catch (writeError) {
      failure.diagnosisError = writeError instanceof Error
        ? `Failed to write the failure report itself: ${writeError.message}`
        : `Failed to write the failure report itself: ${String(writeError)}`;
      // Surfaced via the rethrown error's own message below and via
      // stderr, since the file we would have written it to is exactly what
      // just failed.
      console.error(failure.diagnosisError);
    }

    // The original error is what actually happened and is never replaced
    // by anything above -- only ever supplemented via error.evidence /
    // the retained failure report on disk.
    throw error;
  } finally {
    // Each cleanup attempted independently: a browser that fails to close
    // must not prevent an attempt to stop the task-owned preview server,
    // and vice versa.
    try {
      await browser.close();
    } catch (closeError) {
      console.error('Failed to close the browser during cleanup:', closeError);
    }
    if (preview) {
      try {
        await stopPreviewServer(preview.child);
      } catch (stopError) {
        console.error('Failed to stop the preview server during cleanup:', stopError);
      }
    }
  }
};

if (isDirectRun) {
  const args = parseCliArgs();
  runUiSurfaceCapture({
    artifactRoot: typeof args['artifact-root'] === 'string' ? args['artifact-root'] : undefined,
    baseUrl: args['base-url'],
    authFixture: typeof args['auth-fixture'] === 'string' ? args['auth-fixture'] : undefined,
    deviceScaleFactor: parseIntegerArg(args['device-scale-factor'], DEFAULT_DEVICE_SCALE_FACTOR),
    headless: args.headless !== 'false',
    firstVisibleHomeOnly: args['first-visible-home'] === true || args['first-visible-home'] === 'true',
    label: typeof args.label === 'string' ? args.label : DEFAULT_LABEL,
    mazeSeed: typeof args['maze-seed'] === 'string'
      ? args['maze-seed']
      : typeof args.mazeSeed === 'string'
        ? args.mazeSeed
        : undefined,
    previewTimeoutMs: parseIntegerArg(args['preview-timeout-ms'], DEFAULT_PREVIEW_TIMEOUT_MS),
    route: typeof args.route === 'string'
      ? resolveRoute({
        authFixture: typeof args['auth-fixture'] === 'string' ? args['auth-fixture'] : undefined,
        route: args.route,
        label: typeof args.label === 'string' ? args.label : DEFAULT_LABEL,
        mazeSeed: typeof args['maze-seed'] === 'string'
          ? args['maze-seed']
          : typeof args.mazeSeed === 'string'
            ? args.mazeSeed
            : undefined
      })
      : undefined,
    sessionId: args.session,
    skipBuild: args['skip-build'] === true || args['skip-build'] === 'true',
    skipPlayTrailSeed: args['skip-play-trail-seed'] === true || args['skip-play-trail-seed'] === 'true',
    skipTopologyDiagnostics: args['skip-topology-diagnostics'] === true || args['skip-topology-diagnostics'] === 'true',
    preferenceFixture: typeof args['preference-fixture'] === 'string' ? args['preference-fixture'] : undefined,
    reducedMotion: args['reduced-motion'] === true || args['reduced-motion'] === 'true',
    timeoutMs: parseIntegerArg(args['timeout-ms'], DEFAULT_TIMEOUT_MS),
    topologyFixture: typeof args['topology-fixture'] === 'string' ? args['topology-fixture'] : undefined,
    useExistingServer: args['no-preview'] === true || args['no-preview'] === 'true',
    viewport: parseViewport(args.viewport)
  }).then((result) => {
    process.stdout.write(`${JSON.stringify({
      pass: result.pass,
      reportPath: result.reportPath,
      summaryPath: result.summaryPath,
      authFixture: result.authFixture,
      preferenceFixture: result.preferenceFixture,
      deviceScaleFactor: result.deviceScaleFactor,
      screenshots: result.screenshots,
      targetUrl: result.targetUrl
    }, null, 2)}\n`);
    if (!result.pass) {
      process.exitCode = 1;
    }
  }).catch((error) => {
    process.stderr.write(`${error instanceof Error ? error.stack ?? error.message : String(error)}\n`);
    process.exitCode = 1;
  });
}
