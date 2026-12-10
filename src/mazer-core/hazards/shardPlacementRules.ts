/**
 * Shard placement contract v2 (approved 2026-12-01): WHERE a key may sit, as a pure, swappable rule on top of the
 * H8 placer (`placeShards` in ./shards). Pure: graph distances only, no scene, no randomness, no clock, no
 * knowledge of how the maze was generated, so a later maze-pathing redesign can keep or replace this file without
 * touching the generator (and `placementRule: 'v1'` on the placer still runs the old rule unchanged).
 *
 * The rule, in priority order (the placer walks the tiers and falls back, it never fails because of them):
 * 1. A key sits on a dead end (exactly one exit) OFF every shortest start -> star route (no free pickup).
 * 2. Before saturation the single key is a real detour: `[max(4, min(d/4, deepest branch/2)), 0.6 d]` steps on top
 *    of `d`, the maze's own start -> star distance (replaces the old `d + 2` floor). `resolveShardDetourBand`.
 * 3. Clear of both ends: at least `max(8, d/5)` steps AND 4 tiles from the start and from the star.
 * 4. Several keys: each pair at least `max(12, d / (2 (k + 1)))` steps apart, and each key farther from the start
 *    than the one before it (the route does not double back).
 * 5. Not under the HUD counter (top-RIGHT zone from the profile, under the Menu button; was top-left until 2026-12-01);
 *    dropped when it would leave no cell that passes
 *    rules 1, 3 and 4.
 * 6. From saturation on (strict per-level rung) the band itself is untouched. The final key is a tie-break among
 *    cells that already land in the exact band (the farthest qualifying key from the star wins: out-and-back);
 *    the rule also steers the earlier keys (tiers within a slack of each leg's aim) and, up to
 *    `SHARD_OUTWARD_SEARCH_MAX_KEYS` keys, prefers an in-band attempt whose keys walk outward.
 * 7. Fallback: dead end -> any qualifying corridor cell -> the v1 rule (old band, seeded pick, nearest route).
 * 8. Switch flavour (L20-L140 mazes with Switches): the caller may pass preferred dead ends (a Switch on the way out
 *    whose wrap makes the way home at least 15% shorter); they win inside the dead-end tier.
 *
 * Profiles: `play` (default) and `menu`. The menu board stops growing at about 25x57 / 53x29, so it can never fit
 * the strict rung: the menu profile is never strict (rule 2's band at every level), caps the key count by board
 * area, and has no HUD zone (the menu shows no counter chip). Not wired to the menu yet (separate lane).
 */
import type { HazardCellId, HazardGraph } from './graphContract';

export const SHARD_PLACEMENT_CONTRACT = 'mazer-shard-placement-v2' as const;

/** Rule 2: the detour floor is at least this many steps... */
export const SHARD_DETOUR_FLOOR_MIN = 4;
/** ...and at most this share of `d`... */
export const SHARD_DETOUR_FLOOR_SHARE = 0.25;
/** ...or this share of the deepest side branch, whichever is smaller (a shallow maze still gets a reachable floor). */
export const SHARD_DETOUR_BRANCH_SHARE = 0.5;
/** Rule 2: the detour ceiling as a share of `d`. */
export const SHARD_DETOUR_CEILING_SHARE = 0.6;
/** Rule 3: walking steps from the start and the star, at least this... */
export const SHARD_END_CLEARANCE_MIN_STEPS = 8;
/** ...or this share of `d`, whichever is larger... */
export const SHARD_END_CLEARANCE_SHARE = 0.2;
/** ...and at least this many tiles (Chebyshev, what the eye reads) from either end. */
export const SHARD_END_CLEARANCE_TILES = 4;
/** Rule 4: pair spacing floor in walking steps. */
export const SHARD_PAIR_MIN_STEPS = 12;
/** Rule 5: the HUD zone is never wider than this many tiles. */
export const SHARD_HUD_KEEP_OUT_MAX_COLS = 8;
/** Rule 5: and never taller than this many tiles. */
export const SHARD_HUD_KEEP_OUT_MAX_ROWS = 6;
/** Rule 8: levels whose Switch mazes prefer a Switch-on-the-way-out dead end. */
export const SHARD_SWITCH_FLAVOR_LEVELS = { from: 20, to: 140 } as const;
/** Rule 8: lighting the Switch must make the way home at least this much shorter. */
export const SHARD_SWITCH_HOME_SAVING = 0.15;
/** Menu profile: one key per this many board cells (at least one, at most `SHARD_MENU_MAX_KEYS`). */
export const SHARD_MENU_CELLS_PER_KEY = 700;
export const SHARD_MENU_MAX_KEYS = 3;

