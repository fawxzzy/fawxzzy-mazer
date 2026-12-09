import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { primeLegacyUiButtonFrame } from '../../src/legacy-runtime/legacyUiButtonFrame';
import { resolveMenuPlayLabelAttention } from '../../src/render/menuPlayLabelAttention';
import {
  drawMenuPlayLabelBorder,
  resolveMenuPlayLabelBorderBox,
  type MenuPlayLabelBorderTarget
} from '../../src/render/menuPlayLabelBorder';

/**
 * A stand-in for MenuScene's TAP TO PLAY button: built like createButton (construction draw at time 0, scale 1, glow 0)
 * with the same updateFrame body (breath scale + glow from resolveMenuPlayLabelAttention, the 2B border redrawn at `time`).
 */
const buildPlayLabelButton = () => {
  const panel = { scaleX: 1, borderColors: [] as number[], drawnAt: 0 };
  const glow = { alpha: 0 };
  const box = resolveMenuPlayLabelBorderBox(0, 0, 200, 21);
  const draw = (time: number, sweepCenter: number | null): void => {
    panel.borderColors = [];
    panel.drawnAt = time;
    const target = {
      beginPath: () => undefined,
      fillRoundedRect: () => undefined,
      fillStyle: () => undefined,
      lineStyle: (_width: number, color: number) => { panel.borderColors.push(color); },
      lineTo: () => undefined,
      moveTo: () => undefined,
      strokePath: () => undefined
    } as MenuPlayLabelBorderTarget;
    drawMenuPlayLabelBorder(target, box, time, sweepCenter);
  };
  draw(0, null); // createButton's construction draw
  return {
    glow,
    panel,
    updateFrame: (time: number) => {
      const attention = resolveMenuPlayLabelAttention(time, false);
      panel.scaleX = attention.scale;
      draw(time, attention.sweepCenter);
      glow.alpha = attention.glowAlpha;
    }
  };
};

/** A time in the middle of a breath: the scale is well above rest. */
const midBreath = (): number => {
  let best = 0;
  for (let t = 10_000; t < 12_400; t += 25) {
    if (resolveMenuPlayLabelAttention(t, false).scale > resolveMenuPlayLabelAttention(best || 10_000, false).scale) best = t;
  }
  return best;
};

describe('a rebuilt menu button shows its current frame at once (TAP TO PLAY rebuild snap fix, 2026-12-08)', () => {
  it('reproduces the bug: without priming, the rebuild frame is at rest (scale 1, glow 0, colours from time 0)', () => {
    const t = midBreath();
    expect(resolveMenuPlayLabelAttention(t, false).scale).toBeGreaterThan(1.02);
    const rebuilt = buildPlayLabelButton();
    expect(rebuilt.panel.scaleX).toBe(1);
    expect(rebuilt.glow.alpha).toBe(0);
    expect(rebuilt.panel.drawnAt).toBe(0);
  });

  it('a rebuild mid-breath keeps the scale, glow and colours of the frames around it', () => {
    const t = midBreath();
    const old = buildPlayLabelButton();
    old.updateFrame(t - 16);
    const before = { colors: [...old.panel.borderColors], glow: old.glow.alpha, scale: old.panel.scaleX };
    const rebuilt = primeLegacyUiButtonFrame(buildPlayLabelButton(), t);
    expect(rebuilt.panel.scaleX).toBe(resolveMenuPlayLabelAttention(t, false).scale);
    expect(rebuilt.glow.alpha).toBe(resolveMenuPlayLabelAttention(t, false).glowAlpha);
    expect(Math.abs(rebuilt.panel.scaleX - before.scale)).toBeLessThan(0.005);
    expect(Math.abs(rebuilt.glow.alpha - before.glow)).toBeLessThan(0.05);
    // the 2B border is drawn on that first frame, at the frame's time: same colours as the old button one frame later
    expect(rebuilt.panel.borderColors.length).toBe(before.colors.length);
    old.updateFrame(t);
    expect(rebuilt.panel.borderColors).toEqual(old.panel.borderColors);
  });

  it('returns the same button, leaves a button with no per-frame draw alone, and ignores a bad clock', () => {
    const plain = { label: 'Options' };
    expect(primeLegacyUiButtonFrame(plain, 1000)).toBe(plain);
    const button = buildPlayLabelButton();
    primeLegacyUiButtonFrame(button, Number.NaN);
    expect(button.panel.drawnAt).toBe(0);
  });
});

describe('MenuScene wiring (source pin; MenuScene.ts is Wave 5C guarded, so the hook stays one call)', () => {
  const scene = readFileSync('src/scenes/MenuScene.ts', 'utf8').replace(/\r\n/g, '\n');

  it('the front-door button is primed with the scene clock where it is built', () => {
    expect(scene).toContain("import { primeLegacyUiButtonFrame } from '../legacy-runtime/legacyUiButtonFrame';");
    expect(scene.match(/primeLegacyUiButtonFrame</g)).toHaveLength(1);
    const start = scene.indexOf('return primeLegacyUiButtonFrame<UiButton>({');
    expect(start).toBeGreaterThan(0);
    const body = scene.slice(start, scene.indexOf('}, this.time.now);', start));
    expect(body).toContain('updateFrame: glyphLayout');
    expect(body).toContain('panel.setScale(attention.scale);');
    // The wordmark and Tap to Play share one ghost driver while the dropdown is open (Zac 2026-12-09).
    expect(body).toContain('const ghost = this.resolveLegacyMenuHeaderGhostAlpha(time);');
    expect(body).toContain('panel.setAlpha(ghost);');
    expect(body).toContain('playLabelGlow.setAlpha(attention.glowAlpha * revealProgress * ghost);');
  });

  it('the frame order is unchanged: buttons update, then a dirty UI rebuilds (no skip-rebuild change)', () => {
    expect(scene).toMatch(/button\.updateFrame\?\.\(time\);\n {6}\}\n {6}const uiRebuilt = this\.uiDirty;\n {6}if \(uiRebuilt\) \{\n {8}this\.rebuildUi\(\);/);
  });
});
