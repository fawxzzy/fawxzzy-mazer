/**
 * Shards in play (H8 UI v1). The run state of one maze's shards: where they sit, how many were taken,
 * and whether the end star is still locked. Pure TypeScript (no Phaser, DOM or clock): the scene asks,
 * src/render/shardSceneLayer.ts draws.
 *
 * Placement is the existing H8 core (`computeShardLayer` in src/mazer-core/hazards/shards.ts) over the
 * live maze graph with every bleed-gated wrap walled (the adapter masks it, `maskLegacyBleedGatedCells`, spec D8), fed the gate
 * specs that are live in play, so the shipped route is the one the solvability verdict proved and it
 * never needs a wrap behind an unlit Switch. Play has one base per level (no reject-and-try-next-base loop),
 * so a strict level whose base misses the route band ships the nearest route the verdict passes
 * (`onStrictMiss: 'nearest'`, `inBand` false) instead of no shards. Shards count only in order
 * (`advanceShardProgress`); the star unlocks when the last one is taken (`isStarUnlocked`).
 *
 * WHICH cells (placement contract v2, 2026-12-01): src/mazer-core/hazards/shardPlacementRules.ts decides (a dead end
 * off the route, a real detour, clear of both ends, spaced keys, off the HUD chip). This file adds the one input
 * the core cannot see: on L20-L140 mazes with Switches, the dead ends whose way out passes a Switch that makes the
 * way home at least 15% shorter once lit (rule 8, `resolveLegacyShardSwitchFlavourCells`). The rule is a pure
 * function of the maze: it never reads how the maze was generated, so the pathing can change under it.
 *
 * Only built while the hazard layer is on (`?lab=hazards` or the build default); the scene keeps
 * `null` otherwise, so flag-off play never reaches this file. A placement that fails or throws ships
 * the level without shards (star unlocked), never a locked star the player cannot open.
 */
import type { HazardCellId, HazardGraph, HazardSpec } from '../mazer-core/hazards/graphContract';
import {
  SHARD_SWITCH_FLAVOR_LEVELS,
  SHARD_SWITCH_HOME_SAVING,
  resolveShardPlacementProfile,
  type ShardHudKeepOut,
  type ShardPlacementProfileId
} from '../mazer-core/hazards/shardPlacementRules';
import { advanceShardProgress, computeShardLayer, isStarUnlocked, shardFloorDistances, type ShardLayerStatus } from '../mazer-core/hazards/shards';
import { resolveLegacyGatedKeyReservedCells } from './legacyGatedKeyPlan';
import { resolveLegacyGatedKeyDigest, resolveLegacyGatedKeyPinnedCells } from './legacyGatedKeyRun';
import { createLegacyMazeHazardGraph } from './legacyHazardGraphAdapter';
import type { LegacyMazeSnapshot, LegacyPoint } from './legacyMaze';

/** Specs whose cells are all floor on the placement graph (a gate on a closed wrap opening cannot touch the route). */
const specsOnGraph = (graph: HazardGraph, specs: readonly HazardSpec[]): readonly HazardSpec[] => (
  specs.filter((spec) => (spec.kind === 'patrol' ? spec.route.every((cell) => graph.isWalkable(cell)) : graph.isWalkable(spec.cell)))
);

/**
 * Rule 8 (Switch flavour): dead ends on the placement graph whose shortest way out from the start passes a Switch
 * tile, where lighting that Switch (opening its wrap; every other wrap stays walled) makes the way home from the key
 * at least `SHARD_SWITCH_HOME_SAVING` shorter. Only L20-L140 mazes with Switches; [] otherwise. Safe: placement
 * already walls the wrap, so lighting it can only shorten the shipped route.
 */
