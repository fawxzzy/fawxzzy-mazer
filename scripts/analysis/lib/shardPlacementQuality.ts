// Shard placement quality metrics (placement contract v2 evidence). Reads a built maze and its shipped shard cells
// and reports the failure modes the 2026-12-01 research measured: a key mid-corridor instead of in a dead end, a
// detour too shallow to feel, a key on the main route (a free pickup), two keys clustered together, a key hugging
// the start or the goal, and a key under the HUD chip. Analysis only: production modules, no mocks, no writes.
import { createLegacyMazeHazardGraph } from '../../../src/legacy-runtime/legacyHazardGraphAdapter';
import type { LegacyMazeSnapshot, LegacyPoint } from '../../../src/legacy-runtime/legacyMaze';
import { resolveLegacyMenuLayout } from '../../../src/legacy-runtime/legacyMenuLayout';
import { shardFloorDistances } from '../../../src/mazer-core/hazards';
import { resolveShardHudFrame } from '../../../src/render/shardPlayPresenter';
import { resolveShardHudModel } from '../../../src/render/shardLook';
import { resolveShardHudPill } from '../../../src/render/shardSceneLayer';

export interface ShardQualityShard {
  readonly x: number;
  readonly y: number;
  /** Exactly one exit on the placement graph (bleed-gated wraps walled). */
  readonly deadEnd: boolean;
  /** On a shortest start -> star route (picked up for free). */
  readonly onRoute: boolean;
  /** Single-key static detour: steps start -> key -> star minus the direct route. */
  readonly detour: number;
  readonly fromStart: number;
  readonly toGoal: number;
  /** Manhattan tiles to the start / goal (what the eye reads). */
  readonly startTiles: number;
  readonly goalTiles: number;
  /** Any part of the tile inside the HUD counter rectangle (under the Menu button) plus 8 css px, on the play layout. */
  readonly underHud: boolean;
}

export interface ShardQuality {
  readonly d: number;
  readonly deepestDetour: number;
  readonly shards: readonly ShardQualityShard[];
  /** Smallest Manhattan tile distance between two keys of the run (null with fewer than two). */
  readonly minPairTiles: number | null;
}

/** Widest the taken/total count ("0/3" in the caption face) is, in css px; a bound, not a measurement. */
const HUD_COUNT_TEXT_WIDTH_BOUND_PX = 24;

/**
 * The HUD counter rectangle on the play layout: since 2026-12-01 it hangs under the trailing Menu button (it sat in the
 * leading header slot before). The real frame and pill layout, for a three-key run with the widest count.
 */
const resolvePlayHudChip = (maze: LegacyMazeSnapshot, viewport: { readonly width: number; readonly height: number }) => {
  const layout = resolveLegacyMenuLayout(viewport.width, viewport.height, 50, maze.width, maze.height, 'play', {
    browserMobileParity: false,
    menuActionMode: 'guest',
    useFloatingTouchControls: true
  });
  const frame = resolveShardHudFrame({
    width: layout.width,
    height: layout.height,
    hudHeight: layout.lanes.hud?.height ?? 64,
    hudTop: layout.lanes.hud?.top ?? 0,
    safeArea: layout.headerSafeInset,
    sizeScale: layout.headerIconScale
  })!;
  const pill = resolveShardHudPill(resolveShardHudModel(3, 0), frame, HUD_COUNT_TEXT_WIDTH_BOUND_PX);
  return {
    layout,
    chip: { left: pill.left, top: pill.top, right: pill.left + pill.width, bottom: pill.top + pill.height }
  };
};

