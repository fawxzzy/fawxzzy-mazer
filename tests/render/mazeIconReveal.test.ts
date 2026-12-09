// mazeIconReveal.ts: when the maze's icons appear (a beam from an edge star to each icon, on contact). Pins the plan and the clock.
import { beforeEach, describe, expect, test, vi } from 'vitest';
import {
  ICON_REVEAL_BEAMS_PER_WAVE,
  ICON_REVEAL_FLIGHT_MS,
  ICON_REVEAL_POP_MS,
  ICON_REVEAL_STAGGER_MS,
  ICON_REVEAL_WAVE_SPAN_MS,
  MazeIconReveal,
  planIconReveal,
  resolveIconPlanAlpha,
  type MazeIconSet
} from '../../src/render/mazeIconReveal';
import { resolveIntroLaserEndMs } from '../../src/render/introTimeline';
import { EDGE_BEAM_RETRACT_MS } from '../../src/render/edgeBeamTimeline';
import { resolveEdgeStations } from '../../src/render/edgeMarkers';
import type { MazeRevealClock } from '../../src/render/mazeRevealDriver';

// The beam art itself is pinned elsewhere; here each call is one beam in flight, with the tail it started from.
const beamCalls = vi.hoisted(() => [] as { tailX: number; tailY: number; clockMs: number }[]);
vi.mock('../../src/render/edgeBeamArt', () => ({
  drawBeamPulse: (_graphics: unknown, args: { tailPoint: { x: number; y: number }; clockMs: number }) => {
    beamCalls.push({ tailX: args.tailPoint.x, tailY: args.tailPoint.y, clockMs: args.clockMs });
  },
  drawContactRipple: () => undefined
}));

const graphics = {} as never;
const stations = resolveEdgeStations({ width: 390, height: 844, safeAreaBottom: 0, safeAreaLeft: 0, safeAreaRight: 0 }, 3);
const zoom = { x: 0, y: 0, scaleX: 1, scaleY: 1 };
const TILE = 17;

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

beforeEach(() => {
  beamCalls.length = 0;
});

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
  test('more icons than stars queue into waves; the next wave leaves only after the last beam of the previous one is gone', () => {
    const many: MazeIconSet = {
      ...set,
      icons: [...set.icons, ...Array.from({ length: 16 }, (_, i) => ({ group: 'key', cell: { x: 2 + i, y: 15 } }))]
    };
    const plan = planIconReveal(many);
    expect(plan.beams).toHaveLength(19);
    const waves = [0, 1, 2].map((wave) => plan.beams.filter((item) => item.wave === wave));
    expect(waves.map((wave) => wave.length)).toEqual([ICON_REVEAL_BEAMS_PER_WAVE, ICON_REVEAL_BEAMS_PER_WAVE, 3]);
    expect(plan.beams.every((item) => plan.items.includes(item))).toBe(true);
    // A wave's last beam leaves at (8 - 1) * STAGGER, flies FLIGHT and retracts RETRACT: the next wave starts exactly then.
    expect(ICON_REVEAL_WAVE_SPAN_MS).toBe(((ICON_REVEAL_BEAMS_PER_WAVE - 1) * ICON_REVEAL_STAGGER_MS) + ICON_REVEAL_FLIGHT_MS + EDGE_BEAM_RETRACT_MS);
    for (let wave = 0; wave < 2; wave += 1) {
      const lastGone = Math.max(...waves[wave]!.map((item) => item.launchAt)) + ICON_REVEAL_FLIGHT_MS + EDGE_BEAM_RETRACT_MS;
      const nextFirst = Math.min(...waves[wave + 1]!.map((item) => item.launchAt));
      expect(nextFirst).toBeGreaterThanOrEqual(lastGone);
      expect(nextFirst).toBe((wave + 1) * ICON_REVEAL_WAVE_SPAN_MS);
    }
    // Beams leave in plan order: no later beam leaves before an earlier one.
    const launches = plan.beams.map((item) => item.launchAt);
    expect(launches).toEqual([...launches].sort((a, b) => a - b));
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
    expect(lab.plateHidden(10, 3)).toBe(false);
  });
  test('hidden while building and before the landing, the plate too', () => {
    const lab = new MazeIconReveal();
    lab.tick(clock({}), 1500, () => set);
    expect(lab.alpha('key')).toBe(0);
    expect(lab.alpha('goal')).toBe(0);
    expect(lab.alpha('switch')).toBe(0);
    expect(lab.plateHidden(10, 3)).toBe(true);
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
    expect(lab.plateHidden(10, 3)).toBe(false);
    expect(lab.effectsActive).toBe(false);
  });
  test('reduced motion: nothing hidden', () => {
    const lab = new MazeIconReveal();
    lab.tick(clock({ reducedMotion: true }), 1500, () => set);
    expect(lab.alpha('goal')).toBe(1);
    expect(lab.plateHidden(10, 3)).toBe(false);
  });
  test('the Switch plate and its arrows come in together: the plate bakes in on the frame the beam lands', () => {
    const lab = new MazeIconReveal();
    lab.tick(clock({}), 1500, () => set);
    lab.tick(clock({}), landing + 10, () => set);
    const sw = planIconReveal(set).items.find((item) => item.group === 'switch')!;
    expect(lab.alphaAt(10, 3)).toBe(0);
    expect(lab.plateHidden(10, 3)).toBe(true);
    const before = lab.tick(clock({ phase: 'settled' }), landing + sw.appearAt - 1, () => set);
    expect(before.rebake).toBe(false);
    expect(lab.plateHidden(10, 3)).toBe(true);
    expect(lab.alphaAt(10, 3)).toBe(0);
    const onContact = lab.tick(clock({ phase: 'settled' }), landing + sw.appearAt + 30, () => set);
    expect(onContact.rebake).toBe(true);
    expect(lab.plateHidden(10, 3)).toBe(false);
    expect(lab.alphaAt(10, 3)).toBeGreaterThan(0);
    lab.tick(clock({ phase: 'settled' }), landing + sw.appearAt + 400, () => set);
    expect(lab.alphaAt(10, 3)).toBe(1);
  });
});

