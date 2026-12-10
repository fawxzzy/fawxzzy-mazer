/**
 * The scene side of keys behind Switches (keys engine, manifest v4 `gatedKeys`, legacyGatedKeyPlan.ts). Production,
 * no flag.
 *
 * `applyLegacyGatedKeys` turns the maze a play request built into the maze play uses: on a level that carries keys and
 * Switches it adds the plan's walls, moves the Switches and recomputes the solution path; on any other level, in the
 * menu, with the hazard layer off, or when no plan holds, it returns the maze itself (byte-identical behaviour).
 * The result is memoised per source maze object, level and exposure stage, so a rebuild of the same request (resume of the same attempt seed,
 * overlay rebuild) gets the very same cut maze. The plan is deterministic: the same seed and level give the same cut.
 *
 * Why here and not in generation: the key count depends on the player's exposure stage and on the hazard layer being
 * on, and the generation grid is pinned by the ladder golden fingerprint. The cut happens once, on the main thread,
 * before the scene draws the board.
 *
 * The shard run (legacyShardRun.ts) reads `resolveLegacyGatedKeyPinnedCells` and ships those keys instead of running
 * the placer: the placer's graph walls every gated wrap for good and could never put a key behind a Switch.
 */
import { allocateHazardUnits } from '../mazer-core/hazards/schedule';
import { GEOMETRY_BUDGET_SATURATION_LEVEL } from './legacyGeometryBudget';
import { resolveLegacyGatedKeyPlan, type LegacyGatedKeyPlan } from './legacyGatedKeyPlan';
import { resolveLegacyShortestPath, type LegacyMazeSnapshot } from './legacyMaze';
import { parkLegacyMazeHazardOverlay, takeLegacyMazeHazardOverlay } from './legacyMazeGenerationJob';

export interface LegacyGatedKeyApplyOptions {
  readonly mode: 'menu' | 'play' | string;
  /** False with the hazard layer off (`?lab=off`): no keys, so no cut. */
  readonly hazardLayerOn: boolean;
  readonly level: number;
  /** The play exposure stage the shard run will use (undefined = the allocator default). */
  readonly exposureStage?: number;
}

const appliedBySource = new WeakMap<LegacyMazeSnapshot, Map<string, LegacyMazeSnapshot>>();
const planOf = new WeakMap<LegacyMazeSnapshot, LegacyGatedKeyPlan>();

/** Keys the level carries on the play schedule (manifest v4), 0 when it carries none. */
export const resolveLegacyGatedKeyCount = (level: number, exposureStage?: number): number => {
  try {
    return allocateHazardUnits(level, exposureStage === undefined
      ? { saturationLevel: GEOMETRY_BUDGET_SATURATION_LEVEL }
      : { saturationLevel: GEOMETRY_BUDGET_SATURATION_LEVEL, exposureStage }).shards;
  } catch {
    return 0;
  }
};

/** The maze play should use: the cut maze on a level with keys and Switches, else `maze` itself. */
export const applyLegacyGatedKeys = (maze: LegacyMazeSnapshot, options: LegacyGatedKeyApplyOptions): LegacyMazeSnapshot => {
  if (options.mode !== 'play' || !options.hazardLayerOn || (maze.bleedGates?.length ?? 0) === 0) {
    return maze;
  }
  // Keyed by level and exposure stage too: the key count (so the plan) depends on both, so one source maze asked
  // for another level or stage must never get the cut planned for the first.
  const memoKey = `${options.level}:${options.exposureStage ?? ''}`;
  let bySource = appliedBySource.get(maze);
  const known = bySource?.get(memoKey);
  if (known) {
    return known;
  }
  let next = maze;
  try {
    const keyCount = resolveLegacyGatedKeyCount(options.level, options.exposureStage);
    const plan = keyCount > 0 ? resolveLegacyGatedKeyPlan(maze, keyCount) : null;
    if (plan) {
      const applied: LegacyMazeSnapshot = { ...maze, grid: plan.grid, bleedGates: plan.gates };
      const direct = resolveLegacyShortestPath(applied.grid, applied.start, applied.goal, 'direct-floor');
      const routed = direct.found ? direct : resolveLegacyShortestPath(applied.grid, applied.start, applied.goal, 'playable-wrap-aware');
      next = { ...applied, solutionPath: routed.found ? routed.path : maze.solutionPath };
      planOf.set(next, plan);
      // The worker's hazard overlay was parked on the source maze; carry it over so the scene still finds it.
      const overlay = takeLegacyMazeHazardOverlay(maze, options.level, options.exposureStage);
      if (overlay !== undefined) {
        parkLegacyMazeHazardOverlay(next, options.exposureStage === undefined
          ? { enabled: true, level: options.level }
          : { enabled: true, level: options.level, exposureStage: options.exposureStage }, overlay);
      }
    }
  } catch {
    next = maze;
  }
  if (!bySource) {
    bySource = new Map();
    appliedBySource.set(maze, bySource);
  }
  bySource.set(memoKey, next);
  return next;
};

/** The plan a live maze carries (null off play, without Switches or keys, or when no plan held). */
export const readLegacyGatedKeyPlan = (maze: LegacyMazeSnapshot): LegacyGatedKeyPlan | null => planOf.get(maze) ?? null;

/** The plan's keys as hazard cell ids (row-major) in collection order, for the shard run to pin; undefined without a plan. */
export const resolveLegacyGatedKeyPinnedCells = (maze: LegacyMazeSnapshot): readonly number[] | undefined => {
  const plan = planOf.get(maze);
  return plan ? plan.keys.map((key) => (key.y * maze.width) + key.x) : undefined;
};

/** The shard run digest for a cut maze: g = gated keys, w = gated keys asked for (min(keys, Switches)), k = all keys. */
export const resolveLegacyGatedKeyDigest = (maze: LegacyMazeSnapshot): string | undefined => {
  const plan = planOf.get(maze);
  return plan ? `gated:g${plan.steps.length}/w${plan.wanted}/k${plan.keys.length}` : undefined;
};