export type ShardPlacementProfileId = 'play' | 'menu';

/** Top-RIGHT grid zone (in tiles) a key avoids because the HUD counter (under the Menu button) covers it. */
export interface ShardHudKeepOut {
  readonly cols: number;
  readonly rows: number;
}

/** A rectangle of grid cells the HUD covers (left/top = its first cell), resolved from the real layout. */
export interface ShardHudRect {
  readonly left: number;
  readonly top: number;
  readonly cols: number;
  readonly rows: number;
}

export interface ShardPlacementProfile {
  readonly id: ShardPlacementProfileId;
  /** True: from saturation on the band is the strict per-level rung (play). False: rule 2's band at every level (menu). */
  readonly strictTail: boolean;
  /** Most keys a maze gets on this profile (null = the allocator's count). */
  readonly maxCount: number | null;
  /** HUD zone in tiles from the top-RIGHT corner, or null when the surface shows no HUD counter. */
  readonly hudKeepOut: ShardHudKeepOut | null;
  /**
   * Cell rectangles the real HUD covers (Menu icon, key counter), added to the corner zone above. Present only when the
   * caller measured them (legacyHudKeepOut.ts); absent keeps the corner zone alone, exactly as before.
   */
  readonly hudRects?: readonly ShardHudRect[];
}

const clampInt = (value: number, min: number, max: number): number => Math.min(max, Math.max(min, Math.round(value)));

/**
 * The play HUD zone for a board, in tiles. Since 2026-12-01 the counter hangs under the trailing Menu button, over the
 * board's top-RIGHT corner (it was top-left); a pure rule cannot read css px, so the zone scales with the grid instead:
 * a quarter of the width (3..8 tiles) and a sixteenth of the height (2..6 tiles). Conservative on small boards (big
 * tiles), capped on big ones.
 */
export const resolveShardPlayHudKeepOut = (board: { readonly width: number; readonly height: number }): ShardHudKeepOut => ({
  cols: clampInt(Math.ceil(board.width / 4), 3, SHARD_HUD_KEEP_OUT_MAX_COLS),
  rows: clampInt(Math.ceil(board.height / 16), 2, SHARD_HUD_KEEP_OUT_MAX_ROWS)
});

/** The placement profile for a surface and board (default surface: play). */
export const resolveShardPlacementProfile = (
  id: ShardPlacementProfileId,
  board: { readonly width: number; readonly height: number },
  hudRects?: readonly ShardHudRect[] | null
): ShardPlacementProfile => (
  id === 'menu'
    ? {
      id,
      strictTail: false,
      maxCount: clampInt(Math.floor((board.width * board.height) / SHARD_MENU_CELLS_PER_KEY), 1, SHARD_MENU_MAX_KEYS),
      hudKeepOut: null
    }
    : {
      id,
      strictTail: true,
      maxCount: null,
      hudKeepOut: resolveShardPlayHudKeepOut(board),
      ...(hudRects !== undefined && hudRects !== null && hudRects.length > 0 ? { hudRects } : {})
    }
);

/** Rule 2 detour (steps on top of `d`) for one key: `[max(4, min(d/4, deepest/2)), max(floor, 0.6 d)]`. */
export const resolveShardDetourRange = (
  startGoalDistance: number,
  deepestDetour: number
): { readonly min: number; readonly max: number } => {
  const min = Math.max(
    SHARD_DETOUR_FLOOR_MIN,
    Math.ceil(Math.min(SHARD_DETOUR_FLOOR_SHARE * startGoalDistance, SHARD_DETOUR_BRANCH_SHARE * Math.max(0, deepestDetour)))
  );
  return { min, max: Math.max(min, Math.floor(SHARD_DETOUR_CEILING_SHARE * startGoalDistance)) };
};

