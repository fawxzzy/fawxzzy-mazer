/**
 * The menu demo AI collects the maze's shards (2026-12-01, Zac: "ai and main menu maze should be getting the shard
 * generation stuff too").
 *
 * With shards the end star is caged until every shard was taken in order (legacyShardRun.ts), so the demo walks the
 * maze as legs: start -> shard 1 -> ... -> shard N -> goal. Each leg is a shortest path on the WALLED grid: every
 * wrap behind an unlit Switch is closed (`resolveLegacyBleedGateHiddenGrid` with every gate), which is the same graph
 * the placer proved the route on (the hazard graph adapter's `maskLegacyBleedGatedCells`), so every leg the placer
 * shipped exists here. The scene turns the legs into walker episodes through the gate-leg chain
 * (legacyMenuDemoBleedGates.ts), and the walker still explores each leg with its usual mistakes.
 *
 * Null (the caller then shows the maze without shards) when a leg has no path, a waypoint is a wall, or two
 * waypoints coincide: the demo never walks into a star it cannot open. Pure: no Phaser, no DOM, no clock.
 */
import { resolveLegacyBleedGateHiddenGrid, resolveLegacyBleedGateShortestPath } from './legacyBleedGates';
import type { LegacyMazeSnapshot, LegacyPoint } from './legacyMaze';

export interface LegacyMenuDemoShardLeg {
  readonly start: LegacyPoint;
  /** A shard for every leg but the last; the maze goal for the last. */
  readonly goal: LegacyPoint;
  /** Shortest path on `grid`, both ends included. */
  readonly path: readonly LegacyPoint[];
}

export interface LegacyMenuDemoShardLegPlan {
  /** The walled grid every leg walks (wraps behind unlit Switches closed). */
  readonly grid: boolean[][];
  readonly legs: readonly LegacyMenuDemoShardLeg[];
}

const isFloor = (grid: readonly (readonly boolean[])[], point: LegacyPoint): boolean => grid[point.y]?.[point.x] === true;

export const resolveLegacyMenuDemoShardLegs = (
  maze: Pick<LegacyMazeSnapshot, 'grid' | 'start' | 'goal' | 'bleedGates'>,
  shards: readonly LegacyPoint[]
): LegacyMenuDemoShardLegPlan | null => {
  if (shards.length === 0) {
    return null;
  }
  const grid = resolveLegacyBleedGateHiddenGrid(maze.grid, maze.bleedGates ?? []);
  const waypoints: LegacyPoint[] = [maze.start, ...shards, maze.goal].map((point) => ({ x: point.x, y: point.y }));
  const seen = new Set<string>();
  for (const point of waypoints) {
    const key = `${point.x},${point.y}`;
    if (seen.has(key) || !isFloor(grid, point)) {
      return null;
    }
    seen.add(key);
  }
  const legs: LegacyMenuDemoShardLeg[] = [];
  for (let index = 1; index < waypoints.length; index += 1) {
    const start = waypoints[index - 1]!;
    const goal = waypoints[index]!;
    const path = resolveLegacyBleedGateShortestPath(grid, start, goal);
    if (path === null) {
      return null;
    }
    legs.push({ start, goal, path });
  }
  return { grid, legs };
};
