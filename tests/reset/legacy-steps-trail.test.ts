/**
 * The drawn play trail is the route of STEPS the player took (src/legacy-runtime/legacyStepsTrail.ts, owner 2026-12-03,
 * picked "last 25 steps"): a step back is written like any other step and nothing is un-written, so the trail length limit
 * (src/render/trailLengthLimit.ts) leaves the last 25 steps and going back and forth stacks the trail under the player.
 * It replaces the 2026-11-25 walked trail, which popped the head on a step back and let an older, already trimmed tile
 * reappear at the far end. The scene draws it from its own move history (`this.trail`).
 */
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, test } from 'vitest';
import { resolveLegacyStepsTrail } from '../../src/legacy-runtime/legacyStepsTrail';
import { advanceLegacyPlayStep, LEGACY_PLAY_TRAIL_FADE_TAIL } from '../../src/legacy-runtime/legacyPlayStep';
import type { LegacyPoint } from '../../src/legacy-runtime/legacyMaze';

/** Points from "x,y x,y ..." for readable cases. */
const pts = (text: string): LegacyPoint[] => text.trim().split(/\s+/).map((pair) => {
  const [x, y] = pair.split(',').map(Number);
  return { x: x!, y: y! };
});
const str = (points: readonly LegacyPoint[]): string => points.map((p) => `${p.x},${p.y}`).join(' ');
const steps = (history: string): string => {
  const h = pts(history);
  return str(resolveLegacyStepsTrail(h, h[h.length - 1]!));
};

/** The rule this replaces (2026-11-25 walked trail: a step back onto the previous tile popped the head), as a reference. */
const popRule = (history: readonly LegacyPoint[], player: LegacyPoint): LegacyPoint[] => {
  const route: LegacyPoint[] = [];
  for (const point of [...history, player]) {
    const last = route[route.length - 1];
    if (last && last.x === point.x && last.y === point.y) continue;
    const before = route[route.length - 2];
    if (before && before.x === point.x && before.y === point.y) {
      route.pop();
      continue;
    }
    route.push({ x: point.x, y: point.y });
  }
  return route;
};

describe('steps trail: every step is written, none is un-written', () => {
  test('a straight walk is drawn as walked', () => {
    expect(steps('0,0 1,0 2,0 3,0')).toBe('0,0 1,0 2,0 3,0');
  });

  test('stepping back onto the previous tile WRITES the tile again at the player end (Zac 2026-12-03, option B)', () => {
    expect(steps('0,0 1,0 2,0 3,0 2,0')).toBe('0,0 1,0 2,0 3,0 2,0');
    expect(steps('0,0 1,0 2,0 3,0 2,0 1,0')).toBe('0,0 1,0 2,0 3,0 2,0 1,0');
    expect(steps('0,0 1,0 2,0 3,0 2,0 1,0 0,0')).toBe('0,0 1,0 2,0 3,0 2,0 1,0 0,0');
  });

  test('the route always ends on the player, and its second-last tile is always the tile just left (forward head path)', () => {
    for (const history of ['0,0 1,0 2,0 1,0', '0,0 1,0 0,0 1,0 0,0', '5,5 6,5 6,6 6,5 5,5 5,6']) {
      const h = pts(history);
      const route = resolveLegacyStepsTrail(h, h[h.length - 1]!);
      expect(route[route.length - 1]).toEqual(h[h.length - 1]);
      expect(route[route.length - 2]).toEqual(h[h.length - 2]);
    }
  });

  test('going back and forth between two tiles stacks the whole trail under the player: one tile per step, nothing shrinks', () => {
    const history = ['5,5'];
    for (let i = 0; i < 25; i += 1) history.push(i % 2 === 0 ? '6,5' : '5,5');
    const route = resolveLegacyStepsTrail(pts(history.join(' ')), pts(history[history.length - 1]!)[0]!);
    expect(route).toHaveLength(26); // the old rule left 1-2 tiles here
    expect(str(route)).toBe(history.join(' '));
  });

  test('a dead end walked in and back out is drawn both ways; walking on writes after it', () => {
    // Corridor east, a dead-end branch south (1,1)-(1,2), back out, then on east.
    expect(steps('0,0 1,0 1,1 1,2 1,1 1,0 2,0 3,0')).toBe('0,0 1,0 1,1 1,2 1,1 1,0 2,0 3,0');
  });

  test('a repeated tile (no move) changes nothing', () => {
    expect(steps('0,0 1,0 1,0 2,0 2,0')).toBe('0,0 1,0 2,0');
  });

  test('with no history the trail is the player tile', () => {
    expect(str(resolveLegacyStepsTrail([], { x: 4, y: 5 }))).toBe('4,5');
  });

  test('a player that moved without a history entry is still the route end', () => {
    expect(str(resolveLegacyStepsTrail(pts('0,0 1,0'), { x: 2, y: 0 }))).toBe('0,0 1,0 2,0');
  });

  test('inputs are not changed and new points are returned', () => {
    const history = pts('0,0 1,0 2,0 1,0');
    const before = str(history);
    const out = resolveLegacyStepsTrail(history, history[3]!);
    expect(str(history)).toBe(before);
    expect(out[0]).not.toBe(history[0]);
  });

  test('the far end only moves forward: appending a step never changes an earlier route tile', () => {
    // The reported bug was the far end gaining an old tile when the player stepped back. Here the route for any prefix is a
    // prefix of the route for the longer history, so the window over its last N tiles can only slide forward.
    const history = pts('0,0 1,0 2,0 3,0 2,0 1,0 2,0 3,0 3,1 3,0 2,0');
    let previous: LegacyPoint[] = [];
    for (let n = 1; n <= history.length; n += 1) {
      const slice = history.slice(0, n);
      const route = resolveLegacyStepsTrail(slice, slice[slice.length - 1]!);
      expect(str(route.slice(0, previous.length))).toBe(str(previous));
      expect(route.length).toBeGreaterThanOrEqual(previous.length);
      previous = route;
    }
  });
});

