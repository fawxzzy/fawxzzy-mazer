import { advanceDemoWalker, createDemoWalkerState, type DemoWalkerConfig, type DemoWalkerState } from '../domain/ai';
import type { MazeEpisode } from '../domain/maze';
import { legacyTuning } from '../config/tuning';
import {
  createLegacyResetRequest,
  type LegacyResetRequest
} from './legacyPlayLifecycle';
import {
  createLegacyDemoWalkerEpisode,
  createLegacyMenuDemoWalkerConfig,
  createLegacyMenuSnapshotDemoWalkerConfig,
  resolveLegacyPointFromDemoIndex,
  resolveLegacyTrailFromDemoSteps,
  type LegacyMenuDemoWalkerSkill
} from './legacyDemoWalker';
import type { LegacyMazeSnapshot, LegacyPoint } from './legacyMaze';
import {
  createLegacyMenuDemoEpisodeForMaze,
  createLegacyMenuDemoShardEpisode,
  readLegacyMenuDemoTrailPrefix,
  resolveLegacyMenuDemoNextLeg
} from './legacyMenuDemoBleedGates';

const copyPoint = (point: LegacyPoint): LegacyPoint => ({ x: point.x, y: point.y });

const buildPathTrail = (
  points: readonly LegacyPoint[],
  limit: number | null
): LegacyPoint[] => {
  if (limit === null || points.length <= limit) {
    return points.map(copyPoint);
  }

  return points.slice(Math.max(0, points.length - limit)).map(copyPoint);
};

// episode: leg 2 of a gated run (MAZER-L10) shows the leg-1 trail in front of its own.
export const resolveLegacyMenuDemoTrail = (
  state: DemoWalkerState,
  width: number,
  toggleTrailFade: boolean,
  trailFadeTail: number,
  episode?: MazeEpisode
): LegacyPoint[] => buildPathTrail(
  [...readLegacyMenuDemoTrailPrefix(episode), ...resolveLegacyTrailFromDemoSteps(state.trailSteps, width)],
  toggleTrailFade ? trailFadeTail : null
);

// MAZER-L10: leg 1 of a gated run reached its gate: continue on leg 2 from the gate.
const switchLegacyMenuDemoLeg = (
  episode: MazeEpisode,
  state: DemoWalkerState,
  config: DemoWalkerConfig
): { episode: MazeEpisode; state: DemoWalkerState } | null => {
  const next = resolveLegacyMenuDemoNextLeg(episode, state, resolveLegacyTrailFromDemoSteps(state.trailSteps, episode.raster.width));
  return next ? { episode: next, state: { ...createDemoWalkerState(next, config), cue: 'explore' } } : null;
};

export const isFixedLegacyMenuSnapshot = (maze: Pick<LegacyMazeSnapshot, 'source'>): boolean => (
  maze.source === 'menu-snapshot'
);

export interface LegacyMenuDemoBootstrap {
  config: DemoWalkerConfig;
  episode: MazeEpisode;
  player: LegacyPoint;
  // Legs of the shard run (one per shard plus the goal leg); 0 when the demo walks no shard legs.
  shardLegs: number;
  state: DemoWalkerState;
  trail: LegacyPoint[];
}

export interface LegacyMenuDemoAdvance {
  delayMs: number;
  // Set when a gated run switched legs this frame (MAZER-L10): the episode to advance from now on.
  episode?: MazeEpisode;
  player: LegacyPoint;
  shouldRegenerateMaze: boolean;
  state: DemoWalkerState;
  trail: LegacyPoint[];
}

const LEGACY_MENU_SNAPSHOT_BOOTSTRAP_MIN_VISIBLE_CURSOR = 8;

const isStableSnapshotBootstrapState = (
  episode: MazeEpisode,
  state: DemoWalkerState,
  minVisibleCursor: number
): boolean => (
  state.phase === 'explore'
  && state.cue !== 'spawn'
  && state.currentIndex !== episode.raster.startIndex
  && state.pathCursor >= minVisibleCursor
);