export const resolveLegacyShardSwitchFlavourCells = (
  maze: Pick<LegacyMazeSnapshot, 'grid' | 'start' | 'goal' | 'bleedGates'>,
  level: number
): HazardCellId[] => {
  const gates = maze.bleedGates ?? [];
  if (gates.length === 0 || level < SHARD_SWITCH_FLAVOR_LEVELS.from || level > SHARD_SWITCH_FLAVOR_LEVELS.to) return [];
  const { graph, start, goal } = createLegacyMazeHazardGraph(maze);
  const fromStart = shardFloorDistances(graph, start);
  const toGoal = shardFloorDistances(graph, goal);
  const found = new Set<HazardCellId>();
  for (const gate of gates) {
    if (gate.x < 0 || gate.y < 0 || gate.x >= graph.width || gate.y >= graph.height) continue;
    const switchCell = graph.cellId(gate.x, gate.y);
    if (!graph.isWalkable(switchCell) || fromStart[switchCell]! < 0) continue;
    const fromSwitch = shardFloorDistances(graph, switchCell);
    const lit = createLegacyMazeHazardGraph({ ...maze, bleedGates: gates.filter((other) => other !== gate) });
    const litHome = shardFloorDistances(lit.graph, lit.goal);
    for (let cell = 0; cell < graph.cellCount; cell += 1) {
      if (cell === start || cell === goal || graph.degree(cell) !== 1 || fromStart[cell]! < 0 || toGoal[cell]! <= 0) continue;
      const onWayOut = fromStart[switchCell]! + fromSwitch[cell]! === fromStart[cell]!;
      if (onWayOut && litHome[cell]! >= 0 && litHome[cell]! <= (1 - SHARD_SWITCH_HOME_SAVING) * toGoal[cell]!) found.add(cell);
    }
  }
  return [...found].sort((a, b) => a - b);
};

/** What a step onto a cell did: took the next shard, took the last one (star unlocks), or nothing. */
export type LegacyShardArrival = 'collected' | 'unlocked' | null;

export interface LegacyShardInstallOptions {
  readonly mode: 'play' | 'menu';
  readonly level: number;
  readonly saturationLevel: number;
  readonly exposureStage?: number;
  /** The specs live in play (the gate controller's Pulse Gates). */
  readonly specs: readonly HazardSpec[];
  /**
   * Placement profile (shardPlacementRules): `play` (default) or `menu` (never strict, count capped by board area,
   * no HUD zone). `mode: 'menu'` forces `menu` (2026-12-01 menu lane); the fixed menu snapshot installs nothing.
   */
  readonly placementProfile?: ShardPlacementProfileId;
  /** Override the profile's HUD zone (tiles from the top-RIGHT corner); null = no zone. */
  readonly hudKeepOut?: ShardHudKeepOut | null;
  /** Placement contract (default v2). `'v1'` is the pre-2026-12-01 pick, kept for before/after sweeps. */
  readonly placementRule?: 'v1' | 'v2';
}

export interface LegacyShardInstallResult {
  readonly status: ShardLayerStatus | 'off';
  readonly count: number;
}

export interface LegacyShardDiagnostics {
  readonly status: ShardLayerStatus | 'off';
  readonly count: number;
  readonly collected: number;
  readonly locked: boolean;
  readonly cells: readonly LegacyPoint[];
  readonly digest: string;
  readonly routeTicks: number | null;
  /** False when the shipped route missed the strict band (nearest-route fallback) or nothing shipped. */
  readonly inBand: boolean;
  /** The placer's rejection codes when it did not place (diagnostics only). */
  readonly rejections: readonly string[];
  readonly computeMs: number;
}

export class LegacyShardRun {
  private width = 0;
  private cells: number[] = [];
  private next = 0;
  private changes = 0;
  private status: ShardLayerStatus | 'off' = 'off';
  private digest = '';
  private routeTicks: number | null = null;
  private inBand = false;
  private rejections: readonly string[] = [];
  private computeMs = 0;

  /** Bumps on every install, clear and collect, so a view can redraw only when something changed. */
  get version(): number {
    return this.changes;
  }

  get count(): number {
    return this.cells.length;
  }

  get collected(): number {
    return this.next;
  }

  /** True while this maze has shards (locked or not). */
  get active(): boolean {
    return this.cells.length > 0;
  }

  /** True while the end star is locked: shards exist and not all were taken. */
  get goalLocked(): boolean {
    return this.cells.length > 0 && !isStarUnlocked(this.next, this.cells.length);
  }

  shardX(index: number): number {
    return (this.cells[index] ?? 0) % Math.max(1, this.width);
  }

  shardY(index: number): number {
    return Math.floor((this.cells[index] ?? 0) / Math.max(1, this.width));
  }

  clear(): void {
    this.cells = [];
    this.next = 0;
    this.status = 'off';
    this.digest = '';
    this.rejections = [];
    this.routeTicks = null;
    this.inBand = false;
    this.computeMs = 0;
    this.changes += 1;
  }

