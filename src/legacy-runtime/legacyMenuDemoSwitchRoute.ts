/**
 * The menu demo AI decides whether touching the Switch pays, and WHEN (2026-12-07, Zac: "the ai player in the main menu
 * need to know how the warp gate tile will affect the player and if its optimal to go touch it / activate it for
 * completing the maze and when exactly is the most oportune moment").
 *
 * A gated maze hides one wrap (the warp gate) until the Switch tile is walked over (legacyBleedGates.ts). The demo walks
 * an ordered list of waypoints: start -> goal on a plain maze, start -> shard 1 -> ... -> shard N -> goal on a shard
 * maze (the star is caged until every shard was taken in order). The Switch can be touched at most once, on the way to
 * any one waypoint: leg i is then split into W_i -> Switch (wrap still closed) and Switch -> W_(i+1) (wrap open), and
 * every later leg walks the open grid.
 *
 *   cost(i) = sum(closed legs before i) + closed(W_i, Switch) + open(Switch, W_(i+1)) + sum(open legs after i)
 *
 * The plan with the fewest steps wins. Leaving the Switch alone wins every tie (a detour that saves nothing is not
 * taken), then the earlier waypoint, then the earlier gate. Each leg is a deterministic shortest path on its own grid.
 * Before 2026-12-07 a shard run walked every leg on the closed grid, so it ignored the Switch even when touching it
 * saved a fifth of the walk; the plain two-waypoint run already took the Switch first (MAZER-L10), which is just this
 * rule with N = 0.
 *
 * Null when a waypoint is a wall or repeated on the closed grid, or a leg cannot be walked: the caller then falls
 * back (the scene drops the shards). Pure: no Phaser, no DOM, no clock.
 */
import {
  measureBleedGateDistanceField,
  resolveLegacyBleedGateHiddenGrid,
  resolveLegacyBleedGateShortestPath
} from './legacyBleedGates';
import { bleedGateKey, type LegacyBleedGate } from './legacyBleedGateState';
import type { LegacyMazeSnapshot, LegacyPoint } from './legacyMaze';

export interface LegacyMenuDemoRouteLeg {
  readonly start: LegacyPoint;
  /** The next waypoint, or the Switch on the leg that ends by touching it. */
  readonly goal: LegacyPoint;
  /** Shortest path on `grid`, both ends included. */
  readonly path: readonly LegacyPoint[];
  /** The grid this leg is walked on: the wrap behind the Switch is closed before it is touched, open after. */
  readonly grid: boolean[][];
  /**
   * True on the one leg that ends on the Switch and lights it. No leg is marked when the Switch is the start tile: the
   * walk begins on it (the scene lights it on the first frame), so every leg is already on the open grid.
   */
  readonly touchesSwitch: boolean;
}

export interface LegacyMenuDemoRoutePlan {
  /** Every wrap behind an unlit Switch closed: the grid a plan without the Switch walks. */
  readonly grid: boolean[][];
  readonly legs: readonly LegacyMenuDemoRouteLeg[];
  /** Steps of the plan that never touches the Switch (all legs closed). */
  readonly straightSteps: number;
  /** Steps of the chosen plan (equals `straightSteps` when the Switch does not pay). */
  readonly steps: number;
  /** The gate touched, or null when the plan leaves the Switch alone. */
  readonly gate: LegacyBleedGate | null;
  /**
   * Which waypoint leg the Switch is touched on, counted from 0 (on the way to the first waypoint after the start);
   * null when the Switch is not touched.
   */
  readonly switchLegIndex: number | null;
}

type RouteMaze = Pick<LegacyMazeSnapshot, 'grid' | 'bleedGates'>;

const copyPoint = (point: LegacyPoint): LegacyPoint => ({ x: point.x, y: point.y });
const isFloor = (grid: readonly (readonly boolean[])[], point: LegacyPoint): boolean => grid[point.y]?.[point.x] === true;

