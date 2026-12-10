/**
 * Keys behind Switches (keys engine, Zac's picks 2026-12-09, manifest v4 `gatedKeys`). Production, no flag.
 *
 * On a play maze that carries Switches (gated wraps, legacyBleedGates.ts), key i sits behind Switch i. Step i picks a
 * Switch whose wrap is still free, adds ONE wall on the in-board path between that wrap's two mouths, and puts key i in
 * the region the wall strands (floor reachable only through that wrap). The Switch moves:
 *   - step 1: to the start side by the generation rule (legacyBleedGates.ts): at least max(8, 15 % of the unlit
 *     start-to-star walk) from the wrap's mouths and off every shortest start-to-star route (`pickStartSideSwitchTile`);
 *   - step i > 1: INTO the pocket key i-1 sits in (light Switch 1, take wrap 1, find Switch 2 over there, ...) when a
 *     tile there works; else to the start side like step 1 (`chained` false for that step).
 * Every candidate is checked on the final grid by the lit-state solver (legacyLitStateSolver.ts): solvable, gated key j
 * needs Switch j, no Switch deadlocked. A step with no valid candidate ends the chain: the remaining Switches stay
 * ordinary shortcuts. The plan adds walls and moves the board's own Switches; it never adds a Switch.
 *
 * Extra keys (the level's key count minus the gated ones) go on ordinary dead ends reachable with every Switch unlit and
 * come FIRST in the collection order; the gated keys follow in chain order. The star has no lock of its own: it opens on
 * the last key, so it needs every gated Switch by construction.
 *
 * Two fixes over the 2026-12-09 lab prototype, both measured by scripts/analysis/gated-key-census.ts:
 *   - Every key ships. A plan always carries exactly `keyCount` keys, or the function returns null and the level keeps
 *     ordinary placement for all of its keys (the lab could drop the extra keys and ship the gated chain alone).
 *   - The cut found nothing on 46-72 % of Switch levels at L110/L140 in the one-key lab. Its two causes are handled:
 *     the cap the wall makes is never the key spot but a corridor tile in the pocket is (most stranded pockets are bare
 *     wrap-landing corridors), and the start-to-star walk may itself need the Switch (only a cut that strands the star
 *     with every wrap open is refused). The census reports the hit rate before and after.
 *
 * Cost: what one wall strands is read from two cut-vertex tables (one depth-first walk with every wrap open, one with
 * the Switch's wrap closed; `resolveCutVertexReach`) instead of two flood fills per candidate wall; walls that strand the
 * same pocket are folded before the expensive key pick; the Switch tile (which never depends on the key) is picked
 * first so a pocket with no Switch tile skips the key pick; and at most GATED_KEY_VERIFY_LIMIT candidates per step reach
 * the solver. Same plans as the flood-fill version, about half the time at level 250.
 *
 * Pure and deterministic (graph distances, fixed scan orders, no randomness, no clock). The maze passed in is not changed.
 */
import { createHazardGraph, type HazardGraph } from '../mazer-core/hazards/graphContract';
import { createShardPlacementRules, resolveShardDetourRange, resolveShardPlacementProfile } from '../mazer-core/hazards/shardPlacementRules';
import {
  BLEED_GATE_MIN_PATH_DISTANCE,
  BLEED_GATE_MIN_PATH_DISTANCE_SHARE,
  measureBleedGateDistanceField,
  resolveLegacyBleedGateHiddenGrid
} from './legacyBleedGates';
import { bleedGateKey, resolveLegacyBleedGateBorderCells, type LegacyBleedGate } from './legacyBleedGateState';
import { isCellInHudKeepOut, type LegacyHudCellRect } from './legacyHudKeepOut';
import { solveLitState, type LitSolveResult } from './legacyLitStateSolver';

interface GridPoint {
  x: number;
  y: number;
}

type Grid = readonly (readonly boolean[])[];

/** A pocket smaller than this is a closet; it still works but ranks below a real pocket. */
export const GATED_KEY_MIN_STRANDED = 8;
/** A pocket larger than this share of the floor cuts too much board off; it ranks below a sized one. */
export const GATED_KEY_MAX_STRANDED_SHARE = 0.4;
/** Tiles (Manhattan) a key keeps from the added wall, and a chained Switch from the previous key. */
export const GATED_KEY_MIN_WALL_GAP = 4;
/** Candidates per step the lit-state solver checks, best rank first. */
export const GATED_KEY_VERIFY_LIMIT = 12;

export interface LegacyGatedKeyMaze {
  readonly width: number;
  readonly height: number;
  readonly grid: Grid;
  readonly start: GridPoint;
  readonly goal: GridPoint;
  readonly bleedGates?: readonly LegacyBleedGate[];
  /** The HUD cells the maze was built to keep marked tiles out from under (legacyHudKeepOut.ts); the keys keep clear too. */
  readonly hudKeepOut?: readonly LegacyHudCellRect[];
}

export interface LegacyGatedKeyStep {
  /** Index of this step's Switch in `plan.gates`. */
  readonly gateIndex: number;
  readonly wall: GridPoint;
  readonly key: GridPoint;
  /** Floor cells reachable only through this step's wrap. */
  readonly stranded: number;
  /** True when the Switch sits in the previous step's pocket (reachable only after the previous Switch). */
  readonly chained: boolean;
  /** True when no qualifying dead end existed and the key waits on the pocket's corridor (farthest from the wall). */
  readonly corridorKey: boolean;
}

