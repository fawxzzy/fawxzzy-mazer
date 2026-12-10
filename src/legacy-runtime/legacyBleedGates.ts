// MAZER-L10: bleed gates (Gate D "Pulse ring", Zac's pick 2026-11-19).
//
// A gate (a Switch in the game's words) hides one bleed-off path (legacyBleedPaths.ts) until the player passes over the gate tile. The
// gate sits far from its path, at least BLEED_GATE_MIN_PATH_DISTANCE walking steps from either mouth and
// never adjacent, so finding it is the puzzle: walk to the gate, light it, walk back and take the wrap.
//
// This module is pure and generation-side:
// - the cadence (which levels carry a gate): keyed on the level only, so the list is stable and testable;
// - placement: which path is gated and where its gate goes, on a finished grid (the grid is NOT changed, so
//   a level's golden fingerprint is the same with or without its gate);
// - the gate-aware route (walk to the gate first when that pays) and the gated wrap pricing (a gated path
//   saves nothing until it is triggered, and only what is left after the detour to its gate).
//
// The runtime state (which gate is lit, the animation clock) lives in legacyBleedGateState.ts.

import {
  bleedPathKey,
  listBleedPaths,
  type BleedPath
} from './legacyBleedPaths';
import {
  bleedGateKey,
  resolveLegacyBleedGateBorderCells,
  type LegacyBleedGate
} from './legacyBleedGateState';

interface GridPoint {
  x: number;
  y: number;
}

interface GateMaze {
  width: number;
  height: number;
  grid: boolean[][];
  start: GridPoint;
  goal: GridPoint;
}

// Gates start at level 20: wraps exist from level 10 (legacyGeometryBudget.ts), so the first ten wrapped
// levels teach the plain wrap before a gate hides one. The chance rises from 30 % at level 20 to 70 % at
// level 100 and holds there; a level without a gateable wrap has no gate. Wrap ladder (Zac's pick 11B, 2026-12-09):
// wraps climb from 1 to 4 (legacyWrapLadder.ts) and a gate level carries up to one Switch per wrap, capped by level
// (1 from level 20, 2 from 100, 3 from 200, 4 from 300; placeLegacyBleedGateSet).
export const BLEED_GATE_FIRST_LEVEL = 20;
export const BLEED_GATE_CHANCE_START = 0.3;
export const BLEED_GATE_CHANCE_TOP = 0.7;
export const BLEED_GATE_CHANCE_TOP_LEVEL = 100;
// The gate's walking distance from the nearer mouth of its path (path hidden): at least this many steps,
// or this share of the direct route when that is longer.
export const BLEED_GATE_MIN_PATH_DISTANCE = 8;
export const BLEED_GATE_MIN_PATH_DISTANCE_SHARE = 0.15;

export const resolveBleedGateChance = (level: number): number => {
  if (!Number.isFinite(level) || level < BLEED_GATE_FIRST_LEVEL) {
    return 0;
  }
  const span = BLEED_GATE_CHANCE_TOP_LEVEL - BLEED_GATE_FIRST_LEVEL;
  const t = Math.min(1, (Math.trunc(level) - BLEED_GATE_FIRST_LEVEL) / span);
  return BLEED_GATE_CHANCE_START + ((BLEED_GATE_CHANCE_TOP - BLEED_GATE_CHANCE_START) * t);
};

// Integer hash (lowbias32) of the level: the cadence roll. Same level, same answer, on every board.
const hashLevel = (level: number): number => {
  let value = (Math.trunc(level) ^ 0x6a09e667) >>> 0;
  value ^= value >>> 16;
  value = Math.imul(value, 0x7feb352d) >>> 0;
  value ^= value >>> 15;
  value = Math.imul(value, 0x846ca68b) >>> 0;
  value ^= value >>> 16;
  return value >>> 0;
};

// Whether a level asks for a gate. The maze must still offer a gateable wrap (placeLegacyBleedGate).
export const isBleedGateLevel = (level: number): boolean => (
  (hashLevel(level) / 0x100000000) < resolveBleedGateChance(level)
);

const isOpen = (grid: readonly (readonly boolean[])[], x: number, y: number): boolean => grid[y]?.[x] === true;

