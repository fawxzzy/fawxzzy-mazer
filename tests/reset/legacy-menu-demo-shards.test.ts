import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, test, vi } from 'vitest';
import type { LegacyInFlowNoticeHost } from '../../src/legacy-runtime/legacyInFlowNoticeHost';
import type { LegacyMazeSnapshot, LegacyPoint } from '../../src/legacy-runtime/legacyMaze';
import { GEOMETRY_BUDGET_SATURATION_LEVEL } from '../../src/legacy-runtime/legacyGeometryBudget';
import { runLegacyMazeGenerationJob } from '../../src/legacy-runtime/legacyMazeGenerationJob';
import { resolveLegacyBleedGateHiddenGrid } from '../../src/legacy-runtime/legacyBleedGates';
import { advanceLegacyMenuDemoFrame, createLegacyMenuDemoBootstrap } from '../../src/legacy-runtime/legacyMenuDemoLifecycle';
import { resolveLegacyMenuDemoShardLegs } from '../../src/legacy-runtime/legacyMenuDemoShardLegs';
import { resolveShardFirstLevel } from '../../src/legacy-runtime/legacyShardHint';
import { createLegacyShardUnlockNoticeStore } from '../../src/legacy-runtime/legacyShardNoticeStore';
import { createLegacyShardRun, type LegacyShardInstallOptions } from '../../src/legacy-runtime/legacyShardRun';
import { ShardPlayPresenter, type ShardFrameInput } from '../../src/render/shardPlayPresenter';
import { createLadderJobInput, PHONE_ASPECT } from './legacy-hazard-gate-fixture';

vi.mock('phaser', () => ({
  default: {
    AUTO: 'AUTO',
    Math: { Clamp: (v: number, a: number, b: number) => Math.max(a, Math.min(b, v)), Linear: (a: number, b: number, t: number) => a + ((b - a) * t) },
    Scale: { RESIZE: 'RESIZE', CENTER_BOTH: 'CENTER_BOTH' },
    Scene: class {}
  }
}));

// Paint is recorded, not drawn: the menu surface must draw the board and never the HUD chip.
const paint = { board: 0, hudWithRun: 0 };
vi.mock('../../src/render/shardSceneLayer', () => ({
  ShardSceneLayer: class {
    boardGraphics = {};
    unlockedAtMs: number | null = null;
    reset(): void { this.unlockedAtMs = null; }
    noteCollected(): void {}
    noteUnlocked(nowMs: number): void { this.unlockedAtMs = nowMs; }
    drawBoard(run: unknown): void { if (run !== null) paint.board += 1; }
    drawHud(run: unknown): void { if (run !== null) paint.hudWithRun += 1; }
    goalVisual(): { caged: boolean; noticeDue: boolean; spinFromMs: null } {
      return { caged: this.unlockedAtMs === null, noticeDue: this.unlockedAtMs !== null, spinFromMs: null };
    }
    isAnimating(): boolean { return false; }
    destroy(): void {}
  },
  /** The presenter reads the pill height from the real module; a partial mock keeps that one number. */
  SHARD_HUD: { height: 22 }
}));
const coachDraws: unknown[] = [];
vi.mock('../../src/render/coachMarkView', () => ({
  CoachMarkView: class {
    ringGraphics = {};
    draw(target: unknown): void { coachDraws.push(target); }
    destroy(): void {}
  }
}));

/*
 * 2026-12-01 (Zac: "ai and main menu maze should be getting the shard generation stuff too"). The menu demo maze gets
 * shards placed through the menu path, and the AI walks start -> shard 1 -> ... -> goal so the caged star opens before
 * it arrives. The menu shows the board layer only: no HUD chip, no coach mark, no notice, no seen flag.
 */

// These level-30 menu mazes carry no gate, so they pin the walled, Switch-free walk. Routes that touch the Switch are pinned in
// legacy-menu-demo-switch-route.test.ts (2026-12-07).
const LEVEL = Math.max(resolveShardFirstLevel() ?? 10, 30);

interface Fixture { maze: LegacyMazeSnapshot; options: LegacyShardInstallOptions; shards: LegacyPoint[] }
const fixtures: Fixture[] = [];
const placedMenuMazes = (wanted: number): Fixture[] => {
  for (let seed = 1; fixtures.length < wanted && seed < 80; seed += 1) {
    const maze = runLegacyMazeGenerationJob(createLadderJobInput(LEVEL, PHONE_ASPECT, seed, undefined, 'menu'));
    const options: LegacyShardInstallOptions = { mode: 'menu', level: LEVEL, saturationLevel: GEOMETRY_BUDGET_SATURATION_LEVEL, specs: [] };
    const run = createLegacyShardRun();
    if (run.install(maze, options).status === 'placed' && run.count > 0) {
      fixtures.push({ maze, options, shards: [...run.describe().cells] });
    }
  }
  if (fixtures.length < wanted) throw new Error('no placed menu shard fixtures');
  return fixtures.slice(0, wanted);
};