export interface LegacyGatedKeyPlan {
  /** The grid with every added wall. */
  readonly grid: boolean[][];
  /** Every Switch of the board: the gated ones moved; Switch `steps[j].gateIndex` opens the wrap key j needs. */
  readonly gates: LegacyBleedGate[];
  readonly steps: readonly LegacyGatedKeyStep[];
  /** All keys in collection order: the ungated ones first, then the gated ones in chain order. Length = keyCount. */
  readonly keys: readonly GridPoint[];
  readonly ungatedKeys: number;
  /** Gated keys asked for: min(keyCount, Switches on the board). */
  readonly wanted: number;
  readonly solve: LitSolveResult;
}

const isOpen = (grid: Grid, x: number, y: number): boolean => grid[y]?.[x] === true;
const same = (a: GridPoint, b: GridPoint): boolean => a.x === b.x && a.y === b.y;
const idx = (width: number, p: GridPoint): number => (p.y * width) + p.x;
const at = (width: number, cell: number): GridPoint => ({ x: cell % width, y: Math.floor(cell / width) });
const manhattan = (a: GridPoint, b: GridPoint): number => Math.abs(a.x - b.x) + Math.abs(a.y - b.y);

const inBoardNeighbors = (grid: Grid, cell: GridPoint): GridPoint[] => (
  [
    { x: cell.x - 1, y: cell.y },
    { x: cell.x + 1, y: cell.y },
    { x: cell.x, y: cell.y - 1 },
    { x: cell.x, y: cell.y + 1 }
  ].filter((point) => isOpen(grid, point.x, point.y))
);

const withWall = (grid: Grid, wall: GridPoint): boolean[][] => (
  grid.map((row, y) => (y === wall.y ? row.map((open, x) => open && x !== wall.x) : [...row]))
);

const isStraightConnector = (grid: Grid, cell: GridPoint): boolean => {
  const left = isOpen(grid, cell.x - 1, cell.y);
  const right = isOpen(grid, cell.x + 1, cell.y);
  const up = isOpen(grid, cell.x, cell.y - 1);
  const down = isOpen(grid, cell.x, cell.y + 1);
  return (left && right && !up && !down) || (up && down && !left && !right);
};

/**
 * Which cells the start stops reaching when ONE cell becomes a wall, for every cell at once (Tarjan cut vertices on
 * one depth-first walk; same moves and wraps as measureBleedGateDistanceField: an edge cell steps to the opposite edge
 * when that cell is open). `reached[i]` is 1 when the start reaches cell i with no added wall. `lost(c, visit)` calls
 * `visit` once for every cell the start reached before and no longer reaches with a wall on c (c itself excluded).
 */
export interface CutVertexReach {
  readonly reached: Uint8Array;
  lost(cell: number, visit: (lostCell: number) => void): void;
}

export const resolveCutVertexReach = (grid: Grid, start: GridPoint): CutVertexReach => {
  const height = grid.length;
  const width = grid[0]?.length ?? 0;
  const count = width * height;
  const reached = new Uint8Array(count);
  const disc = new Int32Array(count).fill(-1);
  const low = new Int32Array(count);
  const parent = new Int32Array(count).fill(-1);
  const size = new Int32Array(count);
  const order = new Int32Array(count);
  const open = (i: number): boolean => grid[Math.floor(i / width)]?.[i % width] === true;
  const neighbor = (i: number, k: number): number => {
    const x = i % width;
    const y = (i - x) / width;
    if (k === 0) return (y * width) + (x > 0 ? x - 1 : width - 1);
    if (k === 1) return (y * width) + (x < width - 1 ? x + 1 : 0);
    if (k === 2) return ((y > 0 ? y - 1 : height - 1) * width) + x;
    return ((y < height - 1 ? y + 1 : 0) * width) + x;
  };
  const root = (start.y * width) + start.x;
  if (count > 0 && start.x >= 0 && start.x < width && start.y >= 0 && start.y < height && open(root)) {
    const stack = new Int32Array(count);
    const next = new Uint8Array(count);
    let time = 0;
    let top = 0;
    stack[top++] = root;
    disc[root] = time;
    low[root] = time;
    order[time] = root;
    time += 1;
    while (top > 0) {
      const u = stack[top - 1]!;
      if (next[u]! < 4) {
        const v = neighbor(u, next[u]!);
        next[u] = next[u]! + 1;
        if (v === u || !open(v) || v === parent[u]) continue;
        if (disc[v] === -1) {
          parent[v] = u;
          disc[v] = time;
          low[v] = time;
          order[time] = v;
          time += 1;
          stack[top++] = v;
        } else if (disc[v]! < low[u]!) {
          low[u] = disc[v]!;
        }
        continue;
      }
      top -= 1;
      size[u] = time - disc[u]!;
      const p = parent[u]!;
      if (p >= 0 && low[u]! < low[p]!) low[p] = low[u]!;
    }
    for (let i = 0; i < time; i += 1) reached[order[i]!] = 1;
  }
  return {
    reached,
    lost: (cell, visit) => {
      if (cell === root || disc[cell]! < 0) return;
      for (let k = 0; k < 4; k += 1) {
        const v = neighbor(cell, k);
        // A depth-first child whose subtree cannot climb above `cell` hangs on it alone (a wrap twin is seen once).
        if (parent[v] !== cell || low[v]! < disc[cell]!) continue;
        let twin = false;
        for (let j = 0; j < k; j += 1) if (neighbor(cell, j) === v) twin = true;
        if (twin) continue;
        const from = disc[v]!;
        for (let t = from; t < from + size[v]!; t += 1) visit(order[t]!);
      }
    }
  };
};

