import { readFileSync } from 'node:fs';
import { describe, expect, test, vi } from 'vitest';
import { createLegacyFeedbackLauncher } from '../../src/legacy-runtime/legacyFeedbackLauncher';
import {
  FRONT_DOOR_START_RELEASE_GUARD_MS,
  createSurfaceCloseEdge,
  isFrontDoorStartBlocked,
  type FrontDoorStartGateFacts
} from '../../src/legacy-runtime/legacyFrontDoorStartGate';

const base: FrontDoorStartGateFacts = {
  domSurfaceClosedAtMs: null,
  domSurfaceOpen: false,
  dropdownShown: false,
  nowMs: 10_000,
  overlay: 'none'
};

describe('front-door Start gate (TAP TO PLAY off while a dropdown or sub menu is up)', () => {
  test('bare front door: Start is live', () => {
    expect(isFrontDoorStartBlocked(base)).toBe(false);
  });

  test('dropdown open or still animating closed blocks Start', () => {
    expect(isFrontDoorStartBlocked({ ...base, dropdownShown: true })).toBe(true);
  });

  test('a DOM sub menu (Mail, Help, rating popup, mode selector) blocks Start while it is open', () => {
    expect(isFrontDoorStartBlocked({ ...base, domSurfaceOpen: true })).toBe(true);
  });

  test('any scene overlay blocks Start', () => {
    expect(isFrontDoorStartBlocked({ ...base, overlay: 'mode-select' })).toBe(true);
    expect(isFrontDoorStartBlocked({ ...base, overlay: 'settings' })).toBe(true);
  });

  test('the tap that closed a DOM sheet cannot start a run: Start stays off for the release window', () => {
    for (const sinceClose of [0, 1, 80, 250, FRONT_DOOR_START_RELEASE_GUARD_MS - 1]) {
      expect(isFrontDoorStartBlocked({ ...base, domSurfaceClosedAtMs: base.nowMs - sinceClose })).toBe(true);
    }
  });

  test('Start is live again once the release window has passed', () => {
    expect(isFrontDoorStartBlocked({ ...base, domSurfaceClosedAtMs: base.nowMs - FRONT_DOOR_START_RELEASE_GUARD_MS })).toBe(false);
    expect(isFrontDoorStartBlocked({ ...base, domSurfaceClosedAtMs: base.nowMs - 5_000 })).toBe(false);
  });

  test('a close stamp from the future (clock skew) does not lock Start forever', () => {
    expect(isFrontDoorStartBlocked({ ...base, domSurfaceClosedAtMs: base.nowMs + 60_000 })).toBe(false);
  });
});

describe('close edge: only a real open -> closed change starts the release window', () => {
  test('fires once per close, never while the surface stays closed or stays open', () => {
    const edge = createSurfaceCloseEdge();
    // Mail's onChanged also fires on unread flips and the async catalog refresh while it is closed.
    expect(edge(false)).toBe(false);
    expect(edge(false)).toBe(false);
    expect(edge(true)).toBe(false);
    expect(edge(true)).toBe(false);
    expect(edge(false)).toBe(true);
    expect(edge(false)).toBe(false);
    expect(edge(true)).toBe(false);
    expect(edge(false)).toBe(true);
  });

  test('a shutdown reset (edge(false), result ignored) leaves no stale "was open" behind', () => {
    const edge = createSurfaceCloseEdge();
    edge(true); // Mail open when the scene shuts down
    edge(false); // SHUTDOWN handler: reset, return value discarded
    expect(edge(false)).toBe(false); // first change after the restart is not a close
  });
});

