import { describe, expect, test, vi } from 'vitest';
import type Phaser from 'phaser';
import { designTokens } from '../../src/theme/tokens';
import { cssHexToNumber } from '../../src/render/buttonIcons';
import { toCyberArcadeCssHex } from '../../src/render/cyberArcadeMaterial';
import {
  UPDATE_READY_ACCENT,
  UPDATE_READY_BADGE_PULSE_MS,
  UPDATE_READY_BADGE_RADIUS_PX,
  UPDATE_READY_BADGE_STILL_PHASE,
  drawUpdateReadyBadge,
  drawUpdateReadyRefreshIcon,
  drawUpdateReadyRowTone,
  resolveUpdateReadyBadgePlan
} from '../../src/render/updateReadyArt';
import { LegacyMenuDropdownController, type MenuDropdownHost } from '../../src/render/menuDropdownButtons';
import { buildLegacyMenuRows, type LegacyMainMenuRowId } from '../../src/legacy-runtime/legacyMenuRows';

// MAZER-PWA-009 look: A1 gold row, B2 gold ring-pulse badge (Reduced Motion = still ring).

type Call = [string, ...unknown[]];

interface FakeObject {
  readonly kind: string;
  readonly calls: Call[];
  [key: string]: unknown;
}

/** A chainable stand-in for a Phaser game object: records every method call, returns itself. */
const fakeObject = (kind: string, created: FakeObject[]): FakeObject => {
  const calls: Call[] = [];
  const target: Record<string, unknown> = { calls, kind };
  const proxy: FakeObject = new Proxy(target, {
    get(obj, prop) {
      if (typeof prop === 'symbol' || prop in obj) {
        return obj[prop as string];
      }
      if (['input', 'texture'].includes(prop)) {
        return undefined;
      }
      if (['x', 'y', 'width', 'height'].includes(prop)) {
        return 0;
      }
      return (...args: unknown[]) => {
        calls.push([prop, ...args]);
        return proxy;
      };
    }
  }) as FakeObject;
  created.push(proxy);
  return proxy;
};

const fakeGraphics = (): FakeObject => fakeObject('graphics', []);
const asGraphics = (fake: FakeObject): Phaser.GameObjects.Graphics => fake as unknown as Phaser.GameObjects.Graphics;
const callsNamed = (fake: FakeObject, name: string): Call[] => fake.calls.filter((call) => call[0] === name);

const GOLD = cssHexToNumber(designTokens.color['semantic.reward']);
const frame = { centerX: 360, centerY: 40, size: 36 };

describe('B2 badge plan', () => {
  test('sits at the toggle glyph top-right corner on whole css px, gold from the reward token', () => {
    const plan = resolveUpdateReadyBadgePlan({ ...frame, openProgress: 0, panelOpen: false, reducedMotion: false, timeMs: 0 });
    expect(UPDATE_READY_ACCENT).toBe(GOLD);
    expect(plan.visible).toBe(true);
    expect(plan.alpha).toBe(1);
    expect(plan.x).toBe(Math.round(360 + (36 * 0.36)));
    expect(plan.y).toBe(Math.round(40 - (36 * 0.3)));
    expect(Number.isInteger(plan.x) && Number.isInteger(plan.y)).toBe(true);
  });

  test('hidden while the panel is open; fades with 1 - progress while it closes', () => {
    expect(resolveUpdateReadyBadgePlan({ ...frame, openProgress: 0.2, panelOpen: true, reducedMotion: false, timeMs: 0 }).visible).toBe(false);
    expect(resolveUpdateReadyBadgePlan({ ...frame, openProgress: 1, panelOpen: false, reducedMotion: false, timeMs: 0 }).visible).toBe(false);
    expect(resolveUpdateReadyBadgePlan({ ...frame, openProgress: 0.25, panelOpen: false, reducedMotion: false, timeMs: 0 }).alpha).toBeCloseTo(0.75);
  });

  test('the soft ring pulses outward once every 1.6 s', () => {
    const at = (timeMs: number) => resolveUpdateReadyBadgePlan({ ...frame, openProgress: 0, panelOpen: false, reducedMotion: false, timeMs });
    expect(UPDATE_READY_BADGE_PULSE_MS).toBe(1600);
    expect(at(0).pulsePhase).toBe(0);
    expect(at(800).pulsePhase).toBeCloseTo(0.5);
    expect(at(1600).pulsePhase).toBe(0);
    expect(at(2400).pulseRadius).toBeCloseTo(at(800).pulseRadius);
    expect(at(1200).pulseRadius).toBeGreaterThan(at(400).pulseRadius);
    expect(at(1200).pulseAlpha).toBeLessThan(at(400).pulseAlpha);
    expect(at(0).pulseRadius).toBeGreaterThan(UPDATE_READY_BADGE_RADIUS_PX);
  });

  test('Reduced Motion: a still ring (same phase, radius and alpha at every time), still visible', () => {
    const plans = [0, 333, 800, 1599, 5000].map((timeMs) => resolveUpdateReadyBadgePlan({
      ...frame, openProgress: 0, panelOpen: false, reducedMotion: true, timeMs
    }));
    for (const plan of plans) {
      expect(plan.pulsePhase).toBe(UPDATE_READY_BADGE_STILL_PHASE);
      expect(plan.pulseRadius).toBe(plans[0]!.pulseRadius);
      expect(plan.pulseAlpha).toBe(plans[0]!.pulseAlpha);
      expect(plan.pulseAlpha).toBeGreaterThan(0.2);
    }
  });
});