// Wrap-aware BFS distance field from the sources. Wraps on `closedKeys` lines are not taken.
export const measureBleedGateDistanceField = (
  grid: readonly (readonly boolean[])[],
  sources: readonly GridPoint[],
  closedKeys: ReadonlySet<string> = new Set<string>()
): Int32Array => {
  const height = grid.length;
  const width = grid[0]?.length ?? 0;
  const dist = new Int32Array(width * height).fill(-1);
  const queue = new Int32Array(width * height);
  let head = 0;
  let tail = 0;
  for (const source of sources) {
    if (isOpen(grid, source.x, source.y)) {
      const index = (source.y * width) + source.x;
      if (dist[index] === -1) {
        dist[index] = 0;
        queue[tail++] = index;
      }
    }
  }
  const visit = (from: number, x: number, y: number): void => {
    if (!isOpen(grid, x, y)) {
      return;
    }
    const index = (y * width) + x;
    if (dist[index] === -1) {
      dist[index] = dist[from]! + 1;
      queue[tail++] = index;
    }
  };
  while (head < tail) {
    const current = queue[head++]!;
    const x = current % width;
    const y = (current - x) / width;
    if (x > 0) { visit(current, x - 1, y); } else if (!closedKeys.has(`horizontal:${y}`)) { visit(current, width - 1, y); }
    if (x < width - 1) { visit(current, x + 1, y); } else if (!closedKeys.has(`horizontal:${y}`)) { visit(current, 0, y); }
    if (y > 0) { visit(current, x, y - 1); } else if (!closedKeys.has(`vertical:${x}`)) { visit(current, x, height - 1); }
    if (y < height - 1) { visit(current, x, y + 1); } else if (!closedKeys.has(`vertical:${x}`)) { visit(current, x, 0); }
  }
  return dist;
};

// The grid as a player sees it before the gates in `hiddenKeys` are lit: each gated path's two border
// cells are wall.
export const resolveLegacyBleedGateHiddenGrid = (
  grid: readonly (readonly boolean[])[],
  gates: readonly Pick<LegacyBleedGate, 'axis' | 'line'>[],
  litKeys: ReadonlySet<string> = new Set<string>()
): boolean[][] => {
  const height = grid.length;
  const width = grid[0]?.length ?? 0;
  const hidden = grid.map((row) => [...row]);
  for (const gate of gates) {
    if (litKeys.has(bleedGateKey(gate))) {
      continue;
    }
    for (const cell of resolveLegacyBleedGateBorderCells(gate, width, height)) {
      if (hidden[cell.y]) {
        hidden[cell.y]![cell.x] = false;
      }
    }
  }
  return hidden;
};

const countReached = (field: Int32Array): number => {
  let count = 0;
  for (const value of field) {
    if (value >= 0) {
      count += 1;
    }
  }
  return count;
};

const inBoardNeighbors = (grid: readonly (readonly boolean[])[], cell: GridPoint): GridPoint[] => (
  [
    { x: cell.x - 1, y: cell.y },
    { x: cell.x + 1, y: cell.y },
    { x: cell.x, y: cell.y - 1 },
    { x: cell.x, y: cell.y + 1 }
  ].filter((point) => isOpen(grid, point.x, point.y))
);

export interface LegacyBleedGatePlacement {
  gate: LegacyBleedGate;
  // Shortest route with the path hidden (the gate never lit).
  hiddenSteps: number;
  // Shortest route through the gate and then the open wrap (what a player who solves the puzzle walks).
  gatedRouteSteps: number;
  // Shortest route with the path open from the start (the maze without its gate).
  openSteps: number;
}

// Places the gate of one maze: the bleed path that saves the most (ties: lowest axis/line), then the gate
// tile: off every shortest route, at least the minimum walking distance from the path's mouths, a dead end
// when one qualifies, and the one that pays the most for walking to it.
// Returns null when no path can be gated (none saves a step, hiding it would cut the maze, or no tile is far
// enough away and still pays for its detour).
// MAZER-GEN-024: `hint` is the gate the felt tuner priced on an earlier grid of the same maze (the tuner only adds
// side branches after pricing, which never move a shortest route). When that tile is still a valid gate it is
// the one placed, so the gate the player meets is the one the level was priced for; otherwise the normal pick.
export type LegacyBleedGateHint = Pick<LegacyBleedGate, 'axis' | 'line' | 'x' | 'y'>;

export const placeLegacyBleedGate = (maze: GateMaze, hint?: LegacyBleedGateHint | null): LegacyBleedGatePlacement | null => {
  if (hint) {
    const hinted = placeLegacyBleedGateWithin(maze, hint);
    if (hinted !== null) {
      return hinted;
    }
  }
  return placeLegacyBleedGateWithin(maze, null);
};

// Only the hinted gate, or null when it is no longer a valid gate on this grid (no fallback pick).
export const placeLegacyBleedGateWithHint = (maze: GateMaze, hint: LegacyBleedGateHint): LegacyBleedGatePlacement | null => (
  placeLegacyBleedGateWithin(maze, hint)
);

