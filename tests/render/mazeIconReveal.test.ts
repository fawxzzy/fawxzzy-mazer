// mazeIconReveal.ts: when the maze's icons appear (a beam from an edge star to each icon, on contact). Pins the plan and the clock.
import { describe, expect, test } from 'vitest';
import {
  ICON_REVEAL_FLIGHT_MS,
  MazeIconReveal,
  planIconReveal,
  resolveIconPlanAlpha,
  type MazeIconSet
} from '../../src/render/mazeIconReveal';
import { resolveIntroLaserEndMs } from '../../src/render/introTimeline';
import type { MazeRevealClock } from '../../src/render/mazeRevealDriver';

const set: MazeIconSet = {
  cols: 20,
  rows: 20,
  icons: [
    { group: 'start', cell: { x: 1, y: 1 } },
    { group: 'goal', cell: { x: 18, y: 18 } },
    { group: 'switch', cell: { x: 10, y: 3 } },
    { group: 'key', cell: { x: 5, y: 12 } }
  ]
};

const clock = (over: Partial<MazeRevealClock>): MazeRevealClock => ({
  phase: 'building',
  introStartedAtMs: 1000,
  deconstructStartedAtMs: null,
  time: 1000,
  tileCount: 200,
  reducedMotion: false,
  ...over
});

describe('planIconReveal', () => {
  test('each non-start icon has its own beam, staggered, and appears on contact', () => {
    const plan = planIconReveal(set)!;
    const beamed = plan.items.filter((item) => item.group !== 'start');
    expect(beamed).toHaveLength(3);
    expect(new Set(beamed.map((item) => item.launchAt)).size).toBe(3);
    for (const item of beamed) {
      expect(item.appearAt).toBe(item.launchAt + ICON_REVEAL_FLIGHT_MS);
    }
    expect(plan.items.find((item) => item.group === 'start')!.appearAt).toBe(0);
  });
  test('more icons than stars queue into a second wave', () => {
    const many: MazeIconSet = {
      ...set,
      icons: [...set.icons, ...Array.from({ length: 10 }, (_, i) => ({ group: 'key', cell: { x: 2 + i, y: 15 } }))]
    };
    const plan = planIconReveal(many)!;
    const launches = plan.items.map((item) => item.launchAt).filter((at) => at >= 0);
    expect(Math.max(...launches)).toBeGreaterThan(ICON_REVEAL_FLIGHT_MS);
    expect(plan.endMs).toBeGreaterThan(Math.max(...launches) + ICON_REVEAL_FLIGHT_MS);
  });
  test('alpha is 0 before, 1 after the pop', () => {
    const item = { appearAt: 100 };
    expect(resolveIconPlanAlpha(item, 99)).toBe(0);
    expect(resolveIconPlanAlpha(item, 100 + 1000)).toBe(1);
    const mid = resolveIconPlanAlpha(item, 210);
    expect(mid).toBeGreaterThan(0);
    expect(mid).toBeLessThan(1);
  });
});

describe('MazeIconReveal clock', () => {
  const landing = 1000 + resolveIntroLaserEndMs(200);
  test('nothing is hidden before a build starts or after it ends', () => {
    const lab = new MazeIconReveal();
    const out = lab.tick(clock({ phase: 'settled' }), 1500, () => set);
    expect(out.redraw).toBe(false);
    expect(lab.alpha('switch')).toBe(1);
    expect(lab.plateHidden).toBe(false);
  });
  test('hidden while building and before the landing, the plate too', () => {
    const lab = new MazeIconReveal();
    lab.tick(clock({}), 1500, () => set);
    expect(lab.alpha('key')).toBe(0);
    expect(lab.alpha('goal')).toBe(0);
    expect(lab.alpha('switch')).toBe(0);
    expect(lab.plateHidden).toBe(true);
    expect(lab.effectsActive).toBe(false);
  });
  test('the start icon (the player) is there at the landing; the rest wait for their beams', () => {
    const lab = new MazeIconReveal();
    lab.tick(clock({}), 1500, () => set);
    lab.tick(clock({}), landing + 5, () => set);
    expect(lab.alpha('start')).toBeGreaterThan(0);
    expect(lab.alpha('key')).toBe(0);
    expect(lab.effectsActive).toBe(true);
  });
  test('after the last beam the reveal ends and everything is shown', () => {
    const lab = new MazeIconReveal();
    lab.tick(clock({}), 1500, () => set);
    lab.tick(clock({}), landing + 5, () => set);
    lab.tick(clock({ phase: 'settled' }), landing + 5000, () => set);
    for (const group of ['start', 'goal', 'key', 'switch']) {
      expect(lab.alpha(group)).toBe(1);
    }
    expect(lab.plateHidden).toBe(false);
    expect(lab.effectsActive).toBe(false);
  });
  test('reduced motion: nothing hidden', () => {
    const lab = new MazeIconReveal();
    lab.tick(clock({ reducedMotion: true }), 1500, () => set);
    expect(lab.alpha('goal')).toBe(1);
    expect(lab.plateHidden).toBe(false);
  });
  test('the Switch plate and its arrows share one clock: the plate bakes in on the frame the beam lands', () => {
    const lab = new MazeIconReveal();
    lab.tick(clock({}), 1500, () => set);
    lab.tick(clock({}), landing + 10, () => set);
    const sw = planIconReveal(set).items.find((item) => item.group === 'switch')!;
    expect(lab.alpha('switch')).toBe(0);
    expect(lab.plateHidden).toBe(true);
    const before = lab.tick(clock({ phase: 'settled' }), landing + sw.appearAt - 1, () => set);
    expect(before.rebake).toBe(false);
    expect(lab.plateHidden).toBe(true);
    const onContact = lab.tick(clock({ phase: 'settled' }), landing + sw.appearAt + 30, () => set);
    expect(onContact.rebake).toBe(true);
    expect(lab.plateHidden).toBe(false);
    expect(lab.alpha('switch')).toBeGreaterThan(0);
    lab.tick(clock({ phase: 'settled' }), landing + sw.appearAt + 400, () => set);
    expect(lab.alpha('switch')).toBe(1);
  });
});
