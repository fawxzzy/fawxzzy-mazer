// Felt-difficulty tuning: a deterministic, integer-only post-carve stage that
// takes one generated base maze and lands its FELT difficulty (explorer steps,
// legacyMazeFeltDifficulty.ts) on an exact per-level target, instead of searching
// hundreds of candidate mazes for one that happens to be close.
//
// Two levers, both inside the frozen board, both leaving the border ring, the
// start and the goal alone (so wrap topology and the edge-wrap count never
// change):
//
//  1. ROUTE STRETCH (switchback bumps). Pick three consecutive collinear route
//     cells a, b, c with b a plain corridor cell, wall b off, and carve a U-shaped
//     detour a -> a1..ad -> bd -> cd..c1 -> c on free wall space. The route gets
//     2 * depth cells longer and cannot be short-circuited, because every carved
//     cell touches exactly one open neighbour when it is carved (the last cell
//     touches the previous chain cell and c). Bumps recurse: the detour has
//     straight stretches of its own.
//  2. DEEP DECEPTIVE BRANCHES. Dead-end branches (up to maxBranch cells, much
//     longer than the single-tile nubs of the first ladder) hosted on cells the
//     explorer actually visits: off the final path anywhere inside a wrong region,
//     and on the path only with a first step that points at the goal (a lure).
//     Hosts nearer the goal are preferred half of the time, which clusters decoys
//     on the goal side. Extending a visited dead-end tip by a few cells and
//     trimming one give the fine control (+-2 per cell), so any integer target is
//     reachable to within the tolerance.
//
//  3. FRINGE (only past the felt saturation, legacyGeometryBudget.ts). After the number has
//     landed, short side stubs of 1..FELT_VISION_CELLS cells are carved into the wall pockets
//     the other levers left, one explorer re-run each, kept only when the step count is
//     exactly unchanged. The explorer does not enter a stub that short at a junction, so the
//     felt value does not move while the maze gains junctions and dead ends.
//
//  4. DOUBLE LURE (every ladder maze from level 2, legacyGeometryBudget.ts). Not an extra edit but a
//     rule on lever 2: every fork carved straight off the route must also look closer to the START
//     than the way back along the route (`doubleLure`), so the same explorer run from the goal end
//     pays for the fork too. The board is fully visible, so a player can work back from the goal;
//     forks that point toward the goal only cost that player about half (reverse 0.3-0.6 of the
//     forward number). The lure needs no floor and does not move the forward number; the finished
//     maze reports its reverse felt value and may be held to a floor (`reverseFloor`).
//
// Every move is verified by re-running the explorer on the edited grid (about
// 20 microseconds), so the landing is exact for the real final grid, wrap loops
// included -- there is no model between the edit and the number. A move that does
// not bring the number closer to the target is rolled back. With a target step
// larger than twice the tolerance, the realized felt value of adjacent levels can
// therefore never tie or invert, for any seeds, up to the capacity ceiling.
//
// Pure: no ambient randomness or clock, no floats, no I/O.

import { FELT_VISION_CELLS, createFeltExplorer, type FeltRun } from './legacyMazeFeltDifficulty';
import { HALL_MIN_CELLS } from './legacyMazeDensity';
import { fillUnreachableCells } from './legacyMazeIslands';
import { MIN_DEAD_END_BRANCH_CELLS, countStubTips, fixOneTileStubs, probeDeadEndBranch } from './legacyMazeStubs';
import {
  LOOP_DECOY_MIN_CELLS,
  LOOP_FELT_HEADROOM,
  carveLegacyLoops,
  breakAccidentalCycles,
  createLoopSearch,
  createPlanarNeighbors,
  createRouteMeter,
  legacyLoopPlanSize,
  type LegacyLoopCarveResult,
  type LegacyLoopPlan,
  type LegacyLoopRecord
} from './legacyMazeLoops';

import type { LegacyBleedGate } from './legacyBleedGateState';

export interface FeltTuningMaze {
  readonly width: number;
  readonly height: number;
  readonly grid: ReadonlyArray<ReadonlyArray<boolean>>;
  readonly start: { readonly x: number; readonly y: number };
  readonly goal: { readonly x: number; readonly y: number };
  readonly solutionPath: ReadonlyArray<{ readonly x: number; readonly y: number }>;
}

export interface FeltTuningOptions {
  // The accept window is [target, target + overshoot] (default FELT_TUNING_OVERSHOOT):
  // one-sided, so a target step of at least overshoot + 1 can never tie or invert.
  readonly overshoot?: number;
  // Route length the stretch lever aims for (cells - 1). Omit or <= current: no stretch.
  readonly routeTarget?: number;
  // Deepest single switchback bump (cells added per side).
  readonly maxBumpDepth?: number;
  // Longest deceptive branch carved in one move.
  readonly maxBranch?: number;
  // Longest branch carved directly off the route (a fork the player meets on the
  // way); deeper wrong ground grows from the cells of those forks, up to maxBranch.
  // Defaults to maxBranch.
  readonly routeBranch?: number;
  // Forks to put on the route first (route-hosted lure branches of 4..routeBranch
  // cells, as many as the felt budget affords), so the player meets many choices on
  // the way and not a few long dead ends. 0 (default) leaves it to the fill.
  readonly forks?: number;
  // Hard cap on explorer evaluations per attempt (safety bound).
  readonly maxEvals?: number;
  // Highest PRICED target a looped maze may ask for (the ladder's capacity ceiling):
  // loops whose priced saving would pass it are given back.
  readonly feltCeiling?: number;
  // Loops (multiple routes) carved before the route stretch and the branches
  // (legacyMazeLoops.ts). Omit or an empty plan: a single-route maze, byte-identical
  // to the pre-loop tuner. They use their own random stream.
  readonly loops?: LegacyLoopPlan;
  // Wrap pricing (percent of the wrap saving, see FELT_WRAP_PRICE_PERCENT): the steps the
  // maze's wrap corridors give back to a player who knows the map are added to the target
  // like a loop saving. Omit or 0: wraps are not priced (the tuner of the first ladders,
  // byte-identical); the ladder passes FELT_WRAP_PRICE_PERCENT.
  readonly wrapPricePercent?: number;
  // MAZER-GEN-024: steps a bleed gate takes back from the wrap saving, read off the grid the
  // wrap is priced on (legacyBleedGates.ts, measureLegacyBleedGateWrapPenalty). A gated wrap is
  // closed until its ring is lit, so the player saves less than the wrap saving by the detour to
  // the gate. Priced like the wrap (wrapPricePercent), never more than the priced wrap saving, and
  // it lowers the raw target the same amount. Omit: no gate, byte-identical to the tuner without it.
  // It also returns the gates it priced, handed back in pricedBleedGates so the finished maze carries those gates
  // (wrap ladder: up to one Switch per wrap; the penalty is the detour of the whole set, legacyBleedGates.ts).
  // Given a hint it prices those gates only (penalty 0 and no gates when any is no longer valid): a later
  // switchback bump is taken only while the hinted gates' price holds.
  readonly bleedGatePrice?: (grid: boolean[][], hint?: readonly LegacyBleedGate[] | null) => { readonly penalty: number; readonly gates: readonly LegacyBleedGate[] };
  // Fringe (lever 3): exactly this many cells of zero-felt-cost side stubs (1..FELT_VISION_CELLS
  // cells, hanging off corridor or junction cells) are added AFTER the felt value has landed,
  // each kept only when the re-run explorer's step count is unchanged. A maze that cannot hold
  // the full count reports it in fringeShortfall (and a window distance of at least that), so
  // the selection tries the next base. Omit or 0: byte-identical to the tuner without the lever.
  readonly fringeCells?: number;
  // Double lure (lever 4, every ladder maze, legacyGeometryBudget.ts): every fork carved
  // straight off the route must also point toward the START (it has to look closer to the start
  // than the way back along the route), on top of the goal-ward lure every route fork already
  // has. A solver who works from the goal end then pays for those forks too, which the forward
  // explorer cannot see. Omit or false: byte-identical to the tuner without the lever (no extra
  // random draw is made).
  readonly doubleLure?: boolean;
  // Straight branches (MAZER-GEN-007, pointless snaking): every cell of a carved deceptive branch
  // keeps its heading and turns only when the wall ahead is blocked (a branch used to turn with
  // probability one in three at every cell, which bent a 24-cell branch into an S-bend/zigzag with
  // about eight corners and nothing to choose along it). The felt cost of a branch is its length,
  // not its shape, so the number lands exactly as before. Omit or false: byte-identical to the
  // tuner without the rule.
  readonly straightBranches?: boolean;
  // Density fill (lever 6, MAZER-GEN-007): after the felt number has landed (and the fringe, if any), straight side
  // branches of 2..FILL_MAX_BRANCH cells are carved off corridor and junction cells until the maze holds at least this
  // many floor cells. Candidates are ranked by the room straight ahead (blank patches first) and by the length of the
  // hall the host sits in (a long junction-free street first); each branch is kept only when the re-run explorer's
  // step count is exactly unchanged, when it makes no one-tile stub, and (by construction: a branch keeps its
  // heading, every cell touches only the cell before it) when it makes no 2x2 block and no turn at all. Omit or 0:
  // byte-identical to the tuner without the lever (no random draw is made).
  readonly fillFloor?: number;
  // Floor of the REVERSE felt value (the same explorer run from the goal to the start, minus the
  // same priced savings). A maze below it reports the shortfall in `windowDistance` (so the
  // restarts and then the next base are tried). 0 or omitted: no floor.
  readonly reverseFloor?: number;
  // Restarts from the untouched base with another stream (default FELT_TUNING_ATTEMPTS). A caller
  // that has another base to try (the ladder selection) passes fewer: a restart of a base that
  // missed its window or its floor rescues it only about one time in ten, a new base more often
  // and for the same cost.
  readonly attempts?: number;
}

