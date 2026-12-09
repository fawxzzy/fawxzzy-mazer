import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';

// Source pins for the menu-freeze clock contract (policy: legacyMenuFreezeClock.ts). A state is written and read with the
// same clock: the world reads sim time (frozen while a dropdown is open), anything that must keep moving behind an open
// dropdown reads the real clock. These pins stop a later edit from putting a UI animation back on the frozen clock.
const read = (path: string): string => readFileSync(resolve(process.cwd(), path), 'utf8');
const scene = read('src/scenes/MenuScene.ts');
const dropdown = read('src/render/menuDropdownButtons.ts');

describe('menu freeze wiring', () => {
  it('installs one freeze on scene create, fed by both dropdowns', () => {
    expect(scene).toContain('installLegacyMenuFreeze(this, () => shouldFreezeForMenuDropdown({');
    expect(scene).toContain('menuDropdownOpen: this.menuDropdown?.isOpen() === true');
    expect(scene).toContain('playMenuOpen: this.playMenu?.isOpen() === true');
  });

  it('runs the world update on the sim pair and keeps frame statistics on the real delta', () => {
    expect(scene).toContain('const freeze = this.stepMenuFreeze(time, delta);');
    expect(scene).toContain('time = freeze.simNow;');
    expect(scene).toContain('delta = freeze.simDelta;');
    expect(scene).toContain('this.recordRuntimeFrame(freeze.realDelta);');
    expect(scene).toContain('this.updateLegacyFlowFeedback(freeze.realNow);');
  });

  it('the dropdown animates and the confirm windows run on the REAL clock', () => {
    expect(scene).toContain('now: () => this.legacyUiNow(),');
    expect(dropdown).toContain('resolveLegacyMenuDropdownProgress(this.state, this.host.now(), this.host.reducedMotion())');
    // No dropdown frame may read the scene frame time any more: it would hold while the dropdown is open.
    expect(dropdown).not.toMatch(/this\.progress\(time\)/);
    expect(scene).not.toMatch(/nowMs: this\.time\.now,\s*\n\s*quitState/);
    expect(scene).not.toMatch(/pressLegacyQuitConfirm\([^)]*\{[^}]*nowMs: this\.time\.now/s);
  });

  it('no dropdown, chip or ghost read takes the held frame time', () => {
    expect(dropdown).not.toMatch(/isShown\(time\)|openProgress\(time\)|time < pressedUntil/);
    expect(scene).not.toMatch(/resolveLegacyMenuHeaderGhostAlpha\(time\)|openProgress\(time\)/);
  });

  it('a menu-demo goal never rebuilds the UI under an open sheet (it would destroy the sheet objects mid-gesture)', () => {
    expect(scene).toMatch(/if \(this\.overlay === 'none'\) \{\s*this\.uiDirty = true;\s*\}\s*this\.visualDiagnosticsLastPublishedAtMs = Number\.NEGATIVE_INFINITY;\s*\} else if \(latestReceipt\)/);
    expect(scene).toMatch(/if \(surface === 'menu-demo'\) \{\s*if \(this\.overlay === 'none'\) \{\s*this\.uiDirty = true;/);
    expect(scene).not.toMatch(/advanceLegacyMenuDemoSession\(menuDemoSession, this\.progressionState\);\s*this\.boardDynamicDirty = true;\s*this\.uiDirty = true;/);
  });

  it('an expiring toast never rebuilds the UI under an open sheet (only the auth banner is part of the built UI)', () => {
    expect(scene).toMatch(/if \(this\.overlay !== 'none' && !builtUiAffected\) \{\s*this\.visualDiagnosticsLastPublishedAtMs = Number\.NEGATIVE_INFINITY;\s*\} else \{\s*this\.markLegacyPlayerMessagesDirty\(\);/);
    expect(scene).toMatch(/this\.clearLegacyAuthFeedbackMessage\(\);\s*expired = true;\s*builtUiAffected = true;/);
  });

  it('never stops the scene loop or the network, auth, presence, Mail or update-ready paths', () => {
    const freezeModules = read('src/legacy-runtime/legacyMenuFreezeScene.ts') + read('src/legacy-runtime/legacyMenuFreezeClock.ts');
    expect(freezeModules).not.toMatch(/scene\.pause\(|sys\.pause\(|input\.enabled|serviceWorker|presence|supabase/i);
  });
});
