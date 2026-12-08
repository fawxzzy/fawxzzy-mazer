/**
 * The menu demo AI collects the maze's shards (2026-12-01, Zac: "ai and main menu maze should be getting the shard
 * generation stuff too").
 *
 * With shards the end star is caged until every shard was taken in order (legacyShardRun.ts), so the demo walks the
 * maze as legs: start -> shard 1 -> ... -> shard N -> goal. Every leg is a shortest path. Until the Switch is touched
 * the grid is the WALLED one: every wrap behind an unlit Switch is closed (`resolveLegacyBleedGateHiddenGrid` with every
 * gate), which is the same graph the placer proved the route on (the hazard graph adapter's `maskLegacyBleedGatedCells`),
 * so every leg the placer shipped exists there.
 *
 * Since 2026-12-07 the AI also knows what the Switch does: when touching it on the way to one of the waypoints makes
 * the whole walk shorter, that leg is split at the Switch and every later leg walks the open grid, taking the wrap
 * (legacyMenuDemoSwitchRoute.ts picks whether and when). A Switch that does not pay is left alone, exactly as before.
 * The scene turns the legs into walker episodes through the gate-leg chain (legacyMenuDemoBleedGates.ts), and the
 * walker still explores each leg with its usual mistakes.
 *
 * Null (the caller then shows the maze without shards) when a leg has no path, a waypoint is a wall, or two
 * waypoints coincide: the demo never walks into a star it cannot open. Pure: no Phaser, no DOM, no clock.
 */
import type { LegacyMazeSnapshot, LegacyPoint } from './legacyMaze';
import { planLegacyMenuDemoRoute, type LegacyMenuDemoRouteLeg, type LegacyMenuDemoRoutePlan } from './legacyMenuDemoSwitchRoute';

/** One leg: its own grid, and whether it ends by touching the Switch (see legacyMenuDemoSwitchRoute.ts). */
export type LegacyMenuDemoShardLeg = LegacyMenuDemoRouteLeg;

/** `grid` is the walled grid; `legs` the walk, with the Switch (when it pays) already placed in it. */
export type LegacyMenuDemoShardLegPlan = LegacyMenuDemoRoutePlan;

export const resolveLegacyMenuDemoShardLegs = (
  maze: Pick<LegacyMazeSnapshot, 'grid' | 'start' | 'goal' | 'bleedGates'>,
  shards: readonly LegacyPoint[]
): LegacyMenuDemoShardLegPlan | null => {
  if (shards.length === 0) {
    return null;
  }
  return planLegacyMenuDemoRoute(maze, [maze.start, ...shards, maze.goal]);
};