export interface FeltTuningResult {
  // New grid (the input is never mutated).
  readonly grid: boolean[][];
  readonly felt: number;
  readonly target: number;
  readonly onTarget: boolean;
  // Route length (cells - 1) after the stretch lever, before any wrap shortcut.
  readonly routeLength: number;
  readonly bumps: number;
  readonly branchesAdded: number;
  readonly cellsTrimmed: number;
  readonly addedTiles: { x: number; y: number }[];
  readonly trimmedTiles: { x: number; y: number }[];
  // Loops carved (empty for a single-route maze) and their cells.
  // Accidental base-maze cycles that were broken (one closed cell each).
  readonly cyclesBroken: number;
  readonly loops: readonly LegacyLoopRecord[];
  // Steps the loops give back to a player who knows the map (priced into the target).
  readonly loopSaving: number;
  // Steps the wrap corridors give back to a player who knows the map: the shortest route
  // with the wrap links severed (and loop connectors closed) minus the shortest route with
  // them (loop connectors closed). Measured on every tune; priced only with wrapPricePercent.
  readonly wrapSaving: number;
  // MAZER-GEN-024: steps the level's bleed gates take back from wrapSaving (0 on a level without a gate).
  readonly gatePenalty: number;
  // The gates the penalty was priced on (empty when none); pricedBleedGate is the first, or null.
  readonly pricedBleedGates: readonly LegacyBleedGate[];
  readonly pricedBleedGate: LegacyBleedGate | null;
  // The schedule target before the priced savings; target is baseTarget + priced savings.
  readonly baseTarget: number;
  readonly loopDiagnostics: { attempts: number; rejected: LegacyLoopCarveResult['rejected'] } | null;
  readonly loopTiles: { x: number; y: number }[];
  // Fringe stub cells added (lever 3) and the cells the request fell short by.
  readonly fringeTiles: { x: number; y: number }[];
  readonly fringeShortfall: number;
  // Density fill (lever 6) cells added.
  readonly fillTiles: { x: number; y: number }[];
  // One-tile stub rule (lever 5): cells opened to lengthen a stub, tips walled up, and stubs
  // neither move could fix (counted into windowDistance).
  readonly stubLengthened: { x: number; y: number }[];
  readonly stubRemoved: { x: number; y: number }[];
  readonly stubRemaining: number;
  // Floor-island rule (legacyMazeIslands.ts): cells walled up because closing a loop connector orphaned them, and
  // cells the last-resort sweep at the end walled up (expected 0).
  readonly islandCellsDropped: number;
  readonly islandCellsForced: number;
  // The reverse felt value (explorer from the goal to the start, minus the priced savings) of the
  // finished maze, measured on every tune; and the steps it fell short of `reverseFloor`.
  readonly reverseFelt: number;
  readonly reverseShortfall: number;
  // Cells the stretch lever carved / removed.
  readonly stretchTiles: { x: number; y: number }[];
  readonly stretchRemovedTiles: { x: number; y: number }[];
  // True when an add was needed and no site brought the number closer.
  readonly capacityExhausted: boolean;
  readonly evals: number;
  // Distance of felt from the accept window (0 when onTarget), plus the fringe shortfall: a
  // maze that missed its fringe count is as far from landing as one that missed its number.
  readonly windowDistance: number;
  // |felt - mean over FELT_TIE_SAMPLES other tie-breaks| as an integer percent of felt.
  readonly tieDeviationPercent: number;
  // The base's own route is already longer than the target allows (route cells
  // are never removed), so no edit can land; nothing was tried.
  readonly hopeless: boolean;
}

export const FELT_TUNING_OVERSHOOT = 1;
export const FELT_TUNING_DEFAULT_MAX_BRANCH = 24;
export const FELT_TUNING_DEFAULT_MAX_BUMP_DEPTH = 12;
export const FELT_TUNING_DEFAULT_MAX_EVALS = 700;
export const FELT_TUNING_ATTEMPTS = 6;
// Ambiguity pricing. A loop can be a coin flip for the explorer: at a fork whose ways look
// equally promising the deterministic tie-break picks ONE way, and the realized number can
// sit far from what the same walker pays on average over the other tie-breaks. The
// ladder's ordering guarantee is on the deterministic number, so a landed maze is only
// preferred while that number agrees with the average of FELT_TIE_SAMPLES other tie-breaks
// within FELT_TIE_DEVIATION_LIMIT_PERCENT (integer percent). Plain mazes agree exactly;
// a looped maze that does not is retried (another stream, then another base maze).
// Loop pricing. A shortcut or alternate that shortens the route is easier for anyone who
// finds it, and the explorer walks past part of that ease, so the raw explorer number
// understates it. The felt value the ladder lands is PRICED: explorer steps minus the
// steps the loops give back to a player who knows the map (the shortest route with every
// loop connector closed, minus the shortest route as built), at this percent. At 100 each
// step a loop saves must be paid for by one more explorer step elsewhere in the maze.
export const FELT_LOOP_PRICE_PERCENT = 100;
// Wrap pricing. A wrap corridor is a loop through the board edge: a free shortcut for
// anyone who knows the map, and the explorer walks past it as easily as past a loop. Same
// rule, same measure: the wrap saving (shortest route with the wrap links severed minus
// the shortest route as built, loop connectors closed in both so the two savings add up
// exactly) is paid for by explorer steps elsewhere. Measured by the paired experiment in
// scripts/analysis/progression-wrap-pricing.ts; see the contract section 2026-11-10 wrap fade.
export const FELT_WRAP_PRICE_PERCENT = 100;
export const FELT_TIE_SAMPLES = 6;
// Density fill (lever 6): longest straight side branch, rounds of candidate ranking, explorer re-runs allowed in one
// tune, and how far along a hall the host scan looks.
export const FILL_MAX_BRANCH = 6;
export const FILL_ROUNDS = 3;
export const FILL_MAX_EVALS = 500;
export const FILL_HALL_ROUNDS = 3;
export const FILL_SPACING = 2;
export const FELT_TIE_DEVIATION_LIMIT_PERCENT = 12;