// Wrap-aware BFS path (cell indices, end first) from any of `from` to the nearest of `to`, or null.
const shortestPath = (grid: Grid, from: readonly GridPoint[], to: readonly GridPoint[]): number[] | null => {
  const height = grid.length;
  const width = grid[0]?.length ?? 0;
  const parent = new Int32Array(width * height).fill(-2);
  const dist = new Int32Array(width * height).fill(-1);
  const queue = new Int32Array(width * height);
  let head = 0;
  let tail = 0;
  for (const point of from) {
    const i = idx(width, point);
    if (isOpen(grid, point.x, point.y) && parent[i] === -2) {
      parent[i] = -1;
      dist[i] = 0;
      queue[tail++] = i;
    }
  }
  while (head < tail) {
    const current = queue[head++]!;
    const x = current % width;
    const y = (current - x) / width;
    const steps: [number, number][] = [
      [x > 0 ? x - 1 : width - 1, y],
      [x < width - 1 ? x + 1 : 0, y],
      [x, y > 0 ? y - 1 : height - 1],
      [x, y < height - 1 ? y + 1 : 0]
    ];
    for (const [nx, ny] of steps) {
      const i = (ny * width) + nx;
      if (isOpen(grid, nx, ny) && parent[i] === -2) {
        parent[i] = current;
        dist[i] = dist[current]! + 1;
        queue[tail++] = i;
      }
    }
  }
  let end = -1;
  for (const point of to) {
    const i = idx(width, point);
    if (dist[i]! >= 0 && (end < 0 || dist[i]! < dist[end]!)) end = i;
  }
  if (end < 0) return null;
  const out: number[] = [];
  for (let cell = end; cell !== -1; cell = parent[cell]!) out.push(cell);
  return out;
};

/**
 * `base` with one more wall on `wall`: the graph createHazardGraph would build for that grid (every move onto the wall
 * fails, the wall's neighbours lose it from their lists in the same order), without rebuilding 4 moves and a list for
 * every cell of the board. Pinned against createHazardGraph on real boards by the plan test.
 */
export const withWallGraph = (base: HazardGraph, wall: number): HazardGraph => {
  const lists = new Map<number, readonly number[]>();
  const listOf = (cell: number): readonly number[] => {
    if (cell === wall) {
      base.neighbors(cell);
      return [];
    }
    const full = base.neighbors(cell);
    if (!full.includes(wall)) return full;
    let list = lists.get(cell);
    if (list === undefined) {
      list = full.filter((other) => other !== wall);
      lists.set(cell, list);
    }
    return list;
  };
  const wallWalkable = base.isWalkable(wall);
  return {
    contract: base.contract,
    width: base.width,
    height: base.height,
    cellCount: base.cellCount,
    walkableCellCount: base.walkableCellCount - (wallWalkable ? 1 : 0),
    cellId: (x, y) => base.cellId(x, y),
    cellX: (cell) => base.cellX(cell),
    cellY: (cell) => base.cellY(cell),
    isWalkable: (cell) => cell !== wall && base.isWalkable(cell),
    moveTarget: (cell, direction) => {
      const target = base.moveTarget(cell, direction);
      return cell === wall || target === wall ? -1 : target;
    },
    neighbors: listOf,
    degree: (cell) => listOf(cell).length,
    isJunction: (cell) => listOf(cell).length >= 3,
    isDeadEnd: (cell) => cell !== wall && base.isWalkable(cell) && listOf(cell).length <= 1
  };
};