describe('steps trail: forward walking is exactly what the walked trail drew', () => {
  test('loops and self-crossings keep both passes (the shortest route used to jump here)', () => {
    expect(steps('0,0 1,0 1,1 0,1 0,0')).toBe('0,0 1,0 1,1 0,1 0,0'); // closed loop
    expect(steps('0,0 1,0 1,1 0,1 0,0 1,0 1,1')).toBe('0,0 1,0 1,1 0,1 0,0 1,0 1,1'); // second lap writes over the first
    expect(steps('1,0 1,1 1,2 2,2 2,1 1,1 0,1')).toBe('1,0 1,1 1,2 2,2 2,1 1,1 0,1'); // plus-shaped crossing, both passes
    expect(steps('0,0 1,0 2,0 2,1 1,1 0,1')).toBe('0,0 1,0 2,0 2,1 1,1 0,1'); // 3x2 loop the long way is not cut short
  });

  test('for any walk without a step back the route equals the old walked route (seeded random walks on a 7x7 board)', () => {
    let seed = 20261203;
    const next = (): number => {
      seed = (seed * 1664525 + 1013904223) >>> 0;
      return seed / 0x100000000;
    };
    const dirs: [number, number][] = [[1, 0], [-1, 0], [0, 1], [0, -1]];
    let walksChecked = 0;
    for (let walk = 0; walk < 200; walk += 1) {
      const history: LegacyPoint[] = [{ x: 3, y: 3 }];
      for (let i = 0; i < 40; i += 1) {
        const last = history[history.length - 1]!;
        const before = history[history.length - 2];
        const options = dirs
          .map(([dx, dy]) => ({ x: last.x + dx, y: last.y + dy }))
          .filter((p) => p.x >= 0 && p.x < 7 && p.y >= 0 && p.y < 7 && !(before && before.x === p.x && before.y === p.y));
        if (options.length === 0) break;
        history.push(options[Math.floor(next() * options.length)]!);
      }
      const player = history[history.length - 1]!;
      expect(str(resolveLegacyStepsTrail(history, player)), `walk ${walk}`).toBe(str(popRule(history, player)));
      walksChecked += 1;
    }
    expect(walksChecked).toBe(200);
  });

  test('a walk WITH a step back is where the two rules differ (the old rule popped, this one writes)', () => {
    const h = pts('0,0 1,0 2,0 1,0');
    expect(str(popRule(h, h[3]!))).toBe('0,0 1,0');
    expect(str(resolveLegacyStepsTrail(h, h[3]!))).toBe('0,0 1,0 2,0 1,0');
  });
});

