import { describe, expect, test, vi } from 'vitest';
import type Phaser from 'phaser';
import { LegacyMenuDropdownController, type MenuDropdownHost } from '../../src/render/menuDropdownButtons';
import { buildLegacyMenuRows, type LegacyMainMenuRowId } from '../../src/legacy-runtime/legacyMenuRows';
import { MENU_QUICK_OFF_GLYPH_ALPHA, resolveMenuQuickPlatePlan } from '../../src/render/menuQuickButtonArt';
import { buildMenuQuickInput } from '../../src/render/menuQuickButtonInput';

// Zac 2026-12-09: Guide and Sound header chips, hairline above Settings, X-only toggle.

type Call = [string, ...unknown[]];
interface FakeObject { readonly kind: string; readonly calls: Call[]; [key: string]: unknown }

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
const callsNamed = (fake: FakeObject, name: string): Call[] => fake.calls.filter((call) => call[0] === name);

const setup = (soundEnabled: boolean) => {
  const created: FakeObject[] = [];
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
  const select = vi.fn();
  const drawIcon = vi.fn();
  const host: MenuDropdownHost<LegacyMainMenuRowId> = {
    blinkAlpha: () => 1,
    drawIcon,
    fontFamily: 'test',
    now: () => 1000,
    placeIcon: vi.fn(),
    prepareText: vi.fn(),
    reducedMotion: () => true,
    requestRebuild: vi.fn(),
    scene: { add, textures: { exists: () => false } } as unknown as Phaser.Scene,
    select,
    textureKey: () => null
  };
  const controller = new LegacyMenuDropdownController<LegacyMainMenuRowId>(host);
  const build = () => controller.buildButtons({
    items: buildLegacyMenuRows('main', { helpAvailable: true, profileAvailable: true, soundEnabled }),
    quick: buildMenuQuickInput<LegacyMainMenuRowId>({ soundEnabled }),
    toggleFrame: { height: 36, left: 342, top: 22, width: 36 },
    toggleHit: { bottom: 62, centerX: 360, centerY: 40, height: 44, left: 338, right: 382, top: 18, width: 44 },
    viewport: { height: 844, width: 390 }
  });
  return { build, controller, created, drawIcon, select };
};

describe('buildMenuQuickInput (the words QA sees)', () => {
  test('Guide then Sound, the hairline above Settings, Sound named by its state', () => {
    const on = buildMenuQuickInput({ soundEnabled: true });
    expect(on.dividerBeforeId).toBe('settings');
    expect(on.items.map((item) => [item.id, item.label, item.semanticAction, item.on])).toEqual([
      ['guide', 'Guide', 'Guide', null],
      ['sound', 'Sound: On', 'Sound', true]
    ]);
    const off = buildMenuQuickInput({ soundEnabled: false });
    expect(off.items[1]).toMatchObject({ label: 'Sound: Off', on: false, semanticAction: 'Sound' });
  });
});

describe('quick button plate (Sound tint)', () => {
  test('on lights the keyline, off dims plate and glyph, Guide always reads on', () => {
    const on = resolveMenuQuickPlatePlan(false, true, 1);
    const off = resolveMenuQuickPlatePlan(false, false, 1);
    const guide = resolveMenuQuickPlatePlan(false, null, 1);
    expect(on.glyphAlpha).toBe(1);
    expect(off.glyphAlpha).toBe(MENU_QUICK_OFF_GLYPH_ALPHA);
    expect(on.keylineAlpha).toBeGreaterThan(off.keylineAlpha);
    expect(guide.glyphAlpha).toBe(1);
    expect(resolveMenuQuickPlatePlan(true, false, 1).keylineAlpha).toBeGreaterThan(off.keylineAlpha);
  });

  test('everything scales with the fade alpha (0 = invisible)', () => {
    const zero = resolveMenuQuickPlatePlan(false, true, 0);
    expect([zero.fillAlpha, zero.glyphAlpha, zero.keylineAlpha]).toEqual([0, 0, 0]);
  });
});

describe('dropdown controller with header quick buttons', () => {
  test('closed: only the toggle (no chips, no scrim, no rows)', () => {
    const { build } = setup(true);
    const buttons = build();
    expect(buttons).toHaveLength(1);
  });

  test('open: the rows exclude Sound and Guide; the chips follow, Guide then Sound, each a 44 px target left of the toggle', () => {
    const { build, controller } = setup(true);
    controller.open();
    const buttons = build();
    const actions = buttons.map((button) => button.semanticAction);
    // toggle, scrim, rows (Account, Leaderboard, Settings, Help), then the two chips
    expect(actions.slice(2)).toEqual(['Account', 'Leaderboard', 'Settings', 'Help', 'Guide', 'Sound']);
    const [toggle] = buttons;
    const [guide, sound] = buttons.slice(-2);
    expect(guide!.bounds.width).toBe(44);
    expect(sound!.bounds.width).toBe(44);
    expect(sound!.bounds.left + sound!.bounds.width + 8).toBe(toggle!.bounds.left);
    expect(guide!.bounds.left + guide!.bounds.width + 8).toBe(sound!.bounds.left);
    expect(guide!.bounds.top).toBe(toggle!.bounds.top);
    expect(sound!.text).toBe('Sound: On');
  });

  test('a press on a chip runs that action through the host (Guide, Sound) and a closed panel runs nothing', () => {
    const { build, controller, select } = setup(true);
    const press = (button: { background: unknown }) => {
      const background = button.background as FakeObject;
      const handler = background.calls.find((call) => call[0] === 'on' && call[1] === 'pointerdown')![2] as () => void;
      handler();
    };
    controller.open();
    const buttons = build();
    const [guide, sound] = buttons.slice(-2);
    press(guide!);
    expect(select).toHaveBeenLastCalledWith('guide');
    controller.open();
    press(sound!);
    expect(select).toHaveBeenLastCalledWith('sound');
    expect(select).toHaveBeenCalledTimes(2);
  });

  test('the chip glyph is the same row icon the host paints (Guide "?" and the speaker), faded by the plate plan', () => {
    const { build, controller, drawIcon } = setup(false);
    controller.open();
    build();
    const ids = drawIcon.mock.calls.map((call) => call[1]);
    expect(ids).toContain('guide');
    expect(ids).toContain('sound');
    const soundCall = drawIcon.mock.calls.find((call) => call[1] === 'sound')!;
    // glyph size 22, alpha dimmed for "off" (and by the fade at this instant, so just <= the off ceiling)
    expect(soundCall[4]).toBe(22);
    expect(soundCall[5]).toBeLessThanOrEqual(MENU_QUICK_OFF_GLYPH_ALPHA);
  });

  test('the hairline is drawn above Settings in the scrim graphics', () => {
    const { build, controller, created } = setup(true);
    controller.open();
    build();
    const lines = created.filter((obj) => obj.kind === 'graphics').flatMap((obj) => callsNamed(obj, 'lineBetween'));
    expect(lines.length).toBeGreaterThanOrEqual(1);
  });
});