const createStream = (seed: number): (() => number) => {
  let state = (Math.imul(seed >>> 0, 0x9e3779b1) ^ 0x85ebca6b) >>> 0 || 1;
  return () => {
    state = (Math.imul(state, 1664525) + 1013904223) >>> 0;
    return state >>> 8;
  };
};

// Integer percent distance between the deterministic explorer steps and the mean of the
// same explorer over FELT_TIE_SAMPLES other tie-breaks.
const measureTieDeviationPercent = (
  explorer: ReturnType<typeof createFeltExplorer>,
  open: Uint8Array,
  startCell: number,
  goalCell: number,
  felt: number
): number => {
  if (felt <= 0) { return 0; }
  let sum = 0;
  for (let sample = 1; sample <= FELT_TIE_SAMPLES; sample += 1) {
    sum += explorer.run(open, startCell, goalCell, ((sample * 7919) | 1)).steps;
  }
  return Math.floor((100 * Math.abs((FELT_TIE_SAMPLES * felt) - sum)) / (FELT_TIE_SAMPLES * felt));
};

const tuneOnce = (
  maze: FeltTuningMaze,
  baseTarget: number,
  seed: number,
  options: FeltTuningOptions
): FeltTuningResult => {
  // The effective target: the schedule target plus the priced loop saving (below).
  let target = baseTarget;
  const overshoot = options.overshoot ?? FELT_TUNING_OVERSHOOT;
  // Distance of a felt value from the accept window [target, target + overshoot].
  const windowGap = (value: number): number => (value < target ? target - value : (value > target + overshoot ? value - target - overshoot : 0));
  const maxBranch = Math.max(4, options.maxBranch ?? FELT_TUNING_DEFAULT_MAX_BRANCH);
  const routeBranch = Math.max(4, Math.min(maxBranch, options.routeBranch ?? maxBranch));
  const forkTarget = Math.max(0, Math.trunc(options.forks ?? 0));
  const maxBumpDepth = Math.max(1, options.maxBumpDepth ?? FELT_TUNING_DEFAULT_MAX_BUMP_DEPTH);
  const maxEvals = options.maxEvals ?? FELT_TUNING_DEFAULT_MAX_EVALS;
  const { width, height } = maze;
  const size = width * height;
  const open = new Uint8Array(size);
  for (let y = 0; y < height; y += 1) {
    for (let x = 0; x < width; x += 1) {
      if (maze.grid[y]?.[x] === true) { open[(y * width) + x] = 1; }
    }
  }
  const startCell = (maze.start.y * width) + maze.start.x;
  const goalCell = (maze.goal.y * width) + maze.goal.x;
  const goalX = maze.goal.x;
  const goalY = maze.goal.y;
  const explorer = createFeltExplorer(width, height);
  const rand = createStream(seed);

  const interior = (cell: number): boolean => {
    const x = cell % width;
    const y = (cell - x) / width;
    return x >= 1 && y >= 1 && x <= width - 2 && y <= height - 2;
  };
  const openCount = (cell: number): number => {
    let n = 0;
    for (let d = 0; d < 4; d += 1) { n += open[explorer.neighbors[(cell * 4) + d]!]!; }
    return n;
  };
  const dist2 = (cell: number): number => {
    const x = cell % width;
    const y = (cell - x) / width;
    const dx = Math.min(Math.abs(x - goalX), width - Math.abs(x - goalX));
    const dy = Math.min(Math.abs(y - goalY), height - Math.abs(y - goalY));
    return (dx * dx) + (dy * dy);
  };
  const point = (cell: number): { x: number; y: number } => ({ x: cell % width, y: (cell - (cell % width)) / width });
  const step = [1, -1, width, -width] as const;
  const dist2Start = (cell: number): number => {
    const x = cell % width;
    const y = (cell - x) / width;
    const dx = Math.min(Math.abs(x - maze.start.x), width - Math.abs(x - maze.start.x));
    const dy = Math.min(Math.abs(y - maze.start.y), height - Math.abs(y - maze.start.y));
    return (dx * dx) + (dy * dy);
  };
  // Double lure (lever 4): every fork carved straight off the route points toward the goal AND
  // toward the start, so the explorer pulled from the goal end pays for it too.
  const doubleLure = options.doubleLure === true;
  const straightBranches = options.straightBranches === true;
  const reverseFloor = Math.max(0, Math.trunc(options.reverseFloor ?? 0));

  // Cells never trimmed: the base route, and every cell the stretch lever carves.
  const onRoute = new Uint8Array(size);
  maze.solutionPath.forEach((p) => { onRoute[(p.y * width) + p.x] = 1; });

  let evals = 0;
  const evaluate = (): FeltRun => { evals += 1; return explorer.run(open, startCell, goalCell); };

  // ---- Lever -1: accidental cycles ------------------------------------------------
  // The base generator closes a loop by accident now and then. Every loop of a ladder
  // maze is designed (lever 0), so an accidental one is broken first: the cycle becomes
  // two dead-end tails (legacyMazeLoops.ts, breakAccidentalCycles).
  const brokenCells = breakAccidentalCycles(width, height, open, startCell, goalCell, new Set(maze.solutionPath.map((p) => (p.y * width) + p.x)));

  // ---- Lever 0: loops (multiple routes) --------------------------------------
  // Carved first so the stretch and the branches are tuned on the maze the player
  // will actually see: a shortcut changes the explorer's route, a decoy changes its
  // cost, and the levers below land the exact target on top of them. The loops use
  // their own stream, so a plan-less maze draws exactly what it always did.
  let loopRecords: readonly LegacyLoopRecord[] = [];
  let loopDiagnostics: { attempts: number; rejected: LegacyLoopCarveResult['rejected'] } | null = null;
  const loopTiles: { x: number; y: number }[] = [];
  const loopPlan = options.loops;
  const loopSearch = createLoopSearch(width, height, open);
  if (loopPlan !== undefined && legacyLoopPlanSize(loopPlan) > 0) {
    const first = evaluate();
    if (first.reachedGoal) {
      const carved = carveLegacyLoops({
        width,
        height,
        open,
        neighbors: explorer.neighbors,
        startCell,
        goalCell,
        plan: loopPlan,
        rand: createStream((seed ^ 0x51ed270b) >>> 0),
        evaluate,
        feltLimit: baseTarget - LOOP_FELT_HEADROOM,
        search: loopSearch
      });
      loopRecords = carved.records;
      loopDiagnostics = { attempts: carved.attempts, rejected: carved.rejected };
      carved.records.forEach((record) => record.cells.forEach((cell) => {
        onRoute[cell] = 1;
        loopTiles.push({ x: cell % width, y: (cell - (cell % width)) / width });
      }));
    }
  }

  // ---- Lever 1: route stretch ------------------------------------------------
  // The route that is stretched is the explorer's final path: the way a player
  // actually walks, which on a maze with wrap corridors can be much shorter than
  // the direct-floor solution path.
  const stretchTiles: { x: number; y: number }[] = [];
  const stretchRemovedTiles: { x: number; y: number }[] = [];
  let bumps = 0;
  let run = evaluate();
  let routeLength = run.pathLength;
  let hopeless = run.reachedGoal && run.pathLength > baseTarget + overshoot;

  // Try one switchback bump on a random straight stretch of the explorer's path,
  // `depthWanted` deep (shallower when it does not fit). It is kept only when
  // `accept` approves the re-run explorer; otherwise it is rolled back.
  const tryBump = (depthWanted: number, accept: (next: FeltRun) => boolean): boolean => {
    const path: number[] = [];
    for (let cell = startCell; cell >= 0 && path.length <= size; cell = run.pathNext[cell]!) { path.push(cell); if (cell === goalCell) { break; } }
    const i = rand() % Math.max(1, path.length - 2);
    const a = path[i]!;
    const b = path[i + 1];
    const c = path[i + 2];
    if (b === undefined || c === undefined || b - a !== c - b
      || !(Math.abs(b - a) === 1 || Math.abs(b - a) === width)
      || !interior(a) || !interior(b) || !interior(c) || openCount(b) !== 2
      || b === startCell || b === goalCell) {
      return false;
    }
    const axis = b - a;
    const perps = Math.abs(axis) === 1 ? [width, -width] : [1, -1];
    const first = rand() % 2;
    for (let attempt = 0; attempt < 2; attempt += 1) {
      const p = perps[(first + attempt) % 2]!;
      for (let d = depthWanted; d >= 1; d -= 1) {
        // Chain: a1..ad, bd, cd..c1.
        const chain: number[] = [];
        for (let k = 1; k <= d; k += 1) { chain.push(a + (k * p)); }
        chain.push(b + (d * p));
        for (let k = d; k >= 1; k -= 1) { chain.push(c + (k * p)); }
        open[b] = 0;
        const carved: number[] = [];
        let ok = true;
        for (let k = 0; k < chain.length && ok; k += 1) {
          const cell = chain[k]!;
          const last = k === chain.length - 1;
          if (!interior(cell) || open[cell] === 1 || openCount(cell) !== (last ? 2 : 1)) { ok = false; break; }
          open[cell] = 1;
          carved.push(cell);
        }
        if (ok) {
          const next = evaluate();
          if (next.reachedGoal && accept(next)) {
            run = next;
            routeLength = next.pathLength;
            chain.forEach((cell) => { onRoute[cell] = 1; stretchTiles.push(point(cell)); });
            stretchRemovedTiles.push(point(b));
            bumps += 1;
            return true;
          }
        }
        carved.forEach((cell) => { open[cell] = 0; });
        open[b] = 1;
        // A rejected re-run overwrote the explorer's shared buffers: refresh them
        // so `run` describes the (restored) grid again.
        if (ok) { run = evaluate(); }
      }
    }
    return false;
  };

  // Never stretch the route past the felt target itself (the route is part of it).
  const routeTarget = Math.min(options.routeTarget ?? 0, baseTarget - 8);
  if (routeTarget > routeLength && run.reachedGoal && !hopeless) {
    let failures = 0;
    while (routeLength < routeTarget && failures < 160) {
      const wanted = Math.max(1, Math.min(maxBumpDepth, Math.floor((routeTarget - routeLength) / 2)));
      const before = routeLength;
      if (!tryBump(1 + (rand() % wanted), (next) => next.pathLength > before && next.pathLength <= routeTarget + 1)) { failures += 1; }
    }
    run = evaluate();
  }

  // ---- Loop and wrap pricing -----------------------------------------------------
  // The savings are fixed from here on (branches and tips never touch the shortest route).
  // Two optional pieces of structure give steps back to a player who knows the map, and
  // both are measured the same way, against one baseline (every optional piece closed):
  //   loop saving  = shortest route with the loop connectors closed - as built, wraps open;
  //   wrap saving  = shortest route with the wrap links severed (and connectors closed)
  //                  - shortest route with the wrap links (connectors closed),
  // so the two add up to the whole saving exactly and a maze with no wrap is priced
  // byte-for-byte as before. A level whose priced target would pass the ceiling gives its
  // loops back one at a time, last first, so the ladder can always land; a wrap cannot be
  // given back from here (it is part of the base maze), so a base whose wrap alone passes
  // the ceiling is marked hopeless and the selection tries the next base.
  const wrapPercent = Math.max(0, Math.trunc(options.wrapPricePercent ?? 0));
  let islandCellsDropped = 0;
  let loopSaving = 0;
  let wrapSaving = 0;
  let overCeiling = false;
  const meter = createRouteMeter(size, explorer.neighbors, startCell, goalCell);
  const planarMeter = createRouteMeter(size, createPlanarNeighbors(width, height), startCell, goalCell);
  const measureSavings = (): { loop: number; wrap: number } => {
    const connectors: number[] = [];
    loopRecords.forEach((record) => record.cells.forEach((cell) => { if (open[cell] === 1) { connectors.push(cell); } }));
    const withLoops = meter(open);
    connectors.forEach((cell) => { open[cell] = 0; });
    const torusPlain = connectors.length > 0 ? meter(open) : withLoops;
    const planarPlain = planarMeter(open);
    connectors.forEach((cell) => { open[cell] = 1; });
    return {
      loop: connectors.length > 0 && withLoops > 0 && torusPlain > 0 ? Math.max(0, torusPlain - withLoops) : 0,
      wrap: torusPlain > 0 && planarPlain > 0 ? Math.max(0, planarPlain - torusPlain) : 0
    };
  };
  const priced = (saving: number, percent: number): number => Math.floor((saving * percent) / 100);
  let gatePenalty = 0;
  const currentGrid = (): boolean[][] => {
    const rows: boolean[][] = [];
    for (let y = 0; y < height; y += 1) {
      const row: boolean[] = [];
      for (let x = 0; x < width; x += 1) { row.push(open[(y * width) + x] === 1); }
      rows.push(row);
    }
    return rows;
  };
  let pricedBleedGates: readonly LegacyBleedGate[] = [];
  const total = (): number => priced(loopSaving, FELT_LOOP_PRICE_PERCENT) + priced(wrapSaving, wrapPercent) - gatePenalty;
  ({ loop: loopSaving, wrap: wrapSaving } = measureSavings());
  {
    let dropped = false;
    while (loopRecords.length > 0 && options.feltCeiling !== undefined && baseTarget + total() > options.feltCeiling) {
      const last = loopRecords[loopRecords.length - 1]!;
      last.cells.forEach((cell) => { open[cell] = 0; });
      loopRecords = loopRecords.slice(0, -1);
      ({ loop: loopSaving, wrap: wrapSaving } = measureSavings());
      dropped = true;
    }
    if (dropped) {
      // Closing a connector can strand what hung on it: the stretch lever's switchback detours ride the
      // explorer's route, which may run through a loop connector, and a detour's two ends are connector
      // cells. Such a detour is unreachable once the connector is closed (MAZER-GEN-005), so it is walled up
      // here, before the later levers read the grid. The explorer never entered it: nothing else changes.
      const stranded = fillUnreachableCells(open, explorer.neighbors, startCell);
      if (stranded.length > 0) {
        islandCellsDropped = stranded.length;
        const gone = new Set(stranded);
        for (let index = stretchTiles.length - 1; index >= 0; index -= 1) {
          const tile = stretchTiles[index]!;
          if (gone.has((tile.y * width) + tile.x)) { stretchTiles.splice(index, 1); }
        }
      }
      loopTiles.length = 0;
      loopRecords.forEach((record) => record.cells.forEach((cell) => { loopTiles.push(point(cell)); }));
      run = evaluate();
    }
    if (options.bleedGatePrice !== undefined && wrapPercent > 0 && wrapSaving > 0) {
      const gatePrice = options.bleedGatePrice(currentGrid());
      gatePenalty = Math.min(priced(wrapSaving, wrapPercent), Math.max(0, priced(Math.trunc(gatePrice.penalty), wrapPercent)));
      pricedBleedGates = gatePrice.gates;
    }
    // MAZER-GEN-031: the ceiling check weighs the wrap net of its gate (a gated wrap only gives back what is left
    // after the detour to the gate, which is what the target is priced with), so a gate level at the top of the
    // ladder is not marked hopeless by a saving its gate takes back.
    overCeiling = options.feltCeiling !== undefined && priced(wrapSaving, wrapPercent) > 0 && baseTarget + total() > options.feltCeiling;
    if (loopRecords.length > 0 || wrapPercent > 0) { target = baseTarget + total(); }
  }
  // True while the maze's savings are still the ones the target was priced with. A switchback
  // bump taken later (the no-tip fallback below) lengthens the explorer's path, which can
  // lengthen the planar route more than the wrap route (or a loop's): it would leave the
  // recorded saving, and so the priced value of the finished maze, wrong by the difference.
  const pricedSavingsHold = (): boolean => {
    if (loopRecords.length === 0 && wrapPercent <= 0) { return true; }
    if (pricedBleedGates.length > 0 && options.bleedGatePrice !== undefined) {
      const same = options.bleedGatePrice(currentGrid(), pricedBleedGates);
      if (Math.min(priced(wrapSaving, wrapPercent), priced(Math.trunc(same.penalty), wrapPercent)) !== gatePenalty) { return false; }
    }
    const now = measureSavings();
    return now.loop === loopSaving && (wrapPercent <= 0 || now.wrap === wrapSaving);
  };

  // The wrap alone puts the priced target past what the tuner can build: nothing to try.
  if (overCeiling) { hopeless = true; }

  // ---- Lever 2: deceptive branches, tips and trims --------------------------
  const addedTiles: { x: number; y: number }[] = [];
  const trimmedTiles: { x: number; y: number }[] = [];
  let branchesAdded = 0;
  let cellsTrimmed = 0;
  let capacityExhausted = false;

  // Carve up to `length` cells from `host` heading into `dir0` (a cell index
  // offset index into `step`). Returns the carved cells (possibly fewer).
  const carveBranch = (host: number, dirIndex: number, length: number): number[] => {
    const carved: number[] = [];
    let cell = host + step[dirIndex]!;
    if (!interior(cell) || open[cell] === 1 || openCount(cell) !== 1) { return carved; }
    let heading = dirIndex;
    for (;;) {
      open[cell] = 1;
      carved.push(cell);
      if (carved.length >= length) { break; }
      // The draw is made either way, so a maze that does not use the rule keeps its stream.
      const straightFirst = (rand() % 3) !== 0 || straightBranches;
      const turnA = (heading < 2 ? 2 : 0) + (rand() & 1);
      const turnB = (heading < 2 ? 2 : 0) + (1 - (turnA & 1));
      const order = straightFirst ? [heading, turnA, turnB] : [turnA, heading, turnB];
      let moved = false;
      for (const next of order) {
        const candidate = cell + step[next]!;
        if (interior(candidate) && open[candidate] !== 1 && openCount(candidate) === 1) {
          cell = candidate;
          heading = next;
          moved = true;
          break;
        }
      }
      if (!moved) { break; }
    }
    return carved;
  };

  // Remove up to `count` cells from a dead-end tip back toward its junction.
  const trimTip = (tip: number, count: number): number[] => {
    const removed: number[] = [];
    let cell = tip;
    while (removed.length < count) {
      if (open[cell] !== 1 || onRoute[cell] === 1 || cell === startCell || cell === goalCell || !interior(cell) || openCount(cell) > 1) { break; }
      let parent = -1;
      for (let d = 0; d < 4; d += 1) {
        const next = explorer.neighbors[(cell * 4) + d]!;
        if (open[next] === 1) { parent = next; }
      }
      open[cell] = 0;
      removed.push(cell);
      if (parent < 0) { break; }
      cell = parent;
    }
    return removed;
  };

  let felt = run.steps;
  let failures = 0;
  const failureCap = 40;
  let branchLimit = maxBranch;
  let forksRemaining = forkTarget;
  let forkFailures = 0;

  // ---- Decoy loops (false ways on) ----------------------------------------------
  // A connector joining two cells of the same WRONG region (cells the explorer visits
  // that are not on its final path): the dead-end region becomes a tangle with a cycle.
  // The explorer pays about two steps per carved cell, exactly like a dead-end branch
  // (so the board is spent as efficiently), and a person finds a loop that looks like
  // progress and returns to ground they have crossed. Kept only when the re-run explorer
  // brings the number closer to the target, like every other move.
  let decoysRemaining = loopPlan?.decoys ?? 0;
  let decoyFailures = 0;
  const decoyMaxCells = Math.max(LOOP_DECOY_MIN_CELLS, loopPlan?.maxConnector ?? 0);
  const regionIdx = new Int32Array(size);
  const regionQueue = new Int32Array(size);
  const tryDecoyLoop = (): boolean => {
    for (let probe = 0; probe < 24; probe += 1) {
      const host = rand() % size;
      if (open[host] !== 1 || run.visited[host] !== 1 || run.onPath[host] === 1 || onRoute[host] === 1
        || host === startCell || host === goalCell || !interior(host)) { continue; }
      // Tree distance from the host inside the wrong region (never through the final path).
      regionIdx.fill(-1);
      let head = 0;
      let tail = 0;
      regionIdx[host] = 0;
      regionQueue[tail] = host; tail += 1;
      while (head < tail) {
        const cell = regionQueue[head]!; head += 1;
        for (let d = 0; d < 4; d += 1) {
          const next = explorer.neighbors[(cell * 4) + d]!;
          if (open[next] !== 1 || regionIdx[next] !== -1 || run.onPath[next] === 1 || run.visited[next] !== 1) { continue; }
          regionIdx[next] = regionIdx[cell]! + 1;
          regionQueue[tail] = next; tail += 1;
        }
      }
      if (tail < 12) { continue; }
      const found = loopSearch.collect(host, 0, decoyMaxCells, regionIdx)
        .filter((candidate) => candidate.path.length >= LOOP_DECOY_MIN_CELLS);
      if (found.length === 0) { continue; }
      const chosen = found[rand() % found.length]!;
      if (!loopSearch.carve(chosen.path)) { continue; }
      const next = evaluate();
      if (next.reachedGoal && windowGap(next.steps) < windowGap(felt)) {
        run = next;
        felt = next.steps;
        decoysRemaining -= 1;
        chosen.path.forEach((cell) => {
          onRoute[cell] = 1;
          loopTiles.push(point(cell));
        });
        loopRecords = [...loopRecords, { kind: 'decoy', cells: chosen.path, from: 0, to: 0, saving: 0 }];
        return true;
      }
      chosen.path.forEach((cell) => { open[cell] = 0; });
      run = evaluate();
      return false;
    }
    return false;
  };

  while (evals < maxEvals && !hopeless && windowGap(felt) > 0) {
    const gap = target - felt;
    if (decoysRemaining > 0 && gap >= 12 && decoyFailures < 16 && (rand() % 3) === 0) {
      if (tryDecoyLoop()) { failures = 0; continue; }
      decoyFailures += 1;
    }
    let edited: number[] = [];
    let trimmed: number[] = [];
    let bumped = false;
    let mode: 'branch' | 'tip' | 'trim' = 'branch';
    let forkMode = false;
    if (gap > 0) {
      const wanted = Math.floor(gap / 2);
      mode = wanted >= 4 ? 'branch' : 'tip';
      // Probe visited cells (productive hosts); carve; keep the first carve long
      // enough to matter (a branch of 3 cells or fewer is a visible nub and
      // costs the explorer nothing), else undo and probe again.
      // Half of the full-size branches are first tried on the route itself (more
      // choices for the player on the way), the rest anywhere the explorer goes.
      // A fork phase request spends an equal share of the remaining budget on each
      // fork; when the share is below a real branch (4 cells) the phase ends.
      let forkShare = 0;
      if (mode === 'branch' && forksRemaining > 0) {
        forkShare = Math.floor(wanted / forksRemaining);
        if (forkShare < 4) { forksRemaining = 0; } else { forkMode = true; }
      }
      const routeFirst = forkMode || (mode === 'branch' && (rand() % 4) !== 0);
      const usable = (cell: number, strict = routeFirst): boolean => (
        open[cell] === 1 && run.visited[cell] === 1 && cell !== startCell && cell !== goalCell && interior(cell)
        && (mode !== 'tip' || (openCount(cell) === 1 && run.onPath[cell] !== 1))
        && (!strict || run.onPath[cell] === 1)
      );
      const length = forkMode
        ? Math.min(routeBranch, forkShare, 4 + (rand() % Math.max(1, routeBranch - 3)))
        : (mode === 'branch' ? Math.min(wanted, branchLimit) : Math.max(1, Math.min(wanted, 12)));
      const minimum = mode === 'branch' ? Math.min(length, 4) : 1;
      for (let trial = 0; trial < 90 && edited.length === 0; trial += 1) {
        const strict = routeFirst && (forkMode || trial < 45);
        let chosen = rand() % size;
        if (!usable(chosen, strict)) { continue; }
        // Goal-side clustering: half the time keep the nearer of two probes.
        if ((rand() & 1) === 0) {
          const other = rand() % size;
          if (usable(other, strict) && dist2(other) < dist2(chosen)) { chosen = other; }
        }
        const startDir = rand() % 4;
        for (let k = 0; k < 4 && edited.length === 0; k += 1) {
          const dir = (startDir + k) % 4;
          const entry = chosen + step[dir]!;
          if (!interior(entry) || open[entry] === 1 || openCount(entry) !== 1) { continue; }
          if (run.onPath[chosen] === 1) {
            const next = run.pathNext[chosen]!;
            if (next < 0 || dist2(entry) >= dist2(next)) { continue; }
            // Double lure: the fork must also look closer to the START than the way back along
            // the route, so a solver working from the goal end is drawn into it as well.
            if (doubleLure) {
              let prev = -1;
              for (let q = 0; q < 4; q += 1) {
                const p = explorer.neighbors[(chosen * 4) + q]!;
                if (run.onPath[p] === 1 && run.pathNext[p] === chosen) { prev = p; }
              }
              if (prev >= 0 && dist2Start(entry) >= dist2Start(prev)) { continue; }
            }
          }
          const carved = carveBranch(chosen, dir, run.onPath[chosen] === 1 ? Math.min(length, routeBranch) : length);
          if (carved.length >= minimum) {
            edited = carved;
          } else {
            carved.forEach((cell) => { open[cell] = 0; });
          }
        }
      }
      // No dead-end tip to extend (a bare base): a switchback bump of depth gap/2
      // adds exactly the missing 2 per level of depth to the route instead.
      if (edited.length === 0 && mode === 'tip') {
        const gapBefore = windowGap(felt);
        bumped = tryBump(Math.max(1, Math.min(wanted, maxBumpDepth)), (next) => windowGap(next.steps) < gapBefore && pricedSavingsHold());
        if (bumped) { felt = run.steps; }
      }
    } else {
      mode = 'trim';
      let tip = -1;
      for (let probe = 0; probe < 80 && tip < 0; probe += 1) {
        const cell = rand() % size;
        if (open[cell] === 1 && run.visited[cell] === 1 && run.onPath[cell] !== 1 && onRoute[cell] !== 1
          && cell !== startCell && cell !== goalCell && interior(cell) && openCount(cell) === 1) {
          tip = cell;
        }
      }
      if (tip >= 0) {
        trimmed = trimTip(tip, Math.max(1, Math.ceil((-gap - overshoot) / 2)));
      }
    }
    let accepted = bumped;
    if (edited.length > 0 || trimmed.length > 0) {
      const next = evaluate();
      if (windowGap(next.steps) < windowGap(felt)) {
        accepted = true;
        run = next;
        felt = next.steps;
        if (edited.length > 0) {
          if (mode === 'branch') { branchesAdded += 1; }
          if (forkMode) { forksRemaining -= 1; forkFailures = 0; }
          edited.forEach((cell) => addedTiles.push(point(cell)));
        }
        trimmed.forEach((cell) => trimmedTiles.push(point(cell)));
        cellsTrimmed += trimmed.length;
      } else {
        edited.forEach((cell) => { open[cell] = 0; });
        trimmed.forEach((cell) => { open[cell] = 1; });
        // The rollback left the grid as `run` saw it; run arrays stay valid
        // only if nothing re-ran, so refresh them.
        run = evaluate();
      }
    }
    if (accepted) {
      failures = 0;
    } else {
      if (forkMode) {
        forkFailures += 1;
        if (forkFailures >= 12) { forksRemaining = 0; }
      }
      failures += 1;
      if (failures % 12 === 0) { branchLimit = Math.max(4, Math.floor(branchLimit / 2)); }
      if (failures >= failureCap) {
        capacityExhausted = gap > 0;
        break;
      }
    }
  }

  // ---- Lever 6: density fill (MAZER-GEN-007), run before the fringe so the fringe takes what is left ------
  // The straighter ladder needs fewer floor cells for the same felt number, which leaves long empty halls and
  // blank patches. Spend cells the explorer does not pay for: straight side branches (a branch of at most
  // FELT_VISION_CELLS cells is invisible to the explorer at a junction; a longer one is kept only when the explorer
  // never tries it before the goal). Two passes: (1) break every straight hall of HALL_MIN_CELLS cells or more
  // with a side branch near its middle, (2) fill toward the floor target, best blank patches first. Every branch is
  // verified by a re-run (felt steps exactly unchanged), a branch is never hung on a cell next to a dead-end tip
  // (that tip would become a one-tile stub), and a branch never turns, so the clutter measure cannot rise.
  const fillTarget = Math.max(0, Math.trunc(options.fillFloor ?? 0));
  const fillTiles: { x: number; y: number }[] = [];
  if (fillTarget > 0 && !hopeless && windowGap(felt) === 0 && run.reachedGoal) {
    const fillRand = createStream((seed ^ 0x3c6ef372) >>> 0);
    const landedSteps = felt;
    let floorNow = 0;
    for (let cell = 0; cell < size; cell += 1) { floorNow += open[cell]!; }
    let fillEvals = 0;
    // A host next to a dead-end tip would turn that tip into a one-tile stub (the host becomes a junction).
    const hostsATip = (cell: number): boolean => {
      for (let d = 0; d < 4; d += 1) {
        const next = explorer.neighbors[(cell * 4) + d]!;
        if (open[next] === 1 && next !== startCell && next !== goalCell && openCount(next) === 1) { return true; }
      }
      return false;
    };
    // Straight room ahead of (host, d): cells that can be carved in a line, each touching only the one before.
    const roomAhead = (host: number, d: number): number => {
      let room = 0;
      for (let cell = host + step[d]!; room < FILL_MAX_BRANCH && interior(cell) && open[cell] !== 1 && openCount(cell) === (room === 0 ? 1 : 0); cell += step[d]!) { room += 1; }
      return room;
    };
    // Try a straight branch off `host` toward `d`: longest first, then the explorer vision limit, then the
    // shortest legal one. Returns the cells added (0 when nothing was kept).
    const tryBranch = (host: number, d: number): number => {
      const entry = host + step[d]!;
      if (!interior(host) || open[host] !== 1 || host === startCell || host === goalCell || openCount(host) < 2 || hostsATip(host)) { return 0; }
      // No comb: another branch within FILL_SPACING cells along the same hall (on the entry row) rules this one out, so
      // the teeth are never evenly packed side by side.
      const along = d < 2 ? width : 1;
      for (let k = 2; k <= FILL_SPACING; k += 1) {
        if (open[entry + (k * along)] === 1 || open[entry - (k * along)] === 1) { return 0; }
      }
      const room = roomAhead(host, d);
      // Varied lengths (a seeded pick between the shortest legal branch and the room ahead), then the explorer vision
      // limit, then the shortest legal one.
      const picked = room > MIN_DEAD_END_BRANCH_CELLS ? MIN_DEAD_END_BRANCH_CELLS + (fillRand() % (room - MIN_DEAD_END_BRANCH_CELLS + 1)) : room;
      const lengths = [...new Set([picked, Math.min(room, FELT_VISION_CELLS), MIN_DEAD_END_BRANCH_CELLS])].filter((length) => length >= MIN_DEAD_END_BRANCH_CELLS && length <= room);
      for (const length of lengths) {
        if (fillEvals >= FILL_MAX_EVALS) { return 0; }
        const carved: number[] = [];
        for (let k = 0; k < length; k += 1) { const cell = entry + (k * step[d]!); open[cell] = 1; carved.push(cell); }
        fillEvals += 1;
        const after = evaluate();
        if (after.reachedGoal && after.steps === landedSteps) {
          carved.forEach((cell) => fillTiles.push(point(cell)));
          return length;
        }
        carved.forEach((cell) => { open[cell] = 0; });
      }
      return 0;
    };
    // ---- pass 1: break the straight halls ----------------------------------------------------------
    const inLine = (cell: number, axis: number): boolean => {
      const side = axis === 1 ? width : 1;
      return open[cell] === 1 && open[cell - axis] === 1 && open[cell + axis] === 1 && open[cell - side] !== 1 && open[cell + side] !== 1;
    };
    for (let round = 0; round < FILL_HALL_ROUNDS && fillEvals < FILL_MAX_EVALS; round += 1) {
      const halls: { cells: number[]; axis: number }[] = [];
      for (const axis of [1, width]) {
        const outer = axis === 1 ? height : width;
        const inner = axis === 1 ? width : height;
        for (let o = 1; o < outer - 1; o += 1) {
          let cells: number[] = [];
          for (let i = 0; i <= inner; i += 1) {
            const cell = axis === 1 ? (o * width) + i : (i * width) + o;
            if (i < inner && i > 0 && i < inner - 1 && inLine(cell, axis)) { cells.push(cell); continue; }
            if (cells.length >= HALL_MIN_CELLS) { halls.push({ cells, axis }); }
            cells = [];
          }
        }
      }
      if (halls.length === 0) { break; }
      let broke = 0;
      for (const hall of halls) {
        const middle = hall.cells.length >> 1;
        // From the middle outward: the break that leaves the two halves shortest.
        for (let offset = 0; offset < hall.cells.length; offset += 1) {
          const index = middle + ((offset & 1) === 0 ? offset >> 1 : -((offset + 1) >> 1));
          if (index < 2 || index > hall.cells.length - 3) { continue; }
          const host = hall.cells[index]!;
          const sides = hall.axis === 1 ? [2, 3] : [0, 1];
          const ordered = roomAhead(host, sides[0]!) >= roomAhead(host, sides[1]!) ? sides : [sides[1]!, sides[0]!];
          let done = false;
          for (const d of ordered) {
            const entry = host + step[d]!;
            if (!interior(entry) || open[entry] === 1 || openCount(entry) !== 1) { continue; }
            const added = tryBranch(host, d);
            if (added > 0) { floorNow += added; broke += 1; done = true; break; }
          }
          if (done || fillEvals >= FILL_MAX_EVALS) { break; }
        }
      }
      if (broke === 0) { break; }
    }
    // ---- pass 2: fill toward the floor target, the roomiest blank patches first -----------------------
    for (let round = 0; round < FILL_ROUNDS && floorNow < fillTarget && fillEvals < FILL_MAX_EVALS; round += 1) {
      const candidates: { key: number; score: number }[] = [];
      for (let host = 0; host < size; host += 1) {
        if (open[host] !== 1 || host === startCell || host === goalCell || !interior(host) || openCount(host) < 2 || hostsATip(host)) { continue; }
        for (let d = 0; d < 4; d += 1) {
          const entry = host + step[d]!;
          if (!interior(entry) || open[entry] === 1 || openCount(entry) !== 1) { continue; }
          const room = roomAhead(host, d);
          if (room < MIN_DEAD_END_BRANCH_CELLS) { continue; }
          candidates.push({ key: (host * 4) + d, score: (room * 4) + (fillRand() % 3) });
        }
      }
      candidates.sort((left, right) => (right.score - left.score) || (left.key - right.key));
      let progressed = false;
      for (const candidate of candidates) {
        if (floorNow >= fillTarget || fillEvals >= FILL_MAX_EVALS) { break; }
        const added = tryBranch(candidate.key >> 2, candidate.key & 3);
        if (added > 0) { floorNow += added; progressed = true; }
      }
      if (!progressed) { break; }
    }
    run = evaluate();
    felt = run.steps;
  }

  // ---- Lever 3: fringe (zero-felt-cost side stubs) ------------------------------------
  // Only on a landed maze. Candidates are (host, direction) pairs: a corridor or junction cell
  // (never a tip, the start or the goal) and an interior wall cell next to it whose only open
  // neighbour is the host. Visited in a seeded shuffle, two passes (stubs of up to 3, then 2
  // cells) so the pockets the longer stubs left are still filled. A stub is NEVER shorter than
  // MIN_DEAD_END_BRANCH_CELLS (the one-tile stub rule, MAZER-GEN-004): the cut that makes the
  // count exact never leaves one cell owed (it takes one more or one fewer), and a stub that
  // came out one cell long is not kept. A stub is kept only when the explorer reaches the goal
  // in exactly the same number of steps, so the landed felt value is untouched. When the pockets
  // cannot hold the last cells (only one cell owed, or no 2-cell pocket left), they are laid on
  // the end of an existing short dead-end branch instead (at most FELT_VISION_CELLS long after).
  const fringeWanted = Math.max(0, Math.trunc(options.fringeCells ?? 0));
  const fringeTiles: { x: number; y: number }[] = [];
  let fringePlaced = 0;
  if (fringeWanted > 0 && !hopeless && windowGap(felt) === 0) {
    const fringeRand = createStream((seed ^ 0x2f6b1d93) >>> 0);
    const landedSteps = felt;
    const passes = FELT_VISION_CELLS - MIN_DEAD_END_BRANCH_CELLS + 1;
    for (let pass = 0; pass < passes && fringeWanted - fringePlaced >= MIN_DEAD_END_BRANCH_CELLS; pass += 1) {
      const longest = FELT_VISION_CELLS - pass;
      const candidates: number[] = [];
      for (let cell = 0; cell < size; cell += 1) {
        if (open[cell] !== 1 || cell === startCell || cell === goalCell || !interior(cell) || openCount(cell) < 2) { continue; }
        for (let d = 0; d < 4; d += 1) {
          const entry = cell + step[d]!;
          if (interior(entry) && open[entry] !== 1 && openCount(entry) === 1) { candidates.push((cell * 4) + d); }
        }
      }
      for (let index = candidates.length - 1; index > 0; index -= 1) {
        const other = fringeRand() % (index + 1);
        const held = candidates[index]!;
        candidates[index] = candidates[other]!;
        candidates[other] = held;
      }
      for (const candidate of candidates) {
        const owed = fringeWanted - fringePlaced;
        if (owed < MIN_DEAD_END_BRANCH_CELLS) { break; }
        const host = candidate >> 2;
        const dir = candidate & 3;
        const entry = host + step[dir]!;
        // An earlier stub of this pass may have used the pocket.
        if (!interior(entry) || open[entry] === 1 || openCount(entry) !== 1 || openCount(host) < 2) { continue; }
        let wanted = Math.min(owed, MIN_DEAD_END_BRANCH_CELLS + (fringeRand() % (longest - MIN_DEAD_END_BRANCH_CELLS + 1)));
        // Never leave a single cell owed: that cell could only become a one-tile stub.
        if (owed - wanted === 1) { wanted = wanted < longest ? wanted + 1 : wanted - 1; }
        const chain: number[] = [entry];
        open[entry] = 1;
        // Straight on while the wall allows, else a turn (either side, seeded): a bent stub fits the
        // L-shaped pockets a straight one cannot, which the 2-cell minimum would otherwise waste.
        let heading = dir;
        while (chain.length < wanted) {
          const tail = chain[chain.length - 1]!;
          const turnFirst = fringeRand() % 2;
          const headings = [heading, (heading < 2 ? 2 : 0) + turnFirst, (heading < 2 ? 2 : 0) + (1 - turnFirst)];
          let grew = false;
          for (const nextHeading of headings) {
            const next = tail + step[nextHeading]!;
            if (!interior(next) || open[next] === 1 || openCount(next) !== 1) { continue; }
            open[next] = 1;
            chain.push(next);
            heading = nextHeading;
            grew = true;
            break;
          }
          if (!grew) { break; }
        }
        const after = chain.length >= MIN_DEAD_END_BRANCH_CELLS ? evaluate() : null;
        if (after !== null && after.reachedGoal && after.steps === landedSteps) {
          fringePlaced += chain.length;
          chain.forEach((cell) => fringeTiles.push(point(cell)));
        } else {
          chain.forEach((cell) => { open[cell] = 0; });
        }
      }
    }
    // Cells still owed (a single one, or pockets that ran out): extend short dead-end branches
    // that already exist, a branch never going past FELT_VISION_CELLS cells. Branches of one cell
    // (a stub the lever below would have to fix anyway) are taken first.
    for (let round = 0; round < 6 && fringePlaced < fringeWanted; round += 1) {
      const tips: number[] = [];
      for (let cell = 0; cell < size; cell += 1) {
        if (!interior(cell) || onRoute[cell] === 1) { continue; }
        const probe = probeDeadEndBranch(open, explorer.neighbors, cell, startCell, goalCell);
        if (probe !== null && probe.length < FELT_VISION_CELLS) { tips.push(cell); }
      }
      for (let index = tips.length - 1; index > 0; index -= 1) {
        const other = fringeRand() % (index + 1);
        const held = tips[index]!;
        tips[index] = tips[other]!;
        tips[other] = held;
      }
      const ranked = tips
        .map((tip) => ({ tip, length: probeDeadEndBranch(open, explorer.neighbors, tip, startCell, goalCell)!.length }))
        .sort((left, right) => left.length - right.length);
      let progressed = false;
      for (const { tip } of ranked) {
        if (fringePlaced >= fringeWanted) { break; }
        for (let k = 0; k < 4; k += 1) {
          const cell = tip + step[k]!;
          if (!interior(cell) || open[cell] === 1 || openCount(cell) !== 1) { continue; }
          open[cell] = 1;
          const after = evaluate();
          if (after.reachedGoal && after.steps === landedSteps) {
            fringePlaced += 1;
            fringeTiles.push(point(cell));
            progressed = true;
            break;
          }
          open[cell] = 0;
        }
      }
      if (!progressed) { break; }
    }
    run = evaluate();
    felt = run.steps;
  }
  const fringeShortfall = fringeWanted > 0 ? fringeWanted - fringePlaced : 0;

  // ---- Lever 5: no one-tile stubs (MAZER-GEN-004) ------------------------------------------
  // The rule: no dead-end branch shorter than MIN_DEAD_END_BRANCH_CELLS (legacyMazeStubs.ts). The
  // base maze, the trims of lever 2 and the fringe's own pockets leave 1-cell nubs; each is
  // lengthened by one cell where the wall has room, else walled up, and kept only when the landed
  // felt number is exactly unchanged. A stub neither move can fix counts as stubRemaining and
  // keeps the maze off the window (the selection then restarts, tries the next base, and only as
  // a last resort assembleTunedMaze walls the leftover tips up). A maze without a stub is not
  // touched and draws nothing from any stream, so it is byte-identical to before the rule.
  let stubLengthened: { x: number; y: number }[] = [];
  let stubRemoved: { x: number; y: number }[] = [];
  let stubRemaining = 0;
  if (run.reachedGoal) {
    const stubContext = { open, neighbors: explorer.neighbors, startCell, goalCell };
    if (countStubTips(stubContext) > 0) {
      const landedSteps = run.steps;
      const fixed = fixOneTileStubs({
        ...stubContext,
        step,
        interior,
        rand: createStream((seed ^ 0x6a09e667) >>> 0),
        verify: () => {
          const after = evaluate();
          return after.reachedGoal && after.steps === landedSteps;
        }
      });
      stubLengthened = fixed.lengthened.map(point);
      stubRemoved = fixed.removed.map(point);
      stubRemaining = fixed.remaining;
      run = evaluate();
      felt = run.steps;
    }
  }

  // ---- Reverse felt (lever 4's check) --------------------------------------------------
  // The explorer run from the goal to the start on the finished grid, priced like the forward
  // number (loop and wrap savings are the same shortest-route savings in either direction).
  // Measured on every tune (one run, about 20 microseconds); enforced only with a floor.
  let reverseFelt = 0;
  if (run.reachedGoal) {
    const backward = explorer.run(open, goalCell, startCell);
    reverseFelt = backward.reachedGoal ? backward.steps - total() : 0;
    run = evaluate();
  }
  const reverseShortfall = reverseFloor > 0 ? Math.max(0, reverseFloor - reverseFelt) : 0;

  // Last resort of the floor-island rule: nothing above leaves floor the start cannot reach (expected 0).
  const islandCellsForced = fillUnreachableCells(open, explorer.neighbors, startCell).length;

  const grid: boolean[][] = currentGrid();
  // MAZER-GEN-024: the priced gate must still cost what it was priced at on the finished grid (a lever that
  // moves a route after pricing would otherwise leave the landed number off). A miss counts as window
  // distance, so the restarts and then the next base are tried.
  const gateShortfall = pricedBleedGates.length > 0 && options.bleedGatePrice !== undefined
    ? Math.abs(Math.min(priced(wrapSaving, wrapPercent), priced(Math.trunc(options.bleedGatePrice(grid, pricedBleedGates).penalty), wrapPercent)) - gatePenalty)
    : 0;
  return {
    grid,
    felt,
    target,
    onTarget: windowGap(felt) === 0 && gateShortfall === 0 && fringeShortfall === 0 && reverseShortfall === 0 && stubRemaining === 0,
    routeLength,
    bumps,
    branchesAdded,
    cellsTrimmed,
    addedTiles,
    trimmedTiles,
    cyclesBroken: brokenCells.length,
    loops: loopRecords,
    loopSaving,
    wrapSaving,
    gatePenalty,
    pricedBleedGates,
    pricedBleedGate: pricedBleedGates[0] ?? null,
    baseTarget,
    loopDiagnostics,
    // Connector cells still open at the end (a later switchback bump can close one).
    loopTiles: loopTiles.filter((tile) => open[(tile.y * width) + tile.x] === 1),
    fringeTiles,
    fringeShortfall,
    fillTiles,
    stubLengthened,
    stubRemoved,
    stubRemaining,
    islandCellsDropped,
    islandCellsForced,
    reverseFelt,
    reverseShortfall,
    stretchTiles,
    stretchRemovedTiles,
    capacityExhausted,
    evals,
    windowDistance: windowGap(felt) + gateShortfall + fringeShortfall + reverseShortfall + stubRemaining,
    tieDeviationPercent: run.reachedGoal ? measureTieDeviationPercent(explorer, open, startCell, goalCell, felt) : 0,
    hopeless
  };
};