export const planLegacyMenuDemoRoute = (
  maze: RouteMaze,
  waypointList: readonly LegacyPoint[]
): LegacyMenuDemoRoutePlan | null => {
  const waypoints = waypointList.map(copyPoint);
  if (waypoints.length < 2) {
    return null;
  }
  const gates = maze.bleedGates ?? [];
  const width = maze.grid[0]?.length ?? 0;
  const closed = resolveLegacyBleedGateHiddenGrid(maze.grid, gates);
  const seen = new Set<string>();
  for (const point of waypoints) {
    const key = `${point.x},${point.y}`;
    if (seen.has(key) || !isFloor(closed, point)) {
      return null;
    }
    seen.add(key);
  }
  const legCount = waypoints.length - 1;
  const at = (point: LegacyPoint): number => (point.y * width) + point.x;
  // closedLeg[i] = steps from waypoint i to waypoint i + 1 with every wrap closed (the field is read from the far end).
  const closedLeg: number[] = [];
  for (let index = 0; index < legCount; index += 1) {
    const field = measureBleedGateDistanceField(closed, [waypoints[index + 1]!]);
    const steps = field[at(waypoints[index]!)]!;
    if (steps < 0) {
      return null;
    }
    closedLeg.push(steps);
  }
  const straightSteps = closedLeg.reduce((sum, steps) => sum + steps, 0);

  let best: { steps: number; gate: LegacyBleedGate; legIndex: number; open: boolean[][] } | null = null;
  for (const gate of gates) {
    if (!isFloor(closed, gate)) {
      continue;
    }
    const open = resolveLegacyBleedGateHiddenGrid(maze.grid, gates, new Set([bleedGateKey(gate)]));
    const toSwitchClosed = measureBleedGateDistanceField(closed, [gate]);
    const fromSwitchOpen = measureBleedGateDistanceField(open, [gate]);
    // openLeg[i] = steps from waypoint i to waypoint i + 1 once the Switch is lit.
    const openLeg: number[] = [];
    for (let index = 0; index < legCount; index += 1) {
      openLeg.push(measureBleedGateDistanceField(open, [waypoints[index + 1]!])[at(waypoints[index]!)]!);
    }
    for (let index = 0; index < legCount; index += 1) {
      const there = toSwitchClosed[at(waypoints[index]!)]!;
      const back = fromSwitchOpen[at(waypoints[index + 1]!)]!;
      const laterOpen = openLeg.slice(index + 1);
      if (there < 0 || back < 0 || laterOpen.some((steps) => steps < 0)) {
        continue;
      }
      const steps = closedLeg.slice(0, index).reduce((sum, value) => sum + value, 0)
        + there
        + back
        + laterOpen.reduce((sum, value) => sum + value, 0);
      // Strictly fewer than the best so far: the straight plan, then the earlier waypoint, then the earlier gate win ties.
      if (steps < (best?.steps ?? straightSteps)) {
        best = { steps, gate, legIndex: index, open };
      }
    }
  }

  const legs: LegacyMenuDemoRouteLeg[] = [];
  const addLeg = (grid: boolean[][], start: LegacyPoint, goal: LegacyPoint, touchesSwitch: boolean): boolean => {
    if (start.x === goal.x && start.y === goal.y) {
      return true;
    }
    const path = resolveLegacyBleedGateShortestPath(grid, start, goal);
    if (path === null) {
      return false;
    }
    legs.push({ start: copyPoint(start), goal: copyPoint(goal), path, grid, touchesSwitch });
    return true;
  };
  for (let index = 0; index < legCount; index += 1) {
    const start = waypoints[index]!;
    const goal = waypoints[index + 1]!;
    if (best === null || index < best.legIndex) {
      if (!addLeg(closed, start, goal, false)) {
        return null;
      }
    } else if (index === best.legIndex) {
      const gate = copyPoint(best.gate);
      // The Switch can sit on the waypoint itself: one leg that lights it on arrival.
      const onWaypoint = gate.x === goal.x && gate.y === goal.y;
      if (!addLeg(closed, start, gate, true) || (!onWaypoint && !addLeg(best.open, gate, goal, false))) {
        return null;
      }
    } else if (!addLeg(best.open, start, goal, false)) {
      return null;
    }
  }
  return {
    grid: closed,
    legs,
    straightSteps,
    steps: best?.steps ?? straightSteps,
    gate: best?.gate ?? null,
    switchLegIndex: best?.legIndex ?? null
  };
};
