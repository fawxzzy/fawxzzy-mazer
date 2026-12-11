import { readFileSync } from 'node:fs';
import { describe, expect, test } from 'vitest';
import {
  FRONT_DOOR_START_RELEASE_GUARD_MS,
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

describe('front-door Start gate wiring in MenuScene (source pin)', () => {
  const source = readFileSync('src/scenes/MenuScene.ts', 'utf8');

  test('the Start/Login pointerdown handler asks the gate before acting', () => {
    expect(source).toMatch(/background\.on\('pointerdown', options\.explicitHitZone === true\s*\?\s*\(\) => \{\s*if \(!this\.isFrontDoorStartBlocked\(\)\) \{\s*onClick\(\);/);
  });

  test('tap-anywhere start and the Enter key use the same gate', () => {
    expect(source).toContain('menuOpen: this.isFrontDoorStartBlocked(),');
    expect(source).toContain('this.hasLegacyPlayAccess() && !this.isFrontDoorStartBlocked()');
  });

  test('Mail, Help and the rating popup stamp the close time', () => {
    const stamps = source.match(/noteFrontDoorSurfaceClosed\(\)/g) ?? [];
    // 1 definition + 3 launchers (Mail onChanged, Help onClosed, feedback onClosed)
    expect(stamps.length).toBeGreaterThanOrEqual(4);
  });

  test('the gate reads every sub menu surface', () => {
    const gate = source.slice(source.indexOf('private isFrontDoorStartBlocked()'), source.indexOf('private handleFrontDoorTapAnywhere('));
    for (const probe of ['mailHook.isOpen()', 'helpLauncher.isOpen()', 'feedbackLauncher.isOpen()', 'modeSelectLayer.isOpen()', 'menuDropdown?.isShown()']) {
      expect(gate).toContain(probe);
    }
  });
});