/**
 * Rule 2 as a route band in ticks: `[d + min, d + max * k]`. Before saturation play has one key (k = 1), so this is
 * exactly the approved band; a menu maze with several keys gets room for each of them.
 */
export const resolveShardDetourBand = (
  startGoalDistance: number,
  deepestDetour: number,
  count = 1
): { readonly min: number; readonly max: number } => {
  const range = resolveShardDetourRange(startGoalDistance, deepestDetour);
  return { min: startGoalDistance + range.min, max: startGoalDistance + (range.max * Math.max(1, count)) };
};

/** Rule 3: walking steps a key keeps from the start and from the star. */
export const resolveShardEndClearance = (startGoalDistance: number): number => (
  Math.max(SHARD_END_CLEARANCE_MIN_STEPS, Math.ceil(SHARD_END_CLEARANCE_SHARE * startGoalDistance))
);

/** Rule 4: walking steps between any two keys of a `count`-key maze. */
export const resolveShardPairSpacing = (startGoalDistance: number, count: number): number => (
  Math.max(SHARD_PAIR_MIN_STEPS, Math.ceil(startGoalDistance / (2 * (Math.max(1, count) + 1))))
);

/** Cells inside a top-right HUD zone, plus any measured rectangles (the real Menu icon and key counter). */
export const resolveShardHudCells = (
  graph: HazardGraph,
  keepOut: ShardHudKeepOut | null,
  rects?: readonly ShardHudRect[] | null
): Set<HazardCellId> => {
  const cells = new Set<HazardCellId>();
  if (keepOut !== null) {
    const cols = Math.min(graph.width, Math.max(0, Math.floor(keepOut.cols)));
    const rows = Math.min(graph.height, Math.max(0, Math.floor(keepOut.rows)));
    for (let y = 0; y < rows; y += 1) {
      for (let x = graph.width - cols; x < graph.width; x += 1) cells.add((y * graph.width) + x);
    }
  }
  for (const rect of rects ?? []) {
    const x0 = Math.max(0, Math.floor(rect.left));
    const y0 = Math.max(0, Math.floor(rect.top));
    const x1 = Math.min(graph.width, x0 + Math.max(0, Math.floor(rect.cols)));
    const y1 = Math.min(graph.height, y0 + Math.max(0, Math.floor(rect.rows)));
    for (let y = y0; y < y1; y += 1) {
      for (let x = x0; x < x1; x += 1) cells.add((y * graph.width) + x);
    }
  }
  return cells;
};

/** Static BFS distances (no hazards). -1 = unreachable. */
const floorDistances = (graph: HazardGraph, from: HazardCellId): Int32Array => {
  const distance = new Int32Array(graph.cellCount).fill(-1);
  const queue = new Int32Array(graph.cellCount);
  let head = 0;
  let tail = 0;
  distance[from] = 0;
  queue[tail++] = from;
  while (head < tail) {
    const cell = queue[head++]!;
    for (const next of graph.neighbors(cell)) {
      if (distance[next] === -1) {
        distance[next] = distance[cell]! + 1;
        queue[tail++] = next;
      }
    }
  }
  return distance;
};

/** The deepest single-key detour the maze offers: max over reachable cells of `start -> cell -> star - d`. */
export const measureShardDeepestDetour = (fromStart: Int32Array, toGoal: Int32Array, startGoalDistance: number): number => {
  let deepest = 0;
  for (let cell = 0; cell < fromStart.length; cell += 1) {
    if (fromStart[cell]! >= 0 && toGoal[cell]! >= 0) deepest = Math.max(deepest, fromStart[cell]! + toGoal[cell]! - startGoalDistance);
  }
  return deepest;
};

/**
 * The v2 rule bound to one maze: distances, thresholds and the HUD / flavour sets, so the placer asks per candidate
 * without recomputing anything. Built by `createShardPlacementRules`.
 */