describe('A1 / B2 drawing', () => {
  test('badge: soft ring, void disc, gold ring and a gold "!"; nothing when hidden', () => {
    const graphics = fakeGraphics();
    const plan = resolveUpdateReadyBadgePlan({ ...frame, openProgress: 0, panelOpen: false, reducedMotion: true, timeMs: 0 });
    drawUpdateReadyBadge(asGraphics(graphics), plan);
    const rings = callsNamed(graphics, 'strokeCircle');
    expect(rings).toHaveLength(2);
    expect(rings[0]).toEqual(['strokeCircle', plan.x, plan.y, plan.pulseRadius]);
    expect(rings[1]).toEqual(['strokeCircle', plan.x, plan.y, UPDATE_READY_BADGE_RADIUS_PX]);
    expect(callsNamed(graphics, 'lineStyle').every((call) => call[2] === GOLD)).toBe(true);
    expect(callsNamed(graphics, 'lineBetween')).toHaveLength(1);
    const hidden = fakeGraphics();
    drawUpdateReadyBadge(asGraphics(hidden), { ...plan, visible: false });
    expect(hidden.calls).toHaveLength(0);
  });

  test('row tone: gold tint, 3 px gold bar on the left, hairline under the row', () => {
    const graphics = fakeGraphics();
    drawUpdateReadyRowTone(asGraphics(graphics), { height: 44, left: 160, top: 80, width: 216 }, -2, 1);
    expect(callsNamed(graphics, 'fillRoundedRect')[0]).toEqual(['fillRoundedRect', 164, 80, 208, 40, 7]);
    expect(callsNamed(graphics, 'fillRect')[0]).toEqual(['fillRect', 164, 86, 3, 28]);
    expect(callsNamed(graphics, 'fillStyle').map((call) => call[1])).toEqual([GOLD, GOLD]);
    expect(callsNamed(graphics, 'lineBetween')[0]).toEqual(['lineBetween', 172, 122.5, 364, 122.5]);
    const faded = fakeGraphics();
    drawUpdateReadyRowTone(asGraphics(faded), { height: 44, left: 160, top: 80, width: 216 }, 0, 0);
    expect(faded.calls.map((call) => call[0])).toEqual(['clear']);
  });

  test('refresh glyph: gold strokes plus the set spark; hidden at alpha 0', () => {
    const graphics = fakeGraphics();
    drawUpdateReadyRefreshIcon(asGraphics(graphics), 180, 100, 20, 1);
    expect(callsNamed(graphics, 'strokePoints').length).toBe(4);
    expect(callsNamed(graphics, 'lineStyle').every((call) => call[2] === GOLD)).toBe(true);
    expect(callsNamed(graphics, 'fillPoints')).toHaveLength(1);
    const hidden = fakeGraphics();
    drawUpdateReadyRefreshIcon(asGraphics(hidden), 180, 100, 20, 0);
    expect(hidden.calls).toEqual([['setVisible', false]]);
  });
});