describe('rating popup: only a popup that is on screen blocks Start', () => {
  const SIGNED_IN = { status: 'authenticated', userId: 'u1' } as const;
  const context = { gameMode: 'menu', level: 1, source: 'menu' } as const;

  test('isShown is false while the popup code loads, true while it is up, false after it closes', async () => {
    let release: (() => void) | null = null;
    let popupOnClose: (() => void) | null = null;
    const onClosed = vi.fn();
    const launcher = createLegacyFeedbackLauncher({
      getAuthSnapshot: () => SIGNED_IN,
      loadMount: () => new Promise((resolve) => {
        release = () => resolve({
          mountFeedbackPopup: ((options: { onClose: () => void }) => {
            popupOnClose = options.onClose;
            return { close: () => options.onClose() };
          }) as never
        });
      }),
      onClosed
    });
    expect(launcher.open(context)).toBe(true);
    // The chunk is still loading: nothing is on screen, so Start must stay live.
    expect(launcher.isOpen()).toBe(true);
    expect(launcher.isShown()).toBe(false);
    release!();
    await Promise.resolve();
    await Promise.resolve();
    expect(launcher.isShown()).toBe(true);
    popupOnClose!();
    expect(launcher.isShown()).toBe(false);
    expect(onClosed).toHaveBeenCalledWith({ shown: true });
  });

  test('a popup that never appears (chunk failed) reports shown false, so no release window starts', async () => {
    const onClosed = vi.fn();
    const launcher = createLegacyFeedbackLauncher({
      getAuthSnapshot: () => SIGNED_IN,
      loadMount: async () => { throw new Error('chunk'); },
      onClosed
    });
    expect(launcher.open(context)).toBe(true);
    await Promise.resolve();
    await Promise.resolve();
    expect(launcher.isShown()).toBe(false);
    expect(onClosed).toHaveBeenCalledWith({ shown: false });
  });
});

describe('front-door Start gate wiring in MenuScene (source pin)', () => {
  const source = readFileSync('src/scenes/MenuScene.ts', 'utf8');

  test('the Start/Login pointerdown handler asks the gate before acting', () => {
    expect(source).toMatch(/background\.on\('pointerdown', options\.explicitHitZone === true\s*\?\s*\(\) => \{\s*if \(!this\.isFrontDoorStartBlocked\(\)\) \{\s*onClick\(\);/);
  });

  test('tap-anywhere start and the Enter key use the same gate', () => {
    expect(source).toContain('menuOpen: this.isFrontDoorStartBlocked(),');
    expect(source).toContain('this.hasLegacyPlayAccess() && !this.isFrontDoorStartBlocked()');
  });

  test('Mail stamps the close time only on a real close, not on every change', () => {
    const mail = source.slice(source.indexOf('private readonly mailHook = createMenuMailHook('), source.indexOf('private readonly modeSelectLayer'));
    expect(mail).toContain('if (this.frontDoorMailCloseEdge(this.mailHook.isOpen())) {');
    expect(mail).toContain('this.noteFrontDoorSurfaceClosed();');
    // the old form re-stamped on every onChanged while Mail was closed (unread flips, catalog refresh)
    expect(mail).not.toContain('if (!this.mailHook.isOpen())');
  });

  test('a scene shutdown resets the Mail close edge (the field survives a restart, destroy() fires no change callback)', () => {
    expect(source).toContain('this.events.once(Phaser.Scenes.Events.SHUTDOWN, () => { this.frontDoorMailCloseEdge(false); });');
  });

  test('Help stamps on close; the rating popup stamps on close only when it was shown', () => {
    const help = source.slice(source.indexOf('private readonly helpLauncher = createLegacyHelpLauncher('), source.indexOf('private readonly mailHook'));
    expect(help).toContain('onClosed: () => { this.uiDirty = true; this.noteFrontDoorSurfaceClosed(); }');
    const feedback = source.slice(source.indexOf('private readonly feedbackLauncher = createLegacyFeedbackLauncher('), source.indexOf('private readonly helpLauncher'));
    expect(feedback).toContain('onClosed: ({ shown }) => { this.uiDirty = true; if (shown) { this.noteFrontDoorSurfaceClosed(); } }');
  });

  test('the gate reads every sub menu surface (the rating popup only while on screen)', () => {
    const gate = source.slice(source.indexOf('private isFrontDoorStartBlocked()'), source.indexOf('private handleFrontDoorTapAnywhere('));
    expect(gate).not.toContain('feedbackLauncher.isOpen()');
    for (const probe of ['mailHook.isOpen()', 'helpLauncher.isOpen()', 'feedbackLauncher.isShown()', 'modeSelectLayer.isOpen()', 'menuDropdown?.isShown()']) {
      expect(gate).toContain(probe);
    }
  });
});