// The key in `region`: a dead end passing placement rules 1 and 3 on the cut grid and not the cap the wall makes
// (closet fix), else the pocket's corridor tile farthest from the wall, at least GATED_KEY_MIN_WALL_GAP from it.
// Neither ever lands on a `forbidden` cell (start, star, every wrap tile and wrap mouth, every Switch, every earlier
// key): the star may sit inside the pocket and is itself a dead end, and a key drawn on the star would be taken and
// the level won in one step (review of #813, 2026-12-09).
const pickRegionKey = (
  graph: HazardGraph,
  litGrid: boolean[][],
  start: GridPoint,
  goal: GridPoint,
  region: readonly number[],
  wall: GridPoint,
  forbidden: ReadonlySet<number>,
  hudKeepOut?: readonly LegacyHudCellRect[]
): { key: GridPoint; corridor: boolean; detourGap: number } | null => {
  const width = litGrid[0]?.length ?? 0;
  const rules = createShardPlacementRules(graph, {
    start: graph.cellId(start.x, start.y),
    goal: graph.cellId(goal.x, goal.y),
    count: 1,
    profile: resolveShardPlacementProfile('play', graph, hudKeepOut)
  });
  const d = rules.startGoalDistance;
  const range = resolveShardDetourRange(d, rules.deepestDetour);
  const gapOf = (cell: number): number => Math.abs(graph.cellX(cell) - wall.x) + Math.abs(graph.cellY(cell) - wall.y);
  const detourGapOf = (cell: number): number => {
    const detour = rules.fromStart[cell]! + rules.toGoal[cell]! - d;
    return detour < range.min ? range.min - detour : detour > range.max ? detour - range.max : 0;
  };
  const deadEnds = [...new Set(rules.rankCandidates(region, []).flat())].filter((cell) => !forbidden.has(cell) && graph.degree(cell) === 1 && gapOf(cell) > 1);
  // A key a step or two from the star reads as part of the star; keep it GATED_KEY_MIN_WALL_GAP walk steps away
  // whenever the pocket has room.
  const starNearOf = (cell: number): number => (rules.toGoal[cell]! >= 0 && rules.toGoal[cell]! < GATED_KEY_MIN_WALL_GAP ? 1 : 0);
  let best: { cell: number; near: number; star: number; gap: number; a: number } | null = null;
  for (const cell of deadEnds) {
    const near = gapOf(cell) < GATED_KEY_MIN_WALL_GAP ? 1 : 0;
    const star = starNearOf(cell);
    const gap = detourGapOf(cell);
    const a = rules.fromStart[cell]!;
    if (best === null || near < best.near || (near === best.near && (star < best.star || (star === best.star && (gap < best.gap || (gap === best.gap && (a > best.a || (a === best.a && cell < best.cell)))))))) {
      best = { cell, near, star, gap, a };
    }
  }
  if (best !== null) {
    return { key: at(width, best.cell), corridor: false, detourGap: best.gap };
  }
  const fromWall = measureBleedGateDistanceField(litGrid, inBoardNeighbors(litGrid, wall));
  let corridor: { cell: number; star: number; hud: number; steps: number } | null = null;
  for (const cell of region) {
    if (forbidden.has(cell) || gapOf(cell) < GATED_KEY_MIN_WALL_GAP) continue;
    const steps = fromWall[cell]!;
    if (steps < 0) continue;
    const star = starNearOf(cell);
    const hud = rules.hudCells.has(cell) ? 1 : 0;
    if (corridor === null || star < corridor.star || (star === corridor.star && (hud < corridor.hud || (hud === corridor.hud && (steps > corridor.steps || (steps === corridor.steps && cell < corridor.cell)))))) {
      corridor = { cell, star, hud, steps };
    }
  }
  return corridor === null ? null : { key: at(width, corridor.cell), corridor: true, detourGap: detourGapOf(corridor.cell) };
};

/**
 * Cells no key may take on a board: the start, the star, every Switch, and every wrap tile with its in-board mouth
 * (the floor tile a wrap lands on). Row-major ids. The planner keeps every key off these and off every other key;
 * the census and the tests assert it on shipped boards.
 */
export const resolveLegacyGatedKeyReservedCells = (
  maze: Pick<LegacyGatedKeyMaze, 'width' | 'height' | 'start' | 'goal'>,
  grid: Grid,
  gates: readonly LegacyBleedGate[]
): Set<number> => {
  const { width, height } = maze;
  const reserved = new Set<number>([idx(width, maze.start), idx(width, maze.goal)]);
  for (const gate of gates) {
    reserved.add(idx(width, gate));
    for (const border of resolveLegacyBleedGateBorderCells(gate, width, height)) {
      reserved.add(idx(width, border));
      for (const mouth of inBoardNeighbors(grid, border)) reserved.add(idx(width, mouth));
    }
  }
  return reserved;
};

// The in-pocket (chained) Switch tile among `allowed` cells: off every shortest start-to-star route first (so no
// player lights it by accident), then meeting `minSteps` (walking from the field's source), then a dead end, then the
// nearest to the minimum. When none meets it, the farthest allowed tile.
const pickSwitchTile = (
  grid: Grid,
  fromField: Int32Array,
  allowed: readonly number[],
  minSteps: number,
  onRoute: (cell: number) => boolean
): GridPoint | null => {
  const width = grid[0]?.length ?? 0;
  let best: { cell: number; off: number; meets: number; dead: number; steps: number } | null = null;
  for (const cell of allowed) {
    const steps = fromField[cell]!;
    if (steps < 1) continue;
    const off = onRoute(cell) ? 1 : 0;
    const meets = steps >= minSteps ? 0 : 1;
    const x = cell % width;
    const y = (cell - x) / width;
    const open = (isOpen(grid, x - 1, y) ? 1 : 0) + (isOpen(grid, x + 1, y) ? 1 : 0) + (isOpen(grid, x, y - 1) ? 1 : 0) + (isOpen(grid, x, y + 1) ? 1 : 0);
    const dead = open === 1 ? 0 : 1;
    const wins = best === null
      || off < best.off
      || (off === best.off && meets < best.meets)
      || (off === best.off && meets === best.meets && meets === 1 && steps > best.steps)
      || (off === best.off && meets === best.meets && meets === 0 && (dead < best.dead || (dead === best.dead && (steps < best.steps || (steps === best.steps && cell < best.cell)))));
    if (wins) best = { cell, off, meets, dead, steps };
  }
  return best === null ? null : at(width, best.cell);
};