// Cheap restarts from the untouched base with another deterministic stream (a
// pass costs about a millisecond, far less than building another base maze). The
// first pass that lands wins; otherwise the closest one is returned.
export const tuneMazeFeltToTarget = (
  maze: FeltTuningMaze,
  target: number,
  seed: number,
  options: FeltTuningOptions = {}
): FeltTuningResult => {
  let best: FeltTuningResult | null = null;
  const attempts = Math.max(1, Math.trunc(options.attempts ?? FELT_TUNING_ATTEMPTS));
  for (let attempt = 0; attempt < attempts; attempt += 1) {
    const result = tuneOnce(maze, target, (Math.imul(seed >>> 0, 0x2545f491) + Math.imul(attempt, 0x9e3779b1)) >>> 0, options);
    // Closer to the window wins; among landed mazes the one whose number is least a coin flip.
    if (best === null
      || result.windowDistance < best.windowDistance
      || (result.windowDistance === best.windowDistance && result.tieDeviationPercent < best.tieDeviationPercent)) {
      best = result;
    }
    if (result.hopeless) { break; }
    if (result.onTarget && result.tieDeviationPercent <= FELT_TIE_DEVIATION_LIMIT_PERCENT) { break; }
    // A plain maze has no tie to flip: do not spend restarts on it.
    if (result.onTarget && result.loops.length === 0) { break; }
  }
  return best!;
};