export interface ShardPlacementRules {
  readonly contract: typeof SHARD_PLACEMENT_CONTRACT;
  readonly startGoalDistance: number;
  readonly deepestDetour: number;
  readonly endClearance: number;
  readonly pairSpacing: number;
  /** HUD-zone cells (rule 5). */
  readonly hudCells: ReadonlySet<HazardCellId>;
  /** Switch-flavour dead ends (rule 8). */
  readonly preferredCells: ReadonlySet<HazardCellId>;
  readonly fromStart: Int32Array;
  readonly toGoal: Int32Array;
  /** Tiers best first (flavour dead ends, dead ends, corridor cells), only non-empty ones; [] = use the v1 rule. */
  rankCandidates(candidates: readonly HazardCellId[], prefix: readonly HazardCellId[]): HazardCellId[][];
}

export interface CreateShardPlacementRulesOptions {
  readonly start: HazardCellId;
  readonly goal: HazardCellId;
  readonly count: number;
  readonly profile: ShardPlacementProfile;
  /** Rule 8 candidates (cells); ignored unless they are qualifying dead ends. */
  readonly preferredCells?: readonly HazardCellId[];
}

export const createShardPlacementRules = (graph: HazardGraph, options: CreateShardPlacementRulesOptions): ShardPlacementRules => {
  const { start, goal } = options;
  const fromStart = floorDistances(graph, start);
  const toGoal = floorDistances(graph, goal);
  const d = Math.max(0, fromStart[goal]!);
  const endClearance = resolveShardEndClearance(d);
  const pairSpacing = resolveShardPairSpacing(d, options.count);
  const hudCells = resolveShardHudCells(graph, options.profile.hudKeepOut, options.profile.hudRects);
  const preferredCells = new Set(options.preferredCells ?? []);
  const sx = graph.cellX(start);
  const sy = graph.cellY(start);
  const gx = graph.cellX(goal);
  const gy = graph.cellY(goal);
  const tiles = (cell: HazardCellId, x: number, y: number): number => (
    Math.max(Math.abs(graph.cellX(cell) - x), Math.abs(graph.cellY(cell) - y))
  );
  // Distances from each earlier key, built once per key and reused across attempts.
  const prefixDistance = new Map<HazardCellId, Int32Array>();
  const distanceFrom = (cell: HazardCellId): Int32Array => {
    let known = prefixDistance.get(cell);
    if (known === undefined) {
      known = floorDistances(graph, cell);
      prefixDistance.set(cell, known);
    }
    return known;
  };
  /** Rules 1 (off route), 3 (clear of both ends) and 4 (pair spacing, no doubling back). */
  const qualifies = (cell: HazardCellId, prefix: readonly HazardCellId[]): boolean => {
    const a = fromStart[cell]!;
    const b = toGoal[cell]!;
    if (a < 0 || b < 0 || a + b === d) return false;
    if (a < endClearance || b < endClearance) return false;
    if (tiles(cell, sx, sy) < SHARD_END_CLEARANCE_TILES || tiles(cell, gx, gy) < SHARD_END_CLEARANCE_TILES) return false;
    for (const earlier of prefix) {
      const steps = distanceFrom(earlier)[cell]!;
      if (steps < 0 || steps < pairSpacing) return false;
    }
    const previous = prefix[prefix.length - 1];
    return previous === undefined || a > fromStart[previous]!;
  };
  return {
    contract: SHARD_PLACEMENT_CONTRACT,
    startGoalDistance: d,
    deepestDetour: measureShardDeepestDetour(fromStart, toGoal, d),
    endClearance,
    pairSpacing,
    hudCells,
    preferredCells,
    fromStart,
    toGoal,
    rankCandidates(candidates, prefix) {
      // Rules 1, 3, 4 first; then rule 5 drops HUD cells unless that would empty the rule-passing pool (so a
      // qualifying cell under the HUD still beats the v1 fallback).
      const passing = candidates.filter((cell) => qualifies(cell, prefix));
      const clear = passing.filter((cell) => !hudCells.has(cell));
      const corridor = clear.length > 0 ? clear : passing;
      const deadEnds = corridor.filter((cell) => graph.degree(cell) === 1);
      const flavour = deadEnds.filter((cell) => preferredCells.has(cell));
      return [flavour, deadEnds, corridor].filter((tier, index, tiers) => (
        tier.length > 0 && (index === 0 || tier.length !== tiers[index - 1]!.length)
      ));
    }
  };
};