/**
 * The start-side Switch tile: the generation rule (legacyBleedGates.ts `placeLegacyBleedGateWithin`) on the cut board.
 *   - At least max(BLEED_GATE_MIN_PATH_DISTANCE, 15 % of the unlit start-to-star walk) from the wrap's mouths (the
 *     start-to-cut walk stands in when the star itself needs a Switch, so there is no unlit walk).
 *   - Off every shortest start-to-star route with every wrap open and with nothing lit, so no player lights it by
 *     accident.
 *   - It pays: the walk through it (unlit to the Switch, then lit to the star) is shorter than the unlit walk.
 *   - Then a dead end (the Switch is a destination), then the shortest walk through it, then farther from the mouths,
 *     then the lowest index.
 * When no off-route tile meets the distance and pays: the same order over the rest (off route first, then paying,
 * then farthest from the mouths); the solver still checks the board. On an uncut board with every tile allowed this
 * picks the generator's own tile (pinned by a test on shipped boards).
 */
export const pickStartSideSwitchTile = (
  litGrid: Grid,
  nothingLit: Grid,
  borders: readonly GridPoint[],
  start: GridPoint,
  goal: GridPoint,
  allowed: readonly number[],
  cutWalk: number
): GridPoint | null => {
  const width = litGrid[0]?.length ?? 0;
  const mouths = borders.flatMap((cell) => inBoardNeighbors(nothingLit, cell));
  const fromMouths = measureBleedGateDistanceField(nothingLit, mouths);
  const unlitFromStart = measureBleedGateDistanceField(nothingLit, [start]);
  const unlitToGoal = measureBleedGateDistanceField(nothingLit, [goal]);
  const litFromStart = measureBleedGateDistanceField(litGrid, [start]);
  const litToGoal = measureBleedGateDistanceField(litGrid, [goal]);
  const goalCell = idx(width, goal);
  const openSteps = litFromStart[goalCell]!;
  const hiddenSteps = unlitFromStart[goalCell]!;
  const minDistance = Math.max(
    BLEED_GATE_MIN_PATH_DISTANCE,
    Math.ceil(BLEED_GATE_MIN_PATH_DISTANCE_SHARE * Math.max(0, hiddenSteps >= 0 ? hiddenSteps : cutWalk))
  );
  const far = litFromStart.length;
  let best: { cell: number; rank: number[] } | null = null;
  for (const cell of allowed) {
    const reach = unlitFromStart[cell]!;
    if (reach < 1 || cell === goalCell) continue;
    const distance = fromMouths[cell]! >= 0 ? fromMouths[cell]! : far;
    // As generated: walk to the Switch with nothing lit, then to the star with its wrap open.
    const gatedRoute = litToGoal[cell]! >= 0 ? reach + litToGoal[cell]! : far;
    const onLit = openSteps >= 0 && gatedRoute <= openSteps;
    const onUnlit = hiddenSteps >= 0 && unlitToGoal[cell]! >= 0 && reach + unlitToGoal[cell]! <= hiddenSteps;
    const off = onLit || onUnlit ? 1 : 0;
    const pays = hiddenSteps < 0 || gatedRoute < hiddenSteps ? 0 : 1;
    const meets = distance >= minDistance && pays === 0 ? 0 : 1;
    const dead = inBoardNeighbors(nothingLit, at(width, cell)).length === 1 ? 0 : 1;
    const rank = meets === 0 ? [off, 0, dead, gatedRoute, -distance, cell] : [off, 1, pays, -distance, 0, cell];
    if (best === null || lexLess(rank, best.rank)) best = { cell, rank };
  }
  return best === null ? null : at(width, best.cell);
};

/** A pocket found on a wrap's mouth-to-mouth path, not yet evaluated (no Switch tile, no key, no real rank). */
interface Pending {
  readonly gateIndex: number;
  readonly gate: LegacyBleedGate;
  readonly borders: readonly GridPoint[];
  readonly cell: number;
  readonly region: number[];
  readonly straight: number;
  readonly sized: number;
  readonly bound: readonly number[];
}

interface Candidate {
  readonly grid: boolean[][];
  readonly gate: LegacyBleedGate;
  readonly step: LegacyGatedKeyStep;
  readonly region: readonly number[];
  readonly rank: readonly number[];
}

const lexLess = (a: readonly number[], b: readonly number[]): boolean => {
  for (let i = 0; i < a.length; i += 1) {
    if (a[i] !== b[i]) return a[i]! < b[i]!;
  }
  return false;
};

/**
 * The solver checks a plan must pass: solvable, the first `ungated` keys need no Switch, gated key j needs Switch
 * `steps[j].gateIndex`, no Switch deadlocked. Returns the solve, or null.
 */
export const checkLegacyGatedKeyPlan = (
  maze: Pick<LegacyGatedKeyMaze, 'width' | 'start' | 'goal'>,
  grid: Grid,
  gates: readonly LegacyBleedGate[],
  steps: readonly Pick<LegacyGatedKeyStep, 'gateIndex'>[],
  keys: readonly GridPoint[],
  ungated: number
): LitSolveResult | null => {
  const solve = solveLitState({ width: maze.width, grid, start: maze.start, goal: maze.goal, gates }, keys);
  if (!solve.solvable || solve.deadlocked.length > 0 || keys.length !== ungated + steps.length) return null;
  for (let j = 0; j < steps.length; j += 1) {
    if (!solve.requires[ungated + j]!.includes(steps[j]!.gateIndex)) return null;
  }
  for (let j = 0; j < ungated; j += 1) {
    if (solve.requires[j]!.length > 0) return null;
  }
  return solve;
};

