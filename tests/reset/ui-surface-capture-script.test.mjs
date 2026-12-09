import { existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { afterEach, beforeEach, describe, expect, test } from 'vitest';
import { createCaptureOutputDirectory } from '../../scripts/analysis/capture-world-identity-ui-evidence.mjs';
import {
  buildLegacyGuideSheetModel,
  LEGACY_GUIDE_CLOSE_LABEL,
  LEGACY_GUIDE_ROWS,
  LEGACY_GUIDE_TITLE
} from '../../src/legacy-runtime/legacyGuideContent';
import { buildLegacySettingsSheetModel } from '../../src/legacy-runtime/legacySettingsSheetPlan';
import { LEGACY_MENU_QUICK_IDS, LEGACY_MENU_ROW_LABELS, buildLegacyMenuRows } from '../../src/legacy-runtime/legacyMenuRows';
import {
  collectGuideTextContainmentIssues,
  collectMenuControlSpacingIssues,
  evaluateAuthStatusAnatomy,
  isFixedCardWithoutScroll,
  evaluateAuthenticatedFixtureReadiness,
  evaluateStandaloneFirstVisibleHomeReadiness,
  evaluateSurfaceReadiness,
  hasExpectedTextLabels,
  matchesExpectedTextLabel,
  resolveCaptureTarget,
  resolveOverlayExitPoint,
  waitForAuthenticatedFixtureReady,
  waitForSurface
} from '../../scripts/analysis/capture-ui-surfaces.mjs';

const RUNTIME_DIAGNOSTICS_ATTRIBUTE = 'data-mazer-runtime-diagnostics';
const VISUAL_DIAGNOSTICS_ATTRIBUTE = 'data-mazer-visual-diagnostics';

describe('World identity capture output ownership', () => {
  let fixture;
  let repoRoot;
  let artifactRoot;
  beforeEach(() => {
    fixture = realpathSync(mkdtempSync(join(tmpdir(), 'mazer-capture-output-test-')));
    repoRoot = join(fixture, 'repo');
    mkdirSync(repoRoot);
    artifactRoot = join(repoRoot, 'tmp', 'world-identity-ui-evidence');
  });
  afterEach(() => {
    // Remove only this test's independently created disposable directory.
    if (dirname(fixture) !== realpathSync(tmpdir()) || !fixture.startsWith(join(realpathSync(tmpdir()), 'mazer-capture-output-test-'))) {
      throw new Error('Unexpected test cleanup root');
    }
    rmSync(fixture, { recursive: true, force: true });
  });
  test('default runs have distinct empty directories and retain previous evidence', () => {
    const first = createCaptureOutputDirectory({ repoRoot });
    writeFileSync(join(first, 'manifest.json'), 'retained');
    const second = createCaptureOutputDirectory({ repoRoot });
    expect(dirname(first)).toBe(artifactRoot);
    expect(dirname(second)).toBe(artifactRoot);
    expect(first).not.toBe(second);
    expect(readFileSync(join(first, 'manifest.json'), 'utf8')).toBe('retained');
    expect(existsSync(join(second, 'manifest.json'))).toBe(false);
  });
  test.each(['relative', 'absolute'])('allows a new %s direct child', (kind) => {
    const outputPath = kind === 'relative' ? 'tmp/world-identity-ui-evidence/release-1' : join(artifactRoot, 'release-1');
    expect(createCaptureOutputDirectory({ repoRoot, outputPath })).toBe(join(artifactRoot, 'release-1'));
  });
  test.each(['repo', 'parent', 'outside', 'artifact-root', 'traversal', 'nested', 'empty', 'flag'])('rejects %s before touching any output', (kind) => {
    const outside = join(fixture, 'outside');
    mkdirSync(outside);
    writeFileSync(join(outside, 'sentinel'), 'untouched');
    const outputPath = { repo: repoRoot, parent: fixture, outside, 'artifact-root': artifactRoot,
      traversal: 'tmp/world-identity-ui-evidence/../world-identity-ui-evidence/run',
      nested: join(artifactRoot, 'nested', 'run'), empty: '', flag: true }[kind];
    expect(() => createCaptureOutputDirectory({ repoRoot, outputPath })).toThrow(/new direct child/);
    expect(readFileSync(join(outside, 'sentinel'), 'utf8')).toBe('untouched');
    expect(existsSync(join(repoRoot, 'tmp'))).toBe(false);
  });
  test.each(['directory', 'file', 'junction'])('refuses an existing %s without modifying it', (kind) => {
    mkdirSync(artifactRoot, { recursive: true });
    const outputPath = join(artifactRoot, 'already-owned');
    const outside = join(fixture, 'outside');
    mkdirSync(outside);
    writeFileSync(join(outside, 'sentinel'), 'untouched');
    if (kind === 'directory') { mkdirSync(outputPath); writeFileSync(join(outputPath, 'sentinel'), 'retained'); }
    if (kind === 'file') writeFileSync(outputPath, 'retained');
    if (kind === 'junction') symlinkSync(outside, outputPath, process.platform === 'win32' ? 'junction' : 'dir');
    expect(() => createCaptureOutputDirectory({ repoRoot, outputPath })).toThrow();
    expect(readFileSync(join(outside, 'sentinel'), 'utf8')).toBe('untouched');
    if (kind === 'directory') expect(readFileSync(join(outputPath, 'sentinel'), 'utf8')).toBe('retained');
    if (kind === 'file') expect(readFileSync(outputPath, 'utf8')).toBe('retained');
  });
  test.each(['tmp', 'artifact-root'])('refuses a linked %s component', (kind) => {
    const outside = join(fixture, 'outside');
    mkdirSync(outside);
    writeFileSync(join(outside, 'sentinel'), 'untouched');
    if (kind === 'artifact-root') mkdirSync(join(repoRoot, 'tmp'));
    symlinkSync(outside, kind === 'tmp' ? join(repoRoot, 'tmp') : artifactRoot, process.platform === 'win32' ? 'junction' : 'dir');
    expect(() => createCaptureOutputDirectory({ repoRoot })).toThrow(/only real directories/);
    expect(readFileSync(join(outside, 'sentinel'), 'utf8')).toBe('untouched');
    expect(existsSync(join(outside, 'world-identity-ui-evidence'))).toBe(false);
  });
});

const signedOutMenuDiagnostics = () => ({
  runtime: { auth: { status: 'guest' } },
  visual: { runtime: { mode: 'menu', overlay: 'none' }, textLabels: [] }
});

// A minimal Playwright Page stand-in for waitForSurface's own wiring (the
// try/catch around page.waitForFunction that turns a timeout into a rich
// error). evaluate() mirrors readAttributePresence's {parsed, presence}
// contract by attribute name instead of running real browser code, since
// there is no DOM here to run document.documentElement.getAttribute()
// against.
const makeFakeSurfacePage = ({ diagnosticsSequence, timesOut }) => {
  let readIndex = -1;
  const current = () => diagnosticsSequence[Math.min(Math.max(readIndex, 0), diagnosticsSequence.length - 1)];
  return {
    evaluate: async (_fn, attribute) => {
      if (attribute === RUNTIME_DIAGNOSTICS_ATTRIBUTE) {
        const value = current().runtime;
        return value === null ? { parsed: null, presence: 'absent' } : { parsed: value, presence: 'present' };
      }
      if (attribute === VISUAL_DIAGNOSTICS_ATTRIBUTE) {
        const value = current().visual;
        return value === null ? { parsed: null, presence: 'absent' } : { parsed: value, presence: 'present' };
      }
      return { parsed: null, presence: 'absent' };
    },
    waitForFunction: async () => {
      readIndex += 1;
      if (timesOut) {
        const error = new Error('waitForFunction: Timeout exceeded');
        error.name = 'TimeoutError';
        throw error;
      }
    }
  };
};

const bounds = (left = 0, top = 0, width = 44, height = 44) => ({
  bottom: top + height,
  centerX: left + (width / 2),
  centerY: top + (height / 2),
  height,
  left,
  right: left + width,
  top,
  width
});

const authenticatedMenuDiagnostics = ({ buttons } = {}) => ({
  runtime: { auth: { status: 'authenticated' } },
  visual: {
    buttons: buttons ?? [
      { active: true, bounds: bounds(100, 200, 120, 48), iconOnly: false, semanticAction: 'Start', text: 'Start' },
      { active: true, bounds: bounds(340, 12, 44, 44), iconOnly: true, semanticAction: 'Settings', text: 'Settings' }
    ],
    runtime: { mode: 'menu', overlay: 'none' }
  }
});

describe('UI surface authenticated fixture readiness', () => {
  test('prefers stable semantic actions when visible labels change equivalently', () => {
    const evaluation = evaluateAuthenticatedFixtureReadiness(authenticatedMenuDiagnostics({
      buttons: [
        { active: true, bounds: bounds(100, 200, 120, 48), iconOnly: false, semanticAction: 'Start', text: 'Play maze' },
        { active: true, bounds: bounds(340, 12, 44, 44), iconOnly: true, semanticAction: 'Settings', text: 'Options' }
      ]
    }));

    expect(evaluation.ready).toBe(true);
    expect(evaluation.failedClauses).toEqual([]);
    expect(evaluation.state.buttons.start.text).toBe('Play maze');
    expect(evaluation.state.buttons.settings.text).toBe('Options');
  });

  test('uses exact legacy text only when semantic actions have not been published yet', () => {
    const evaluation = evaluateAuthenticatedFixtureReadiness(authenticatedMenuDiagnostics({
      buttons: [
        { bounds: bounds(100, 200, 120, 48), iconOnly: false, text: 'Start' },
        { bounds: bounds(340, 12, 44, 44), iconOnly: true, text: 'Settings' }
      ]
    }));

    expect(evaluation.ready).toBe(true);
    expect(evaluation.state.buttons.start.activeDeclared).toBe(false);
    expect(evaluation.state.buttons.settings.activeDeclared).toBe(false);
  });

  test('waits through delayed diagnostics publication', async () => {
    const diagnostics = [
      { runtime: null, visual: null },
      {
        runtime: { auth: { status: 'authenticated' } },
        visual: { buttons: [], runtime: { mode: 'menu', overlay: 'none' } }
      },
      authenticatedMenuDiagnostics()
    ];
    let reads = 0;

    const evaluation = await waitForAuthenticatedFixtureReady({}, {
      now: () => 0,
      pollIntervalMs: 0,
      readDiagnosticsFn: async () => diagnostics[Math.min(reads++, diagnostics.length - 1)],
      timeoutMs: 100,
      waitFn: async () => {}
    });

    expect(evaluation.ready).toBe(true);
    expect(reads).toBe(3);
  });

  test('fails with clause-level last-state evidence when a required action is genuinely missing', async () => {
    const missingSettings = authenticatedMenuDiagnostics({
      buttons: [
        { active: true, bounds: bounds(100, 200, 120, 48), iconOnly: false, semanticAction: 'Start', text: 'Play maze' }
      ]
    });

    await expect(waitForAuthenticatedFixtureReady({}, {
      now: () => 0,
      readDiagnosticsFn: async () => missingSettings,
      timeoutMs: 0,
      waitFn: async () => {}
    })).rejects.toMatchObject({
      code: 'AUTHENTICATED_FIXTURE_READINESS_TIMEOUT',
      evidence: {
        failedClauses: ['settingsAction'],
        lastState: {
          authStatus: 'authenticated',
          buttons: {
            settings: {
              active: false,
              geometry: { finite: false },
              semanticAction: null,
              text: null
            }
          },
          mode: 'menu',
          overlay: 'none'
        }
      }
    });
  });
});

describe('UI surface generic readiness evaluation', () => {
  // Real gap this closes: the original waitForSurface folded "missing
  // diagnostics", "malformed JSON", "wrong mode", "wrong overlay", and
  // "unsettled play geometry" into one opaque page.waitForFunction timeout,
  // with no way to tell which one actually happened. Each test below pins
  // evaluateSurfaceReadiness to report exactly one distinct failing clause
  // for exactly one distinct real-world cause.
  test('reports every clause satisfied for a fully-settled matching surface', () => {
    const evaluation = evaluateSurfaceReadiness({
      ...signedOutMenuDiagnostics(),
      mode: 'menu',
      overlay: 'none'
    });

    expect(evaluation.ready).toBe(true);
    expect(evaluation.failedClauses).toEqual([]);
    expect(evaluation.clauses).toEqual({
      hasRuntimeDiagnostics: true,
      hasVisualDiagnostics: true,
      modeMatches: true,
      overlayMatches: true,
      playGeometrySettled: true,
      labelsPresent: true
    });
  });

  test('distinguishes missing diagnostics attributes from a wrong mode or overlay', () => {
    const missing = evaluateSurfaceReadiness({ runtime: null, visual: null, mode: 'menu', overlay: 'auth' });
    expect(missing.failedClauses).toEqual(['hasRuntimeDiagnostics', 'hasVisualDiagnostics', 'modeMatches', 'overlayMatches']);

    const wrongMode = evaluateSurfaceReadiness({
      runtime: { auth: { status: 'guest' } },
      visual: { runtime: { mode: 'play', overlay: 'none' }, textLabels: [] },
      mode: 'menu',
      overlay: 'none'
    });
    expect(wrongMode.failedClauses).toEqual(['modeMatches']);
    expect(wrongMode.state.actualMode).toBe('play');
    expect(wrongMode.state.expectedMode).toBe('menu');

    const wrongOverlay = evaluateSurfaceReadiness({
      runtime: { auth: { status: 'guest' } },
      visual: { runtime: { mode: 'menu', overlay: 'none' }, textLabels: [] },
      mode: 'menu',
      overlay: 'auth'
    });
    expect(wrongOverlay.failedClauses).toEqual(['overlayMatches']);
    expect(wrongOverlay.state.actualOverlay).toBe('none');
    expect(wrongOverlay.state.expectedOverlay).toBe('auth');
  });

  test('flags unsettled play geometry independently of mode/overlay, only when play geometry is actually required', () => {
    const unsettled = evaluateSurfaceReadiness({
      runtime: { auth: { status: 'authenticated' } },
      visual: { board: { bounds: {} }, runtime: { mode: 'play', overlay: 'none', playLifecycle: { inputLocked: true } }, textLabels: [] },
      mode: 'play',
      overlay: 'none'
    });
    expect(unsettled.failedClauses).toEqual(['playGeometrySettled']);

    const settled = evaluateSurfaceReadiness({
      runtime: { auth: { status: 'authenticated' } },
      visual: {
        board: { bounds: { left: 0, top: 0, right: 100, bottom: 100 } },
        runtime: { mode: 'play', overlay: 'none', playLifecycle: { inputLocked: false } },
        textLabels: []
      },
      mode: 'play',
      overlay: 'none'
    });
    expect(settled.ready).toBe(true);

    // Geometry settlement is only meaningful for the live play/none surface;
    // an unsettled board must not block a menu or overlay check.
    const menuIgnoresGeometry = evaluateSurfaceReadiness({
      runtime: { auth: { status: 'guest' } },
      visual: { board: { bounds: {} }, runtime: { mode: 'menu', overlay: 'auth' }, textLabels: [] },
      mode: 'menu',
      overlay: 'auth'
    });
    expect(menuIgnoresGeometry.ready).toBe(true);
  });

  test('names exactly the missing labels, including ones with an allowed inline-state suffix', () => {
    const evaluation = evaluateSurfaceReadiness({
      runtime: { auth: { status: 'guest' } },
      visual: {
        runtime: { mode: 'menu', overlay: 'auth' },
        textLabels: [{ text: 'EMAIL' }, { text: 'Sign in' }]
      },
      mode: 'menu',
      overlay: 'auth',
      expectedLabels: ['EMAIL', 'PASSWORD', 'Sign in', 'Create account', 'Reset password']
    });

    expect(evaluation.failedClauses).toEqual(['labelsPresent']);
    expect(evaluation.state.missingLabels).toEqual(['PASSWORD', 'Create account', 'Reset password']);

    // 'Camera Follow' (an options toggle row, unlike the fixed auth labels
    // above) is one of the INLINE_STATE_TEXT_LABELS that legitimately renders
    // with a live value suffix -- matchesExpectedTextLabel must accept that
    // suffixed form as present, not just an exact match.
    const withStateSuffix = evaluateSurfaceReadiness({
      runtime: { auth: { status: 'guest' } },
      visual: {
        runtime: { mode: 'menu', overlay: 'options' },
        textLabels: [{ text: 'Camera Follow: On' }, { text: 'Haptics' }]
      },
      mode: 'menu',
      overlay: 'options',
      expectedLabels: ['Camera Follow', 'Haptics']
    });
    expect(withStateSuffix.state.missingLabels).toEqual([]);
    expect(withStateSuffix.ready).toBe(true);
  });

  // Reference copy of the browser-side page.waitForFunction predicate's own
  // label-extraction logic (capture-ui-surfaces.mjs, inside waitForSurface's
  // labels wait) -- independently written, not imported, specifically so
  // this test can catch the two implementations disagreeing about a
  // malformed shape instead of both silently sharing the same bug. Keep
  // this in sync if that inline logic changes.
  const referenceExtractLabels = (textLabels) => (
    Array.isArray(textLabels) ? textLabels : []
  )
    .filter((entry) => entry !== null && typeof entry === 'object')
    .map((entry) => entry.text);

  const malformedTextLabelsInputs = [
    undefined,
    null,
    'not-an-array',
    42,
    {},
    [null, 'oops', 42, { text: 'Sign in' }, { text: 'Create account' }]
  ];

  test('tolerates a malformed textLabels shape instead of throwing, and agrees with the browser-side predicate', () => {
    for (const textLabels of malformedTextLabelsInputs) {
      expect(() => evaluateSurfaceReadiness({
        runtime: { auth: { status: 'guest' } },
        visual: { runtime: { mode: 'menu', overlay: 'auth' }, textLabels },
        mode: 'menu',
        overlay: 'auth',
        expectedLabels: ['Sign in']
      })).not.toThrow();

      const evaluation = evaluateSurfaceReadiness({
        runtime: { auth: { status: 'guest' } },
        visual: { runtime: { mode: 'menu', overlay: 'auth' }, textLabels },
        mode: 'menu',
        overlay: 'auth',
        expectedLabels: ['Sign in']
      });
      expect(evaluation.state.actualLabels).toEqual(referenceExtractLabels(textLabels));
    }
  });

  test('reports a distinct presence for missing, malformed-JSON-shaped, and present diagnostics instead of collapsing them to one clause value', () => {
    const missing = evaluateSurfaceReadiness({
      mode: 'menu',
      overlay: 'auth',
      runtimePresence: 'absent',
      visualPresence: 'absent'
    });
    expect(missing.failedClauses).toEqual(['hasRuntimeDiagnostics', 'hasVisualDiagnostics', 'modeMatches', 'overlayMatches']);
    expect(missing.state.runtimePresence).toBe('absent');
    expect(missing.state.visualPresence).toBe('absent');

    const malformed = evaluateSurfaceReadiness({
      mode: 'menu',
      overlay: 'auth',
      runtimePresence: 'malformed-json',
      visualPresence: 'invalid-shape'
    });
    expect(malformed.failedClauses).toContain('hasRuntimeDiagnostics');
    expect(malformed.failedClauses).toContain('hasVisualDiagnostics');
    expect(malformed.state.runtimePresence).toBe('malformed-json');
    expect(malformed.state.visualPresence).toBe('invalid-shape');

    const present = evaluateSurfaceReadiness({
      runtime: { auth: { status: 'guest' } },
      visual: { runtime: { mode: 'menu', overlay: 'auth' }, textLabels: [] },
      mode: 'menu',
      overlay: 'auth'
    });
    expect(present.clauses.hasRuntimeDiagnostics).toBe(true);
    expect(present.clauses.hasVisualDiagnostics).toBe(true);
    expect(present.state.runtimePresence).toBe('present');
    expect(present.state.visualPresence).toBe('present');
  });
});

describe('UI surface waitForSurface self-describing failures', () => {
  // Wiring tests for the try/catch around page.waitForFunction: on a real
  // Playwright TimeoutError, waitForSurface must re-check with
  // evaluateSurfaceReadiness and throw a rich, typed error -- never resolve
  // with a false "success", and never swallow a non-timeout error.
  test('throws SURFACE_READINESS_TIMEOUT with clause-level evidence when mode/overlay never settle', async () => {
    const page = makeFakeSurfacePage({
      diagnosticsSequence: [{
        runtime: { auth: { status: 'guest' } },
        visual: { runtime: { mode: 'menu', overlay: 'none' }, textLabels: [] }
      }],
      timesOut: true
    });

    await expect(waitForSurface(page, { mode: 'menu', overlay: 'auth', timeoutMs: 5 })).rejects.toMatchObject({
      code: 'SURFACE_READINESS_TIMEOUT',
      evidence: {
        cause: 'mode-overlay-geometry',
        failedClauses: ['overlayMatches'],
        lastState: { actualMode: 'menu', actualOverlay: 'none', expectedMode: 'menu', expectedOverlay: 'auth' }
      }
    });
  });

  test('throws with cause "labels" when the surface settles but expected text never appears', async () => {
    const page = makeFakeSurfacePage({
      diagnosticsSequence: [{
        runtime: { auth: { status: 'guest' } },
        visual: { runtime: { mode: 'menu', overlay: 'auth' }, textLabels: [{ text: 'Sign in' }] }
      }],
      timesOut: false
    });
    // The first (mode/overlay/geometry) waitForFunction call succeeds; only
    // the second (labels) call should time out and drive the evidence.
    let call = 0;
    page.waitForFunction = async () => {
      call += 1;
      if (call === 2) {
        const error = new Error('waitForFunction: Timeout exceeded');
        error.name = 'TimeoutError';
        throw error;
      }
    };

    await expect(waitForSurface(page, {
      expectedLabels: ['EMAIL', 'Sign in'],
      mode: 'menu',
      overlay: 'auth',
      timeoutMs: 5
    })).rejects.toMatchObject({
      code: 'SURFACE_READINESS_TIMEOUT',
      evidence: {
        cause: 'labels',
        failedClauses: ['labelsPresent'],
        lastState: { missingLabels: ['EMAIL'] }
      }
    });
  });

  test('does not swallow a non-timeout page error as a readiness failure', async () => {
    const page = {
      evaluate: async () => null,
      waitForFunction: async () => {
        throw new Error('Target page, context or browser has been closed');
      }
    };

    await expect(waitForSurface(page, { mode: 'menu', overlay: 'none', timeoutMs: 5 }))
      .rejects.toThrow('Target page, context or browser has been closed');
  });
});

describe('UI surface capture label matching', () => {
  test('accepts explicit inline state labels without weakening unrelated label matching', () => {
    expect(matchesExpectedTextLabel('Camera Follow', 'Camera Follow')).toBe(true);
    expect(matchesExpectedTextLabel('Camera Follow: On', 'Camera Follow')).toBe(true);
    expect(matchesExpectedTextLabel('High Contrast: On', 'High Contrast')).toBe(true);
    expect(matchesExpectedTextLabel('Smart Steering: Off', 'Smart Steering')).toBe(true);
    expect(matchesExpectedTextLabel('Control Style: Arrows', 'Control Style')).toBe(true);
    expect(matchesExpectedTextLabel('Camera Follower: On', 'Camera Follow')).toBe(false);
    expect(matchesExpectedTextLabel('Camera Follow: ', 'Camera Follow')).toBe(false);
    expect(matchesExpectedTextLabel('Camera Follow:    ', 'Camera Follow')).toBe(false);
    expect(matchesExpectedTextLabel('Login: Error', 'Login')).toBe(false);
    expect(matchesExpectedTextLabel('Start: Disabled', 'Start')).toBe(false);
    expect(hasExpectedTextLabels(
      ['Camera Follow: On', 'Smart Steering: Off', 'Control Style: Stick'],
      ['Camera Follow', 'Smart Steering', 'Control Style']
    )).toBe(true);
    expect(hasExpectedTextLabels(['High Contrast: On', 'Account'], ['High Contrast', 'Account'])).toBe(true);
    expect(hasExpectedTextLabels(
      ['Camera Follower: On', 'Smart Steering: Off', 'Control Style: Stick'],
      ['Camera Follow', 'Smart Steering', 'Control Style']
    )).toBe(false);
    expect(hasExpectedTextLabels(['Login: Error'], ['Login'])).toBe(false);
    expect(hasExpectedTextLabels(['Start: Disabled'], ['Start'])).toBe(false);
  });
});

describe('UI surface standalone first-visible home readiness', () => {
  test('forces the authenticated fixture when first-visible mode receives a custom route', () => {
    const target = resolveCaptureTarget({
      authFixture: undefined,
      firstVisibleHomeOnly: true,
      label: 'custom-first-visible',
      mazeSeed: 'seed-17',
      route: '/?surface=home'
    });
    const route = new URL(target.route, 'http://local.test');

    expect(target.authFixture).toBe('authenticated');
    expect(route.pathname).toBe('/');
    expect(route.searchParams.get('surface')).toBe('home');
    expect(route.searchParams.get('authFixture')).toBe('authenticated');
    expect(route.searchParams.get('runtimeDiagnostics')).toBe('1');
    expect(route.searchParams.get('mazeSeed')).toBe('seed-17');
  });

  const accountSurface = ({
    active = true,
    bounds: accountBounds = bounds(8, 8, 96, 32),
    inputEnabled = true,
    visible = true
  } = {}) => ({
    active,
    bounds: accountBounds,
    inputEnabled,
    visible
  });
  const firstVisibleDiagnostics = ({ buttons, title } = {}) => ({
    runtime: { auth: { status: 'authenticated' } },
    visual: {
      board: { bounds: bounds(24, 160, 342, 520) },
      buttons: buttons ?? [
        { active: true, bounds: bounds(120, 720, 150, 48), iconOnly: false, semanticAction: 'Start', text: 'Start' },
        { active: true, bounds: bounds(342, 16, 44, 44), iconOnly: true, semanticAction: 'Settings', text: 'Settings' },
        { active: true, bounds: bounds(288, 16, 44, 44), iconOnly: true, semanticAction: 'Leaderboard', text: 'Leaderboard' },
        { active: true, bounds: bounds(234, 16, 44, 44), iconOnly: true, semanticAction: 'Account', text: 'Account' }
      ],
      runtime: { mode: 'menu', overlay: 'none' },
      title: title ?? { progressPercent: 100, visible: true }
    }
  });

  test('requires the exact one-step resume revision and every first-frame home surface', () => {
    const evaluation = evaluateStandaloneFirstVisibleHomeReadiness({
      accountSurface: accountSurface(),
      beforeViewportRevision: 7,
      diagnostics: firstVisibleDiagnostics(),
      interactions: [],
      standalone: true,
      viewport: { width: 390, height: 844 },
      viewportRevision: 8
    });

    expect(evaluation.ready).toBe(true);
    expect(evaluation.failedClauses).toEqual([]);
    expect(evaluation.state.actions).toMatchObject({
      account: { active: true },
      leaderboard: { active: true },
      settings: { active: true },
      start: { active: true }
    });
  });

  test('fails closed for a duplicate publication or a missing profile surface', () => {
    const diagnostics = firstVisibleDiagnostics();
    diagnostics.visual.buttons = diagnostics.visual.buttons.filter(
      (button) => button.semanticAction !== 'Account'
    );
    const evaluation = evaluateStandaloneFirstVisibleHomeReadiness({
      accountSurface: accountSurface(),
      beforeViewportRevision: 7,
      diagnostics,
      interactions: [],
      standalone: true,
      viewport: { width: 390, height: 844 },
      viewportRevision: 9
    });

    expect(evaluation.ready).toBe(false);
    expect(evaluation.failedClauses).toEqual(expect.arrayContaining([
      'accountAction',
      'viewportRevisionAdvanced'
    ]));
  });

  test('fails closed for the production-shaped 1x1 account placeholder without active truth', () => {
    const diagnostics = firstVisibleDiagnostics();
    const account = diagnostics.visual.buttons.find(
      (button) => button.semanticAction === 'Account'
    );
    delete account.active;
    account.bounds = bounds(0, 0, 1, 1);
    const evaluation = evaluateStandaloneFirstVisibleHomeReadiness({
      accountSurface: accountSurface({
        active: false,
        bounds: bounds(0, 0, 1, 1),
        inputEnabled: false,
        visible: false
      }),
      beforeViewportRevision: 7,
      diagnostics,
      interactions: [],
      standalone: true,
      viewport: { width: 390, height: 844 },
      viewportRevision: 8
    });

    expect(evaluation.ready).toBe(false);
    expect(evaluation.failedClauses).toContain('accountAction');
    expect(evaluation.state.actions.account).toMatchObject({
      active: true,
      activeDeclared: false,
      geometry: { height: 1, width: 1 }
    });
  });

  test('fails closed when a trusted interaction occurs before the first-visible capture completes', () => {
    const evaluation = evaluateStandaloneFirstVisibleHomeReadiness({
      accountSurface: accountSurface(),
      beforeViewportRevision: 7,
      diagnostics: firstVisibleDiagnostics(),
      interactions: [{ key: null, type: 'pointerdown', x: 195, y: 802 }],
      standalone: true,
      viewport: { width: 390, height: 844 },
      viewportRevision: 8
    });

    expect(evaluation.ready).toBe(false);
    expect(evaluation.failedClauses).toContain('noInteractions');
    expect(evaluation.state.interactions).toHaveLength(1);
  });
});

describe('UI surface capture menu header controls', () => {
  const menuSurface = ({
    playerLevel = null,
    settings = bounds(352, 13, 36, 36)
  } = {}) => ({
    mode: 'menu',
    overlay: 'none',
    progressionBadge: { bounds: playerLevel },
    buttons: [{ bounds: settings, iconOnly: true, text: 'Settings' }]
  });

  test('accepts the standalone settings control when no menu level glyph is rendered', () => {
    expect(collectMenuControlSpacingIssues(menuSurface())).toEqual([]);
  });

  test('rejects a visible player glyph or undersized settings control', () => {
    expect(collectMenuControlSpacingIssues(menuSurface({ playerLevel: bounds(9, 13, 44, 44) })))
      .toContain('menu:player-level-glyph-visible');
    expect(collectMenuControlSpacingIssues(menuSurface({ settings: bounds(350, 15, 30, 30) })))
      .toEqual(expect.arrayContaining([
        'menu:settings-target=30.0x30.0<36'
      ]));
  });
});

describe('UI surface capture script contract', () => {
  test('captures menu, options, play, and pause from runtime diagnostics', () => {
    const source = readFileSync(resolve(process.cwd(), 'scripts/analysis/capture-ui-surfaces.mjs'), 'utf8')
      .replace(/\r\n/g, '\n');
    const transitionSource = readFileSync(resolve(process.cwd(), 'scripts/analysis/capture-ui-transitions.mjs'), 'utf8')
      .replace(/\r\n/g, '\n');
    const levelGallerySource = readFileSync(
      resolve(process.cwd(), 'scripts/analysis/capture-level-progression-gallery.mjs'),
      'utf8'
    ).replace(/\r\n/g, '\n');
    const startTransitionStressSource = readFileSync(
      resolve(process.cwd(), 'scripts/analysis/verify-start-transition-stability.mjs'),
      'utf8'
    ).replace(/\r\n/g, '\n');
    const packageJson = JSON.parse(readFileSync(resolve(process.cwd(), 'package.json'), 'utf8'));

    expect(packageJson.scripts['visual:ui-surfaces']).toBe('node ./scripts/analysis/capture-ui-surfaces.mjs');
    expect(packageJson.scripts['visual:cyber-arcade-matrix']).toBe('node ./scripts/analysis/capture-cyber-arcade-matrix.mjs');
    expect(packageJson.scripts['visual:cyber-arcade-compare']).toBe('node ./scripts/analysis/build-cyber-arcade-comparison.mjs');
    expect(packageJson.scripts['visual:ui-transitions']).toBe('node ./scripts/analysis/capture-ui-transitions.mjs');
    expect(packageJson.scripts['runtime:start-transition:stress'])
      .toBe('node ./scripts/analysis/verify-start-transition-stability.mjs');
    expect(transitionSource).toContain('skipTopologyDiagnostics: true');
    expect(levelGallerySource).toContain("evidenceIssues.push('selectedSeed=missing')");
    expect(levelGallerySource).toContain("evidenceIssues.push('mazeSize=missing')");
    expect(levelGallerySource).toContain("evidenceIssues.push('renderTileSize=missing')");
    expect(levelGallerySource).toContain("evidenceIssues.push('walkableTileCount=missing')");
    expect(levelGallerySource).toContain("evidenceIssues.push('topologyDigest=missing')");
    expect(levelGallerySource).toContain("captureCommitSha = existing.captureCommitSha ?? existing.commitSha ?? null");
    expect(levelGallerySource).toContain("Existing gallery is missing an immutable capture commit SHA.");
    expect(levelGallerySource).toContain('reconciliationCommitSha = currentCommitSha');
    expect(levelGallerySource).toContain('commitSha: captureCommitSha');
    expect(levelGallerySource).toContain('captureCommitSha,');
    expect(levelGallerySource).toContain('reconciliationCommitSha,');
    expect(startTransitionStressSource).toContain("diagnostics?.generation?.pendingRequest?.mode === 'menu'");
    expect(startTransitionStressSource).toContain("issues.push('returned-to-menu-after-start')");
    expect(startTransitionStressSource).toContain("issues.push('stale-menu-request-survived-start')");
    expect(startTransitionStressSource).toContain("schema: 'mazer.start-transition-stability.v1'");
    expect(source).toContain("const RUNTIME_DIAGNOSTICS_ATTRIBUTE = 'data-mazer-runtime-diagnostics';");
    expect(source).toContain("const WRAP_TOPOLOGY_PROGRESSION_STORAGE_KEY = 'mazer.progression.v1:user:runtime-diagnostics-auth-fixture';");
    expect(source).toContain("const VISUAL_DIAGNOSTICS_ATTRIBUTE = 'data-mazer-visual-diagnostics';");
    expect(source).toContain('const DEFAULT_DEVICE_SCALE_FACTOR = 2;');
    expect(source).toContain('export const evaluateStandaloneFirstVisibleHomeReadiness = ({');
    expect(source).toContain('const installStandaloneFirstVisibleHarness = async (page) => {');
    expect(source).toContain("query !== '(display-mode: standalone)'");
    expect(source).toContain('window.__MAZER_SIMULATED_HIDDEN__ = true;');
    expect(source).toContain("document.dispatchEvent(new Event('visibilitychange'));");
    expect(source).toContain("id: '01-standalone-first-visible-home'");
    expect(source).toContain("window.addEventListener('pointerdown', recordInteraction, true);");
    expect(source).toContain("window.addEventListener('keydown', recordInteraction, true);");
    expect(source).toContain('interactionTransitions: readiness.state.interactions');
    expect(source).toContain("firstVisibleHomeOnly: args['first-visible-home'] === true || args['first-visible-home'] === 'true'");
    expect(source).toContain('const gameScale = window.__MAZER_GAME__?.scale;');
    expect(source).toContain('gameScale?.width === width');
    expect(source).toContain('gameScale?.height === height');
    expect(source).toContain('const mobileViewport = viewport.width < 720;');
    expect(source).toContain('hasTouch: transition ? false : mobileViewport');
    expect(source).toContain('isMobile: transition ? false : mobileViewport');
    expect(source).toContain("assertVisualScreenContract(screenContract);");
    expect(source).toContain('buildVisualScreenContract({');
    expect(source).toContain('const waitForVisualBuildSettled = async (page, { requireReadableTitle = false, timeoutMs = DEFAULT_TIMEOUT_MS } = {}) => {');
    expect(source).toContain('requireReadableTitle = false');
    expect(source).toContain('visual?.title?.visible === true && visual?.title?.progressPercent >= 95');
    expect(source).toContain("drawStage?.complete === true || drawStage?.lifecyclePhase === 'settled'");
    expect(source).toContain("visual?.runtime?.playLifecycle?.inputLocked === false");
    expect(source).toContain('export const evaluateAuthenticatedFixtureReadiness = ({ runtime = null, visual = null } = {}) => {');
    expect(source).toContain('export const waitForAuthenticatedFixtureReady = async (page, {');
    expect(source).toContain("button?.semanticAction === semanticAction");
    expect(source).toContain("error.code = 'AUTHENTICATED_FIXTURE_READINESS_TIMEOUT';");
    expect(source).toContain('const playGeometrySettled = !requireSettledPlayGeometry');
    expect(source).toContain('Number.isFinite(board?.left)');
    expect(source).toContain('Number.isFinite(board?.top)');
    expect(source).toContain('Number.isFinite(board?.right)');
    expect(source).toContain('Number.isFinite(board?.bottom)');
    expect(source).toContain("findAuthenticatedFixtureAction(buttons, 'Settings', 'Settings')");
    expect(source).toContain("if (authFixture === 'authenticated') {");
    expect(source).toContain('await waitForAuthenticatedFixtureReady(page, { timeoutMs });');
    expect(source).toContain('expectedOverlay: overlay');
    expect(source).toContain("visual?.runtime?.mode === expectedMode\n            && visual?.runtime?.overlay === expectedOverlay");
    expect(source).toContain('screenContract: optionsSurface.screenContract');
    expect(source).toContain('const resolveRouteWithParams = (route, params) => {');
    expect(source).toContain('const isAuthGatedMenuSurface = (surface) => (');
    expect(source).toContain("hasVisualButton(surface, 'Login')");
    expect(source).toContain("const hasVisualButton = (surface, text, { iconOnly = null } = {}) => (");
    expect(source).toContain('const OPTIONS_BASE_EXPECTED_LABELS = Object.freeze([');
    expect(source).toContain('export const matchesExpectedTextLabel = (actualLabel, expectedLabel) => (');
    expect(source).toContain('export const hasExpectedTextLabels = (actualLabels, expectedLabels) => (');
    expect(source).toContain('const INLINE_STATE_TEXT_LABELS = Object.freeze([');
    expect(source).toContain('allowStateSuffix: INLINE_STATE_TEXT_LABELS.includes(expectedLabel)');
    expect(source).toContain('expected: expectedLabelDescriptors');
    expect(source).toContain('return hasExpectedTextLabels(labels, expectedLabels);');
    expect(source).toContain("actualLabel.startsWith(`${expectedLabel}: `)");
    expect(source).toContain('actualLabel.slice(expectedLabel.length + 2).trim().length > 0');
    expect(source).toContain('const OPTIONS_BOTTOM_EXPECTED_LABELS = Object.freeze([');
    // MAZER-UI-100: Reset progress and Sign out left the Settings sheet for the
    // account page, so neither is expected at the bottom of Settings any more.
    expect(source).not.toContain("  'Sign out'\n]);");
    expect(source).not.toContain("  'Reset progress',\n");
    // 'Account' lives in a separate surface reached via Profile, never at the
    // bottom of Options. Asserting the absence of the old value keeps this
    // contract from silently reverting.
    expect(source).not.toContain("const OPTIONS_BOTTOM_EXPECTED_LABELS = Object.freeze([\n  'Account'\n]);");
    expect(source).not.toContain("authenticated ? 'Log out' : 'Account'");
    expect(source).not.toContain("surfaces.menu.authStatus === 'authenticated' || hasTextLabels(surfaces.options, ['Log out'])");
    expect(source).toContain('hasLabels(surfaces.optionsBottom, optionsBottomExpectedLabels)');
    expect(source).toContain("collectOverlayScrollBottomIssues('options-bottom', surfaces.optionsBottom, optionsBottomExpectedLabels)");
    expect(source).toContain('const getVisualButtonPoint = (visual, text) => {');
    expect(source).toContain("const button = (visual?.buttons ?? []).find((entry) => entry?.text === text && isFiniteBounds(entry?.bounds));");
    expect(source).toContain("login: getVisualButtonPoint(visual, 'Login') ?? {");
    expect(source).toContain("start: getVisualButtonPoint(visual, 'Start') ?? {");
    expect(source).toContain("options: getVisualButtonPoint(visual, 'Settings') ?? {");
    expect(source).toContain("hasVisualButton(surfaces.menu, 'Settings', { iconOnly: true })");
    expect(source).toContain('const openOptionsOverlayViaQa = async (page, timeoutMs) => {');
    expect(source).toContain('window.__MAZER_QA__?.openSettingsOverlay');
    expect(source).toContain('api.openSettingsOverlay()');
    expect(source).toContain('Unable to open Settings through QA bridge');
    expect(source).toContain('const PLAY_TRAIL_SEED_MOVES = Object.freeze([');
    expect(source).toContain('const seedPlayTrailForVisualProof = async (');
    expect(source).toContain('{ expectTrailShineEnabled = true, timeoutMs = DEFAULT_TIMEOUT_MS } = {}');
    expect(source).toContain('window.__MAZER_QA__?.movePlayPlayer');
    expect(source).toContain('visual?.markerStyle?.trailShineEnabled === expected');
    expect(source).toContain("const trailShineChecks = ['menu', 'play'].map((id) => createCheck(");
    expect(source).toContain('`${id}-trail-shine-white`');
    expect(source).toContain('EXPECTED_TRAIL_SHINE_COLOR = 0xf1faf6');
    expect(source).toContain('EXPECTED_TRAIL_SHINE_EDGE_COLOR = 0xe9fff1');
    expect(source).toContain('Unable to seed play trail for visual proof');
    expect(source).toContain("id: '01-menu'");
    expect(source).toContain("id: '02-auth'");
    expect(source).toContain("id: '02-options'");
    expect(source).toContain("id: '02-options-bottom'");
    expect(source).toContain("id: '03-play'");
    expect(source).toContain("id: '04-pause'");
    expect(source).toContain("id: '04-pause-bottom'");
    expect(source).toContain("mode: 'menu'");
    expect(source).toContain("mode: 'play'");
    expect(source).toContain("overlay: 'none'");
    expect(source).toContain("overlay: 'options'");
    expect(source).toContain("overlay: 'auth'");
    expect(source).toContain("overlay: 'pause'");
    expect(source).toContain('expectedLabels: []');
    expect(source).toContain("hasLabels(surfaces.menu, ['Login']) && hasVisualButton(surfaces.menu, 'Settings', { iconOnly: true })");
    expect(source).toContain('const closeOverlayToMenu = async (page, timeoutMs) => {');
    expect(source).toContain("await clickPoint(page, point, 'Back');");
    expect(source).toContain("const pathStyleSurfaceIds = ['menu', 'options', 'play', 'pause'];");
    expect(source).toContain("resolveRouteWithParams(route, { authFixture: 'authenticated' })");
    expect(source).toContain('const openPauseOverlayViaQa = async (page, timeoutMs) => {');
    expect(source).toContain('await openPauseOverlayViaQa(page, timeoutMs);');
    expect(source).toContain('const playTrailSeed = options.skipPlayTrailSeed');
    expect(source).toContain('expectTrailShineEnabled: !options.reducedMotion');
    expect(source).toContain("reason: 'focused-topology-proof'");
    expect(source).toContain("const seedTopologyFixture = async (page, fixture) => {");
    expect(source).toContain("fixture !== 'wrap-enabled'");
    expect(source).toContain('markerStyle: menu.diagnostics.visual?.markerStyle');
    expect(source).toContain('hud: play.diagnostics.visual?.hud');
    expect(source).toContain('expectedLabels: []');
    expect(source).toContain("url.searchParams.set('mazeSeed', mazeSeed);");
    expect(source).toContain("url.searchParams.set('authFixture', authFixture);");
    expect(source).not.toContain("url.searchParams.set('pathStyle', pathStyle);");
    expect(source).toContain('expected=corridor');
    expect(source).toContain('const checks = buildSurfaceChecks({');
    expect(source).toContain('requirePlayTrailSeed: !options.skipPlayTrailSeed');
    expect(source).toContain("requireWrapPairs: topologyFixture === 'wrap-enabled'");
    expect(source).toContain('requirePlayTrailSeed = true');
    expect(source).toContain('requireTopologyDiagnostics = true');
    expect(source).toContain('reducedMotion = false');
    expect(source).toContain("'reduced-motion-rendering'");
    expect(source).toContain("'skipped for focused material and layout proof'");
    expect(source).toContain('const isIgnorableConsoleMessage = (message) => (');
    expect(source).toContain("message.text.includes('WebGL: CONTEXT_LOST_WEBGL')");
    expect(source).toContain("message.text.includes('preloaded using link preload but not used')");
    expect(source).toContain("message.text.includes('/fonts/space-grotesk/space-grotesk-latin-wght-normal.woff2')");
    expect(source).toContain("createCheck(\n      'play-player-green'");
    expect(source).toContain("createCheck(\n      'play-goal-red'");
    expect(source).toContain("createCheck(\n      'play-stick-controls'");
    expect(source).toContain("createCheck(\n      'play-trail-shine-seeded-on'");
    expect(source).toContain('...trailShineChecks');
    expect(source).toContain('deviceScaleFactor,');
    expect(source).toContain('authFixture: authFixture ?? null');
    expect(source).toContain('playTrailSeed,');
    expect(source).toContain('topologyFixture: topologyFixture ?? null');
    expect(source).toContain("`- Topology fixture: ${summary.topologyFixture ?? 'none'}`");
    expect(source).toContain("createCheck(\n      'menu-text-labels'");
    expect(source).toContain("createCheck(\n      'menu-title-readable'");
    expect(source).toContain("createCheck(\n      'auth-surface'");
    expect(source).toContain("createCheck(\n      'auth-text-labels'");
    expect(source).toContain('const AUTH_EXPECTED_LABELS = Object.freeze([');
    expect(source).not.toContain("'Play as guest'");
    // EMAIL/PASSWORD inline field labels were removed from this list: the
    // shared account OAuth portal redesign (769e63f6) means the signed-out
    // auth gate never renders them (see the comment above the constant's
    // declaration for the full evidence trail).
    expect(source).not.toContain("'EMAIL'");
    expect(source).not.toContain("'PASSWORD'");
    expect(source).toContain('hasLabels(surfaces.auth, AUTH_EXPECTED_LABELS)');
    expect(source).toContain('const collectTextBoundsIssues = (surfaceId, surface, viewport) => {');
    expect(source).toContain('const collectNativeInputBoundsIssues = (surfaceId, surface, viewport) => {');
    expect(source).toContain('const collectTextOverlapIssues = (surfaceId, surface) => {');
    expect(source).toContain('export const collectMenuControlSpacingIssues = (surface) => {');
    expect(source).toContain('const collectProgressionBadgeGeometryIssues = (surfaceId, surface, viewport) => {');
    expect(source).toContain("issues.push('menu:player-level-glyph-visible');");
    expect(source).not.toContain('menu:ai-level-settings-size-mismatch=');
    expect(source).not.toContain('menu:ai-level-settings-top-mismatch=');
    expect(source).not.toContain("issues.push('menu:missing-ai-level-glyph');");
    expect(source).not.toContain('menu:ai-level-to-settings-gap=');
    expect(source).toContain("surface?.mode !== 'play'");
    expect(source).toContain('badge.width > board.width + 1');
    expect(source).not.toContain('progression-badge-not-above-play-board');
    expect(source).not.toContain('progression-badge-not-above-menu-board');
    expect(source).toContain('progression-badge-to-pause-gap=');
    expect(source).toContain("'progression-badge-geometry'");
    expect(source).toContain("createCheck(\n      'mobile-text-label-bounds'");
    expect(source).toContain("createCheck(\n      'mobile-native-input-bounds'");
    expect(source).toContain("createCheck(\n      'mobile-text-overlap'");
    expect(source).toContain("createCheck(\n      'mobile-control-spacing'");
    expect(source).toContain("createCheck(\n      'mobile-badge-text-fit'");
    expect(source).toContain('const collectOverlayScrollAffordanceIssues = (surfaceId, surface) => {');
    expect(source).toContain('const collectOverlayScrollCueTextIssues = (surfaceId, surface) => {');
    expect(source).toContain('text-crosses-scroll-edge-cue');
    expect(source).toContain("'overlay-scroll-edge-cue-text-clearance'");
    expect(source).not.toContain('text-under-bottom-fade');
    expect(source).toContain('const requiredRects = scroll.enabled === true');
    expect(source).toContain("if (scroll.enabled !== true) {");
    expect(source).toContain('const collectButtonLabelContainmentIssues = (surfaceId, surface) =>');
    expect(source).toContain('const collectButtonLabelFillIssues = (surfaceId, surface) =>');
    expect(source).toContain('progressionBadge fontSize=');
    expect(source).not.toContain('pause-height=');
    expect(source).toContain('const collectGuideTextContainmentIssues = (surfaceId, surface) => {');
    expect(source).toContain('const collectWrapTopologyDiagnosticIssues = (surfaceId, surface, { requirePairs = false } = {}) => {');
    expect(source).toContain('const collectCyberArcadeMaterialIssues = (surfaceId, surface) => {');
    expect(source).toContain('material.geometry?.textTextureResolution !== 1');
    expect(source).toContain("material.geometry?.textTransformOwner !== 'game-canvas-only'");
    expect(source).toContain("'cyber-arcade-material-system'");
    expect(source).toContain('materialSystem: menu.diagnostics.visual?.materialSystem');
    expect(source).toContain("createCheck(\n      'mobile-overlay-scroll-affordance'");
    expect(source).toContain("createCheck(\n      'mobile-overlay-scroll-reachability'");
    expect(source).toContain("createCheck(\n      'button-label-containment'");
    expect(source).toContain("createCheck(\n      'button-label-fill'");
    expect(source).toContain("createCheck(\n      'guide-text-containment'");
    expect(source).toContain("createCheck(\n      'wrap-topology-diagnostics'");
    expect(source).toContain('const scrollOverlayToBottom = async (page, { timeoutMs = DEFAULT_TIMEOUT_MS } = {}) => {');
    expect(source).toContain('const desktopViewport = (before.visual?.viewport?.width ?? 0) >= 720;');
    expect(source).toContain('const wheelDelta = Math.max(scroll.maxOffset * 4, dragDistance);');
    expect(source).toContain('await page.mouse.wheel(0, wheelDelta);');
    expect(source).toContain('expectedLabels: optionsBottomExpectedLabels');
    expect(source).toContain("collectOverlayScrollBottomIssues('pause-bottom', surfaces.pauseBottom, [])");
    expect(source).toContain('optionsSurface.diagnostics.visual?.overlayUi');
    expect(source).toContain('pause.diagnostics.visual?.overlayUi');
    expect(source).toContain("nativeInputs: authSurface.nativeInputs");
    expect(source).toContain('progressionBadge: menu.diagnostics.visual?.progressionBadge');
    expect(source).toContain('menuAiProgressionBadge: menu.diagnostics.visual?.menuAiProgressionBadge');
    expect(source).toContain('title: menu.diagnostics.visual?.title');
    expect(source).toContain('generation: menu.diagnostics.runtime?.generation');
    expect(source).toContain('progressionBadge: authSurface.diagnostics.visual?.progressionBadge');
    expect(source).toContain('progressionBadge: play.diagnostics.visual?.progressionBadge');
    expect(source).toContain('generation: play.diagnostics.runtime?.generation');
    expect(source).toContain('all active text labels stay inside viewport');
    expect(source).toContain('the active-play level glyph fits its chrome');
    expect(source).toContain("deviceScaleFactor: parseIntegerArg(args['device-scale-factor'], DEFAULT_DEVICE_SCALE_FACTOR)");
    expect(source).toContain("reducedMotion: args['reduced-motion'] === true || args['reduced-motion'] === 'true'");
    expect(source).toContain("reducedMotion: options.reducedMotion ? 'reduce' : 'no-preference'");
    expect(source).toContain("skipPlayTrailSeed: args['skip-play-trail-seed'] === true || args['skip-play-trail-seed'] === 'true'");
    expect(source).toContain("topologyFixture: typeof args['topology-fixture'] === 'string' ? args['topology-fixture'] : undefined");
    expect(source).toContain("authFixture: typeof args['auth-fixture'] === 'string' ? args['auth-fixture'] : undefined");
    expect(source).toContain("authFixture: result.authFixture");
    expect(source).toContain("preferenceFixture: typeof args['preference-fixture'] === 'string' ? args['preference-fixture'] : undefined");
    expect(source).toContain("if (preferenceFixture !== 'fresh') {");
    expect(source).toContain("'fresh-session-defaults'");
    expect(source).toContain('hasLabelsAcross(');
    expect(source).toContain("'Full maze view.'");
    expect(source).toContain("'Trail stays.'");
    expect(source).toContain("'Slow white shine.'");
    expect(source).toContain("'Shifts 1 tile at walls.'");
    expect(source).toContain('preferenceFixture: result.preferenceFixture');
    expect(source).toContain('window.requestAnimationFrame(() => {');
    expect(source).toContain('window.requestAnimationFrame(resolvePaint);');
    expect(source).toContain('const exerciseReducedMotionPreferenceChange = async (page, timeoutMs) => {');
    expect(source).toContain("await page.emulateMedia({ reducedMotion: 'reduce' });");
    expect(source).toContain("await page.emulateMedia({ reducedMotion: 'no-preference' });");
    expect(source).toContain("'reduced-motion-preference-change'");
    expect(source).toContain('reducedMotionToggle.initial === false');
    expect(source).toContain('// Restoring the operating-system motion preference redraws the canvas UI.');
    expect(source).toContain("const startsAtAuthOverlay = initialDiagnostics.visual?.runtime?.mode === 'menu'");
    expect(source).toContain("authenticatedUrl.searchParams.set('runtimeDiagnostics', '1');");
    expect(source).toContain("authenticatedUrl.searchParams.set('authFixture', 'authenticated');");
    expect(source).not.toContain('window.__MAZER_QA__?.startGuestPlayMode?.() ?? null');
    expect(source).not.toContain('Guest visual fixture action rejected');
    expect(source).toContain('surfaces.auth.captured === true');
    expect(source).toContain('const menu = await captureSurface({');
    expect(source).toContain("resolveRouteWithParams(route, { authFixture: 'authenticated' })");
    expect(source).not.toContain("expectedLabels: ['Exit', 'Start', 'Options']");
    expect(source).toContain("hasVisualButton(surfaces.menu, 'Start') && hasVisualButton(surfaces.menu, 'Settings', { iconOnly: true })");
    expect(source).toContain("surfaces.options.mode === 'menu' && surfaces.options.overlay === 'options'");
    expect(source).toContain('const optionsCaptureExpectedLabels = [...OPTIONS_BASE_EXPECTED_LABELS];');
    expect(source).toContain('expectedLabels: optionsBottomExpectedLabels');
    expect(source).toContain('skipWait = false');
    expect(source).toContain('skipWait ? await readDiagnostics(page)');
    expect(source).toContain('return expected.every(({ allowStateSuffix, expectedLabel }) => labels.some((actualLabel) => (');
    expect(source).not.toContain('Surface ${id} missing labels after direct diagnostics read');
    expect(source).toContain('const diagnostics = skipWait ? await readDiagnostics(page) : await waitForSurface(page, {');
    expect(source).toContain('await openOptionsOverlayViaQa(page, timeoutMs);');
    expect(source).toContain("skipWait: authFixture === 'authenticated' || startsAtAuthOverlay");
    expect(source).toContain('expectedLabels: optionsCaptureExpectedLabels');
    expect(source).toContain('hasLabels(surfaces.options, OPTIONS_BASE_EXPECTED_LABELS)');
    expect(source).toContain("!hasLabels(surfaces.options, ['Game Toggles', 'Maze Scale', 'Camera Scale'])");
    expect(source).toContain("'play-settings-cog'");
    expect(source).toContain("!hasLabels(surfaces.play, ['PAUSE', 'RESET'])");
    // MAZER-UI-095: pause opens the in-game Menu dropdown; its rows are the play rows of the shared row model
    // (checked as dropdown buttons). The trimmed sheet's toggles are asserted after a real Settings click.
    expect([...source.match(/const PAUSE_MENU_EXPECTED_ROWS = Object\.freeze\(\[([^\]]*)\]\);/)[1].matchAll(/'([^']*)'/g)].map((entry) => entry[1])).toEqual(buildLegacyMenuRows('play', { soundEnabled: true }).map((row) => row.label));
    expect(source).toContain("const PAUSE_SETTINGS_EXPECTED_LABELS = Object.freeze([\n  'Reduce motion',\n  'Haptics'\n]);");
    expect(source).toContain('hasMenuRowButtons(surfaces.pause, PAUSE_MENU_EXPECTED_ROWS)');
    // Guide and Sound are header chips now (Zac 2026-12-09): the capture checks them by their published names.
    expect([...source.match(/const PAUSE_MENU_EXPECTED_QUICK = Object\.freeze\(\[([^\]]*)\]\);/)[1].matchAll(/'([^']*)'/g)].map((entry) => entry[1])).toEqual(LEGACY_MENU_QUICK_IDS.map((id) => LEGACY_MENU_ROW_LABELS[id]));
    expect(source).toContain('hasMenuRowButtons(surfaces.pause, PAUSE_MENU_EXPECTED_QUICK)');
    expect(source).toContain("!hasLabels(surfaces.pause, ['GUIDE'])");
    expect(source).toContain('hasLabels(surfaces.pauseBottom, PAUSE_SETTINGS_EXPECTED_LABELS)');
    expect(source).toContain("getVisualButtonPoint(pause.diagnostics.visual, 'Settings')");
    expect(source).not.toContain("hasLabels(surfaces.pause, ['GUIDE', 'Board Zoom'");
    expect(source).not.toContain('Board Zoom');
    expect(source).toContain('const reportPath = resolve(outputDir, \'report.md\');');
    expect(source).toContain('![Menu](${summary.screenshots.menu})');
    expect(source).toContain('![Auth](${summary.screenshots.auth})');
    expect(source).toContain('const DEFAULT_TRANSITION_VIEWPORTS = Object.freeze({');
    expect(source).toContain('const captureViewportTransition = async ({');
    expect(source).toContain("if (overlay === 'none') {");
    expect(source).toContain('const stableBoardDiagnostics = (board) => board ? {');
    expect(source).toContain('await page.setViewportSize(viewport);');
    expect(source).toContain('restoredDiagnosticsMatch: JSON.stringify(initial.diagnostics) === JSON.stringify(restored.diagnostics)');
    expect(source).toContain('nativeInputs: surface.nativeInputs');
    expect(source).toContain('const buildViewportTransitionChecks = (transitions) =>');
    expect(source).toContain('checks.push(...buildViewportTransitionChecks(transitions));');
  });
});

describe('forced account failure fallback anatomy check (MAZER-ACCT-043)', () => {
  const surface = (labels, buttons) => ({
    buttons: buttons.map((text) => ({ text })),
    textLabels: labels.map((text) => ({ text }))
  });
  // Auth Surface v2 (2026-11-15): the MAZER kicker and Mazer title are part of the approved anatomy; the one button
  // reads Sign in (busy: Signing in…).
  const goodLabels = ['MAZER', 'Mazer', 'Sign-in is unavailable right now. Try again in a minute.', 'Sign in'];
  const goodButtons = ['Sign in'];

  test('passes for the fallback: kicker, title, one notice and one Sign in button', () => {
    expect(evaluateAuthStatusAnatomy(surface(goodLabels, goodButtons))).toEqual({ failures: [], pass: true });
  });

  test('the signed-out lead passes too', () => {
    expect(evaluateAuthStatusAnatomy(surface(['MAZER', 'Mazer', 'Sign in to play.', 'Sign in'], goodButtons)).pass).toBe(true);
  });

  test('an in-flight Signing in… button still counts as the single button', () => {
    expect(evaluateAuthStatusAnatomy(surface(goodLabels, ['Signing in…'])).pass).toBe(true);
  });

  test('the retired Try again label no longer counts as the button', () => {
    expect(evaluateAuthStatusAnatomy(surface(goodLabels, ['Try again'])).failures).toEqual(['retry-button-count=0', 'extra-buttons-present']);
  });

  test.each([
    ['old Welcome title', [...goodLabels, 'Welcome'], goodButtons, ['account-title-or-marker-present']],
    ['old Welcome back title', [...goodLabels, 'Welcome back'], goodButtons, ['account-title-or-marker-present']],
    ['username line', [...goodLabels, 'Username: fawxzzy'], goodButtons, ['account-wording-present']],
    ['password wording', [...goodLabels, 'Forgot password?'], goodButtons, ['account-wording-present']],
    ['create account link', [...goodLabels, 'Create Account'], [...goodButtons, 'Create Account'], ['extra-buttons-present', 'account-wording-present']],
    ['two retry buttons', goodLabels, [...goodButtons, 'Sign in'], ['retry-button-count=2']],
    ['no button', goodLabels, [], ['retry-button-count=0']],
    ['guest action', goodLabels, [...goodButtons, 'Play as guest'], ['extra-buttons-present', 'forbidden-guest-skip-close-or-back-action']],
    ['back chevron', goodLabels, [...goodButtons, 'Back'], ['extra-buttons-present', 'forbidden-guest-skip-close-or-back-action']]
  ])('fails closed on %s', (_name, labels, buttons, failures) => {
    expect(evaluateAuthStatusAnatomy(surface(labels, buttons))).toEqual({ failures, pass: false });
  });

  test('a missing surface fails instead of passing vacuously', () => {
    expect(evaluateAuthStatusAnatomy(undefined).pass).toBe(false);
  });
});

describe('fixed Settings sheet scroll exemption', () => {
  const panel = { left: 8, top: 8, width: 389, height: 942, right: 397, bottom: 950, centerX: 202.5, centerY: 479 };
  const noScroll = { enabled: false, maxOffset: 0, offset: 0, thumb: null, track: null, viewport: null };

  test('accepts a pause or options sheet surface with real card bounds and no scroll viewport', () => {
    expect(isFixedCardWithoutScroll('pause', { overlayUi: { panel, scroll: noScroll } })).toBe(true);
    expect(isFixedCardWithoutScroll('pause-bottom', { overlayUi: { panel, scroll: noScroll } })).toBe(true);
    expect(isFixedCardWithoutScroll('options', { overlayUi: { panel, scroll: noScroll } })).toBe(true);
    expect(isFixedCardWithoutScroll('options-bottom', { overlayUi: { panel, scroll: noScroll } })).toBe(true);
  });

  test('fails closed for other surfaces, a missing card panel, or a real scroll viewport', () => {
    expect(isFixedCardWithoutScroll('menu', { overlayUi: { panel, scroll: noScroll } })).toBe(false);
    expect(isFixedCardWithoutScroll('options-guide', { overlayUi: { panel, scroll: noScroll } })).toBe(false);
    expect(isFixedCardWithoutScroll('pause', { overlayUi: { scroll: noScroll } })).toBe(false);
    expect(isFixedCardWithoutScroll('options', { overlayUi: { scroll: noScroll } })).toBe(false);
    expect(isFixedCardWithoutScroll('pause', undefined)).toBe(false);
    for (const id of ['pause', 'options']) {
      expect(isFixedCardWithoutScroll(id, {
        overlayUi: { panel, scroll: { ...noScroll, viewport: { left: 24, top: 64, width: 357, height: 300, right: 381, bottom: 364, centerX: 202, centerY: 214 } } }
      })).toBe(false);
      expect(isFixedCardWithoutScroll(id, { overlayUi: { panel, scroll: { ...noScroll, enabled: true } } })).toBe(false);
    }
  });
});

// The capture script is plain Node and cannot import the TypeScript plan modules,
// so its expected labels are literals. These tests are the tie to the plan
// modules: a renamed or removed Settings row / Guide row / footer fails here
// instead of leaving a stale expectation in the capture script (the failure mode
// that left the pre-sheet GUIDE dropdown and docked Sign out bar expectations
// behind after PR #386).
describe('capture label expectations stay tied to the Settings and Guide plan modules', () => {
  const source = readFileSync(resolve(process.cwd(), 'scripts/analysis/capture-ui-surfaces.mjs'), 'utf8');
  const readLabels = (constantName) => {
    const match = source.match(new RegExp(`const ${constantName} = Object\\.freeze\\(\\[([^\\]]*)\\]\\);`));
    if (!match) {
      throw new Error(`Missing ${constantName} in capture-ui-surfaces.mjs`);
    }
    return [...match[1].matchAll(/'([^']*)'/g)].map((entry) => entry[1]);
  };
  const settingsRowLabels = (signedIn) => buildLegacySettingsSheetModel('menu', { signedIn })
    .sections.flatMap((section) => section.rows)
    .filter((row) => row.kind !== 'heading')
    .map((row) => row.label);

  test('OPTIONS_BASE_EXPECTED_LABELS are all rows of the menu Settings sheet', () => {
    const labels = readLabels('OPTIONS_BASE_EXPECTED_LABELS');
    expect(labels.length).toBeGreaterThan(0);
    const rows = settingsRowLabels(true);
    for (const label of labels) {
      expect(rows, `${label} is not a Settings sheet row`).toContain(label);
    }
  });

  test('OPTIONS_BOTTOM_EXPECTED_LABELS are signed-in Settings rows; Sign out and Reset progress are on no Settings sheet (MAZER-UI-100)', () => {
    const labels = readLabels('OPTIONS_BOTTOM_EXPECTED_LABELS');
    expect(labels.length).toBeGreaterThan(0);
    const signedInRows = settingsRowLabels(true);
    for (const label of labels) {
      expect(signedInRows, `${label} is not a signed-in Settings sheet row`).toContain(label);
    }
    for (const signedIn of [true, false]) {
      expect(settingsRowLabels(signedIn)).not.toContain('Sign out');
      expect(settingsRowLabels(signedIn)).not.toContain('Reset progress');
    }
  });

  test('the Guide entry label is the Menu Guide chip; the Settings sheet no longer opens the Guide', () => {
    // MAZER-UI-096: Guide moved from the Settings sheet to the Menu dropdown; Zac 2026-12-09 made it a header chip (same published name).
    expect(LEGACY_MENU_QUICK_IDS).toContain('guide');
    expect(source).toContain(`const OPTIONS_GUIDE_OPEN_LABEL = '${LEGACY_MENU_ROW_LABELS.guide}';`);
    const sheetGuideRows = buildLegacySettingsSheetModel('menu').sections
      .flatMap((section) => section.rows)
      .filter((row) => row.command?.type === 'OPEN_GUIDE');
    expect(sheetGuideRows).toEqual([]);
  });

  test('OPTIONS_GUIDE_EXPECTED_LABELS are exactly the Guide title, row headings and footer', () => {
    const labels = readLabels('OPTIONS_GUIDE_EXPECTED_LABELS');
    const model = buildLegacyGuideSheetModel('menu');
    expect(labels).toEqual([
      LEGACY_GUIDE_TITLE,
      ...LEGACY_GUIDE_ROWS.map((row) => row.heading),
      LEGACY_GUIDE_CLOSE_LABEL
    ]);
    expect(model.closeLabel).toBe(LEGACY_GUIDE_CLOSE_LABEL);
    expect(source).toContain(`const OPTIONS_GUIDE_CLOSE_LABEL = '${LEGACY_GUIDE_CLOSE_LABEL}';`);
  });
});

describe('Guide sub-view containment', () => {
  const rect = (left, top, width, height) => ({
    bottom: top + height, centerX: left + (width / 2), centerY: top + (height / 2), height, left, right: left + width, top, width
  });
  const guideSurface = (labels, scroll = { enabled: false, viewport: null }) => ({
    overlayUi: { guidePanel: rect(24, 130, 357, 700), scroll },
    textLabels: labels
  });

  test('skips an absent or skipped surface (viewport-transition proof)', () => {
    expect(collectGuideTextContainmentIssues('options-guide', undefined)).toEqual([]);
    expect(collectGuideTextContainmentIssues('options-guide', { skipped: true })).toEqual([]);
  });

  test('requires the Guide card bounds once the surface was captured', () => {
    expect(collectGuideTextContainmentIssues('options-guide', { overlayUi: { guidePanel: null }, textLabels: [] }))
      .toEqual(['options-guide:missing-guide-panel-bounds']);
  });

  test('passes labels inside the card (the header Close pill sits above it by design) and flags escapes', () => {
    const inside = { bounds: rect(48, 200, 200, 20), text: 'Goal' };
    const closePill = { bounds: rect(300, 8, 76, 44), text: 'Close' };
    expect(collectGuideTextContainmentIssues('options-guide', guideSurface([inside, closePill]))).toEqual([]);
    const escaped = { bounds: rect(48, 200, 400, 20), text: 'Move' };
    expect(collectGuideTextContainmentIssues('options-guide', guideSurface([inside, escaped])))
      .toEqual(['options-guide:Move:outside-guide-panel']);
  });

  test('when the body scrolls, rows scrolled entirely out of the card are masked rather than flagged', () => {
    const scrolling = { enabled: true, viewport: rect(40, 190, 320, 480) };
    const maskedAbove = { bounds: rect(48, 60, 200, 20), text: 'Goal' };
    expect(collectGuideTextContainmentIssues('options-guide', guideSurface([maskedAbove], scrolling))).toEqual([]);
    expect(collectGuideTextContainmentIssues('options-guide', guideSurface([maskedAbove]))).toEqual([
      'options-guide:Goal:outside-guide-panel'
    ]);
  });
});

describe('overlay exit control resolution', () => {
  const rect = (left, top, width, height) => ({
    bottom: top + height, centerX: left + (width / 2), centerY: top + (height / 2), height, left, right: left + width, top, width
  });

  test('prefers the published back affordance', () => {
    expect(resolveOverlayExitPoint({
      buttons: [{ bounds: rect(40, 600, 300, 48), text: 'Back to menu' }],
      overlayUi: { backChevron: rect(300, 8, 76, 44) }
    })).toEqual({ x: 338, y: 30 });
  });

  test('falls back to a labelled Back to menu row, then a Close pill, when no back affordance is published', () => {
    expect(resolveOverlayExitPoint({
      buttons: [{ bounds: rect(300, 8, 76, 44), text: 'Close' }, { bounds: rect(40, 600, 300, 48), text: 'Back to menu' }],
      overlayUi: { backChevron: null }
    })).toEqual({ x: 190, y: 624 });
    expect(resolveOverlayExitPoint({
      buttons: [{ bounds: rect(300, 8, 76, 44), text: 'Close' }],
      overlayUi: {}
    })).toEqual({ x: 338, y: 30 });
  });

  test('returns null when the sheet exposes no exit control', () => {
    expect(resolveOverlayExitPoint({ buttons: [], overlayUi: {} })).toBeNull();
    expect(resolveOverlayExitPoint(undefined)).toBeNull();
  });
});

describe('Start tap retry against the menu intro input lock', () => {
  test('the capture flow starts play through the bounded retry helper, not a single raw tap', () => {
    const source = readFileSync(resolve(process.cwd(), 'scripts/analysis/capture-ui-surfaces.mjs'), 'utf8');
    expect(source).toContain('export const clickStartUntilPlay = async (page, point, { attempts = 6, settleMs = 1500 } = {}) => {');
    expect(source).toContain('await clickStartUntilPlay(page, menuButtons.start);');
    expect(source).not.toContain("await clickPoint(page, menuButtons.start, 'Start');");
    expect(source).toContain('Start did not enter play mode after');
  });
});