// Several icons of one group: each shows only on its OWN contact (Zac: nothing shows before its beam lands).
describe('MazeIconReveal per icon', () => {
  const landing = 1000 + resolveIntroLaserEndMs(200);
  const multi: MazeIconSet = {
    cols: 20,
    rows: 20,
    icons: [
      { group: 'start', cell: { x: 1, y: 1 } },
      { group: 'goal', cell: { x: 18, y: 18 } },
      { group: 'switch', cell: { x: 10, y: 3 } },
      { group: 'switch', cell: { x: 3, y: 16 } },
      { group: 'key', cell: { x: 5, y: 12 } },
      { group: 'key', cell: { x: 15, y: 6 } },
      { group: 'key', cell: { x: 8, y: 9 } }
    ]
  };
  const started = (): MazeIconReveal => {
    const lab = new MazeIconReveal();
    lab.tick(clock({}), 1500, () => multi);
    lab.tick(clock({}), landing + 1, () => multi);
    return lab;
  };

  test('each key appears only at its own contact, never when another key lands', () => {
    const lab = started();
    const keys = planIconReveal(multi).items.filter((item) => item.group === 'key');
    expect(new Set(keys.map((item) => item.appearAt)).size).toBe(3);
    for (let at = 0; at <= 1000; at += 5) {
      lab.tick(clock({}), landing + at, () => multi);
      for (const key of keys) {
        const alpha = lab.alphaAt(key.cell.x, key.cell.y);
        if (at < key.appearAt) {
          expect(alpha).toBe(0);
        } else if (at >= key.appearAt + ICON_REVEAL_POP_MS) {
          expect(alpha).toBe(1);
        }
      }
    }
    // The group's leading icon is not any other key's alpha: with the first key in and the last not yet, they differ.
    const ordered = [...keys].sort((a, b) => a.appearAt - b.appearAt);
    lab.tick(clock({}), landing + ordered[0]!.appearAt + ICON_REVEAL_POP_MS, () => multi);
    expect(lab.alphaAt(ordered[0]!.cell.x, ordered[0]!.cell.y)).toBe(1);
    expect(lab.alphaAt(ordered[2]!.cell.x, ordered[2]!.cell.y)).toBe(0);
    expect(lab.alpha('key')).toBe(1);
  });
  test('the goal does not show on a key\'s contact either', () => {
    const lab = started();
    const goal = planIconReveal(multi).items.find((item) => item.group === 'goal')!;
    const firstKey = Math.min(...planIconReveal(multi).items.filter((item) => item.group === 'key').map((item) => item.appearAt));
    if (goal.appearAt > firstKey) {
      lab.tick(clock({}), landing + firstKey + 50, () => multi);
      expect(lab.alphaAt(18, 18)).toBe(0);
      expect(lab.alpha('goal')).toBe(0);
    }
    lab.tick(clock({}), landing + goal.appearAt + ICON_REVEAL_POP_MS, () => multi);
    expect(lab.alphaAt(18, 18)).toBe(1);
  });
  test('two Switches: each plate and its arrows appear together, on that Switch\'s own contact', () => {
    const lab = started();
    const switches = planIconReveal(multi).items.filter((item) => item.group === 'switch').sort((a, b) => a.appearAt - b.appearAt);
    const [first, second] = switches as [typeof switches[number], typeof switches[number]];
    expect(first.appearAt).toBeLessThan(second.appearAt);
    let rebakes = 0;
    for (let at = 2; at <= second.appearAt + 400; at += 2) {
      const tick = lab.tick(clock({}), landing + at, () => multi);
      rebakes += tick.rebake ? 1 : 0;
      for (const item of switches) {
        const hidden = lab.plateHidden(item.cell.x, item.cell.y);
        const alpha = lab.alphaAt(item.cell.x, item.cell.y);
        // Plate hidden exactly while the arrows are at 0 (never one without the other), up to the contact frame.
        expect(hidden).toBe(at < item.appearAt);
        if (hidden) {
          expect(alpha).toBe(0);
        } else {
          expect(alpha).toBeGreaterThanOrEqual(0);
        }
      }
    }
    expect(rebakes).toBe(2);
    // The second Switch stayed hidden at the first one's contact.
    const probe = started();
    probe.tick(clock({}), landing + first.appearAt + ICON_REVEAL_POP_MS, () => multi);
    expect(probe.alphaAt(first.cell.x, first.cell.y)).toBe(1);
    expect(probe.alphaAt(second.cell.x, second.cell.y)).toBe(0);
    expect(probe.plateHidden(second.cell.x, second.cell.y)).toBe(true);
  });
  test('no bake is redrawn at the landing of a maze without a Switch, nor when every Switch is still hidden', () => {
    const noSwitch: MazeIconSet = { ...multi, icons: multi.icons.filter((icon) => icon.group !== 'switch') };
    const a = new MazeIconReveal();
    a.tick(clock({}), 1500, () => noSwitch);
    expect(a.tick(clock({}), landing + 1, () => noSwitch).rebake).toBe(false);
    const b = new MazeIconReveal();
    b.tick(clock({}), 1500, () => multi);
    expect(b.tick(clock({}), landing + 1, () => multi).rebake).toBe(false);
  });
  test('a deconstruct in the middle of the reveal puts every plate back in the bake', () => {
    const lab = started();
    const tick = lab.tick(clock({ phase: 'deconstructing' }), landing + 100, () => multi);
    expect(tick.rebake).toBe(true);
    expect(lab.plateHidden(10, 3)).toBe(false);
    expect(lab.alphaAt(5, 12)).toBe(1);
  });
});

