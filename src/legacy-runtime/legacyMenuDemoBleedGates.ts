// MAZER-L10: the menu AI routes to a bleed gate first.
//
// A gated maze hides one bleed-off path until its gate is walked over (legacyBleedGates.ts). When walking to
// the gate first is shorter overall (placement guarantees it pays), the menu demo runs the maze as two legs:
// leg 1 walks the maze with the path hidden and the GATE as its goal; on arrival it switches to leg 2, which
// starts at the gate with the path open and walks on to the real goal (taking the wrap). The trail carries
// over between the legs. A maze without a gate (or whose gate does not pay) keeps the one-leg episode.
//
// The same chain carries a shard run (2026-12-01, legacyMenuDemoShardLegs.ts): start -> shard 1 -> ... -> goal, one
// leg per shard, all on the walled grid. A maze with shards walks the shard legs instead of the gate route.

import type { MazeEpisode } from '../domain/maze';
import type { DemoWalkerState } from '../domain/ai';
import {
  resolveLegacyBleedGateHiddenGrid,
  resolveLegacyBleedGateRoute,
  resolveLegacyBleedGateShortestPath
} from './legacyBleedGates';
import { createLegacyDemoWalkerEpisode } from './legacyDemoWalker';
import type { LegacyMazeSnapshot, LegacyPoint } from './legacyMaze';
import { resolveLegacyMenuDemoShardLegs } from './legacyMenuDemoShardLegs';

interface LegacyMenuDemoLeg {
  next: MazeEpisode;
}

// Every leg but the last of a chain, mapped to the leg after it (a gated run has two legs, a shard run N + 1).
const firstLegs = new WeakMap<MazeEpisode, LegacyMenuDemoLeg>();
// The trail walked on the earlier legs, shown in front of a leg's own trail (set when the switch happens).
const trailPrefixes = new WeakMap<MazeEpisode, LegacyPoint[]>();

const copyPoint = (point: LegacyPoint): LegacyPoint => ({ x: point.x, y: point.y });

// Links an ordered list of leg episodes into one chain and returns the first leg.
const chainLegacyMenuDemoLegs = (legs: readonly MazeEpisode[]): MazeEpisode => {
  for (let index = 0; index < legs.length - 1; index += 1) {
    firstLegs.set(legs[index]!, { next: legs[index + 1]! });
  }
  return legs[0]!;
};

/**
 * Shard run (2026-12-01): one leg per shard plus the last leg to the goal, all on the walled grid
 * (legacyMenuDemoShardLegs.ts). Null when the legs cannot be built; the caller then drops the shards (fail open).
 */
export const createLegacyMenuDemoShardEpisode = (
  maze: LegacyMazeSnapshot,
  shards: readonly LegacyPoint[]
): { episode: MazeEpisode; legs: number } | null => {
  const plan = resolveLegacyMenuDemoShardLegs(maze, shards);
  if (plan === null) {
    return null;
  }
  const legs = plan.legs.map((leg) => createLegacyDemoWalkerEpisode({
    ...maze,
    grid: plan.grid,
    start: copyPoint(leg.start),
    goal: copyPoint(leg.goal),
    solutionPath: leg.path.map(copyPoint)
  }));
  return { episode: chainLegacyMenuDemoLegs(legs), legs: legs.length };
};

// The menu demo episode of a maze: leg 1 of a gated run, or the plain one-leg episode.
export const createLegacyMenuDemoEpisodeForMaze = (maze: LegacyMazeSnapshot): MazeEpisode => {
  const route = maze.bleedGates && maze.bleedGates.length > 0 ? resolveLegacyBleedGateRoute(maze) : null;
  const via = route?.via ?? null;
  if (via === null || maze.bleedGates === undefined) {
    return createLegacyDemoWalkerEpisode(maze);
  }
  const hiddenGrid = resolveLegacyBleedGateHiddenGrid(maze.grid, maze.bleedGates);
  const toGate = resolveLegacyBleedGateShortestPath(hiddenGrid, maze.start, via);
  const viaKey = maze.bleedGates.filter((gate) => gate.x === via.x && gate.y === via.y);
  const afterGrid = resolveLegacyBleedGateHiddenGrid(
    maze.grid,
    maze.bleedGates,
    new Set(viaKey.map((gate) => `${gate.axis}:${gate.line}`))
  );
  const toGoal = resolveLegacyBleedGateShortestPath(afterGrid, via, maze.goal);
  if (toGate === null || toGoal === null) {
    return createLegacyDemoWalkerEpisode(maze);
  }
  const first = createLegacyDemoWalkerEpisode({ ...maze, grid: hiddenGrid, goal: { ...via }, solutionPath: toGate });
  const second = createLegacyDemoWalkerEpisode({ ...maze, grid: afterGrid, start: { ...via }, solutionPath: toGoal });
  return chainLegacyMenuDemoLegs([first, second]);
};

// True for every leg that has a next one (leg 1 of a gated run, every shard leg); false for the last leg.
export const isLegacyMenuDemoGateLeg = (episode: MazeEpisode): boolean => firstLegs.has(episode);

// The next leg once this one reached its goal (the gate or a shard): the new episode, and the trail it carries.
export const resolveLegacyMenuDemoNextLeg = (
  episode: MazeEpisode,
  state: Pick<DemoWalkerState, 'reachedGoal'>,
  walkedTrail: readonly LegacyPoint[]
): MazeEpisode | null => {
  const leg = firstLegs.get(episode);
  if (!leg || !state.reachedGoal) {
    return null;
  }
  // The gate tile itself is leg 2's first trail step.
  trailPrefixes.set(leg.next, [...(trailPrefixes.get(episode) ?? []), ...walkedTrail.slice(0, -1)].map((point) => ({ x: point.x, y: point.y })));
  return leg.next;
};

export const readLegacyMenuDemoTrailPrefix = (episode: MazeEpisode | undefined): readonly LegacyPoint[] => (
  episode ? trailPrefixes.get(episode) ?? [] : []
);