  install(maze: LegacyMazeSnapshot, options: LegacyShardInstallOptions, now: () => number = () => 0): LegacyShardInstallResult {
    this.clear();
    // The menu demo maze gets shards too (2026-12-01), placed through the menu profile; the fixed menu snapshot never
    // does (its walk is a scripted loop with no legs).
    if (options.mode === 'menu' && maze.source === 'menu-snapshot') {
      return { status: 'off', count: 0 };
    }
    const startedAt = now();
    // Keys behind Switches (manifest v4, legacyGatedKeyRun.ts): a play maze cut by the gated-key plan already knows its
    // keys, proved by the lit-state solver. They ship as-is; the placer below walls every gated wrap and could not.
    const pinned = options.mode === 'play' ? resolveLegacyGatedKeyPinnedCells(maze) : undefined;
    if (pinned !== undefined && pinned.length > 0) {
      this.width = maze.width;
      this.status = 'placed';
      this.cells = [...pinned];
      this.digest = resolveLegacyGatedKeyDigest(maze) ?? 'gated';
      this.computeMs = Math.max(0, now() - startedAt);
      this.changes += 1;
      return { status: this.status, count: this.cells.length };
    }
    try {
      // Every gate starts unlit (new maze, Pause > Reset level), so the wrap behind it counts as blocked: the
      // adapter walls it for any maze that carries `bleedGates` (slice 5, adapter-wide).
      const { graph, start, goal } = createLegacyMazeHazardGraph(maze);
      // A menu install always uses the menu profile (never strict, 1-3 keys, no HUD zone), whatever the caller passed.
      // The play profile also keeps clear of the measured HUD rectangles the maze was built against (maze.hudKeepOut).
      const profile = resolveShardPlacementProfile(options.mode === 'menu' ? 'menu' : (options.placementProfile ?? 'play'), graph, maze.hudKeepOut);
      const result = computeShardLayer(graph, {
        start,
        goal,
        mazeSeed: Math.trunc(maze.seed) | 0,
        level: options.level,
        saturationLevel: options.saturationLevel,
        exposureStage: options.exposureStage,
        specs: specsOnGraph(graph, options.specs),
        onStrictMiss: 'nearest',
        placementRule: options.placementRule ?? 'v2',
        profile: options.hudKeepOut === undefined ? profile : { ...profile, hudKeepOut: options.hudKeepOut },
        preferredCells: resolveLegacyShardSwitchFlavourCells(maze, options.level),
        // No key on a Switch, a wrap tile or its mouth (review of #813): the graph walls every gated wrap, so the wrap
        // tile reads as a perfect dead end. Boards without a Switch pass nothing (pool unchanged).
        excludedCells: (maze.bleedGates?.length ?? 0) > 0
          ? [...resolveLegacyGatedKeyReservedCells(maze, maze.grid, maze.bleedGates ?? [])]
          : undefined
      });
      this.width = graph.width;
      this.status = result.status;
      this.rejections = [...result.rejections];
      if (result.status === 'placed') {
        this.cells = [...result.shards];
        this.digest = result.digest;
        this.routeTicks = result.routeTicks;
        this.inBand = result.inBand;
      }
    } catch {
      // Fail open: a level whose placement throws ships without shards rather than with a star it cannot open.
      this.status = 'failed';
      this.cells = [];
    }
    this.computeMs = Math.max(0, now() - startedAt);
    this.changes += 1;
    return { status: this.status, count: this.cells.length };
  }

  /** A new attempt at the same maze (pause > Reset level): every shard goes back and the star locks again. */
  restart(): void {
    if (this.next === 0) {
      return;
    }
    this.next = 0;
    this.changes += 1;
  }

  /** Call after the player lands on `point`. Only the next shard in order can be taken. */
  noteArrival(point: LegacyPoint): LegacyShardArrival {
    if (!this.goalLocked) {
      return null;
    }
    const cell = (point.y * this.width) + point.x;
    const after = advanceShardProgress(this.cells, cell, this.next);
    if (after === this.next) {
      return null;
    }
    this.next = after;
    this.changes += 1;
    return isStarUnlocked(after, this.cells.length) ? 'unlocked' : 'collected';
  }

  describe(): LegacyShardDiagnostics {
    return {
      status: this.status,
      count: this.cells.length,
      collected: this.next,
      locked: this.goalLocked,
      cells: this.cells.map((_, index) => ({ x: this.shardX(index), y: this.shardY(index) })),
      digest: this.digest,
      rejections: this.rejections,
      routeTicks: this.routeTicks,
      inBand: this.inBand,
      computeMs: Math.round(this.computeMs * 1000) / 1000
    };
  }
}

export const createLegacyShardRun = (): LegacyShardRun => new LegacyShardRun();
