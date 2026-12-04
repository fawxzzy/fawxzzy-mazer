/**
 * The drawn play trail is the route of STEPS the player took (owner, 2026-12-03: "when the player moves backwards thru the
 * trail it like redraws itself on the far end of it ... any passed over stars would get added to the front end of the trail
 * ... if it moved back and forth between two spots 25 times the whole trail would be below the player too"; picked option B,
 * "last 25 steps").
 *
 * Rule: the route is the scene's move history `trail` (one tile per accepted move), in order, with consecutive repeats
 * dropped, ending on the player's tile. A step back is a step like any other: it is WRITTEN at the player end, nothing is
 * un-written. The trail length limit (src/render/trailLengthLimit.ts) then keeps the newest 25 tiles of this route, so the
 * drawn trail is the last 25 steps, and going back and forth between two tiles stacks the whole trail under the player.
 *
 * Why not the earlier rule (src/legacy-runtime history: "walked trail", 2026-11-25, step back onto the previous tile
 * popped the head): with the 25-tile window a pop slid the window toward the old end, so an older, already trimmed tile
 * reappeared at the far end while the head end retracted. The pop is dropped; the walked-trail module is replaced by this
 * one (git history has it). Unchanged from 2026-11-25: the trail follows the move history, never a shortest-path search,
 * so a loop or a self-crossing keeps both passes.
 *
 * Forward walking (no step back) is identical to the walked trail: the route is the history. Everything that replaces the
 * move history replaces the drawn trail with it, because this is a pure function of that history: a new level, a reset, a
 * restart, a pause-reset to the player's tile, a resumed run (its saved history), the menu demo's walker (its dead-end
 * backtracks are drawn as steps, as they would be for a player) and preview levels.
 */
import type { LegacyPoint } from './legacyMaze';

const samePoint = (a: LegacyPoint, b: LegacyPoint): boolean => a.x === b.x && a.y === b.y;

/**
 * The steps route for a move `history` (oldest first) ending at `player`. Never empty: with no history it is the player's
 * own tile. Returns new point objects; the inputs are not changed.
 */
export const resolveLegacyStepsTrail = (history: readonly LegacyPoint[], player: LegacyPoint): LegacyPoint[] => {
  const route: LegacyPoint[] = [];
  const step = (point: LegacyPoint): void => {
    if (route.length > 0 && samePoint(route[route.length - 1]!, point)) {
      return;
    }
    route.push({ x: point.x, y: point.y });
  };
  for (const point of history) {
    step(point);
  }
  // The history's last tile is the player's tile after every accepted move; stepping it once more is a no-op then, and
  // keeps the route ending on the player if a caller ever moves the player without a history entry.
  step(player);
  return route;
};
