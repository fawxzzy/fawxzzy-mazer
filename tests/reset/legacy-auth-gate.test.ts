import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, test } from 'vitest';
import {
  LEGACY_GUEST_PLAY_ACCESS_ENABLED,
  isLegacyPlayAccessAllowed
} from '../../src/legacy-runtime/legacyGuestAccess';

describe('legacy full auth gate', () => {
  test('requires authentication and exposes no guest entry route', () => {
    const menuSceneSource = readFileSync(resolve(process.cwd(), 'src/scenes/MenuScene.ts'), 'utf8').replace(/\r\n/g, '\n');

    expect(LEGACY_GUEST_PLAY_ACCESS_ENABLED).toBe(false);
    expect(isLegacyPlayAccessAllowed('guest', { authResolved: false, guestPlayGranted: false })).toBe(false);
    expect(isLegacyPlayAccessAllowed('unavailable', { authResolved: true, guestPlayGranted: false })).toBe(false);
    expect(isLegacyPlayAccessAllowed('guest', { authResolved: true, guestPlayGranted: true })).toBe(false);
    expect(isLegacyPlayAccessAllowed('authenticated', { authResolved: true, guestPlayGranted: false })).toBe(true);
    expect(menuSceneSource).toContain('private guestPlayGranted = false;');
    expect(menuSceneSource).toContain("this.authGateLocked = snapshot.status !== 'authenticated' && !this.guestPlayGranted;");
    expect(menuSceneSource).toContain('const playAccessAllowed = this.hasLegacyPlayAccess();');
    expect(menuSceneSource).toContain('if (!this.hasLegacyPlayAccess()) {');
    // Enter is the keyboard Play button: it needs play access AND the front-door start gate (dropdown, DOM sheets and the
    // close-release window all keep Start off; src/legacy-runtime/legacyFrontDoorStartGate.ts).
    expect(menuSceneSource).toContain('if (this.hasLegacyPlayAccess() && !this.isFrontDoorStartBlocked()) {\n        this.requestLegacyPlayStart();\n      }');
    expect(menuSceneSource).not.toContain("if (lowerKey === 'g' && this.mode === 'menu' && this.overlay === 'auth') {");
    expect(menuSceneSource).not.toContain("text: 'Play as guest'");
    expect(menuSceneSource).toContain('startGuestPlayMode: (): LegacyQaOverlayResult => this.handleLegacyQaStartGuestPlayMode()');
    expect(menuSceneSource).toContain('private handleLegacyQaStartGuestPlayMode(): LegacyQaOverlayResult {');
  });

  test('draws the failure fallback from the status view-model: loader icon, one line, ONE Try again button, no guest action', () => {
    const menuSceneSource = readFileSync(resolve(process.cwd(), 'src/scenes/MenuScene.ts'), 'utf8')
      .replace(/\r\n/g, '\n');
    const start = menuSceneSource.indexOf('  private buildAuthOverlay(): void {');
    const end = menuSceneSource.indexOf('  private drawLegacyAccountStatusIcon(', start);
    const overlaySource = menuSceneSource.slice(start, end);

    expect(overlaySource).toContain('resolveLegacyAccountStatus({');
    expect(overlaySource).toContain('status.button.label');
    expect(overlaySource).toContain('layout.button.width');
    expect(overlaySource.match(/createLegacyAuthActionButton\(/g)).toHaveLength(1);
    expect(overlaySource).toContain("'primary'");
    expect(overlaySource).toContain('void this.handleSharedAccountAuthorization()');
    for (const gone of ['Play as guest', 'handleLegacyGuestPlay', 'handleLegacyAuthSubmit', 'Create', 'Privacy', 'Welcome']) {
      expect(overlaySource).not.toContain(gone);
    }
  });

  test('halts gameplay and ambient updates while the forced auth screen is open', () => {
    const menuSceneSource = readFileSync(resolve(process.cwd(), 'src/scenes/MenuScene.ts'), 'utf8').replace(/\r\n/g, '\n');
    const updateStart = menuSceneSource.indexOf('  public update(time: number, delta: number): void {');
    const updateEnd = menuSceneSource.indexOf('  private initializeRuntimeDiagnostics(): void {', updateStart);
    const updateSource = menuSceneSource.slice(updateStart, updateEnd);
    const freezeAt = updateSource.indexOf("if (this.overlay === 'auth') {");

    expect(freezeAt).toBeGreaterThanOrEqual(0);
    expect(updateSource.indexOf('this.updateStars(time, delta);')).toBeGreaterThan(freezeAt);
    expect(updateSource.indexOf('this.updateMenuDemo(time);')).toBeGreaterThan(freezeAt);
    expect(updateSource.slice(freezeAt, updateSource.indexOf('this.updateStars(time, delta);'))).toContain('return;');
  });

  test('ends an active run synchronously before an auth owner transition can switch persistence scope', () => {
    const menuSceneSource = readFileSync(resolve(process.cwd(), 'src/scenes/MenuScene.ts'), 'utf8').replace(/\r\n/g, '\n');
    const applySnapshotStart = menuSceneSource.indexOf('  private applyLegacyAuthSnapshot(snapshot: LegacyAuthSessionSnapshot): void {');
    const applySnapshotEnd = menuSceneSource.indexOf('  private hasLegacyPlayAccess(): boolean {', applySnapshotStart);
    const applySnapshotSource = menuSceneSource.slice(applySnapshotStart, applySnapshotEnd);
    const ownerTransitionSource = applySnapshotSource.slice(
      applySnapshotSource.indexOf("const accountOwnerChangedDuringPlay = this.mode === 'play'"),
      applySnapshotSource.indexOf('this.authSnapshot = snapshot;')
    );

    expect(ownerTransitionSource).toContain('previousUserId !== snapshot.userId');
    expect(ownerTransitionSource).toContain('this.enterMenuMode();');
    expect(applySnapshotSource.indexOf('this.enterMenuMode();')).toBeLessThan(
      applySnapshotSource.indexOf('this.authSnapshot = snapshot;')
    );
    expect(applySnapshotSource.indexOf('this.authSnapshot = snapshot;')).toBeLessThan(
      applySnapshotSource.indexOf('this.loadPersistedLegacyProgressionState();')
    );
    expect(applySnapshotSource).toContain("if (accountOwnerChangedDuringPlay && snapshot.status !== 'authenticated') {");
    expect(applySnapshotSource).toContain('this.enterForcedLegacyAuthOverlay();');
  });

  test('revokes a prior guest grant before returning to the menu while signed out', () => {
    const menuSceneSource = readFileSync(resolve(process.cwd(), 'src/scenes/MenuScene.ts'), 'utf8');
    const enterMenuStart = menuSceneSource.indexOf('  private enterMenuMode(): void {');
    const enterMenuSource = menuSceneSource.slice(enterMenuStart, menuSceneSource.indexOf('  private startPlayMode(): void {', enterMenuStart));
    const revokeStart = menuSceneSource.indexOf('  private revokeLegacyGuestPlayGrant(): void {');
    const revokeSource = menuSceneSource.slice(revokeStart, revokeStart + 600);

    expect(enterMenuSource).toContain("if (this.authSnapshot.status !== 'authenticated') {");
    expect(enterMenuSource).toContain('this.revokeLegacyGuestPlayGrant();');
    expect(revokeSource).toContain('this.guestPlayGranted = false;');
    expect(revokeSource).toContain('this.pendingBootPlayStart = false;');
    expect(revokeSource).toContain("this.authGateLocked = this.authSnapshot.status !== 'authenticated';");
  });

  test('a direct-to-play boot waits for the gate to actually clear before starting play mode', () => {
    const menuSceneSource = readFileSync(resolve(process.cwd(), 'src/scenes/MenuScene.ts'), 'utf8');

    expect(menuSceneSource).toContain(
      'if (this.pendingBootPlayStart && !this.authGateAwaitingResolution && !this.authGateLocked) {'
    );
  });

  test('a freshly-loaded, signed-out session actually opens the forced auth overlay, not just computes the locked flag', () => {
    // Real regression, found live (not invented for this test): commit
    // c59c2a27 ("fix: complete shared account consumer contract") removed
    // the one branch in update()'s pendingAuthGateTransition handler that
    // ever calls enterForcedLegacyAuthOverlay() for the ordinary "just
    // booted, signed out" case, and nothing replaced it. authGateLocked was
    // still computed correctly and pendingAuthGateTransition still got set,
    // but nothing consumed that combination afterward -- confirmed live via
    // a real headless load with no auth fixture settling into
    // mode:'menu', overlay:'none' (a fully interactive, unauthenticated
    // menu) and staying there, never reaching overlay:'auth' at all.
    //
    // The restoration merges authGateLocked into the SAME condition as the
    // password-recovery case (rather than a second, textually-separate
    // else-if calling enterForcedLegacyAuthOverlay() again, which is what
    // c59c2a27 actually deleted) because tests/scenes/menu-render-frame
    // .test.ts's 'tears down the persistent play HUD before forced auth and
    // recovery overlays' test independently pins update() to call
    // enterForcedLegacyAuthOverlay() exactly once -- a literal two-branch
    // revert passes this test but fails that one. Both forms are logically
    // identical (same guard, same action); this one also satisfies the
    // older, still-active single-call-site contract.
    const menuSceneSource = readFileSync(resolve(process.cwd(), 'src/scenes/MenuScene.ts'), 'utf8').replace(/\r\n/g, '\n');
    const updateStart = menuSceneSource.indexOf('  public update(time: number, delta: number): void {');
    const pendingBlockEnd = menuSceneSource.indexOf('// pendingBootPlayStart intentionally stays pending', updateStart);
    const pendingBlockSource = menuSceneSource.slice(updateStart, pendingBlockEnd);

    expect(pendingBlockSource.match(/this\.enterForcedLegacyAuthOverlay\(\);/g)).toHaveLength(1);
    expect(pendingBlockSource).toContain("if (this.authGateLocked && this.overlay !== 'auth') {");
    // Ordering matters: the combined open-gate condition must come before
    // the close branch, so the two remain mutually exclusive on a single
    // pendingAuthGateTransition tick.
    const openGateAt = pendingBlockSource.indexOf("if (this.authGateLocked && this.overlay !== 'auth') {");
    const closeGateAt = pendingBlockSource.indexOf("} else if (!this.authGateLocked && !this.authGateAwaitingResolution && this.overlay === 'auth') {");
    expect(openGateAt).toBeGreaterThanOrEqual(0);
    expect(closeGateAt).toBeGreaterThan(openGateAt);
  });

  test('signing in successfully closes an auth overlay the gate opened, and clears the loading blocker', () => {
    const menuSceneSource = readFileSync(resolve(process.cwd(), 'src/scenes/MenuScene.ts'), 'utf8');

    expect(menuSceneSource).toContain(
      "} else if (!this.authGateLocked && !this.authGateAwaitingResolution && this.overlay === 'auth') {"
    );
    expect(menuSceneSource).toContain('this.overlay = \'none\';');

    const loadingScreenStart = menuSceneSource.indexOf('private syncLegacyAuthGateLoadingScreen(time: number): void {');
    const loadingScreenSnippet = menuSceneSource.slice(loadingScreenStart, loadingScreenStart + 1200);
    expect(loadingScreenSnippet).toContain('if (!this.authGateAwaitingResolution) {');
    expect(loadingScreenSnippet).toContain('this.authGateLoadingBlocker.destroy();');
    expect(loadingScreenSnippet).toContain('this.authGateLoadingBlocker = null;');
  });

  test('the loading screen blocks input at a depth above every overlay', () => {
    const menuSceneSource = readFileSync(resolve(process.cwd(), 'src/scenes/MenuScene.ts'), 'utf8');

    expect(menuSceneSource).toContain('const LEGACY_AUTH_GATE_LOADING_DEPTH = 5000;');
    expect(menuSceneSource).toContain('this.authGateLoadingBlocker.setDepth(LEGACY_AUTH_GATE_LOADING_DEPTH);');
    expect(menuSceneSource).toContain('this.authGateLoadingBlocker.setInteractive();');
  });
});
