import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import {
  MENU_PLAY_LABEL_BORDER_GLASS_ALPHA,
  MENU_PLAY_LABEL_BORDER_LINE_WIDTH,
  MENU_PLAY_LABEL_BORDER_PAD_X,
  MENU_PLAY_LABEL_BORDER_PAD_Y,
  MENU_PLAY_LABEL_BORDER_SPIN_PERIOD_MS,
  drawMenuPlayLabelBorder,
  resolveMenuPlayLabelBorderBox,
  resolveMenuPlayLabelBorderColor,
  resolveMenuPlayLabelBorderRing,
  type MenuPlayLabelBorderTarget
} from '../../src/render/menuPlayLabelBorder';

const recorder = () => {
  const calls: { args: number[]; name: string }[] = [];
  const target = new Proxy({}, {
    get: (_t, name: string) => (...args: number[]) => { calls.push({ args, name }); }
  }) as unknown as MenuPlayLabelBorderTarget;
  const named = (name: string) => calls.filter((call) => call.name === name);
  return { calls, named, target };
};

// Selector polish (owner pick 2026-12-08, "Play-button border" B): TAP TO PLAY wears the selector's rainbow glass border.
describe('main-menu play label border (selector polish B)', () => {
  it('pads the glyph word into a glass box centred on it', () => {
    const box = resolveMenuPlayLabelBorderBox(195, 700, 200, 21);
    expect(box).toMatchObject({ centerX: 195, centerY: 700 });
    expect(box.width).toBe(200 + (MENU_PLAY_LABEL_BORDER_PAD_X * 2));
    expect(box.height).toBe(21 + (MENU_PLAY_LABEL_BORDER_PAD_Y * 2));
    expect(box.radius).toBeLessThanOrEqual(18);
    expect(box.radius).toBeLessThanOrEqual(box.height / 2);
  });

  it('builds a closed ring that stays inside the box by half the line width', () => {
    const box = resolveMenuPlayLabelBorderBox(100, 50, 160, 21);
    const ring = resolveMenuPlayLabelBorderRing(box);
    expect(ring.length).toBeGreaterThan(20);
    expect(ring[ring.length - 1]).toEqual(ring[0]);
    const inset = MENU_PLAY_LABEL_BORDER_LINE_WIDTH / 2;
    for (const [x, y] of ring) {
      expect(x).toBeGreaterThanOrEqual(box.centerX - (box.width / 2) + inset - 1e-9);
      expect(x).toBeLessThanOrEqual(box.centerX + (box.width / 2) - inset + 1e-9);
      expect(y).toBeGreaterThanOrEqual(box.centerY - (box.height / 2) + inset - 1e-9);
      expect(y).toBeLessThanOrEqual(box.centerY + (box.height / 2) - inset + 1e-9);
    }
  });

  it('runs the rainbow across the box and laps once per 5.2 s', () => {
    expect(MENU_PLAY_LABEL_BORDER_SPIN_PERIOD_MS).toBe(5200);
    expect(resolveMenuPlayLabelBorderColor(0, 0, null)).not.toBe(resolveMenuPlayLabelBorderColor(0.5, 0, null));
    expect(resolveMenuPlayLabelBorderColor(0.2, MENU_PLAY_LABEL_BORDER_SPIN_PERIOD_MS, null))
      .toBe(resolveMenuPlayLabelBorderColor(0.2, 0, null));
  });

  it('draws the glass fill first, then one 3 px coloured stroke per ring segment', () => {
    const box = resolveMenuPlayLabelBorderBox(195, 700, 200, 21);
    const { calls, named, target } = recorder();
    drawMenuPlayLabelBorder(target, box, 1000, null);
    expect(calls[0]).toEqual({ args: [expect.any(Number), MENU_PLAY_LABEL_BORDER_GLASS_ALPHA], name: 'fillStyle' });
    expect(calls[1]!.name).toBe('fillRoundedRect');
    const segments = resolveMenuPlayLabelBorderRing(box).length - 1;
    expect(named('strokePath')).toHaveLength(segments);
    expect(named('lineStyle').every((call) => call.args[0] === MENU_PLAY_LABEL_BORDER_LINE_WIDTH && call.args[2] === 1)).toBe(true);
    expect(new Set(named('lineStyle').map((call) => call.args[1])).size).toBeGreaterThan(4);
  });

  it('scales with the label alpha and draws nothing when hidden', () => {
    const box = resolveMenuPlayLabelBorderBox(195, 700, 200, 21);
    const faded = recorder();
    drawMenuPlayLabelBorder(faded.target, box, 0, null, 0.5);
    expect(faded.calls[0]!.args[1]).toBeCloseTo(MENU_PLAY_LABEL_BORDER_GLASS_ALPHA * 0.5);
    expect(faded.named('lineStyle').every((call) => call.args[2] === 0.5)).toBe(true);
    const hidden = recorder();
    drawMenuPlayLabelBorder(hidden.target, box, 0, null, 0);
    expect(hidden.calls).toHaveLength(0);
  });

  it('lights the ring under the white sweep', () => {
    expect(resolveMenuPlayLabelBorderColor(0.5, 0, 0.5)).not.toBe(resolveMenuPlayLabelBorderColor(0.5, 0, null));
  });
});

describe('selector polish wiring (source pins)', () => {
  const menuScene = readFileSync('src/scenes/MenuScene.ts', 'utf8');

  it('the MenuScene hook is unconditional and limited to the play label; the reveal is unchanged (word reveal pick A)', () => {
    expect(menuScene).toContain('const playBorder = isLegacyPlayLabel(text);');
    expect(menuScene).toContain('drawMenuPlayLabelBorder(graphics, resolveMenuPlayLabelBorderBox(');
    expect(menuScene).toContain('this.drawLegacyGlyphWordTileBlock(graphics, layout, time, active ? 1 : 0.95, revealProgress, !playBorder, sweepCenter);');
    expect(menuScene.match(/from '..\/render\/menuPlayLabelBorder'/g)).toHaveLength(1);
  });

  it('no preview-only selector lab flag or module is left behind', () => {
    expect(existsSync('src/legacy-runtime/legacySelectorLab.ts')).toBe(false);
    const walk = (dir: string): string[] => readdirSync(dir).flatMap((name) => {
      const path = join(dir, name);
      return statSync(path).isDirectory() ? walk(path) : [path];
    });
    const offenders = walk('src')
      .filter((path) => /\.(ts|css)$/.test(path))
      .filter((path) => /legacySelectorLab|readSelectorLab|\bms(Word|Border|Title|Name|Back)\b/.test(readFileSync(path, 'utf8')));
    expect(offenders).toEqual([]);
  });
});