// The beams themselves (stars and waves), with the real station ring of a phone.
describe('MazeIconReveal beams', () => {
  const landing = 1000 + resolveIntroLaserEndMs(200);
  const manyIcons = (count: number): MazeIconSet => ({
    cols: 20,
    rows: 20,
    icons: [
      { group: 'start', cell: { x: 1, y: 1 } },
      ...Array.from({ length: count }, (_, i) => ({
        group: i === 0 ? 'goal' : 'key',
        cell: { x: 1 + ((i * 7) % 18), y: 2 + ((i * 5) % 17) }
      }))
    ]
  });
  const run = (set: MazeIconSet, stepMs: number, getStations = () => stations) => {
    const lab = new MazeIconReveal();
    lab.tick(clock({}), 1500, () => set);
    lab.tick(clock({}), landing + 1, () => set);
    const plan = planIconReveal(set);
    const frames: { at: number; beams: number; firing: number }[] = [];
    for (let at = 2; at <= plan.endMs + 50; at += stepMs) {
      lab.tick(clock({}), landing + at, () => set);
      beamCalls.length = 0;
      const firing = lab.drawEffects(graphics, getStations, 0, 0, TILE, zoom, 3, 0xffffff);
      frames.push({ at, beams: beamCalls.length, firing: firing.size });
    }
    return { frames, plan };
  };

  test('with more icons than stars: at most eight beams in flight, and no star fires twice at once', () => {
    const { frames, plan } = run(manyIcons(20), 5);
    expect(plan.beams).toHaveLength(20);
    expect(Math.max(...frames.map((frame) => frame.beams))).toBeGreaterThan(1);
    for (const frame of frames) {
      expect(frame.beams).toBeLessThanOrEqual(stations.length);
      // One beam per firing star: a star used by two beams of the same frame would make firing smaller than beams.
      expect(frame.firing).toBe(frame.beams);
    }
  });
  test('every beam of a wave takes a different star; the second wave leaves only after the first is gone', () => {
    // The registry's own plan carries the stars once the first frame has chosen them.
    const reveal = new MazeIconReveal();
    const set = manyIcons(20);
    reveal.tick(clock({}), 1500, () => set);
    reveal.tick(clock({}), landing + 1, () => set);
    reveal.drawEffects(graphics, () => stations, 0, 0, TILE, zoom, 3, 0xffffff);
    const used = (reveal as unknown as { plan: { beams: { wave: number; launchAt: number; station: { id: number } | null }[] } }).plan;
    for (let wave = 0; wave < 3; wave += 1) {
      const ids = used.beams.filter((item) => item.wave === wave).map((item) => item.station?.id);
      expect(ids.every((id) => id !== undefined)).toBe(true);
      expect(new Set(ids).size).toBe(ids.length);
    }
    const firstOfSecond = Math.min(...used.beams.filter((item) => item.wave === 1).map((item) => item.launchAt));
    const lastOfFirst = Math.max(...used.beams.filter((item) => item.wave === 0).map((item) => item.launchAt));
    expect(firstOfSecond).toBeGreaterThanOrEqual(lastOfFirst + ICON_REVEAL_FLIGHT_MS + EDGE_BEAM_RETRACT_MS);
  });
  test('the first beam takes the star nearest its icon; the stars are asked for once, not every frame', () => {
    const set: MazeIconSet = { cols: 20, rows: 20, icons: [{ group: 'start', cell: { x: 10, y: 10 } }, { group: 'goal', cell: { x: 18, y: 10 } }] };
    let asked = 0;
    const lab = new MazeIconReveal();
    lab.tick(clock({}), 1500, () => set);
    lab.tick(clock({}), landing + 1, () => set);
    const get = () => {
      asked += 1;
      return stations;
    };
    for (let at = 2; at < 600; at += 16) {
      lab.tick(clock({}), landing + at, () => set);
      lab.drawEffects(graphics, get, 0, 0, TILE, zoom, 3, 0xffffff);
    }
    expect(asked).toBe(1);
    const target = { x: (18 + 0.5) * TILE, y: (10 + 0.5) * TILE };
    const nearest = [...stations].sort((a, b) => Math.hypot(a.x - target.x, a.y - target.y) - Math.hypot(b.x - target.x, b.y - target.y))[0]!;
    const item = (lab as unknown as { plan: { beams: { station: { id: number } | null }[] } }).plan.beams[0]!;
    expect(item.station?.id).toBe(nearest.id);
  });
  test('nothing is drawn, and the stars are not asked for, before the landing or once the reveal is over', () => {
    const set = manyIcons(3);
    const lab = new MazeIconReveal();
    let asked = 0;
    const get = () => {
      asked += 1;
      return stations;
    };
    lab.tick(clock({}), 1500, () => set);
    expect(lab.drawEffects(graphics, get, 0, 0, TILE, zoom, 3, 0xffffff).size).toBe(0);
    lab.tick(clock({ phase: 'settled' }), landing + 100000, () => set);
    expect(lab.drawEffects(graphics, get, 0, 0, TILE, zoom, 3, 0xffffff).size).toBe(0);
    expect(asked).toBe(0);
    expect(beamCalls).toHaveLength(0);
  });
});