// Extra keys: ordinary dead ends reachable with nothing lit, spaced by the placement rules, collected first. Returns
// exactly `count` cells, or null when the unlit board has too few free floor tiles (the caller then drops the plan).
const placeUngatedKeys = (
  maze: LegacyGatedKeyMaze,
  grid: boolean[][],
  gates: readonly LegacyBleedGate[],
  gatedKeys: readonly GridPoint[],
  count: number
): GridPoint[] | null => {
  if (count <= 0) return [];
  const { width, height, start, goal } = maze;
  // Rule distances on the lit board (the start-to-goal walk may itself need a Switch, so the unlit board can have no
  // route at all); the pool is what the start reaches with nothing lit.
  const graph = createHazardGraph({ width, height, grid });
  const rules = createShardPlacementRules(graph, {
    start: graph.cellId(start.x, start.y),
    goal: graph.cellId(goal.x, goal.y),
    count,
    profile: resolveShardPlacementProfile('play', graph, maze.hudKeepOut)
  });
  const unlitReach = measureBleedGateDistanceField(resolveLegacyBleedGateHiddenGrid(grid, gates), [start]);
  // Never on the start, the star, a Switch, a wrap tile or mouth, or another key (the same rule as the gated keys).
  const busy = resolveLegacyGatedKeyReservedCells(maze, grid, gates);
  for (const key of gatedKeys) busy.add(idx(width, key));
  const busyPoints = [...busy].map((cell) => at(width, cell));
  const pool: number[] = [];
  for (let cell = 0; cell < graph.cellCount; cell += 1) {
    if (graph.isWalkable(cell) && !busy.has(cell) && unlitReach[cell]! >= 1) pool.push(cell);
  }
  const prefix: number[] = [];
  while (prefix.length < count) {
    const left = pool.filter((cell) => !prefix.includes(cell));
    if (left.length === 0) return null;
    const tier = rules.rankCandidates(left, prefix)[0];
    let next: number | undefined;
    if (tier && tier.length > 0) {
      // The nearest qualifying cell from the start keeps rule 4's increasing order with room for the next key.
      next = [...tier].sort((a, b) => (rules.fromStart[a]! - rules.fromStart[b]!) || (a - b))[0];
    } else {
      // No cell passes the rules: the farthest (unlit walk) tile clear of every other key and Switch, a dead end first,
      // and when nothing is clear the farthest free tile at all. A key always ships (the lab dropped it here).
      const others = [...busyPoints, ...prefix.map((c) => at(width, c))];
      const clear = (cell: number): boolean => others.every((point) => manhattan(point, at(width, cell)) >= GATED_KEY_MIN_WALL_GAP);
      const order = (a: number, b: number): number => (unlitReach[b]! - unlitReach[a]!) || (a - b);
      next = left.filter((cell) => graph.degree(cell) === 1 && clear(cell)).sort(order)[0]
        ?? left.filter(clear).sort(order)[0]
        ?? [...left].sort(order)[0];
    }
    if (next === undefined) return null;
    prefix.push(next);
  }
  return prefix.map((cell) => at(width, cell));
};

/**
 * The plan for one maze and key count, or null when the board has no Switch, the key count is 0, not even the first
 * step finds a cut, or the keys cannot all be placed (the level then keeps ordinary placement for every key).
 * A plan with `steps.length < wanted` gates fewer keys than Switches allow; the rest are extra keys on dead ends.
 * `eager` evaluates every pocket before verifying (the slow reference the lazy order must match; tests only).
 */