describe('steps trail: resets, fade and the scene', () => {
  const grid = Array.from({ length: 5 }, () => Array.from({ length: 5 }, () => true));
  const maze = { grid, start: { x: 0, y: 0 }, goal: { x: 4, y: 4 }, width: 5, height: 5 } as never;

  test('a reset, a restart, a pause-reset, a resume or a new level replaces the history, and the trail follows it', () => {
    expect(steps('3,3')).toBe('3,3'); // history replaced by [player] (pause-reset, new level spawn)
    // A resumed run restores its saved history: same history, same trail as before the save.
    const saved = pts('0,0 1,0 2,0 2,1 1,1 1,0');
    expect(str(resolveLegacyStepsTrail(saved.map((p) => ({ ...p })), { x: 1, y: 0 })))
      .toBe(str(resolveLegacyStepsTrail(saved, saved[saved.length - 1]!)));
  });

  /** Real accepted moves through advanceLegacyPlayStep (the scene's own step), from (0,0). */
  const walk = (moves: readonly (readonly [number, number])[], toggleTrailFade = false): { player: LegacyPoint; trail: LegacyPoint[] } => {
    let player: LegacyPoint = { x: 0, y: 0 };
    let trail: LegacyPoint[] = [{ x: 0, y: 0 }];
    for (const [deltaX, deltaY] of moves) {
      const step = advanceLegacyPlayStep({ deltaX, deltaY, maze, player, trail, toggleTrailFade });
      expect(step.moved).toBe(true);
      player = step.player;
      trail = step.trail;
    }
    return { player, trail };
  };

  test('Trail Fade: the trail is built from the kept moves, a step back is one more step', () => {
    // Snake over the 5x5 open board for 20 moves, then 1 step back; Trail Fade keeps the newest moves only.
    const route: [number, number][] = [[1, 0], [1, 0], [1, 0], [1, 0], [0, 1], [-1, 0], [-1, 0], [-1, 0], [-1, 0], [0, 1],
      [1, 0], [1, 0], [1, 0], [1, 0], [0, 1], [-1, 0], [-1, 0], [-1, 0], [-1, 0], [0, 1], [0, -1]];
    const { player, trail } = walk(route, true);
    expect(trail.length).toBe(LEGACY_PLAY_TRAIL_FADE_TAIL);
    const out = resolveLegacyStepsTrail(trail, player);
    expect(out[0]).toEqual(trail[0]);
    expect(out[out.length - 1]).toEqual(player);
    expect(out.length).toBe(LEGACY_PLAY_TRAIL_FADE_TAIL); // nothing un-written: the kept history is the route
  });

  test('real accepted moves round a loop and one step back: the drawn trail follows the steps, back-step included', () => {
    const { player, trail } = walk([[1, 0], [0, 1], [-1, 0], [0, -1], [0, 1]]);
    expect(str(resolveLegacyStepsTrail(trail, player))).toBe('0,0 1,0 1,1 0,1 0,0 0,1');
  });

  test('real accepted moves back and forth between two tiles: the route grows by one tile per move', () => {
    const { player, trail } = walk(Array.from({ length: 30 }, (_, i): readonly [number, number] => (i % 2 === 0 ? [1, 0] : [-1, 0])));
    expect(resolveLegacyStepsTrail(trail, player)).toHaveLength(31);
  });

  test('the scene draws the steps trail from its own move history', () => {
    const scene = readFileSync(join(__dirname, '..', '..', 'src', 'scenes', 'MenuScene.ts'), 'utf8');
    const start = scene.indexOf('private computeLegacyPlayPerfectPathTrail(): LegacyPoint[] {');
    expect(start).toBeGreaterThan(0);
    const body = scene.slice(start, scene.indexOf('\n  }\n', start));
    expect(body).toContain('return resolveLegacyStepsTrail(this.trail, this.player);');
    expect(body).not.toContain('resolveLegacyPlayableShortestPath');
    expect(scene).not.toContain('legacyWalkedTrail');
  });
});