// Wrap ladder: `closed` are the paths earlier Switches already guard (hidden here, so the next Switch is placed on
// the maze as a player sees it before lighting any of them) and `taken` their tiles (a Switch never shares a tile with
// another, nor sits on the border cells of the path it would hide). Both empty: the single-gate pick, unchanged.
const placeLegacyBleedGateWithin = (
  maze: GateMaze,
  only: LegacyBleedGateHint | null,
  closed: readonly Pick<LegacyBleedGate, 'axis' | 'line'>[] = [],
  taken: readonly GridPoint[] = []
): LegacyBleedGatePlacement | null => {
  const { width, height, start, goal } = maze;
  const grid = closed.length > 0 ? resolveLegacyBleedGateHiddenGrid(maze.grid, closed) : maze.grid;
  const isTaken = (x: number, y: number): boolean => taken.some((tile) => tile.x === x && tile.y === y);
  const paths = listBleedPaths(grid);
  if (paths.length === 0) {
    return null;
  }
  const allOpen = measureBleedGateDistanceField(grid, [start]);
  const goalIndex = (goal.y * width) + goal.x;
  const openSteps = allOpen[goalIndex]!;
  if (openSteps < 0) {
    return null;
  }
  const totalReached = countReached(allOpen);
  const candidates: { path: BleedPath; hidden: boolean[][]; hiddenFromStart: Int32Array; hiddenSteps: number }[] = [];
  for (const path of paths) {
    if (only !== null && (path.axis !== only.axis || path.line !== only.line)) {
      continue;
    }
    const hidden = resolveLegacyBleedGateHiddenGrid(grid, [path]);
    const borders = resolveLegacyBleedGateBorderCells(path, width, height);
    if (borders.some((cell) => (cell.x === start.x && cell.y === start.y) || (cell.x === goal.x && cell.y === goal.y) || isTaken(cell.x, cell.y))) {
      continue;
    }
    const hiddenFromStart = measureBleedGateDistanceField(hidden, [start]);
    const hiddenSteps = hiddenFromStart[goalIndex]!;
    // Hiding the path must not strand any other floor tile, and it must cost the player something.
    if (hiddenSteps <= openSteps || countReached(hiddenFromStart) !== totalReached - 2) {
      continue;
    }
    candidates.push({ path, hidden, hiddenFromStart, hiddenSteps });
  }
  // Most saving first; ties keep listBleedPaths order (horizontal lines, then vertical, low to high).
  candidates.sort((a, b) => b.hiddenSteps - a.hiddenSteps);
  for (const candidate of candidates) {
    const { path, hidden, hiddenFromStart, hiddenSteps } = candidate;
    const borders = resolveLegacyBleedGateBorderCells(path, width, height);
    const mouths = borders.flatMap((cell) => inBoardNeighbors(hidden, cell));
    const fromMouths = measureBleedGateDistanceField(hidden, mouths);
    // After the gate is lit the whole grid is open: distance from each tile to the goal.
    const toGoal = measureBleedGateDistanceField(grid, [goal]);
    const hiddenToGoal = measureBleedGateDistanceField(hidden, [goal]);
    const minDistance = Math.max(
      BLEED_GATE_MIN_PATH_DISTANCE,
      Math.ceil(BLEED_GATE_MIN_PATH_DISTANCE_SHARE * hiddenSteps)
    );
    let best: { index: number; gatedRoute: number; deadEnd: boolean; distance: number } | null = null;
    for (let index = 0; index < width * height; index += 1) {
      const x = index % width;
      const y = (index - x) / width;
      if (!hidden[y]![x] || (x === start.x && y === start.y) || (x === goal.x && y === goal.y)) {
        continue;
      }
      if ((only !== null && (x !== only.x || y !== only.y)) || isTaken(x, y)) {
        continue;
      }
      const reach = hiddenFromStart[index]!;
      const distance = fromMouths[index]!;
      const rest = toGoal[index]!;
      if (reach < 0 || rest < 0 || distance < minDistance) {
        continue;
      }
      const gatedRoute = reach + rest;
      // It must pay for its detour, and it must BE a detour: off every shortest route with the path open
      // (the wrap route) and with it hidden (the plain route), so no player lights it by accident.
      if (gatedRoute >= hiddenSteps || gatedRoute <= openSteps || reach + hiddenToGoal[index]! <= hiddenSteps) {
        continue;
      }
      const deadEnd = inBoardNeighbors(hidden, { x, y }).length === 1;
      // A dead end first (the gate is a destination); then pays the most; then farther from the path; then
      // the lowest index (deterministic).
      if (
        best === null
        || (deadEnd && !best.deadEnd)
        || (deadEnd === best.deadEnd && gatedRoute < best.gatedRoute)
        || (deadEnd === best.deadEnd && gatedRoute === best.gatedRoute && distance > best.distance)
      ) {
        best = { index, gatedRoute, deadEnd, distance };
      }
    }
    if (best !== null) {
      const x = best.index % width;
      const y = (best.index - x) / width;
      return {
        gate: {
          axis: path.axis,
          line: path.line,
          x,
          y,
          pathDistance: best.distance,
          ungatedSaving: hiddenSteps - openSteps,
          gatedSaving: hiddenSteps - best.gatedRoute
        },
        hiddenSteps,
        gatedRouteSteps: best.gatedRoute,
        openSteps
      };
    }
  }
  return null;
};