const same = (a: LegacyPoint, b: LegacyPoint): boolean => a.x === b.x && a.y === b.y;

describe('menu demo shard legs (pure)', () => {
  test('one leg per shard plus the goal leg; each leg ends on the next shard in order, the last on the goal', () => {
    for (const { maze, shards } of placedMenuMazes(3)) {
      const plan = resolveLegacyMenuDemoShardLegs(maze, shards)!;
      expect(plan).not.toBeNull();
      expect(plan.legs).toHaveLength(shards.length + 1);
      const waypoints = [maze.start, ...shards, maze.goal];
      plan.legs.forEach((leg, index) => {
        expect(leg.start).toEqual(waypoints[index]);
        expect(leg.goal).toEqual(waypoints[index + 1]);
        expect(leg.path[0]).toEqual(leg.start);
        expect(leg.path[leg.path.length - 1]).toEqual(leg.goal);
        // Every step is on the walled grid (no wrap behind an unlit Switch).
        for (const point of leg.path) expect(plan.grid[point.y]![point.x]).toBe(true);
      });
      expect(plan.grid).toEqual(resolveLegacyBleedGateHiddenGrid(maze.grid, maze.bleedGates ?? []));
    }
  });

  test('null (the scene then drops the shards) for no shards, a wall, a repeated waypoint or an unreachable leg', () => {
    const [{ maze, shards }] = placedMenuMazes(1);
    expect(resolveLegacyMenuDemoShardLegs(maze, [])).toBeNull();
    const wall = (() => {
      for (let y = 0; y < maze.grid.length; y += 1) {
        for (let x = 0; x < maze.grid[y]!.length; x += 1) if (!maze.grid[y]![x]) return { x, y };
      }
      throw new Error('no wall');
    })();
    expect(resolveLegacyMenuDemoShardLegs(maze, [wall])).toBeNull();
    expect(resolveLegacyMenuDemoShardLegs(maze, [shards[0]!, shards[0]!])).toBeNull();
    expect(resolveLegacyMenuDemoShardLegs(maze, [{ ...maze.goal }])).toBeNull();
    // A grid where the shard is an island: floor, but cut off from the start.
    const island = { x: 0, y: 0 };
    const grid = maze.grid.map((row) => row.map(() => false));
    grid[maze.start.y]![maze.start.x] = true;
    grid[maze.goal.y]![maze.goal.x] = true;
    grid[island.y]![island.x] = true;
    expect(resolveLegacyMenuDemoShardLegs({ ...maze, grid, bleedGates: [] }, [island])).toBeNull();
  });
});

describe('menu demo AI walks the shard legs', () => {
  test('driven frame by frame it takes every shard in order and only then reaches the goal', () => {
    for (const { maze, options, shards } of placedMenuMazes(3)) {
      const run = createLegacyShardRun();
      run.install(maze, options);
      const boot = createLegacyMenuDemoBootstrap(maze, false, 0, undefined, shards);
      expect(boot.shardLegs).toBe(shards.length + 1);
      let { episode, state } = boot;
      const arrivals: Array<{ frame: number; arrival: string }> = [];
      let switches = 0;
      let regenerated = false;
      for (let frame = 0; frame < 40000 && !regenerated; frame += 1) {
        const next = advanceLegacyMenuDemoFrame(episode, state, boot.config, false, 0);
        if (next.episode) {
          episode = next.episode;
          switches += 1;
        }
        state = next.state;
        const arrival = run.noteArrival(next.player);
        if (arrival !== null) arrivals.push({ frame, arrival });
        // The scene completes the demo at this instant (shouldStartLegacyMenuDeconstructOnGoalArrival).
        if (next.state.reachedGoal && next.state.phase === 'goal-hold') {
          regenerated = true;
          // The demo only completes once the star is open, on the goal tile.
          expect(run.goalLocked).toBe(false);
          expect(same(next.player, maze.goal)).toBe(true);
        }
      }
      expect(regenerated).toBe(true);
      expect(switches).toBe(shards.length);
      expect(arrivals.map((entry) => entry.arrival)).toEqual([...shards.map(() => 'collected').slice(1), 'unlocked']);
    }
  });

  test('no shards, or a fixed menu snapshot: the plain episode, no shard legs', () => {
    const [{ maze, shards }] = placedMenuMazes(1);
    expect(createLegacyMenuDemoBootstrap(maze, false, 0).shardLegs).toBe(0);
    expect(createLegacyMenuDemoBootstrap({ ...maze, source: 'menu-snapshot' }, false, 0, undefined, shards).shardLegs).toBe(0);
    // Unwalkable shards fail open the same way.
    expect(createLegacyMenuDemoBootstrap(maze, false, 0, undefined, [shards[0]!, shards[0]!]).shardLegs).toBe(0);
  });
});

