import { describe, expect, test, vi } from 'vitest';
import type Phaser from 'phaser';
import { LegacyMenuDropdownController, type MenuDropdownHost } from '../../src/render/menuDropdownButtons';
import { buildLegacyMenuRows, type LegacyMainMenuRowId } from '../../src/legacy-runtime/legacyMenuRows';
import { buildMenuQuickInput } from '../../src/render/menuQuickButtonInput';

// While a dropdown is open the scene freezes the world: the FRAME time handed to the buttons holds, but the host's real
// clock (host.now) keeps running. Every dropdown animation (panel slide, chip slide/fade, press flash, close rebuild) must
// follow host.now, never the held frame time, or the chips stay invisible and a pressed chip stays lit.
const handlers = new WeakMap<object, Record<string, () => void>>();
const fake = (): Record<string, unknown> => {
  const target: Record<string, unknown> = {};
  const proxy: Record<string, unknown> = new Proxy(target, {
    get(obj, prop) {
      if (typeof prop === 'symbol' || prop in obj) {
        return obj[prop as string];
      }
      if (prop === 'on') {
        return (name: string, fn: () => void) => {
          handlers.set(proxy, { ...(handlers.get(proxy) ?? {}), [name]: fn });
          return proxy;
        };
      }
      if (['input', 'texture'].includes(prop)) {
        return undefined;
      }
      if (['x', 'y', 'width', 'height'].includes(prop)) {
        return 0;
      }
      return () => proxy;
    }
  });
  return proxy;
};

const setup = () => {
  let realNow = 1000;
  const drawIcon = vi.fn();
  const requestRebuild = vi.fn();
  const add = { graphics: fake, image: fake, rectangle: fake, text: fake };
  const host: MenuDropdownHost<LegacyMainMenuRowId> = {
    blinkAlpha: () => 1,
    drawIcon,
    fontFamily: 'test',
    keepOpenOnSelect: () => true,
    now: () => realNow,
    placeIcon: vi.fn(),
    prepareText: vi.fn(),
    reducedMotion: () => false,
    requestRebuild,
    scene: { add, textures: { exists: () => false } } as unknown as Phaser.Scene,
    select: vi.fn(),
    textureKey: () => null
  };
  const controller = new LegacyMenuDropdownController<LegacyMainMenuRowId>(host);
  const build = () => controller.buildButtons({
    items: buildLegacyMenuRows('main', { helpAvailable: true, profileAvailable: true, soundEnabled: true }),
    quick: buildMenuQuickInput<LegacyMainMenuRowId>({ soundEnabled: true }),
    toggleFrame: { height: 36, left: 342, top: 22, width: 36 },
    toggleHit: { bottom: 62, centerX: 360, centerY: 40, height: 44, left: 338, right: 382, top: 18, width: 44 },
    viewport: { height: 844, width: 390 }
  });
  return { build, controller, drawIcon, requestRebuild, setNow: (value: number) => { realNow = value; } };
};

const FROZEN_FRAME_TIME = 1000;

describe('dropdown animation follows the real clock while the world frame time is held', () => {
  test('a chip slides in to full strength although the frame time never moves', () => {
    const { build, controller, drawIcon, setNow } = setup();
    controller.open();
    const chip = build().at(-2)!;
    chip.updateFrame?.(FROZEN_FRAME_TIME);
    const firstAlpha = drawIcon.mock.calls.at(-1)![5] as number;
    setNow(1000 + 5000);
    chip.updateFrame?.(FROZEN_FRAME_TIME);
    const settledAlpha = drawIcon.mock.calls.at(-1)![5] as number;
    expect(firstAlpha).toBeLessThan(1);
    expect(settledAlpha).toBe(1);
  });

  test('a pressed chip lights, then un-lights, with the frame time held', () => {
    const { build, controller, drawIcon, setNow } = setup();
    controller.open();
    setNow(1000 + 5000);
    const chip = build().at(-1)!;
    handlers.get(chip.background as unknown as object)!.pointerdown!();
    chip.updateFrame?.(FROZEN_FRAME_TIME);
    expect(drawIcon.mock.calls.at(-1)![6]).toBe(true);
    setNow(1000 + 5000 + 5000);
    chip.updateFrame?.(FROZEN_FRAME_TIME);
    expect(drawIcon.mock.calls.at(-1)![6]).toBe(false);
  });

  test('the close finishes on the real clock: the rebuild request fires once the slide-out is done, not frozen-span later', () => {
    const { build, controller, requestRebuild, setNow } = setup();
    controller.open();
    setNow(1000 + 5000);
    const toggle = build()[0]!;
    controller.close();
    const atClose = requestRebuild.mock.calls.length;
    setNow(1000 + 5000 + 1000);
    toggle.updateFrame?.(FROZEN_FRAME_TIME);
    expect(requestRebuild.mock.calls.length).toBe(atClose + 1);
  });
});