// The most Switches one maze carries (one per wrap at the top of the wrap ladder, legacyWrapLadder.ts).
export const BLEED_GATE_MAX_PER_MAZE = 4;

// Wrap ladder (Zac's pick 11B): up to `count` Switches, Switch k guarding wrap k. They are placed one after another:
// Switch 1 exactly as the single-gate pick, then each next one on the maze with every earlier guarded wrap hidden
// (the maze as a player sees it before lighting anything), on its own tile, guarding a wrap whose hiding strands no
// floor tile there. So with every Switch unlit the whole floor is still reachable (each step keeps it so), every
// Switch can be walked to first, and the maze stays solvable whatever the player lights. Fewer Switches when no
// further wrap can be guarded. Given hints, exactly those Switches in that order, or null when any no longer lands.
export const placeLegacyBleedGateSet = (
  maze: GateMaze,
  count: number,
  hints?: readonly LegacyBleedGateHint[] | null
): LegacyBleedGatePlacement[] | null => {
  const placements: LegacyBleedGatePlacement[] = [];
  const wanted = hints ? hints.length : Math.min(BLEED_GATE_MAX_PER_MAZE, Math.max(0, Math.trunc(count)));
  for (let index = 0; index < wanted; index += 1) {
    const closed = placements.map((placement) => placement.gate);
    const placement = placeLegacyBleedGateWithin(maze, hints ? hints[index]! : null, closed, closed);
    if (placement === null) {
      if (hints) { return null; }
      break;
    }
    placements.push(placement);
  }
  return placements;
};

// The ladder post-pass: the gates a level's maze carries (empty when the level has none). Deterministic in
// (level, maze, count); the maze itself is not changed. `count` is the most Switches the maze may carry.
export const resolveLegacyBleedGatesForLevel = (level: number, maze: GateMaze, count = 1): LegacyBleedGate[] => {
  if (!isBleedGateLevel(level)) {
    return [];
  }
  return (placeLegacyBleedGateSet(maze, count) ?? []).map((placement) => placement.gate);
};

// MAZER-GEN-024: what the gates take back from the felt tuner's wrap saving, in steps: the detour the player walks to
// light them (the best gate-aware route with every gate unlit minus the all-open route). One gate: its gated route
// minus the open-wrap route, as before. 0 when the maze would carry no gate. Given hints, those gates only.
export const measureLegacyBleedGateWrapPenalty = (
  maze: GateMaze,
  hint?: LegacyBleedGateHint | readonly LegacyBleedGateHint[] | null,
  count = 1
): { penalty: number; gate: LegacyBleedGate | null; gates: LegacyBleedGate[] } => {
  const hints = hint ? (Array.isArray(hint) ? hint as readonly LegacyBleedGateHint[] : [hint as LegacyBleedGateHint]) : null;
  const placements = hints !== null && hints.length === 0 ? null : placeLegacyBleedGateSet(maze, count, hints);
  if (placements === null || placements.length === 0) {
    return { penalty: 0, gate: null, gates: [] };
  }
  const gates = placements.map((placement) => placement.gate);
  const first = placements[0]!;
  if (placements.length === 1) {
    return { penalty: Math.max(0, first.gatedRouteSteps - first.openSteps), gate: first.gate, gates };
  }
  const route = resolveLegacyBleedGateRoute({ ...maze, bleedGates: gates });
  return { penalty: route === null ? 0 : Math.max(0, route.steps - first.openSteps), gate: first.gate, gates };
};

