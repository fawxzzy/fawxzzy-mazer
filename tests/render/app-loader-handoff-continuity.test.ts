import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, test } from 'vitest';
import {
  MAZER_BOOT_SPLASH_TEXT_ID,
  readMazerBootSplashMessage,
  type BootSplashDocumentLike,
  type BootSplashElementLike
} from '../../src/boot/bootSplash';
import {
  LOADER_GLOW_PEAK_ALPHA,
  LOADER_GLOW_RADIUS_RATIO,
  LOADER_GLOW_SPAN_RATIO
} from '../../src/render/appLoader';
import { createLoaderLabelLatch, resolveLatchedLoaderLabel } from '../../src/render/appLoaderLabel';
import { designTokens } from '../../src/theme/tokens';
import { AppLoaderOverlay, MAZER_LOADER_GLOW_TEXTURE_KEY } from '../../src/render/appLoaderOverlay';

/**
 * Cold-launch hand-off: the static HTML splash and the in-game cover must be the same picture, or the eye sees two
 * different loading screens cross-fade. These pins cover the two differences recorded on a signed-in launch
 * (emulated iPhone, 2026-12-07): the label ("Opening Mazer…" faded out while "Signing in…" faded in over it) and the
 * glow (present on the splash, absent on the cover).
 */

const read = (file: string): string => readFileSync(resolve(__dirname, '../../', file), 'utf8');

