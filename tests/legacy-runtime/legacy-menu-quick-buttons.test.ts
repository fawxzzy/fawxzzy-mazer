import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import {
  LEGACY_MENU_QUICK_CHIP_PX,
  LEGACY_MENU_QUICK_GAP_PX,
  LEGACY_MENU_QUICK_HIT_PX,
  LEGACY_MENU_QUICK_IDS,
  LEGACY_MENU_QUICK_SLIDE_PX,
  LEGACY_MENU_TITLE_DIM_FLOOR,
  resolveLegacyMenuQuickAlpha,
  resolveLegacyMenuQuickLayout,
  resolveLegacyMenuQuickSlideOffset,
  resolveLegacyMenuTitleDimAlpha
} from '../../src/legacy-runtime/legacyMenuQuickButtons';

// Zac 2026-12-09: Guide and Sound chips in the dropdown header (left of the toggle, only while open), ghosted wordmark and Tap to Play.

const VIEWPORTS = [
  { height: 568, width: 320 },
  { height: 667, width: 375 },
  { height: 844, width: 390 },
  { height: 851, width: 393 },
  { height: 915, width: 412 }
];

describe('menu quick buttons: layout', () => {
  it('Guide, then Sound, left to right, with the toggle last', () => {
    expect([...LEGACY_MENU_QUICK_IDS]).toEqual(['guide', 'sound']);
  });

  it('uses the picked sizes: 44 px touch target, 40 px chip, 8 px gap, 10 px slide', () => {
    expect(LEGACY_MENU_QUICK_HIT_PX).toBe(44);
    expect(LEGACY_MENU_QUICK_CHIP_PX).toBe(40);
    expect(LEGACY_MENU_QUICK_GAP_PX).toBe(8);
    expect(LEGACY_MENU_QUICK_SLIDE_PX).toBe(10);
  });

  it.each(VIEWPORTS)('sits left of the toggle in whole px, one 8 px gap apart, on the toggle row at %o', (viewport) => {
    const toggleHit = { height: 44, left: viewport.width - 52, top: 18, width: 44 };
    const entries = resolveLegacyMenuQuickLayout({ anchorLeft: toggleHit.left, ids: LEGACY_MENU_QUICK_IDS, toggleHit });
    expect(entries.map((entry) => entry.id)).toEqual(['guide', 'sound']);
    const [guide, sound] = entries;
    expect(sound!.rect.left + sound!.rect.width + LEGACY_MENU_QUICK_GAP_PX).toBe(toggleHit.left);
    expect(guide!.rect.left + guide!.rect.width + LEGACY_MENU_QUICK_GAP_PX).toBe(sound!.rect.left);
    for (const { rect } of entries) {
      for (const value of [rect.left, rect.top, rect.width, rect.height]) {
        expect(Number.isInteger(value)).toBe(true);
      }
      expect(rect.width).toBeGreaterThanOrEqual(44);
      expect(rect.height).toBeGreaterThanOrEqual(44);
      expect(rect.top).toBe(toggleHit.top);
      expect(rect.left).toBeGreaterThan(0);
    }
  });

  it('keeps a whole top when the toggle target is taller than 44 px', () => {
    const [entry] = resolveLegacyMenuQuickLayout({ anchorLeft: 300, ids: ['guide'], toggleHit: { height: 57, left: 300, top: 11, width: 57 } });
    expect(entry!.rect.height).toBe(57);
    expect(Number.isInteger(entry!.rect.top)).toBe(true);
  });
});

describe('menu quick buttons: fade and slide', () => {
  it('fades in with the panel: the button next to the toggle leads, the farther one trails, both reach 1', () => {
    expect(resolveLegacyMenuQuickAlpha(0, 0, 2)).toBe(0);
    expect(resolveLegacyMenuQuickAlpha(0, 1, 2)).toBe(0);
    expect(resolveLegacyMenuQuickAlpha(0.3, 1, 2)).toBeGreaterThan(resolveLegacyMenuQuickAlpha(0.3, 0, 2));
    expect(resolveLegacyMenuQuickAlpha(1, 0, 2)).toBe(1);
    expect(resolveLegacyMenuQuickAlpha(1, 1, 2)).toBe(1);
    expect(resolveLegacyMenuQuickAlpha(-1, 1, 2)).toBe(0);
  });

  it('slides 10 px toward the toggle and settles at 0', () => {
    expect(resolveLegacyMenuQuickSlideOffset(0)).toBe(10);
    expect(resolveLegacyMenuQuickSlideOffset(1)).toBe(0);
    expect(resolveLegacyMenuQuickSlideOffset(2)).toBe(0);
    for (let step = 0; step <= 10; step += 1) {
      expect(Number.isInteger(resolveLegacyMenuQuickSlideOffset(step / 10))).toBe(true);
    }
  });
});

describe('ghosted wordmark and Tap to Play: one resolver', () => {
  it('eases from 1 (closed) to the 0.16 floor (open), monotonic, clamped', () => {
    expect(LEGACY_MENU_TITLE_DIM_FLOOR).toBe(0.16);
    expect(resolveLegacyMenuTitleDimAlpha(0)).toBe(1);
    expect(resolveLegacyMenuTitleDimAlpha(1)).toBeCloseTo(0.16, 10);
    expect(resolveLegacyMenuTitleDimAlpha(-3)).toBe(1);
    expect(resolveLegacyMenuTitleDimAlpha(7)).toBeCloseTo(0.16, 10);
    let previous = 2;
    for (let step = 0; step <= 20; step += 1) {
      const alpha = resolveLegacyMenuTitleDimAlpha(step / 20);
      expect(alpha).toBeLessThanOrEqual(previous);
      expect(alpha).toBeGreaterThanOrEqual(0.16 - 1e-9);
      previous = alpha;
    }
  });

  it('MenuScene drives the wordmark and Tap to Play from the same resolver (source pin, hooks stay tiny)', () => {
    const scene = readFileSync('src/scenes/MenuScene.ts', 'utf8').replace(/\r\n/g, '\n');
    expect(scene.match(/resolveLegacyMenuTitleDimAlpha\(/g)).toHaveLength(1);
    expect(scene).toContain('this.titleGraphics.setAlpha(this.resolveLegacyMenuHeaderGhostAlpha(time));');
    expect(scene).toContain('panel.setAlpha(ghost);');
    expect(scene).toContain('playLabelGlow.setAlpha(attention.glowAlpha * revealProgress * ghost);');
  });
});

describe('no lab switches shipped', () => {
  it('the picks are the only behaviour: no query flag or lab module remains in src', () => {
    const files = [
      'src/legacy-runtime/legacyMenuQuickButtons.ts',
      'src/legacy-runtime/legacyMenuRows.ts',
      'src/legacy-runtime/legacyPlayMenu.ts',
      'src/render/menuDropdownButtons.ts',
      'src/render/menuQuickButtonArt.ts',
      'src/render/menuQuickButtonInput.ts',
      'src/scenes/MenuScene.ts'
    ];
    for (const file of files) {
      const text = readFileSync(file, 'utf8');
      for (const name of ['drop' + 'Quick', 'drop' + 'Title', 'drop' + 'Divider', 'resume' + 'Word', 'QUICK_' + 'LAB', 'parseLegacy' + 'MenuQuickLab']) {
        expect(text, `${file} ${name}`).not.toContain(name);
      }
    }
  });
});