// Gated wrap pricing: the steps the maze's wraps give back to a player who knows the map, with every unlit
// gated path unavailable until its gate is walked to. A gated path's saving is what is left after the
// detour to the gate (never negative: a player can always ignore the gate).
export const measureLegacyGatedWrapSaving = (
  maze: GateMaze & { bleedGates?: readonly LegacyBleedGate[] },
  litKeys: ReadonlySet<string> = new Set<string>()
): { directSteps: number; playableSteps: number; saved: number } | null => {
  const { width, grid, start, goal } = maze;
  const goalIndex = (goal.y * width) + goal.x;
  const allKeys = new Set(listBleedPaths(grid).map(bleedPathKey));
  const direct = measureBleedGateDistanceField(grid, [start], allKeys)[goalIndex]!;
  if (direct < 0) {
    return null;
  }
  const route = resolveLegacyBleedGateRoute(maze, litKeys);
  if (route === null) {
    return null;
  }
  const playable = route.steps;
  return { directSteps: direct, playableSteps: playable, saved: Math.max(0, direct - playable) };
};

export interface LegacyBleedGateRoute {
  // The tile walked to first (an unlit gate), or null when walking straight to the goal is as short.
  via: GridPoint | null;
  steps: number;
}

// The gate-aware shortest route: straight to the goal with every unlit gated path hidden, or through unlit gates (in
// the best order) and then on with their paths open, whichever is shorter (a straight route wins ties; `via` is the
// first gate walked to). With one unlit gate this is the straight route or the route through that gate, as before;
// with several (wrap ladder) every order of a subset is weighed (at most BLEED_GATE_MAX_PER_MAZE gates: a few dozen
// distance fields, one per tile-and-lit-set state reached).
export const resolveLegacyBleedGateRoute = (
  maze: GateMaze & { bleedGates?: readonly LegacyBleedGate[] },
  litKeys: ReadonlySet<string> = new Set<string>()
): LegacyBleedGateRoute | null => {
  const { width, grid, start, goal } = maze;
  const gates = maze.bleedGates ?? [];
  const goalIndex = (goal.y * width) + goal.x;
  const fields = new Map<string, Int32Array>();
  const fieldFrom = (from: GridPoint, lit: ReadonlySet<string>): Int32Array => {
    const key = `${from.x},${from.y}|${[...lit].sort().join(';')}`;
    let field = fields.get(key);
    if (field === undefined) {
      field = measureBleedGateDistanceField(resolveLegacyBleedGateHiddenGrid(grid, gates, lit), [from]);
      fields.set(key, field);
    }
    return field;
  };
  // Steps from `from` to the goal with `lit` lit, through any further unlit gates; null when the goal is not reached.
  const solve = (from: GridPoint, lit: ReadonlySet<string>): LegacyBleedGateRoute | null => {
    const field = fieldFrom(from, lit);
    let best: LegacyBleedGateRoute | null = field[goalIndex]! >= 0 ? { via: null, steps: field[goalIndex]! } : null;
    for (const gate of gates) {
      if (lit.has(bleedGateKey(gate))) {
        continue;
      }
      const reach = field[(gate.y * width) + gate.x]!;
      if (reach < 0 || (best !== null && reach >= best.steps)) {
        continue;
      }
      const rest = solve(gate, new Set([...lit, bleedGateKey(gate)]));
      if (rest !== null && (best === null || reach + rest.steps < best.steps)) {
        best = { via: { x: gate.x, y: gate.y }, steps: reach + rest.steps };
      }
    }
    return best;
  };
  return solve(start, litKeys);
};

// Wrap-aware shortest path (tile list, start..goal inclusive) over a grid. Deterministic neighbour order
// (left, right, up, down; wraps in place of the off-board step). Null when unreachable.
export const resolveLegacyBleedGateShortestPath = (
  grid: readonly (readonly boolean[])[],
  from: GridPoint,
  to: GridPoint
): GridPoint[] | null => {
  const height = grid.length;
  const width = grid[0]?.length ?? 0;
  const field = measureBleedGateDistanceField(grid, [to]);
  const startIndex = (from.y * width) + from.x;
  if (field[startIndex]! < 0) {
    return null;
  }
  const path: GridPoint[] = [{ x: from.x, y: from.y }];
  let x = from.x;
  let y = from.y;
  while (field[(y * width) + x]! > 0) {
    const here = field[(y * width) + x]!;
    const steps: GridPoint[] = [
      { x: x > 0 ? x - 1 : width - 1, y },
      { x: x < width - 1 ? x + 1 : 0, y },
      { x, y: y > 0 ? y - 1 : height - 1 },
      { x, y: y < height - 1 ? y + 1 : 0 }
    ];
    const next = steps.find((point) => isOpen(grid, point.x, point.y) && field[(point.y * width) + point.x] === here - 1);
    if (!next) {
      return null;
    }
    path.push(next);
    x = next.x;
    y = next.y;
  }
  return path;
};