export const resolveLegacyGatedKeyPlan = (
  maze: LegacyGatedKeyMaze,
  keyCount: number,
  options: { readonly eager?: boolean } = {}
): LegacyGatedKeyPlan | null => {
  const source = maze.bleedGates ?? [];
  if (source.length === 0 || !(keyCount >= 1)) return null;
  const { width, height, start, goal } = maze;
  const wanted = Math.min(Math.floor(keyCount), source.length);
  let floor = 0;
  for (const row of maze.grid) for (const open of row) if (open) floor += 1;
  const maxStranded = Math.floor(GATED_KEY_MAX_STRANDED_SHARE * floor);
  const isEdge = (i: number): boolean => i % width === 0 || i % width === width - 1 || i < width || i >= width * (height - 1);

  let grid = maze.grid.map((row) => [...row]);
  let gates: LegacyBleedGate[] = source.map((gate) => ({ ...gate }));
  const steps: LegacyGatedKeyStep[] = [];
  let lastRegion: readonly number[] = [];

  while (steps.length < wanted) {
    const usedGates = new Set(steps.map((step) => step.gateIndex));
    const taken = new Set<number>([
      idx(width, start),
      idx(width, goal),
      ...gates.map((gate) => idx(width, gate)),
      ...steps.map((step) => idx(width, step.key))
    ]);
    // Start-to-cut walk with nothing lit: the base of the start-side Switch minimum when the star needs a Switch.
    const startWalk = measureBleedGateDistanceField(resolveLegacyBleedGateHiddenGrid(grid, gates), [start]);
    const litBefore = new Set(steps.map((step) => bleedGateKey(gates[step.gateIndex]!)));
    const pending: Pending[] = [];
    const litCut = resolveCutVertexReach(grid, start);
    const stepGraph = createHazardGraph({ width, height, grid });
    const litLost = new Int32Array(width * height);
    let stamp = 0;
    for (let gateIndex = 0; gateIndex < gates.length; gateIndex += 1) {
      if (usedGates.has(gateIndex)) continue;
      const gate = gates[gateIndex]!;
      const borders = resolveLegacyBleedGateBorderCells(gate, width, height);
      if (borders.some((cell) => same(cell, start) || same(cell, goal))) continue;
      const borderSet = new Set(borders.map((cell) => idx(width, cell)));
      // This wrap closed, every other open: the in-board mouth-to-mouth path is where one wall can split them.
      const own = resolveLegacyBleedGateHiddenGrid(grid, [gate]);
      const path = shortestPath(own, inBoardNeighbors(own, borders[0]), inBoardNeighbors(own, borders[1]));
      if (path === null) continue;
      // This wrap closed (own), next to every wrap open (litCut): what one wall on the path strands, every wall at once.
      const ownCut = resolveCutVertexReach(own, start);
      // Floor the start reaches lit but never with this wrap closed, wall or not (the wrap's mouths aside).
      const onlyLit: number[] = [];
      for (let i = 0; i < litCut.reached.length; i += 1) {
        if (litCut.reached[i] === 1 && ownCut.reached[i] === 0 && !borderSet.has(i)) onlyLit.push(i);
      }
      // Walls that strand the same pocket are one candidate: keep the straightest wall, then the first on the path.
      const byRegion = new Map<string, { cell: number; region: number[]; straight: number }>();
      for (const cell of path) {
        if (taken.has(cell) || borderSet.has(cell)) continue;
        const wall = at(width, cell);
        // lit = the start's reach with every wrap open and a wall on cell; closed = the same with this wrap closed.
        stamp += 1;
        litCut.lost(cell, (i) => { litLost[i] = stamp; });
        const litReaches = (i: number): boolean => litCut.reached[i] === 1 && i !== cell && litLost[i] !== stamp;
        // Cause 2 fix: the star may sit behind the Switch; only a wall that cuts it off with every wrap open is refused.
        if (!litReaches(idx(width, goal))) continue;
        if (steps.some((step) => !litReaches(idx(width, step.key)))) continue;
        const region: number[] = [];
        ownCut.lost(cell, (i) => { if (litReaches(i)) region.push(i); });
        for (const i of onlyLit) if (litReaches(i)) region.push(i);
        if (region.length === 0) continue;
        region.sort((a, b) => a - b);
        const regionKey = `${region.length}:${region[0]}:${region[region.length - 1]}`;
        const straight = isStraightConnector(grid, wall) ? 0 : 1;
        const known = byRegion.get(regionKey);
        if (known === undefined || straight < known.straight) byRegion.set(regionKey, { cell, region, straight });
      }
      for (const { cell, region, straight } of byRegion.values()) {
        const sized = region.length >= GATED_KEY_MIN_STRANDED && region.length <= maxStranded ? 0 : 1;
        // The candidate rank below with every field not yet known at its best (chained when a chain is possible,
        // dead-end key, apart, detour gap 0): never worse than the real rank, so pockets can be evaluated lazily.
        const bound = [steps.length > 0 ? 0 : 1, sized, 0, 0, straight, 0, -region.length, gateIndex, cell];
        pending.push({ gateIndex, gate, borders, cell, region, straight, sized, bound });
      }
    }
    // Evaluate one pocket: the Switch tile, the key and the real rank (null when the pocket cannot take a key).
    const evaluate = ({ gateIndex, gate, borders, cell, region, straight, sized }: Pending): Candidate | null => {
      const wall = at(width, cell);
      const litGrid = withWall(grid, wall);
      // The pocket must not swallow an earlier key or any other Switch (each key needs exactly its own Switch).
      const regionSet = new Set(region);
      if (steps.some((step) => regionSet.has(idx(width, step.key))) || gates.some((other, i) => i !== gateIndex && regionSet.has(idx(width, other)))) return null;
      // The key lies in the pocket, which is blocked anyway, so the Switch tile is picked first and never reads the key.
      const blocked = (i: number): boolean => taken.has(i) || regionSet.has(i) || i === cell || isEdge(i);
      // The Switch is a marked tile like a key: keep it out from under the HUD when any other tile will do.
      const clearOfHud = (tiles: number[]): number[] => {
        const clear = tiles.filter((i) => !isCellInHudKeepOut(maze.hudKeepOut, i % width, Math.floor(i / width)));
        return clear.length > 0 ? clear : tiles;
      };
      let tile: GridPoint | null = null;
      let chained = false;
      if (steps.length > 0) {
        // Chained: inside the previous key's pocket, reachable once the previous Switches are lit.
        const stepGrid = resolveLegacyBleedGateHiddenGrid(litGrid, gates, litBefore);
        const fromStart = measureBleedGateDistanceField(stepGrid, [start]);
        const fromPrevKey = measureBleedGateDistanceField(stepGrid, [steps[steps.length - 1]!.key]);
        const inPrev = clearOfHud(lastRegion.filter((i) => !blocked(i) && fromStart[i]! >= 0 && fromPrevKey[i]! >= GATED_KEY_MIN_WALL_GAP));
        if (inPrev.length > 0) {
          const litFromStart = measureBleedGateDistanceField(litGrid, [start]);
          const litToGoal = measureBleedGateDistanceField(litGrid, [goal]);
          const openSteps = litFromStart[idx(width, goal)]!;
          const onRoute = (i: number): boolean => openSteps >= 0 && litFromStart[i]! >= 0 && litToGoal[i]! >= 0 && litFromStart[i]! + litToGoal[i]! <= openSteps;
          tile = pickSwitchTile(stepGrid, fromPrevKey, inPrev, GATED_KEY_MIN_WALL_GAP, onRoute);
        }
        chained = tile !== null;
      }
      if (tile === null) {
        const nothingLit = resolveLegacyBleedGateHiddenGrid(litGrid, gates);
        const unlitFromStart = measureBleedGateDistanceField(nothingLit, [start]);
        const startSide: number[] = [];
        for (let i = 0; i < unlitFromStart.length; i += 1) {
          if (unlitFromStart[i]! >= 1 && !blocked(i)) startSide.push(i);
        }
        tile = pickStartSideSwitchTile(litGrid, nothingLit, borders, start, goal, clearOfHud(startSide), startWalk[cell]!);
        if (tile === null) return null;
      }
      const movedGates = gates.map((other, i) => (i === gateIndex ? { ...other, x: tile!.x, y: tile!.y } : other));
      const forbidden = resolveLegacyGatedKeyReservedCells(maze, litGrid, movedGates);
      for (const step of steps) forbidden.add(idx(width, step.key));
      const picked = pickRegionKey(withWallGraph(stepGraph, cell), litGrid, start, goal, region, wall, forbidden, maze.hudKeepOut);
      if (picked === null) return null;
      const apart = manhattan(picked.key, wall) >= GATED_KEY_MIN_WALL_GAP ? 0 : 1;
      return {
        grid: litGrid,
        gate: { ...gate, x: tile.x, y: tile.y },
        region,
        step: { gateIndex, wall, key: picked.key, stranded: region.length, chained, corridorKey: picked.corridor },
        rank: [chained ? 0 : 1, sized, picked.corridor ? 1 : 0, apart, straight, picked.detourGap, -region.length, gateIndex, cell]
      };
    };
    // Verify in rank order, lazily: pockets go in bound order; the best evaluated candidate is verified once no
    // unevaluated pocket can beat it (its rank <= the next bound). Ranks end in the unique (gateIndex, cell), so this
    // verifies exactly the candidates, in exactly the order, that sorting every evaluated pocket did (the same first
    // GATED_KEY_VERIFY_LIMIT), at a fraction of the evaluations on big boards.
    pending.sort((a, b) => (lexLess(a.bound, b.bound) ? -1 : lexLess(b.bound, a.bound) ? 1 : 0));
    const ready: Candidate[] = [];
    let next = 0;
    let verified = 0;
    let committed = false;
    if (options.eager) {
      for (; next < pending.length; next += 1) {
        const candidate = evaluate(pending[next]!);
        if (candidate !== null) ready.push(candidate);
      }
    }
    while (verified < GATED_KEY_VERIFY_LIMIT) {
      let bestAt = -1;
      for (let i = 0; i < ready.length; i += 1) if (bestAt < 0 || lexLess(ready[i]!.rank, ready[bestAt]!.rank)) bestAt = i;
      const nextBound = next < pending.length ? pending[next]!.bound : null;
      if (bestAt < 0 || (nextBound !== null && lexLess(nextBound, ready[bestAt]!.rank))) {
        if (nextBound === null) break;
        const candidate = evaluate(pending[next]!);
        next += 1;
        if (candidate !== null) ready.push(candidate);
        continue;
      }
      const candidate = ready.splice(bestAt, 1)[0]!;
      verified += 1;
      const trialGates = gates.map((gate, i) => (i === candidate.step.gateIndex ? candidate.gate : gate));
      const trialSteps = [...steps, candidate.step];
      if (checkLegacyGatedKeyPlan(maze, candidate.grid, trialGates, trialSteps, trialSteps.map((step) => step.key), 0) === null) continue;
      grid = candidate.grid;
      gates = trialGates;
      steps.push(candidate.step);
      lastRegion = candidate.region;
      committed = true;
      break;
    }
    if (!committed) break;
  }
  if (steps.length === 0) return null;

  const gatedKeys = steps.map((step) => step.key);
  const ungated = placeUngatedKeys(maze, grid, gates, gatedKeys, Math.floor(keyCount) - steps.length);
  if (ungated === null) return null;
  const keys = [...ungated, ...gatedKeys];
  // Last guard: no key on a reserved cell or on another key. The pickers already keep to this; if one ever slips,
  // the level keeps ordinary placement rather than drawing a key on the star (review of #813).
  const reserved = resolveLegacyGatedKeyReservedCells(maze, grid, gates);
  const keyCells = keys.map((key) => idx(width, key));
  if (new Set(keyCells).size !== keyCells.length || keyCells.some((cell) => reserved.has(cell))) return null;
  // Extra keys are reachable unlit, so they cannot break the checks; if they ever do, every key goes back to ordinary
  // placement (null) rather than shipping fewer keys than the level carries.
  const solve = checkLegacyGatedKeyPlan(maze, grid, gates, steps, keys, ungated.length);
  if (solve === null) return null;
  return { grid, gates, steps, keys, ungatedKeys: ungated.length, wanted, solve };
};