// shards: the menu maze's shard cells in collection order (2026-12-01). The demo then walks one leg per shard and a
// last leg to the goal; `shardLegs` says how many legs it built (0 = none: no shards, a fixed snapshot, or the legs
// could not be built, in which case the scene drops the shards so the star is never caged on a walk that skips them).
export const createLegacyMenuDemoBootstrap = (
  maze: LegacyMazeSnapshot,
  toggleTrailFade: boolean,
  trailFadeTail: number,
  skill?: LegacyMenuDemoWalkerSkill,
  shards: readonly LegacyPoint[] = []
): LegacyMenuDemoBootstrap => {
  const isFixedSnapshot = isFixedLegacyMenuSnapshot(maze);
  const shardRun = !isFixedSnapshot && shards.length > 0 ? createLegacyMenuDemoShardEpisode(maze, shards) : null;
  let episode = isFixedSnapshot
    ? createLegacyDemoWalkerEpisode(maze)
    : shardRun?.episode ?? createLegacyMenuDemoEpisodeForMaze(maze);
  const config = isFixedSnapshot
    ? createLegacyMenuSnapshotDemoWalkerConfig(maze.seed)
    : createLegacyMenuDemoWalkerConfig(maze.seed, skill);
  let state = createDemoWalkerState(episode, config);
  const shouldBootstrapSnapshotRoute = isFixedSnapshot && config.behavior.enableRunnerMistakes === true;
  const basePrerollSteps = Math.max(0, config.behavior.prerollSteps ?? legacyTuning.demo.behavior.prerollSteps ?? 0);
  const prerollSteps = shouldBootstrapSnapshotRoute
    ? Math.min(basePrerollSteps, Math.max(0, maze.solutionPath.length - 8))
    : basePrerollSteps;

  if (shouldBootstrapSnapshotRoute) {
    const minVisibleCursor = Math.min(
      Math.max(1, LEGACY_MENU_SNAPSHOT_BOOTSTRAP_MIN_VISIBLE_CURSOR),
      Math.max(1, maze.solutionPath.length - 4)
    );
    const maxBootstrapSteps = Math.max(
      prerollSteps + Math.max(16, maze.solutionPath.length * 4),
      minVisibleCursor + 16
    );
    let stepsTaken = 0;

    while (stepsTaken < maxBootstrapSteps) {
      if (
        stepsTaken >= prerollSteps
        && isStableSnapshotBootstrapState(episode, state, minVisibleCursor)
      ) {
        break;
      }

      const advance = advanceDemoWalker(episode, state, config);
      if (advance.state.cue === 'dead-end') {
        break;
      }
      if (advance.state.resetReason === 'ai-path-exhausted') {
        break;
      }
      state = advance.state;
      stepsTaken += 1;
    }
  } else {
    for (let step = 0; step < prerollSteps; step += 1) {
      const advance = advanceDemoWalker(episode, state, config);
      if (advance.shouldRegenerateMaze || state.phase !== 'explore') {
        break;
      }
      const switched = switchLegacyMenuDemoLeg(episode, advance.state, config);
      if (switched) {
        episode = switched.episode;
        state = switched.state;
        continue;
      }
      if (advance.state.phase !== 'explore') {
        break;
      }
      state = advance.state;
    }
  }

  return {
    episode,
    config,
    state,
    shardLegs: shardRun?.legs ?? 0,
    player: resolveLegacyPointFromDemoIndex(state.currentIndex, episode.raster.width),
    trail: resolveLegacyMenuDemoTrail(state, episode.raster.width, toggleTrailFade, trailFadeTail, episode)
  };
};

export const advanceLegacyMenuDemoFrame = (
  episode: MazeEpisode,
  state: DemoWalkerState,
  config: DemoWalkerConfig,
  toggleTrailFade: boolean,
  trailFadeTail: number
): LegacyMenuDemoAdvance => {
  const advance = advanceDemoWalker(episode, state, config);
  const switched = switchLegacyMenuDemoLeg(episode, advance.state, config);
  if (switched) {
    return {
      delayMs: advance.delayMs,
      episode: switched.episode,
      shouldRegenerateMaze: false,
      state: switched.state,
      player: resolveLegacyPointFromDemoIndex(switched.state.currentIndex, switched.episode.raster.width),
      trail: resolveLegacyMenuDemoTrail(switched.state, switched.episode.raster.width, toggleTrailFade, trailFadeTail, switched.episode)
    };
  }

  return {
    delayMs: advance.delayMs,
    shouldRegenerateMaze: Boolean(advance.shouldRegenerateMaze),
    state: advance.state,
    player: resolveLegacyPointFromDemoIndex(advance.state.currentIndex, episode.raster.width),
    trail: resolveLegacyMenuDemoTrail(advance.state, episode.raster.width, toggleTrailFade, trailFadeTail, episode)
  };
};

export const createLegacyMenuDemoGoalResetRequest = (
  nowMs: number
): LegacyResetRequest => createLegacyResetRequest({
  delayMs: 0,
  mode: 'menu',
  nowMs,
  reason: 'goal'
});