export const measureShardQuality = (
  maze: LegacyMazeSnapshot,
  cells: readonly LegacyPoint[],
  viewport: { readonly width: number; readonly height: number }
): ShardQuality => {
  const { graph, start, goal } = createLegacyMazeHazardGraph(maze);
  const fromStart = shardFloorDistances(graph, start);
  const toGoal = shardFloorDistances(graph, goal);
  const d = fromStart[goal]!;
  let deepestDetour = 0;
  for (let cell = 0; cell < graph.cellCount; cell += 1) {
    if (fromStart[cell]! >= 0 && toGoal[cell]! >= 0) deepestDetour = Math.max(deepestDetour, fromStart[cell]! + toGoal[cell]! - d);
  }
  const { layout, chip } = resolvePlayHudChip(maze, viewport);
  const margin = 8;
  const shards = cells.map((point) => {
    const cell = graph.cellId(point.x, point.y);
    const a = fromStart[cell]!;
    const b = toGoal[cell]!;
    const left = layout.boardLeft + (point.x * layout.tileSize);
    const top = layout.boardTop + (point.y * layout.tileSize);
    const underHud = left + layout.tileSize >= chip.left - margin && left <= chip.right + margin
      && top + layout.tileSize >= chip.top - margin && top <= chip.bottom + margin;
    return {
      x: point.x,
      y: point.y,
      deadEnd: graph.isDeadEnd(cell),
      onRoute: a + b === d,
      detour: a + b - d,
      fromStart: a,
      toGoal: b,
      startTiles: Math.abs(point.x - maze.start.x) + Math.abs(point.y - maze.start.y),
      goalTiles: Math.abs(point.x - maze.goal.x) + Math.abs(point.y - maze.goal.y),
      underHud
    };
  });
  let minPairTiles: number | null = null;
  for (let i = 0; i < shards.length; i += 1) {
    for (let j = i + 1; j < shards.length; j += 1) {
      const tiles = Math.abs(shards[i]!.x - shards[j]!.x) + Math.abs(shards[i]!.y - shards[j]!.y);
      minPairTiles = minPairTiles === null ? tiles : Math.min(minPairTiles, tiles);
    }
  }
  return { d, deepestDetour, shards, minPairTiles };
};

export interface ShardQualitySummary {
  readonly runs: number;
  readonly keys: number;
  readonly deadEnd: number;
  readonly onRoute: number;
  /** Single-key runs before saturation: median detour as a fraction of d, and how many sat below 10% of d. */
  readonly singleKeyRuns: number;
  readonly medianDetourFraction: number;
  readonly shallowDetour: number;
  /** Runs whose two nearest keys are within 5 tiles. */
  readonly clusteredPairs: number;
  readonly nearGoal: number;
  readonly nearStart: number;
  readonly underHud: number;
  /** Runs with several keys, and those whose keys do not walk outward (a key no farther from the start than the last). */
  readonly multiKeyRuns: number;
  readonly doublingBack: number;
  /** Keys before saturation that are not a dead end / that sit on the main route. */
  readonly earlyNotDeadEnd: number;
  readonly earlyOnRoute: number;
}

/** Aggregate the research's failure-mode counts over a sweep (same thresholds as the 2026-12-01 research). */
export const summarizeShardQuality = (
  rows: readonly { readonly level: number; readonly quality: ShardQuality | null }[],
  saturationLevel: number
): ShardQualitySummary => {
  let keys = 0;
  let deadEnd = 0;
  let onRoute = 0;
  let clusteredPairs = 0;
  let nearGoal = 0;
  let nearStart = 0;
  let underHud = 0;
  let shallowDetour = 0;
  let multiKeyRuns = 0;
  let doublingBack = 0;
  let earlyNotDeadEnd = 0;
  let earlyOnRoute = 0;
  const fractions: number[] = [];
  let runs = 0;
  for (const row of rows) {
    const quality = row.quality;
    if (quality === null || quality.shards.length === 0) continue;
    runs += 1;
    for (const shard of quality.shards) {
      keys += 1;
      if (shard.deadEnd) deadEnd += 1;
      if (shard.onRoute) onRoute += 1;
      if (shard.goalTiles <= 6) nearGoal += 1;
      if (shard.startTiles <= 4) nearStart += 1;
      if (shard.underHud) underHud += 1;
      if (row.level < saturationLevel && !shard.deadEnd) earlyNotDeadEnd += 1;
      if (row.level < saturationLevel && shard.onRoute) earlyOnRoute += 1;
    }
    if (quality.shards.length > 1) {
      multiKeyRuns += 1;
      if (quality.shards.some((shard, index) => index > 0 && shard.fromStart <= quality.shards[index - 1]!.fromStart)) doublingBack += 1;
    }
    if (quality.minPairTiles !== null && quality.minPairTiles <= 5) clusteredPairs += 1;
    if (row.level < saturationLevel && quality.shards.length === 1) {
      const fraction = quality.shards[0]!.detour / Math.max(1, quality.d);
      fractions.push(fraction);
      if (fraction < 0.1) shallowDetour += 1;
    }
  }
  fractions.sort((a, b) => a - b);
  return {
    runs,
    keys,
    deadEnd,
    onRoute,
    singleKeyRuns: fractions.length,
    medianDetourFraction: fractions.length === 0 ? 0 : Math.round(fractions[Math.floor((fractions.length - 1) / 2)]! * 1000) / 1000,
    shallowDetour,
    clusteredPairs,
    nearGoal,
    nearStart,
    underHud,
    multiKeyRuns,
    doublingBack,
    earlyNotDeadEnd,
    earlyOnRoute
  };
};