describe('loader label latch', () => {
  test('a cover that starts over the splash copies the splash text, whatever fresh copy would say', () => {
    const latch = createLoaderLabelLatch();
    const label = resolveLatchedLoaderLabel(latch, { coverInUse: true, splashLabel: 'Opening Mazer…', freshLabel: 'Signing in…' });
    expect(label).toBe('Opening Mazer…');
  });

  test('once up, the label never changes, even if the splash text or the fresh copy changes', () => {
    const latch = createLoaderLabelLatch();
    resolveLatchedLoaderLabel(latch, { coverInUse: true, splashLabel: 'Opening Mazer…', freshLabel: 'Signing in…' });
    expect(resolveLatchedLoaderLabel(latch, { coverInUse: true, splashLabel: 'Signing in…', freshLabel: 'Signing in…' })).toBe('Opening Mazer…');
    expect(resolveLatchedLoaderLabel(latch, { coverInUse: true, splashLabel: null, freshLabel: 'Something else…' })).toBe('Opening Mazer…');
  });

  test('with no splash the cover uses the fresh copy, and keeps it while it is up', () => {
    const latch = createLoaderLabelLatch();
    expect(resolveLatchedLoaderLabel(latch, { coverInUse: true, splashLabel: null, freshLabel: 'Signing in…' })).toBe('Signing in…');
    expect(resolveLatchedLoaderLabel(latch, { coverInUse: true, splashLabel: null, freshLabel: 'Opening Mazer…' })).toBe('Signing in…');
  });

  test('an empty or blank splash label falls back to the fresh copy', () => {
    const latch = createLoaderLabelLatch();
    expect(resolveLatchedLoaderLabel(latch, { coverInUse: true, splashLabel: '  ', freshLabel: 'Opening Mazer…' })).toBe('Opening Mazer…');
  });

  test('once the cover is fully gone the latch releases, so the next wait picks fresh copy', () => {
    const latch = createLoaderLabelLatch();
    resolveLatchedLoaderLabel(latch, { coverInUse: true, splashLabel: 'Opening Mazer…', freshLabel: 'Signing in…' });
    expect(resolveLatchedLoaderLabel(latch, { coverInUse: false, splashLabel: null, freshLabel: 'Signing in…' })).toBe('Signing in…');
    expect(resolveLatchedLoaderLabel(latch, { coverInUse: true, splashLabel: null, freshLabel: 'Signing in…' })).toBe('Signing in…');
  });

  test('readMazerBootSplashMessage reads the splash label, or null when it is gone', () => {
    const el: BootSplashElementLike = { textContent: 'Opening Mazer…', remove: () => undefined };
    const doc: BootSplashDocumentLike = { getElementById: (id) => (id === MAZER_BOOT_SPLASH_TEXT_ID ? el : null) };
    expect(readMazerBootSplashMessage(doc)).toBe('Opening Mazer…');
    expect(readMazerBootSplashMessage({ getElementById: () => null })).toBeNull();
  });

  test('MenuScene feeds the cover label through the latch, from both branches', () => {
    const menu = read('src/scenes/MenuScene.ts').replace(/\r\n/g, '\n');
    const start = menu.indexOf('private syncLegacyAuthGateLoadingScreen(');
    const end = menu.indexOf('private syncAuthGateLoadingKicker(');
    expect(start).toBeGreaterThan(0);
    const body = menu.slice(start, end);
    expect(body.match(/resolveLatchedLoaderLabel\(this\.loaderLabelLatch/g)).toHaveLength(2);
    expect(body).toContain('readMazerBootSplashMessage()');
    // No branch sets the cover text straight from the copy resolver any more.
    expect(body).not.toMatch(/setText\(resolveLegacyAuthLoadingCopy/);
  });
});

describe('loader glow parity (index.html splash vs canvas cover)', () => {
  const html = read('index.html');
  const glowRule = /\.mazer-boot-splash-stage::before\s*\{([^}]*)\}/.exec(html)?.[1] ?? '';

  test('the splash glow is the size, colour and falloff the constants describe', () => {
    expect(glowRule).not.toBe('');
    // inset: -70% on each side = a square (1 + 2 * 0.70) icons wide.
    const inset = /inset:\s*-(\d+)%/.exec(glowRule);
    expect(inset).not.toBeNull();
    expect(1 + (2 * Number(inset?.[1])) / 100).toBeCloseTo(LOADER_GLOW_SPAN_RATIO, 5);
    expect(glowRule).toContain(`rgba(61, 219, 212, ${LOADER_GLOW_PEAK_ALPHA})`);
    // CSS `radial-gradient(circle, ...)` is sized to the farthest corner: the 62% stop sits at 0.62 * sqrt(2) of the half-width.
    const stop = /rgba\(61, 219, 212, 0\)\s*(\d+)%/.exec(glowRule);
    expect(stop).not.toBeNull();
    expect((Number(stop?.[1]) / 100) * Math.SQRT2).toBeCloseTo(LOADER_GLOW_RADIUS_RATIO, 2);
  });

  test('the splash label is the same size and colour as the cover label, so the text never grows or shifts at the hand-off', () => {
    const labelRule = /#mazer-boot-splash \.mazer-boot-splash-text\s*\{([^}]*)\}/.exec(html)?.[1] ?? '';
    expect(labelRule).not.toBe('');
    const splashPx = /font-size:\s*(\d+)px/.exec(labelRule)?.[1];
    const menu = read('src/scenes/MenuScene.ts').replace(/\r\n/g, '\n');
    const at = menu.indexOf('this.authGateLoadingText = this.applyLegacyUiTextCrispness(this.add.text(');
    expect(at).toBeGreaterThan(0);
    const coverPx = /fontSize:\s*'(\d+)px'/.exec(menu.slice(at, at + 400))?.[1];
    expect(splashPx).toBeDefined();
    expect(splashPx).toBe(coverPx);
    // The cover label is `text.muted`; the splash falls back to the same hex when the token sheet is not loaded yet.
    const cssFallback = /var\(--mazer-token-color-text-muted,\s*(#[0-9a-fA-F]{6})\)/.exec(labelRule)?.[1];
    expect(cssFallback?.toLowerCase()).toBe(designTokens.color['text.muted'].toLowerCase());
    expect(read('src/legacy-runtime/legacyAccountStatusState.ts')).toContain("loaderLabel: designTokens.color['text.muted']");
  });

  test('the canvas cover builds a glow texture and draws it behind the icon, with the splash peak alpha', () => {
    const calls: Array<{ kind: string; args: unknown[] }> = [];
    const made: Array<Record<string, unknown>> = [];
    const obj = (): Record<string, unknown> => {
      const o: Record<string, unknown> = { visible: false, alpha: 1, width: 256 };
      for (const name of ['setOrigin', 'setDepth', 'setPosition', 'setScale', 'setSize']) {
        o[name] = (...args: unknown[]) => { calls.push({ kind: name, args }); if (name === 'setDepth') { o.depth = args[0]; } return o; };
      }
      o.setVisible = (v: boolean) => { o.visible = v; return o; };
      o.setAlpha = (a: number) => { o.alpha = a; return o; };
      o.destroy = () => undefined;
      return o;
    };
    const textureKeys: string[] = [];
    const scene = {
      events: { once: () => undefined },
      textures: {
        exists: (key: string) => textureKeys.includes(key) || key === 'mazer-loader-icon',
        addBase64: () => undefined,
        createCanvas: (key: string) => { textureKeys.push(key); return null; }
      },
      add: { rectangle: () => { const o = obj(); made.push(o); return o; }, image: (_x: number, _y: number, key: string) => { const o = obj(); o.key = key; made.push(o); return o; } }
    };
    const overlay = new AppLoaderOverlay(scene as never, 10);
    overlay.sync(true, 0, false, 390, 844, true);
    expect(textureKeys).toContain(MAZER_LOADER_GLOW_TEXTURE_KEY);
    const glow = made.find((o) => o.key === MAZER_LOADER_GLOW_TEXTURE_KEY);
    expect(glow).toBeDefined();
    expect(glow?.visible).toBe(true);
    // Fully opaque cover (instant hand-off): the glow sits at the splash's own peak alpha.
    expect(glow?.alpha as number).toBeCloseTo(LOADER_GLOW_PEAK_ALPHA, 5);
    // Behind the icon and the ring (depth 10), above the backdrop (depth 9).
    expect(glow?.depth as number).toBeLessThan(10);
    expect(glow?.depth as number).toBeGreaterThan(9);
  });
});