describe('menu surface of the shard presenter', () => {
  const host = () => {
    const shown: string[] = [];
    const notices: LegacyInFlowNoticeHost = {
      show: (key) => { shown.push(key); },
      close: () => undefined,
      isOpen: () => false,
      isShown: () => false,
      setHidden: () => undefined,
      destroy: () => undefined
    };
    return { notices, shown };
  };

  const frameAt = (maze: LegacyMazeSnapshot, nowMs: number): ShardFrameInput => ({
    nowMs,
    reducedMotion: true,
    layout: { originX: 0, originY: 0, tileSize: 10, backingScale: 1, alpha: 1 },
    goal: maze.goal,
    player: null,
    header: null,
    hudVisible: false,
    surface: 'menu',
    toScreen: (pt) => pt,
    viewWidth: 390,
    viewHeight: 844
  });

  test('draws the board, never the HUD chip or coach mark, never shows a notice and never touches the seen flag', () => {
    const [{ maze, options }] = placedMenuMazes(1);
    const reads: string[] = [];
    const writes: string[] = [];
    const store = createLegacyShardUnlockNoticeStore(() => ({
      getItem: (key: string) => { reads.push(key); return null; },
      setItem: (key: string) => { writes.push(key); }
    }));
    const h = host();
    const p = new ShardPlayPresenter({} as never, { depth: 0, notices: h.notices, unlockNoticeStore: store });
    p.install(maze, options);
    expect(p.goalLocked).toBe(true);
    paint.board = 0;
    paint.hudWithRun = 0;
    coachDraws.length = 0;
    // The first-time hint request is play-only wiring; even if asked, the menu frame shows nothing.
    p.requestFirstHint();
    let now = 0;
    expect(p.frame(frameAt(maze, now))).toBe(false);
    let changed = false;
    for (const cell of p.describe().cells) {
      p.arrive(cell, now);
      now += 16;
      changed = p.frame(frameAt(maze, now)) || changed;
    }
    // The star opened on the menu board: the scene redraws its dynamic board.
    expect(changed).toBe(true);
    expect(p.goalLocked).toBe(false);
    for (let index = 0; index < 600; index += 1) {
      now += 16;
      p.frame(frameAt(maze, now));
    }
    expect(paint.board).toBeGreaterThan(0);
    expect(paint.hudWithRun).toBe(0);
    expect(coachDraws.every((target) => target === null)).toBe(true);
    expect(h.shown).toEqual([]);
    expect(reads).toEqual([]);
    expect(writes).toEqual([]);
  });

  test('clearRun drops the shards so the star is open (the fail-open path)', () => {
    const [{ maze, options }] = placedMenuMazes(1);
    const p = new ShardPlayPresenter({} as never, { depth: 0, notices: host().notices, unlockNoticeStore: createLegacyShardUnlockNoticeStore(() => null) });
    p.install(maze, options);
    expect(p.active).toBe(true);
    p.clearRun();
    expect(p.active).toBe(false);
    expect(p.goalLocked).toBe(false);
  });
});

// Scene wiring (MenuScene is wiring only): the source shape the behaviour above depends on.
describe('MenuScene menu shard wiring', () => {
  const scene = readFileSync(resolve(process.cwd(), 'src/scenes/MenuScene.ts'), 'utf8').replace(/\r\n/g, '\n');
  const body = (signature: string, length = 6000): string => {
    const start = scene.indexOf(signature);
    expect(start).toBeGreaterThan(0);
    return scene.slice(start, start + length);
  };

  test('the menu installs its shards before the demo walker is built, and fails open when no legs exist', () => {
    const apply = body('private applyGenerationRequest(');
    const install = apply.indexOf('this.installLegacyHazardGateLayer();');
    const bootstrap = apply.indexOf('createLegacyMenuDemoBootstrap(');
    expect(install).toBeGreaterThan(0);
    expect(install).toBeLessThan(bootstrap);
    expect(apply).toContain('shardCells\n      );');
    expect(apply).toContain('if (shardCells.length > 0 && bootstrap.shardLegs === 0) {');
    // Play keeps its single install after the walker branch.
    expect(apply).toContain("if (this.mode !== 'menu') {\n      // The menu installed its layer above, before the demo walker.\n      this.installLegacyHazardGateLayer();");
  });

  test('the demo counts an arrival on every step and draws the shards on the menu surface', () => {
    const update = body('private updateMenuDemo(time: number): void {', 9000);
    expect(update).toContain('this.shards?.arrive(nextFrame.player, time);');
    const draw = body('private drawLegacyShardLayer(time: number): boolean {', 2500);
    expect(draw).toContain("surface: this.mode === 'play' ? 'play' : 'menu',");
    expect(draw).toContain('alpha: layout.alpha');
    // The DOM notice and the HUD chip stay play-only.
    expect(draw).toContain("hudVisible: this.mode === 'play' && this.overlay === 'none'");
  });

  test('a Pulse Gate witness replay in the menu carries no shards', () => {
    const install = body('private installLegacyHazardGateLayer(): void {', 2500);
    expect(install).toContain("if (this.mode !== 'play' && gates.demoReplayActive) {");
    expect(install).toContain('this.shards?.clearRun();');
  });
});