describe('main-menu dropdown controller with the update row and badge', () => {
  const setup = (reducedMotion: boolean) => {
    const created: FakeObject[] = [];
    let now = 1000;
    const add = {
      graphics: () => fakeObject('graphics', created),
      image: () => fakeObject('image', created),
      rectangle: () => fakeObject('rectangle', created),
      text: (_x: number, _y: number, text: string) => {
        const obj = fakeObject('text', created);
        (obj as Record<string, unknown>).textValue = text;
        return obj;
      }
    };
    const scene = { add, textures: { exists: () => false } } as unknown as Phaser.Scene;
    const host: MenuDropdownHost<LegacyMainMenuRowId> = {
      blinkAlpha: () => 1,
      drawIcon: vi.fn(),
      fontFamily: 'test',
      now: () => now,
      placeIcon: vi.fn(),
      prepareText: vi.fn(),
      reducedMotion: () => reducedMotion,
      requestRebuild: vi.fn(),
      scene,
      select: vi.fn(),
      textureKey: () => null
    };
    const controller = new LegacyMenuDropdownController<LegacyMainMenuRowId>(host);
    const build = (updateReady: boolean) => {
      created.length = 0;
      return controller.buildButtons({
        items: buildLegacyMenuRows('main', { helpAvailable: true, onlineText: '2', profileAvailable: true, soundEnabled: true, updateReady }),
        toggle: { updateBadge: updateReady },
        toggleFrame: { height: 36, left: 342, top: 22, width: 36 },
        toggleHit: { bottom: 62, centerX: 360, centerY: 40, height: 44, left: 338, right: 382, top: 18, width: 44 },
        viewport: { height: 844, width: 390 }
      });
    };
    return { build, controller, created, host, setTime: (t: number) => { now = t; } };
  };

  test('closed: the badge draws in its own graphics only while an update waits', () => {
    const { build, created } = setup(false);
    build(false);
    const plainGraphics = created.filter((obj) => obj.kind === 'graphics');
    expect(plainGraphics).toHaveLength(1);
    build(true);
    const graphics = created.filter((obj) => obj.kind === 'graphics');
    expect(graphics).toHaveLength(2);
    expect(callsNamed(graphics[1]!, 'strokeCircle').length).toBe(2);
  });

  test('Reduced Motion: the badge is drawn once and not redrawn on later frames (still ring)', () => {
    const { build, created, setTime } = setup(true);
    const [toggle] = build(true);
    const badge = created.filter((obj) => obj.kind === 'graphics')[1]!;
    const drawsAfterBuild = callsNamed(badge, 'strokeCircle').length;
    for (const t of [1200, 1800, 2600, 4000]) {
      setTime(t);
      toggle!.updateFrame?.(t);
    }
    expect(callsNamed(badge, 'strokeCircle').length).toBe(drawsAfterBuild);
  });

  test('animated: the soft ring moves between frames', () => {
    const { build, created, setTime } = setup(false);
    const [toggle] = build(true);
    const badge = created.filter((obj) => obj.kind === 'graphics')[1]!;
    setTime(1400);
    toggle!.updateFrame?.(1400);
    const radii = callsNamed(badge, 'strokeCircle').filter((_c, i) => i % 2 === 0).map((call) => call[3]);
    expect(new Set(radii).size).toBeGreaterThan(1);
  });

  test('open: the first row is the gold "Update ready" notice, its tint sits under its words, the badge hides', () => {
    const { build, controller, created, host } = setup(true);
    controller.open();
    const buttons = build(true);
    const rows = buttons.slice(2);
    expect(rows.map((row) => row.semanticAction)).toEqual([
      'Update ready', 'Sound', 'Account', 'Leaderboard', 'Guide', 'Help', 'Settings', 'Online now'
    ]);
    // The host never paints the notice row's icon (it paints its own gold refresh glyph).
    expect((host.drawIcon as ReturnType<typeof vi.fn>).mock.calls.some((call) => call[1] === 'update')).toBe(false);
    const labelIndex = created.findIndex((obj) => obj.kind === 'text' && obj.textValue === 'Update ready');
    const label = created[labelIndex]!;
    expect(callsNamed(label, 'setColor').at(-1)?.[1]).toBe(toCyberArcadeCssHex(GOLD));
    const toneIndex = created.findIndex((obj) => obj.kind === 'graphics' && callsNamed(obj, 'fillRoundedRect').length > 0);
    expect(toneIndex).toBeGreaterThan(-1);
    expect(toneIndex).toBeLessThan(labelIndex);
    const badge = created.filter((obj) => obj.kind === 'graphics')[1]!;
    expect(callsNamed(badge, 'strokeCircle')).toHaveLength(0);
  });

  test('picking the notice row selects "update" (the scene reloads through the update-ready state)', () => {
    const { build, controller, created, host } = setup(true);
    controller.open();
    build(true);
    const rowHit = created.filter((obj) => obj.kind === 'rectangle')[2]!;
    const down = rowHit.calls.find((call) => call[0] === 'on' && call[1] === 'pointerdown');
    expect(down).toBeDefined();
    (down![2] as () => void)();
    expect(host.select).toHaveBeenCalledWith('update');
  });
});
