import {
  BLEED_DEFAULT_MAX_SINGLE_SAVING_RATIO,
  BLEED_DEFAULT_MIN_ROUTE_RATIO,
  BLEED_LADDER_MAX_SINGLE_SAVING_RATIO,
  BLEED_LADDER_MIN_ROUTE_RATIO,
  BLEED_LADDER_MIN_SEPARATION,
  BLEED_TARGET_SAVING_RATIO,
  DEFAULT_MIN_SEPARATION,
  enforceBleedPathLimits,
  listBleedPaths,
  measureBleedShortestSteps,
  resolveBleedAxisCap
} from './legacyBleedPaths';
import { isLegacyBleedGateCellHidden, type LegacyBleedGate } from './legacyBleedGateState';
import { clampInteger } from './legacyDefaults';
import { isCellInHudKeepOut, normalizeLegacyHudKeepOut, type LegacyHudCellRect } from './legacyHudKeepOut';
import { LAST_BUDGET_LEVEL } from './legacyGeometryBudget';
import { fillFloorIslands } from './legacyMazeIslands';
import type { LegacyStaircaseStats } from './legacyMazeStaircase';
import { resolveLegacyMenuSnapshotBlueprint } from './legacyMenuSnapshot';
import { legacyTuning } from '../config/tuning';

export interface LegacyPoint {
  x: number;
  y: number;
}

export type LegacyGridGraphPolicy = 'direct-floor' | 'playable-wrap-aware';

export interface LegacyShortestPathResult {
  found: boolean;
  path: LegacyPoint[];
  policy: LegacyGridGraphPolicy;
  stepCount: number | null;
}

export interface LegacyCompletedRouteAudit {
  actualStepCount: number;
  firstIllegalStepIndex: number | null;
  lowerBoundSatisfied: boolean;
  playableShortestPathFound: boolean;
  playableShortestStepCount: number | null;
  startsAtMazeStart: boolean;
  endsAtMazeGoal: boolean;
  validCompletedRoute: boolean;
}

export interface LegacyWrapTopologyAxisDiagnostics {
  endpointCount: number;
  pairCount: number;
  required: boolean;
  requiredSatisfied: boolean;
  unpairedEndpoints: LegacyPoint[];
}

export interface LegacyWrapTopologyDiagnostics {
  contractVersion: 'legacy-wrap-topology-v1';
  decorativeCutoutCandidates: LegacyPoint[];
  decorativeCutoutPolicy: 'renderer-mask-owned';
  directShortestStepCount: number | null;
  graphPolicy: 'playable-wrap-aware';
  graphTopologyValid: boolean;
  horizontal: LegacyWrapTopologyAxisDiagnostics;
  inwardDisconnectedEndpoints: LegacyPoint[];
  cornerBorderFloors: LegacyPoint[];
  playableShortcutDelta: number | null;
  playableShortestStepCount: number | null;
  solutionPathPolicy: 'direct-floor';
  solutionRouteAudit: LegacyCompletedRouteAudit;
  vertical: LegacyWrapTopologyAxisDiagnostics;
}

export interface LegacyMazeGenerationProfile {
  borderFeederTargetPerSide: number | null;
  checkpointCountMultiplier: number;
  // Bypasses the multiplier formula entirely when set, so very-low difficulty
  // bands (e.g. a single-leg "straight line" tutorial maze) aren't at the
  // mercy of checkpointCountMultiplier's 0.2 floor, which alone can never
  // produce fewer than several checkpoints on a real-sized board.
  checkpointCountOverride: number | null;
  // Set only on profiles produced by the geometry budget ladder
  // (legacyGeometryBudget.ts, levels 2..LAST_BUDGET_LEVEL). It does not change
  // how a single maze is carved; it tells the runtime selection to gate
  // candidates against that level's baked proxy target instead of the
  // target-complexity search. Absent for every other profile.
  geometryBudgetLevel?: number;
  // Post-carve cap on dead-end tile count; null leaves dead ends fully
  // emergent (today's behavior). When set, excess dead-end leaves are pruned
  // back (never touching the solution path), which also collapses most of
  // the junctions those leaves hung off of as a side effect.
  maxDeadEndCount: number | null;
  // Optional layout override. Undefined (the default for every band except
  // the Level 1 tutorial) keeps the checkpoint random-walk builder exactly as
  // before. 'corridor' bypasses the builder and emits one deterministic,
  // seed-independent straight line: a single floor run on the center row
  // inside an all-wall border ring, start at one end and goal at the other.
  layout?: 'corridor';
  // MAZER-GEN-021: when set (1..4), the carve is a planned JOURNEY instead of a random walk to random
  // checkpoints: the start sits in one end band of the board's long axis, the goal in the opposite end band
  // (far apart, on opposite halves of the cross axis), and this many legs of a serpentine route join them
  // (legs 1 = a direct run, more legs = a longer winding walk with a turn at every waypoint). Absent (the default) keeps the legacy random checkpoints and the 1.5x floor exactly.
  journeyLegs?: number;
  // MAZER-GEN-021: true keeps the random checkpoint walk (dense, many branches: the main-menu attract loop) but
  // starts it in one end band of the board's long axis, so the longest-path tip it ends on is far away. Ignored
  // when journeyLegs is set (the journey plan then owns the start too).
  journeyStart?: boolean;
  // MAZER-L8: 'least-saving' picks each mandatory bleed-off line by trial (the line whose wrap saves a
  // modest share of the shortest route) instead of the carve-cost pick. Absent keeps the seeded pick exactly.
  bleedPlacement?: 'least-saving';
  // Wrap ladder (legacyWrapLadder.ts, Zac's pick 11B): the wraps this base asks for per axis (0..2 each). When an
  // axis asks for 2, its two borders get two feeder openings each (the second wrap's candidates) and the bleed limits
  // keep up to the asked count on that axis under the ladder's looser limits (legacyBleedPaths.ts). The mandatory
  // connection of an axis still follows requiredOppositeBorderConnections, which the selection keeps consistent.
  // Absent keeps the stock caps, feeders and limits exactly.
  wrapShape?: { horizontal: number; vertical: number };
  // Wrap ladder: the player's real level (the completion ordinal), which keeps counting past LAST_BUDGET_LEVEL where
  // geometryBudgetLevel stops. It keys the wrap and Switch ladder and the Switch cadence; absent = geometryBudgetLevel.
  wrapLadderLevel?: number;
  // MAZER-UI-098: the smallest grid axis for this board (15..25). Absent keeps the floor of 25. Set only by the
  // play surface under size rules 2 and 3 (same ramp), whose early boards are smaller than 25 on their short axis.
  minGridAxis?: number;
  // MAZER-UI-098: true scales a ladder level's felt targets with the board past the reference board
  // (legacyGeometryBudget.ts, resolveGeometryBudgetBoardFeltPermille). Set only on size-rule-2 play profiles,
  // whose late boards outgrow the board the felt ladder was calibrated on. Absent keeps every target exactly.
  feltScalesWithBoard?: true;
  // MAZER-UI-101: extra grid cells (even counts, so every axis stays odd) added to the grid the scale and aspect
  // ratio resolve to, so a play board fills the screen height (legacyBoardFullHeight.ts picks them from the
  // real layout). Absent or 0/0 keeps the grid exactly.
  gridGrowth?: { rows: number; cols: number };
  // HUD keep-out (2026-12-10): the board cells the in-game HUD (Menu icon, key counter) covers on the play screen, as cell
  // rectangles resolved from the real layout (render/hudKeepOutFootprint.ts). The start, the end star and the keys stay
  // out from under it: only a collision re-picks, so a maze whose tiles are clear is byte-identical. Absent keeps every
  // maze exactly (menu demo, previews, scripts without a screen).
  hudKeepOut?: readonly LegacyHudCellRect[];
  // Replaces the hardcoded lower clamp of 4 on requestedCheckpoints so low
  // bands can request as few as 1.
  minCheckpoints: number;
  requiredOppositeBorderConnections: {
    horizontal: boolean;
    vertical: boolean;
  };
  routeQualityReinforcementMultiplier: number;
  shortcutCountMultiplier: number;
  // 0-1 chance, evaluated at every forward carving step, of continuing in the
  // previous step's direction instead of the normal goal-seeking/random
  // selector shuffle. The base path builder has no notion of heading at all
  // (see findLegacyNextTile), so this is the only lever that makes corridors
  // read as "straight" rather than constantly zig-zagging.
  straightnessBias: number;
}

export interface LegacyMazeSearchDiagnostics {
  contractVersion: 'legacy-maze-search-workspace-v1';
  normalizerCandidateAudits: number;
  normalizerCandidateVisitedCells: number;
  normalizerFallbackAudits: number;
  normalizerFallbackVisitedCells: number;
  normalizerPasses: number;
  routeQualityEdgeAudits: number;
  routeQualityMeasurements: number;
  routeQualityVisitedCells: number;
  workspaceAllocations: 1;
  workspaceCellCapacity: number;
}

export interface LegacyMazeSnapshot {
  source: 'menu-snapshot' | 'menu-generated' | 'play-generated';
  width: number;
  height: number;
  grid: boolean[][];
  start: LegacyPoint;
  goal: LegacyPoint;
  solutionPath: LegacyPoint[];
  seed: number;
  // The HUD footprint this maze was built to keep its start, end star and keys out from under (the profile's, carried
  // so the key placers read the same cells). Absent = none.
  hudKeepOut?: readonly LegacyHudCellRect[];
  wrapTopologyDiagnostics?: LegacyWrapTopologyDiagnostics;
  generationBuildTrace?: {
    checkpointTiles: LegacyPoint[];
    deadEndPrunedTiles: LegacyPoint[];
    // Decoy branches the progression tuning stage added / pruned after the
    // carve (legacyMazeDecoyTuning.ts); absent unless that stage changed the grid.
    decoyPrunedTiles?: LegacyPoint[];
    decoyTiles?: LegacyPoint[];
    finalGoal: LegacyPoint;
    pathTiles: LegacyPoint[];
    reinforcementShortcutTiles: LegacyPoint[];
    shortcutTiles: LegacyPoint[];
    sourceGoal: LegacyPoint;
    start: LegacyPoint;
  };
  pathBuilderStats?: {
    acceptedCheckpoints: number;
    backtracks: number;
    deterministicSafetyStart: boolean;
    exhaustedCheckpoints: boolean;
    longestPathLength: number;
    pathTiles: number;
    requestedCheckpoints: number;
    topology: 'legacy-checkpoint-path-builder';
    wallArrayEntries: number;
  };
  playableTopologyStats?: {
    disconnectedComponentsPruned: number;
    disconnectedFloorTilesPruned: number;
    goalRebasedToFarthestReachableFloor: boolean;
    originalGoalDistance: number | null;
    reachableFloors: number;
    resolvedGoalDistance: number;
  };
  routeQualityStats?: {
    bypassableRouteBands: number;
    bypassableSolutionEdges: number;
    meaningfulBypassableRouteBands: number;
    meaningfulBypassableSolutionEdges: number;
    minimumMeaningfulDetour: number;
    routeQuality: 'single-route' | 'multi-route';
    sampledSolutionEdges: number;
  };
  shortcutsCreated?: number;
  // Loops (multiple routes) the felt tuner carved: absent for a single-route maze.
  // Counts by kind and the connector cells they added (legacyMazeLoops.ts).
  loopStats?: {
    alternates: number;
    cells: number;
    decoys: number;
    // Steps the loops give back to a player who knows the map (priced into the felt target).
    saved: number;
    shortcuts: number;
  };
  // Wrap corridors a ladder maze was built with (its base profile's required opposite-border
  // connections) and the steps they give back to a player who knows the map (priced into the
  // felt target like a loop saving, legacyMazeFeltTuning.ts). Absent for a plain base.
  wrapStats?: {
    rungs: number;
    saved: number;
  };
  // MAZER-L10: bleed gates (legacyBleedGates.ts). Each hides one bleed-off path until the player passes
  // over its gate tile; the grid keeps the path open (the runtime hides it, legacyBleedGateState.ts).
  // Absent on a level without a gate.
  bleedGates?: LegacyBleedGate[];
  // Zero-felt-cost side-stub cells of a level past the felt saturation (legacyGeometryBudget.ts,
  // fringe): the second, strictly ordered half of the ladder there. Absent below it.
  fringeStats?: {
    cells: number;
  };
  // MAZER-GEN-020 (flagged prototype): what the staircase pass re-laid. Absent unless the flag is on.
  staircaseStats?: LegacyStaircaseStats;
  // One-tile stub rule (legacyMazeStubs.ts, MAZER-GEN-004): how the ladder tuner cleared the dead-end
  // nubs it was left with: cells opened to lengthen a stub to MIN_DEAD_END_BRANCH_CELLS, tips walled
  // up, and tips walled up unverified as the last resort (forced). Absent when the maze had none.
  stubStats?: {
    lengthened: number;
    removed: number;
    forced: number;
    // Menu demo post-pass only (legacyMazeStubPass.ts): start or goal nubs moved one cell onto their host.
    relocated?: number;
  };
  // Floor-island rule (legacyMazeIslands.ts, MAZER-GEN-005): floor tiles the start cannot reach were walled
  // up. base = cells walled at the end of the base build (a wrap spoke that could not join the maze);
  // dropped = cells a ceiling-dropped loop connector orphaned (stretch detours hung on it); forced =
  // cells the last-resort sweep at the end of the tune walled up (expected 0). Absent when none.
  islandStats?: {
    base: number;
    dropped: number;
    forced: number;
  };
  // Reverse-solve resistance of a ladder maze (legacyGeometryBudget.ts, the double lure): the felt
  // explorer run from the goal to the start, minus the priced savings, and the floor of the level
  // it was held to (reverseFelt >= floor). Present on every budget-ladder maze (levels 2 and up).
  reverseStats?: {
    reverseFelt: number;
    floor: number;
  };
  shortcutStats?: {
    requested: number;
    attempts: number;
    wallArrayEntries: number;
    uniqueWallCandidates: number;
    created: number;
    exhaustedWallArray: boolean;
    qualityReinforcementBudget?: number;
    qualityReinforcementAttempts?: number;
    qualityReinforcementCreated?: number;
  };
  generation?: {
    budget: {
      checkpointCount: number;
      checkpointModifier: number;
      scale: number;
      shortcutCount: number;
      shortcutCountModifier: number;
      shortcutStageEnabled: boolean;
    };
    buildKind: 'menu-snapshot' | 'menu-generated' | 'play-generated';
    executionPlan: Array<{
      advancesToStageId: number | null;
      batchSize: number | null;
      batchUnit: 'checkpoint-passes' | 'path-tiles' | 'rows' | 'shortcut-attempts' | null;
      completionSignal:
        | 'grid-spawn-complete'
        | 'checkpoint-budget-exhausted'
        | 'path-array-exhausted'
        | 'shortcut-budget-exhausted'
        | 'draw-iteration-complete'
        | 'player-finalized'
        | 'menu-reset-delay-rearmed'
        | 'play-reset-template-return';
      executionKind: 'checkpoint-pass' | 'finalize-state' | 'full-stage' | 'path-batch' | 'reset-branch' | 'row-slice' | 'shortcut-attempt';
      id: number;
      name: 'CreateGrid' | 'CreatePath' | 'CreateShortCuts' | 'Draw' | 'Finalize' | 'MapPath' | 'Reset';
      skipToStageIdWhenDisabled: number | null;
    }>;
    gate: {
      armsDelayStartOnQueue: boolean;
      consumesWhileInitialized: boolean;
      consumesWhileUninitialized: boolean;
      entryStageId: number;
      initializedResetBypassesDelayGate: boolean;
      levelBuildingDelayDurationMs: number | null;
      levelBuildingDelayDurationSource: 'legacy-variable-unrecovered';
      requiresLevelBuildingDelayStartedFlag: boolean;
      requiresLevelBuildingStartTime: boolean;
      resetsLevelBuildingTimerAfterConsume: boolean;
      waitsForLevelBuildingDelay: boolean;
    };
    profile?: LegacyMazeGenerationProfile;
    processStageIds: number[];
    selection?: {
      adaptiveRetryCandidateCount: number;
      adaptiveRetryScale: number | null;
      adaptiveRetryUsed: boolean;
      allCandidatesOverTarget: boolean;
      allCandidatesUnderTarget: boolean;
      candidateCount: number;
      candidateComplexityMax: number;
      candidateComplexityMin: number;
      delivery: 'under-target' | 'on-target' | 'over-target';
      difference: number;
      initialWindowOverTarget: boolean;
      initialWindowUnderTarget: boolean;
      measuredComplexity: number;
      pressureRetryCandidateCount: number;
      pressureRetryUsed: boolean;
      searchedCandidateCount: number;
      selectedDistance: number;
      selectedSeed: number;
      targetComplexity: number;
      tolerance: number;
    };
    stageCursor: {
      completionSignal:
        | 'grid-spawn-complete'
        | 'checkpoint-budget-exhausted'
        | 'path-array-exhausted'
        | 'shortcut-budget-exhausted'
        | 'draw-iteration-complete'
        | 'player-finalized'
        | 'menu-reset-delay-rearmed'
        | 'play-reset-template-return';
      currentStageId: number;
      phase: 'queued-entry' | 'consumed-finalized' | 'reset-branch';
      previousStageIds: number[];
      processComplete: boolean;
      remainingStageIds: number[];
    };
  };
}

const LEGACY_MIN_SCALE = 25;
// MAZER-UI-098: the smallest grid axis. Every board keeps the old floor of 25 per axis (LEGACY_MIN_SCALE)
// unless its generation profile carries minGridAxis: size rules 2 and 3 (the zoomed-in early play levels, level 1 at
// scale 22, about 15 x 31 on a phone) sets 15. Rule-1 boards and every profile without the field generate
// exactly the grids they did before.
export const LEGACY_MIN_GRID_AXIS = 15;
export const LEGACY_DEFAULT_MIN_GRID_AXIS = LEGACY_MIN_SCALE;
const resolveMinGridAxis = (minAxis: number | undefined): number => (
  typeof minAxis === 'number' && Number.isFinite(minAxis)
    ? clampInteger(minAxis, LEGACY_MIN_GRID_AXIS, LEGACY_DEFAULT_MIN_GRID_AXIS)
    : LEGACY_DEFAULT_MIN_GRID_AXIS
);
// MAZER-UI-101: growth counts are whole even numbers (an odd count would make an axis even, and the generator
// drops one cell off an even axis) clamped to 0..LEGACY_GRID_GROWTH_MAX; null when neither axis grows.
export const LEGACY_GRID_GROWTH_MAX = 60;
const resolveGridGrowth = (growth: { rows?: number; cols?: number } | undefined): { rows: number; cols: number } | null => {
  const axis = (value: number | undefined): number => (
    typeof value === 'number' && Number.isFinite(value)
      ? Math.floor(clampInteger(value, 0, LEGACY_GRID_GROWTH_MAX) / 2) * 2
      : 0
  );
  const rows = axis(growth?.rows);
  const cols = axis(growth?.cols);
  return rows > 0 || cols > 0 ? { rows, cols } : null;
};
// Wrap ladder: 0..2 wraps per axis; null when the shape asks for none.
const resolveWrapShape = (shape: { horizontal?: number; vertical?: number } | undefined): { horizontal: number; vertical: number } | null => {
  const axis = (value: number | undefined): number => (
    typeof value === 'number' && Number.isFinite(value) ? clampInteger(value, 0, 2) : 0
  );
  const horizontal = axis(shape?.horizontal);
  const vertical = axis(shape?.vertical);
  return horizontal > 0 || vertical > 0 ? { horizontal, vertical } : null;
};
export const LEGACY_JOURNEY_MAX_LEGS = 4;
const LEGACY_MAX_SCALE = 150;
const LEGACY_MENU_MIN_SHORTCUT_COUNT = 6;
const DEFAULT_LEGACY_MAZE_GENERATION_PROFILE: LegacyMazeGenerationProfile = {
  borderFeederTargetPerSide: null,
  checkpointCountMultiplier: 1,
  checkpointCountOverride: null,
  maxDeadEndCount: null,
  minCheckpoints: 4,
  requiredOppositeBorderConnections: {
    horizontal: true,
    vertical: true
  },
  routeQualityReinforcementMultiplier: 1,
  shortcutCountMultiplier: 1,
  straightnessBias: 0
};

export const normalizeLegacyMazeGenerationProfile = (
  profile?: Partial<LegacyMazeGenerationProfile> | null
): LegacyMazeGenerationProfile => ({
  borderFeederTargetPerSide: profile?.borderFeederTargetPerSide === null || profile?.borderFeederTargetPerSide === undefined
    ? DEFAULT_LEGACY_MAZE_GENERATION_PROFILE.borderFeederTargetPerSide
    : clampInteger(profile.borderFeederTargetPerSide, 0, 8),
  checkpointCountMultiplier: Math.max(0.2, Math.min(1.6, profile?.checkpointCountMultiplier ?? DEFAULT_LEGACY_MAZE_GENERATION_PROFILE.checkpointCountMultiplier)),
  checkpointCountOverride: profile?.checkpointCountOverride === null || profile?.checkpointCountOverride === undefined
    ? DEFAULT_LEGACY_MAZE_GENERATION_PROFILE.checkpointCountOverride
    : clampInteger(profile.checkpointCountOverride, 1, 400),
  maxDeadEndCount: profile?.maxDeadEndCount === null || profile?.maxDeadEndCount === undefined
    ? DEFAULT_LEGACY_MAZE_GENERATION_PROFILE.maxDeadEndCount
    : clampInteger(profile.maxDeadEndCount, 0, 999),
  // Only materialised when set, so every non-corridor profile keeps its
  // exact prior shape (no `layout` key at all).
  ...(profile?.layout === 'corridor' ? { layout: 'corridor' as const } : {}),
  // Same rule: only materialised for a valid budget level (2..LAST_BUDGET_LEVEL).
  ...(
    typeof profile?.geometryBudgetLevel === 'number'
    && Number.isInteger(profile.geometryBudgetLevel)
    && profile.geometryBudgetLevel >= 2
    && profile.geometryBudgetLevel <= LAST_BUDGET_LEVEL
      ? { geometryBudgetLevel: profile.geometryBudgetLevel }
      : {}
  ),
  // Same rule: only materialised for a valid journey leg count.
  ...(
    typeof profile?.journeyLegs === 'number' && Number.isInteger(profile.journeyLegs)
    && profile.journeyLegs >= 1 && profile.journeyLegs <= LEGACY_JOURNEY_MAX_LEGS
      ? { journeyLegs: profile.journeyLegs }
      : {}
  ),
  ...(profile?.journeyStart === true ? { journeyStart: true } : {}),
  ...(profile?.bleedPlacement === 'least-saving' ? { bleedPlacement: 'least-saving' as const } : {}),
  // Same rule: only materialised when it asks for a wrap, so every other profile keeps its exact prior shape.
  ...(resolveWrapShape(profile?.wrapShape) !== null ? { wrapShape: resolveWrapShape(profile?.wrapShape)! } : {}),
  ...(
    typeof profile?.wrapLadderLevel === 'number' && Number.isInteger(profile.wrapLadderLevel) && profile.wrapLadderLevel >= 2
      ? { wrapLadderLevel: profile.wrapLadderLevel }
      : {}
  ),
  // Same rule: only materialised below the default floor, so every other profile keeps its exact prior shape.
  ...(
    typeof profile?.minGridAxis === 'number' && resolveMinGridAxis(profile.minGridAxis) < LEGACY_DEFAULT_MIN_GRID_AXIS
      ? { minGridAxis: resolveMinGridAxis(profile.minGridAxis) }
      : {}
  ),
  ...(profile?.feltScalesWithBoard === true ? { feltScalesWithBoard: true as const } : {}),
  // Same rule: only materialised when it grows the grid, so every other profile keeps its exact prior shape.
  ...(resolveGridGrowth(profile?.gridGrowth) !== null ? { gridGrowth: resolveGridGrowth(profile?.gridGrowth)! } : {}),
  // Same rule: only materialised when the screen has a footprint to keep clear.
  ...(normalizeLegacyHudKeepOut(profile?.hudKeepOut) !== null ? { hudKeepOut: normalizeLegacyHudKeepOut(profile?.hudKeepOut)! } : {}),
  minCheckpoints: clampInteger(profile?.minCheckpoints ?? DEFAULT_LEGACY_MAZE_GENERATION_PROFILE.minCheckpoints, 1, 50),
  requiredOppositeBorderConnections: {
    horizontal: profile?.requiredOppositeBorderConnections?.horizontal ?? DEFAULT_LEGACY_MAZE_GENERATION_PROFILE.requiredOppositeBorderConnections.horizontal,
    vertical: profile?.requiredOppositeBorderConnections?.vertical ?? DEFAULT_LEGACY_MAZE_GENERATION_PROFILE.requiredOppositeBorderConnections.vertical
  },
  routeQualityReinforcementMultiplier: Math.max(0, Math.min(2, profile?.routeQualityReinforcementMultiplier ?? DEFAULT_LEGACY_MAZE_GENERATION_PROFILE.routeQualityReinforcementMultiplier)),
  shortcutCountMultiplier: Math.max(0, Math.min(2, profile?.shortcutCountMultiplier ?? DEFAULT_LEGACY_MAZE_GENERATION_PROFILE.shortcutCountMultiplier)),
  straightnessBias: Math.max(0, Math.min(1, profile?.straightnessBias ?? DEFAULT_LEGACY_MAZE_GENERATION_PROFILE.straightnessBias))
});

const createSeededRng = (seed: number): (() => number) => {
  let state = (seed >>> 0) || 1;

  return () => {
    state = (Math.imul(state, 1664525) + 1013904223) >>> 0;
    return state / 0x100000000;
  };
};

// Applied independently per axis so width and height can differ -- each
// axis still gets the same clamp+odd-size treatment a single square scale
// used to get (odd sizes keep a true center cell for symmetric border/
// corner logic on that axis).
export const normalizeGridDimension = (scale: number, minAxis?: number): number => {
  const floor = resolveMinGridAxis(minAxis);
  const clamped = clampInteger(scale, floor, LEGACY_MAX_SCALE);
  const normalized = clamped % 2 === 0 ? clamped - 1 : clamped;
  return Math.max(floor, normalized);
};

// A single "scale" figure for shortcut-count budgeting where a square value
// still makes sense on its own (menu snapshot generation only) -- averages
// width and height so the shortcut budget stays sane for any aspect ratio.
const resolveLegacyGeneratedMenuShortcutCount = (width: number, height: number): number => {
  const size = Math.round((normalizeGridDimension(width) + normalizeGridDimension(height)) / 2);
  if (size <= 35) {
    return Math.trunc(size * legacyTuning.board.shortcutCountModifier.menu);
  }

  return Math.max(
    LEGACY_MENU_MIN_SHORTCUT_COUNT,
    Math.trunc(size * legacyTuning.board.shortcutCountModifier.menu)
  );
};

const keyForPoint = (point: LegacyPoint): string => `${point.x},${point.y}`;

const createEmptyGrid = (width: number, height: number): boolean[][] => (
  Array.from({ length: height }, () => Array.from({ length: width }, () => false))
);

const createLegacyFloorGrid = (width: number, height: number): boolean[][] => {
  const grid = Array.from({ length: height }, () => Array.from({ length: width }, () => true));

  for (let y = 0; y < height; y += 1) {
    for (let x = 0; x < width; x += 1) {
      if (x === 0 || y === 0 || x === width - 1 || y === height - 1) {
        grid[y]![x] = false;
      }
    }
  }

  return grid;
};

const clonePoint = (point: LegacyPoint): LegacyPoint => ({ x: point.x, y: point.y });

const carvePolyline = (grid: boolean[][], points: readonly LegacyPoint[]): void => {
  for (const point of points) {
    grid[point.y]![point.x] = true;
  }
};

const resolveWrappedGridPoint = (grid: boolean[][], point: LegacyPoint): LegacyPoint | null => {
  const height = grid.length;
  const width = grid[0]?.length ?? 0;
  if (width <= 0 || height <= 0) {
    return null;
  }

  if (point.x === -1 && point.y >= 0 && point.y < height) {
    return { x: width - 1, y: point.y };
  }
  if (point.x === width && point.y >= 0 && point.y < height) {
    return { x: 0, y: point.y };
  }
  if (point.y === -1 && point.x >= 0 && point.x < width) {
    return { x: point.x, y: height - 1 };
  }
  if (point.y === height && point.x >= 0 && point.x < width) {
    return { x: point.x, y: 0 };
  }

  return null;
};

const resolveLegacyGridStepTarget = (
  grid: boolean[][],
  point: LegacyPoint,
  direction: LegacyPoint
): LegacyPoint | null => {
  const direct = {
    x: point.x + direction.x,
    y: point.y + direction.y
  };
  if (grid[direct.y]?.[direct.x] === true) {
    return direct;
  }

  const wrapped = resolveWrappedGridPoint(grid, direct);
  return wrapped
    && grid[wrapped.y]?.[wrapped.x] === true
    && (wrapped.x !== point.x || wrapped.y !== point.y)
    ? wrapped
    : null;
};

export const resolveLegacyWalkableGridNeighbors = (grid: boolean[][], point: LegacyPoint): LegacyPoint[] => {
  const neighbors: LegacyPoint[] = [];
  const seen = new Set<string>();

  for (const direction of LEGACY_STEP_DIRECTIONS) {
    const next = resolveLegacyGridStepTarget(grid, point, direction);
    if (!next) {
      continue;
    }

    const key = keyForPoint(next);
    if (!seen.has(key)) {
      seen.add(key);
      neighbors.push(next);
    }
  }

  return neighbors;
};

const walkableNeighbors = (grid: boolean[][], point: LegacyPoint): LegacyPoint[] => {
  const neighbors: LegacyPoint[] = [];

  for (const direction of LEGACY_STEP_DIRECTIONS) {
    const next = {
      x: point.x + direction.x,
      y: point.y + direction.y
    };

    if (grid[next.y]?.[next.x] === true) {
      neighbors.push(next);
    }
  }

  return neighbors;
};

const resolveLegacyGridNeighbors = (
  grid: boolean[][],
  point: LegacyPoint,
  policy: LegacyGridGraphPolicy
): LegacyPoint[] => (
  policy === 'playable-wrap-aware'
    ? resolveLegacyWalkableGridNeighbors(grid, point)
    : walkableNeighbors(grid, point)
);

export const resolveLegacyShortestPath = (
  grid: boolean[][],
  start: LegacyPoint,
  goal: LegacyPoint,
  policy: LegacyGridGraphPolicy
): LegacyShortestPathResult => {
  if (grid[start.y]?.[start.x] !== true || grid[goal.y]?.[goal.x] !== true) {
    return { found: false, path: [], policy, stepCount: null };
  }

  const queue: LegacyPoint[] = [start];
  const previous = new Map<string, string | null>();
  previous.set(keyForPoint(start), null);

  while (queue.length > 0) {
    const current = queue.shift();
    if (!current) {
      break;
    }

    if (current.x === goal.x && current.y === goal.y) {
      break;
    }

    for (const neighbor of resolveLegacyGridNeighbors(grid, current, policy)) {
      const neighborKey = keyForPoint(neighbor);
      if (previous.has(neighborKey)) {
        continue;
      }

      previous.set(neighborKey, keyForPoint(current));
      queue.push(neighbor);
    }
  }

  const goalKey = keyForPoint(goal);
  if (!previous.has(goalKey)) {
    return { found: false, path: [], policy, stepCount: null };
  }

  const path: LegacyPoint[] = [];
  let cursor: string | null = goalKey;

  while (cursor) {
    const [x, y] = cursor.split(',').map((value) => Number.parseInt(value, 10));
    path.push({ x, y });
    cursor = previous.get(cursor) ?? null;
  }

  path.reverse();
  return {
    found: true,
    path,
    policy,
    stepCount: Math.max(0, path.length - 1)
  };
};

export const resolveLegacyPlayableShortestPath = (
  grid: boolean[][],
  start: LegacyPoint,
  goal: LegacyPoint
): LegacyShortestPathResult => resolveLegacyShortestPath(grid, start, goal, 'playable-wrap-aware');

export const auditLegacyCompletedRouteAgainstPlayableShortestPath = (
  maze: Pick<LegacyMazeSnapshot, 'goal' | 'grid' | 'start'>,
  route: readonly LegacyPoint[]
): LegacyCompletedRouteAudit => {
  const playableShortest = resolveLegacyPlayableShortestPath(maze.grid, maze.start, maze.goal);
  const startsAtMazeStart = route[0]?.x === maze.start.x && route[0]?.y === maze.start.y;
  const finalPoint = route.at(-1);
  const endsAtMazeGoal = finalPoint?.x === maze.goal.x && finalPoint?.y === maze.goal.y;
  let firstIllegalStepIndex: number | null = null;

  for (let index = 1; index < route.length; index += 1) {
    const previous = route[index - 1];
    const next = route[index];
    if (!previous || !next) {
      firstIllegalStepIndex = index;
      break;
    }

    const legal = resolveLegacyWalkableGridNeighbors(maze.grid, previous)
      .some((candidate) => candidate.x === next.x && candidate.y === next.y);
    if (!legal) {
      firstIllegalStepIndex = index;
      break;
    }
  }

  const actualStepCount = Math.max(0, route.length - 1);
  const validCompletedRoute = startsAtMazeStart
    && endsAtMazeGoal
    && firstIllegalStepIndex === null
    && playableShortest.found;
  const lowerBoundSatisfied = validCompletedRoute
    && playableShortest.stepCount !== null
    && actualStepCount >= playableShortest.stepCount;

  return {
    actualStepCount,
    firstIllegalStepIndex,
    lowerBoundSatisfied,
    playableShortestPathFound: playableShortest.found,
    playableShortestStepCount: playableShortest.stepCount,
    startsAtMazeStart,
    endsAtMazeGoal,
    validCompletedRoute
  };
};

export const resolveLegacyWrapTopologyDiagnostics = (
  maze: Pick<LegacyMazeSnapshot, 'goal' | 'grid' | 'width' | 'height' | 'solutionPath' | 'start'>,
  requiredConnections: LegacyMazeGenerationProfile['requiredOppositeBorderConnections'] = {
    horizontal: false,
    vertical: false
  }
): LegacyWrapTopologyDiagnostics => {
  const horizontal: LegacyWrapTopologyAxisDiagnostics = {
    endpointCount: 0,
    pairCount: 0,
    required: requiredConnections.horizontal,
    requiredSatisfied: false,
    unpairedEndpoints: []
  };
  const vertical: LegacyWrapTopologyAxisDiagnostics = {
    endpointCount: 0,
    pairCount: 0,
    required: requiredConnections.vertical,
    requiredSatisfied: false,
    unpairedEndpoints: []
  };
  const cornerBorderFloors: LegacyPoint[] = [];
  const decorativeCutoutCandidates: LegacyPoint[] = [];
  const inwardDisconnectedEndpoints: LegacyPoint[] = [];

  for (let y = 0; y < maze.height; y += 1) {
    for (let x = 0; x < maze.width; x += 1) {
      if (maze.grid[y]?.[x] !== true) {
        continue;
      }

      const point = { x, y };
      if (!isLegacyBorderPoint(maze.width, maze.height, point)) {
        continue;
      }
      if (isLegacyCornerBorderPoint(maze.width, maze.height, point)) {
        cornerBorderFloors.push(point);
        continue;
      }

      const axis = point.x === 0 || point.x === maze.width - 1 ? horizontal : vertical;
      axis.endpointCount += 1;
      const line = point.x === 0 || point.x === maze.width - 1 ? point.y : point.x;
      const lineAxisLength = point.x === 0 || point.x === maze.width - 1 ? maze.height : maze.width;
      if (isLegacyBorderFeederLineReserved(lineAxisLength, line)) {
        decorativeCutoutCandidates.push(point);
      }

      const opposite = resolveLegacyOppositeBorderPoint(maze.width, maze.height, point);
      if (!opposite || maze.grid[opposite.y]?.[opposite.x] !== true) {
        axis.unpairedEndpoints.push(point);
      } else if (point.x === 0 || point.y === 0) {
        axis.pairCount += 1;
      }

      const inward = point.x === 0
        ? { x: 1, y: point.y }
        : point.x === maze.width - 1
          ? { x: maze.width - 2, y: point.y }
          : point.y === 0
            ? { x: point.x, y: 1 }
            : { x: point.x, y: maze.height - 2 };
      if (maze.grid[inward.y]?.[inward.x] !== true) {
        inwardDisconnectedEndpoints.push(point);
      }
    }
  }

  horizontal.requiredSatisfied = !horizontal.required || horizontal.pairCount > 0;
  vertical.requiredSatisfied = !vertical.required || vertical.pairCount > 0;
  const directShortest = resolveLegacyShortestPath(maze.grid, maze.start, maze.goal, 'direct-floor');
  const playableShortest = resolveLegacyPlayableShortestPath(maze.grid, maze.start, maze.goal);
  const solutionRouteAudit = auditLegacyCompletedRouteAgainstPlayableShortestPath(maze, maze.solutionPath);
  const graphTopologyValid = cornerBorderFloors.length === 0
    && horizontal.unpairedEndpoints.length === 0
    && vertical.unpairedEndpoints.length === 0
    && inwardDisconnectedEndpoints.length === 0
    && horizontal.requiredSatisfied
    && vertical.requiredSatisfied;

  return {
    contractVersion: 'legacy-wrap-topology-v1',
    cornerBorderFloors,
    decorativeCutoutCandidates,
    decorativeCutoutPolicy: 'renderer-mask-owned',
    directShortestStepCount: directShortest.stepCount,
    graphPolicy: 'playable-wrap-aware',
    graphTopologyValid,
    horizontal,
    inwardDisconnectedEndpoints,
    playableShortcutDelta: directShortest.stepCount !== null && playableShortest.stepCount !== null
      ? directShortest.stepCount - playableShortest.stepCount
      : null,
    playableShortestStepCount: playableShortest.stepCount,
    solutionPathPolicy: 'direct-floor',
    solutionRouteAudit,
    vertical
  };
};

const buildShortestPath = (grid: boolean[][], start: LegacyPoint, goal: LegacyPoint): LegacyPoint[] => (
  resolveLegacyShortestPath(grid, start, goal, 'direct-floor').path
);

type LegacyGridSearchWorkspace = {
  candidateNeighbors: Int32Array;
  diagnostics: LegacyMazeSearchDiagnostics;
  height: number;
  queueDistances: Int32Array;
  queueIndices: Int32Array;
  visitId: number;
  visitedAt: Uint32Array;
  width: number;
};

const createEmptyLegacyMazeSearchDiagnostics = (
  cellCapacity: number
): LegacyMazeSearchDiagnostics => ({
  contractVersion: 'legacy-maze-search-workspace-v1',
  normalizerCandidateAudits: 0,
  normalizerCandidateVisitedCells: 0,
  normalizerFallbackAudits: 0,
  normalizerFallbackVisitedCells: 0,
  normalizerPasses: 0,
  routeQualityEdgeAudits: 0,
  routeQualityMeasurements: 0,
  routeQualityVisitedCells: 0,
  workspaceAllocations: 1,
  workspaceCellCapacity: cellCapacity
});

let latestLegacyMazeSearchDiagnostics = createEmptyLegacyMazeSearchDiagnostics(0);

export const readLegacyMazeSearchDiagnostics = (): LegacyMazeSearchDiagnostics => ({
  ...latestLegacyMazeSearchDiagnostics
});

const createLegacyGridSearchWorkspace = (
  grid: boolean[][]
): LegacyGridSearchWorkspace => {
  const height = grid.length;
  const width = grid[0]?.length ?? 0;
  const cellCount = width * height;

  return {
    candidateNeighbors: new Int32Array(4),
    diagnostics: createEmptyLegacyMazeSearchDiagnostics(cellCount),
    height,
    queueDistances: new Int32Array(cellCount),
    queueIndices: new Int32Array(cellCount),
    visitId: 0,
    visitedAt: new Uint32Array(cellCount),
    width
  };
};

const beginLegacyGridSearchVisit = (workspace: LegacyGridSearchWorkspace): number => {
  workspace.visitId = (workspace.visitId + 1) >>> 0;
  if (workspace.visitId === 0) {
    workspace.visitedAt.fill(0);
    workspace.visitId = 1;
  }
  return workspace.visitId;
};

const measureAlternativeRouteDistanceWithoutEdge = (
  grid: boolean[][],
  start: LegacyPoint,
  goal: LegacyPoint,
  blockedFrom: LegacyPoint,
  blockedTo: LegacyPoint,
  workspace: LegacyGridSearchWorkspace
): number | null => {
  const { height, queueDistances, queueIndices, visitedAt, width } = workspace;
  if (width === 0 || height === 0) {
    return null;
  }

  workspace.diagnostics.routeQualityEdgeAudits += 1;
  const visitId = beginLegacyGridSearchVisit(workspace);
  const startIndex = (start.y * width) + start.x;
  const goalIndex = (goal.y * width) + goal.x;
  const blockedFromIndex = (blockedFrom.y * width) + blockedFrom.x;
  const blockedToIndex = (blockedTo.y * width) + blockedTo.x;
  let head = 0;
  let tail = 1;
  queueIndices[0] = startIndex;
  queueDistances[0] = 0;
  visitedAt[startIndex] = visitId;

  while (head < tail) {
    const currentIndex = queueIndices[head] ?? -1;
    const currentDistance = queueDistances[head] ?? 0;
    head += 1;
    workspace.diagnostics.routeQualityVisitedCells += 1;

    if (currentIndex === goalIndex) {
      return currentDistance;
    }

    const currentX = currentIndex % width;
    const currentY = Math.floor(currentIndex / width);
    for (const direction of LEGACY_STEP_DIRECTIONS) {
      const nextX = currentX + direction.x;
      const nextY = currentY + direction.y;
      if (nextX < 0 || nextX >= width || nextY < 0 || nextY >= height || grid[nextY]?.[nextX] !== true) {
        continue;
      }

      const nextIndex = (nextY * width) + nextX;
      const crossesBlockedEdge = (
        (currentIndex === blockedFromIndex && nextIndex === blockedToIndex)
        || (currentIndex === blockedToIndex && nextIndex === blockedFromIndex)
      );
      if (crossesBlockedEdge || visitedAt[nextIndex] === visitId) {
        continue;
      }

      visitedAt[nextIndex] = visitId;
      queueIndices[tail] = nextIndex;
      queueDistances[tail] = currentDistance + 1;
      tail += 1;
    }
  }

  return null;
};

const measureLegacyRouteQuality = (
  grid: boolean[][],
  start: LegacyPoint,
  goal: LegacyPoint,
  solutionPath: readonly LegacyPoint[],
  workspace: LegacyGridSearchWorkspace
): NonNullable<LegacyMazeSnapshot['routeQualityStats']> => {
  const sampledSolutionEdges = Math.max(0, solutionPath.length - 1);
  workspace.diagnostics.routeQualityMeasurements += 1;
  const bypassableBands = new Set<number>();
  const meaningfulBypassableBands = new Set<number>();
  let bypassableSolutionEdges = 0;
  let meaningfulBypassableSolutionEdges = 0;
  const minimumMeaningfulDetour = Math.max(2, Math.ceil(sampledSolutionEdges * 0.03));

  for (let index = 1; index < solutionPath.length; index += 1) {
    const from = solutionPath[index - 1];
    const to = solutionPath[index];
    if (!from || !to) {
      continue;
    }

    const alternativeDistance = measureAlternativeRouteDistanceWithoutEdge(
      grid,
      start,
      goal,
      from,
      to,
      workspace
    );
    if (alternativeDistance === null) {
      continue;
    }

    bypassableSolutionEdges += 1;
    const routeBand = Math.min(4, Math.floor((index / Math.max(1, sampledSolutionEdges)) * 5));
    bypassableBands.add(routeBand);

    if (alternativeDistance - sampledSolutionEdges < minimumMeaningfulDetour) {
      continue;
    }

    meaningfulBypassableSolutionEdges += 1;
    meaningfulBypassableBands.add(routeBand);
  }

  const minimumMeaningfulEdges = Math.max(2, Math.ceil(sampledSolutionEdges * 0.02));

  return {
    bypassableRouteBands: bypassableBands.size,
    bypassableSolutionEdges,
    meaningfulBypassableRouteBands: meaningfulBypassableBands.size,
    meaningfulBypassableSolutionEdges,
    minimumMeaningfulDetour,
    routeQuality: (
      meaningfulBypassableSolutionEdges >= minimumMeaningfulEdges
      && meaningfulBypassableBands.size >= 2
    ) ? 'multi-route' : 'single-route',
    sampledSolutionEdges
  };
};

const resolveReachableFloorDistances = (
  grid: boolean[][],
  start: LegacyPoint
): Map<string, { distance: number; point: LegacyPoint }> => {
  const reachable = new Map<string, { distance: number; point: LegacyPoint }>();
  if (grid[start.y]?.[start.x] !== true) {
    return reachable;
  }

  const queue: Array<{ distance: number; point: LegacyPoint }> = [{ distance: 0, point: start }];
  reachable.set(keyForPoint(start), { distance: 0, point: clonePoint(start) });

  for (let index = 0; index < queue.length; index += 1) {
    const current = queue[index];
    if (!current) {
      continue;
    }

    for (const direction of LEGACY_STEP_DIRECTIONS) {
      const next = {
        x: current.point.x + direction.x,
        y: current.point.y + direction.y
      };
      const nextKey = keyForPoint(next);
      if (grid[next.y]?.[next.x] !== true || reachable.has(nextKey)) {
        continue;
      }

      const entry = { distance: current.distance + 1, point: next };
      reachable.set(nextKey, entry);
      queue.push(entry);
    }
  }

  return reachable;
};

const wouldCreateLegacyOpenTwoByTwoFloorBlock = (
  grid: boolean[][],
  point: LegacyPoint
): boolean => {
  for (let top = point.y - 1; top <= point.y; top += 1) {
    for (let left = point.x - 1; left <= point.x; left += 1) {
      if (top < 0 || left < 0 || top + 1 >= grid.length || left + 1 >= (grid[0]?.length ?? 0)) {
        continue;
      }

      let allWalkable = true;
      for (let y = top; y <= top + 1 && allWalkable; y += 1) {
        for (let x = left; x <= left + 1; x += 1) {
          if ((x !== point.x || y !== point.y) && grid[y]?.[x] !== true) {
            allWalkable = false;
            break;
          }
        }
      }
      if (allWalkable) {
        return true;
      }
    }
  }

  return false;
};

const isLegacyOpenTwoByTwoFloorBlock = (
  grid: boolean[][],
  left: number,
  top: number
): boolean => (
  grid[top]?.[left] === true
  && grid[top]?.[left + 1] === true
  && grid[top + 1]?.[left] === true
  && grid[top + 1]?.[left + 1] === true
);

const canRemoveLegacyFloorWithoutDisconnecting = (
  grid: boolean[][],
  point: LegacyPoint,
  workspace: LegacyGridSearchWorkspace
): boolean => {
  const { candidateNeighbors, height, queueIndices, visitedAt, width } = workspace;
  let neighborCount = 0;
  for (const direction of LEGACY_STEP_DIRECTIONS) {
    const nextX = point.x + direction.x;
    const nextY = point.y + direction.y;
    if (nextX < 0 || nextX >= width || nextY < 0 || nextY >= height || grid[nextY]?.[nextX] !== true) {
      continue;
    }
    candidateNeighbors[neighborCount] = (nextY * width) + nextX;
    neighborCount += 1;
  }
  if (neighborCount <= 1) {
    return true;
  }

  workspace.diagnostics.normalizerCandidateAudits += 1;
  grid[point.y]![point.x] = false;
  const visitId = beginLegacyGridSearchVisit(workspace);
  const firstNeighborIndex = candidateNeighbors[0] ?? -1;
  let pendingNeighborCount = neighborCount - 1;
  let head = 0;
  let tail = 1;
  queueIndices[0] = firstNeighborIndex;
  visitedAt[firstNeighborIndex] = visitId;
  while (head < tail && pendingNeighborCount > 0) {
    const currentIndex = queueIndices[head] ?? -1;
    head += 1;
    workspace.diagnostics.normalizerCandidateVisitedCells += 1;
    const currentX = currentIndex % width;
    const currentY = Math.floor(currentIndex / width);
    for (const direction of LEGACY_STEP_DIRECTIONS) {
      const nextX = currentX + direction.x;
      const nextY = currentY + direction.y;
      if (nextX < 0 || nextX >= width || nextY < 0 || nextY >= height || grid[nextY]?.[nextX] !== true) {
        continue;
      }
      const nextIndex = (nextY * width) + nextX;
      if (visitedAt[nextIndex] === visitId) {
        continue;
      }
      visitedAt[nextIndex] = visitId;
      queueIndices[tail] = nextIndex;
      tail += 1;
      for (let neighborIndex = 1; neighborIndex < neighborCount; neighborIndex += 1) {
        if (candidateNeighbors[neighborIndex] === nextIndex) {
          pendingNeighborCount -= 1;
          break;
        }
      }
    }
  }
  grid[point.y]![point.x] = true;
  return pendingNeighborCount === 0;
};

const resolveLegacyDetachedFloorsAfterRemoval = (
  grid: boolean[][],
  point: LegacyPoint,
  start: LegacyPoint,
  protectedTiles: ReadonlySet<number>,
  workspace: LegacyGridSearchWorkspace
): LegacyPoint[] | null => {
  const { height, queueIndices, visitedAt, width } = workspace;
  grid[point.y]![point.x] = false;
  workspace.diagnostics.normalizerFallbackAudits += 1;
  const visitId = beginLegacyGridSearchVisit(workspace);
  let head = 0;
  let tail = 0;
  if (grid[start.y]?.[start.x] === true) {
    const startIndex = (start.y * width) + start.x;
    queueIndices[tail] = startIndex;
    tail += 1;
    visitedAt[startIndex] = visitId;
  }
  while (head < tail) {
    const currentIndex = queueIndices[head] ?? -1;
    head += 1;
    workspace.diagnostics.normalizerFallbackVisitedCells += 1;
    const currentX = currentIndex % width;
    const currentY = Math.floor(currentIndex / width);
    for (const direction of LEGACY_STEP_DIRECTIONS) {
      const nextX = currentX + direction.x;
      const nextY = currentY + direction.y;
      if (nextX < 0 || nextX >= width || nextY < 0 || nextY >= height || grid[nextY]?.[nextX] !== true) {
        continue;
      }
      const nextIndex = (nextY * width) + nextX;
      if (visitedAt[nextIndex] === visitId) {
        continue;
      }
      visitedAt[nextIndex] = visitId;
      queueIndices[tail] = nextIndex;
      tail += 1;
    }
  }
  const detached: LegacyPoint[] = [];

  for (const protectedIndex of protectedTiles) {
    if (visitedAt[protectedIndex] !== visitId) {
      grid[point.y]![point.x] = true;
      return null;
    }
  }

  for (let y = 0; y < height; y += 1) {
    for (let x = 0; x < width; x += 1) {
      if (grid[y]?.[x] === true && visitedAt[(y * width) + x] !== visitId) {
        detached.push({ x, y });
      }
    }
  }

  grid[point.y]![point.x] = true;
  return detached;
};

const normalizeLegacyOpenTwoByTwoFloorBlocks = (
  grid: boolean[][],
  start: LegacyPoint,
  protectedPoints: readonly LegacyPoint[],
  preferredRoute: readonly LegacyPoint[],
  seed: number,
  workspace: LegacyGridSearchWorkspace
): LegacyPoint[] => {
  const width = workspace.width;
  const indexForPoint = (point: LegacyPoint): number => (point.y * width) + point.x;
  const protectedTiles = new Set([indexForPoint(start), ...protectedPoints.map(indexForPoint)]);
  const preferredRouteTiles = new Set(preferredRoute.map(indexForPoint));
  const removedTiles: LegacyPoint[] = [];
  workspace.diagnostics.normalizerPasses += 1;

  for (let top = 0; top < grid.length - 1; top += 1) {
    for (let left = 0; left < (grid[top]?.length ?? 0) - 1; left += 1) {
      if (!isLegacyOpenTwoByTwoFloorBlock(grid, left, top)) {
        continue;
      }

      const candidates = [
        { x: left, y: top },
        { x: left + 1, y: top },
        { x: left, y: top + 1 },
        { x: left + 1, y: top + 1 }
      ]
        .filter((candidate) => !protectedTiles.has(indexForPoint(candidate)))
        .sort((first, second) => {
          const firstRoutePenalty = preferredRouteTiles.has(indexForPoint(first)) ? 1 : 0;
          const secondRoutePenalty = preferredRouteTiles.has(indexForPoint(second)) ? 1 : 0;
          if (firstRoutePenalty !== secondRoutePenalty) {
            return firstRoutePenalty - secondRoutePenalty;
          }

          const firstTie = (Math.imul(first.x + 17, 2246822519) ^ Math.imul(first.y + 31, 3266489917) ^ seed) >>> 0;
          const secondTie = (Math.imul(second.x + 17, 2246822519) ^ Math.imul(second.y + 31, 3266489917) ^ seed) >>> 0;
          return firstTie - secondTie;
        });
      const removable = candidates.find((candidate) => canRemoveLegacyFloorWithoutDisconnecting(grid, candidate, workspace));
      if (removable) {
        grid[removable.y]![removable.x] = false;
        removedTiles.push(clonePoint(removable));
        continue;
      }

      let fallback: { detached: LegacyPoint[]; point: LegacyPoint } | null = null;
      for (const candidate of candidates) {
        const detached = resolveLegacyDetachedFloorsAfterRemoval(grid, candidate, start, protectedTiles, workspace);
        if (detached && (!fallback || detached.length < fallback.detached.length)) {
          fallback = { detached, point: candidate };
        }
      }
      if (!fallback) {
        throw new Error(`Unable to normalize open 2x2 floor block at ${left},${top} without disconnecting protected maze topology.`);
      }

      grid[fallback.point.y]![fallback.point.x] = false;
      removedTiles.push(clonePoint(fallback.point));
      for (const detached of fallback.detached) {
        grid[detached.y]![detached.x] = false;
        removedTiles.push(clonePoint(detached));
      }
    }
  }

  return removedTiles;
};

// MAZER-GEN-021: a goal that has to be re-placed (the original one is cut off or too close by route) goes to a tile
// that is both a long route away AND far from the start on the board, not merely the single farthest tile by route,
// which can sit right next to the start on a looping maze. Candidates are every reachable floor within
// REBASE_ROUTE_SHARE of the longest route (and at least minDistance); the pick is the one farthest from the start
// (Manhattan), then the longer route, then reading order, so it stays deterministic.
const LEGACY_REBASE_ROUTE_SHARE = 0.7;

// HUD keep-out: `avoid` marks tiles the in-game HUD covers. A pick never lands on one, unless every candidate does
// (then the plain pick stands). With no tile avoided the pick is exactly the one above.
export type LegacyTileAvoid = (point: LegacyPoint) => boolean;

/** The avoid test for a profile's HUD footprint, or undefined when it carries none (every rule then stays exact). */
export const resolveLegacyHudAvoid = (
  profile: Pick<LegacyMazeGenerationProfile, 'hudKeepOut'> | null | undefined
): LegacyTileAvoid | undefined => {
  const rects = normalizeLegacyHudKeepOut(profile?.hudKeepOut);
  return rects === null ? undefined : (point) => isCellInHudKeepOut(rects, point.x, point.y);
};

const pickLegacySpanAwareGoal = (
  entries: Iterable<{ distance: number; point: LegacyPoint }>,
  start: LegacyPoint,
  longest: { distance: number; point: LegacyPoint },
  minDistance: number,
  avoid?: LegacyTileAvoid
): { distance: number; point: LegacyPoint } => {
  const floor = Math.max(minDistance, Math.floor(longest.distance * LEGACY_REBASE_ROUTE_SHARE));
  const longestAvoided = avoid !== undefined && avoid(longest.point);
  let best = longest;
  let bestSpan = longestAvoided ? -1 : Math.abs(longest.point.x - start.x) + Math.abs(longest.point.y - start.y);
  let found = !longestAvoided;
  for (const entry of entries) {
    if (entry.distance < floor) {
      continue;
    }
    if (avoid !== undefined && avoid(entry.point)) {
      continue;
    }

    const span = Math.abs(entry.point.x - start.x) + Math.abs(entry.point.y - start.y);
    if (
      span > bestSpan
      || (span === bestSpan && entry.distance > best.distance)
      || (span === bestSpan && entry.distance === best.distance
        && (entry.point.y < best.point.y || (entry.point.y === best.point.y && entry.point.x < best.point.x)))
    ) {
      best = entry;
      bestSpan = span;
      found = true;
    }
  }

  return found || avoid === undefined ? best : longest;
};

const normalizeLegacyPlayableTopology = (
  grid: boolean[][],
  start: LegacyPoint,
  goal: LegacyPoint,
  avoid?: LegacyTileAvoid
): {
  goal: LegacyPoint;
  stats: NonNullable<LegacyMazeSnapshot['playableTopologyStats']>;
} => {
  const reachable = resolveReachableFloorDistances(grid, start);
  let disconnectedComponentsPruned = 0;
  let disconnectedFloorTilesPruned = 0;

  for (let y = 0; y < grid.length; y += 1) {
    const row = grid[y];
    if (!row) {
      continue;
    }

    for (let x = 0; x < row.length; x += 1) {
      if (row[x] !== true || reachable.has(`${x},${y}`)) {
        continue;
      }

      disconnectedComponentsPruned += 1;
      const queue: LegacyPoint[] = [{ x, y }];
      row[x] = false;

      for (let index = 0; index < queue.length; index += 1) {
        const current = queue[index];
        if (!current) {
          continue;
        }

        disconnectedFloorTilesPruned += 1;
        for (const direction of LEGACY_STEP_DIRECTIONS) {
          const next = {
            x: current.x + direction.x,
            y: current.y + direction.y
          };
          if (grid[next.y]?.[next.x] !== true || reachable.has(keyForPoint(next))) {
            continue;
          }

          grid[next.y]![next.x] = false;
          queue.push(next);
        }
      }
    }
  }

  let farthest = reachable.get(keyForPoint(start)) ?? { distance: 0, point: clonePoint(start) };
  for (const entry of reachable.values()) {
    if (entry.distance > farthest.distance) {
      farthest = entry;
    }
  }

  const originalGoalDistance = reachable.get(keyForPoint(goal))?.distance ?? null;
  // grid.length is height only; average with width so this scales sanely
  // for any aspect ratio (reduces to the exact old value when square).
  const routeDistanceLinearSize = (grid.length + (grid[0]?.length ?? 0)) / 2;
  const minPlayableRouteDistance = Math.max(LEGACY_MIN_SCALE, Math.floor(routeDistanceLinearSize * 1.5));
  const shouldRebaseGoal = (
    originalGoalDistance === null
    || originalGoalDistance < Math.min(minPlayableRouteDistance, farthest.distance)
    || (avoid !== undefined && avoid(goal))
  );
  const rebased = shouldRebaseGoal
    ? pickLegacySpanAwareGoal(reachable.values(), start, farthest, Math.min(minPlayableRouteDistance, farthest.distance), avoid)
    : null;
  const resolvedGoal = rebased !== null ? rebased.point : goal;
  const resolvedGoalDistance = rebased !== null
    ? rebased.distance
    : (originalGoalDistance ?? farthest.distance);

  return {
    goal: clonePoint(resolvedGoal),
    stats: {
      disconnectedComponentsPruned,
      disconnectedFloorTilesPruned,
      goalRebasedToFarthestReachableFloor: shouldRebaseGoal,
      originalGoalDistance,
      reachableFloors: reachable.size,
      resolvedGoalDistance
    }
  };
};

const isLegacyShortcutBridgeCandidate = (
  grid: boolean[][],
  point: LegacyPoint
): boolean => resolveLegacyShortcutBridgeEndpoints(grid, point) !== null;

const resolveLegacyShortcutBridgeEndpoints = (
  grid: boolean[][],
  point: LegacyPoint
): [LegacyPoint, LegacyPoint] | null => {
  if (grid[point.y]?.[point.x] === true) {
    return null;
  }

  const top = grid[point.y - 1]?.[point.x];
  const bottom = grid[point.y + 1]?.[point.x];
  const left = grid[point.y]?.[point.x - 1];
  const right = grid[point.y]?.[point.x + 1];
  if (
    top === undefined
    || bottom === undefined
    || left === undefined
    || right === undefined
  ) {
    return null;
  }

  const verticalWalls = top === false && bottom === false;
  const horizontalWalls = left === false && right === false;
  const horizontalPaths = left === true && right === true;
  const verticalPaths = top === true && bottom === true;
  if (verticalWalls && horizontalPaths) {
    return [
      { x: point.x - 1, y: point.y },
      { x: point.x + 1, y: point.y }
    ];
  }

  if (horizontalWalls && verticalPaths) {
    return [
      { x: point.x, y: point.y - 1 },
      { x: point.x, y: point.y + 1 }
    ];
  }

  return null;
};

const collectLegacyShortcutWallArray = (grid: boolean[][]): LegacyPoint[] => {
  const wallArray: LegacyPoint[] = [];
  const directions: LegacyPoint[] = [
    { x: 0, y: -1 },
    { x: 0, y: 1 },
    { x: -1, y: 0 },
    { x: 1, y: 0 }
  ];

  for (let y = 0; y < grid.length; y += 1) {
    const row = grid[y];
    if (!row) {
      continue;
    }

    for (let x = 0; x < row.length; x += 1) {
      if (grid[y]?.[x] !== true) {
        continue;
      }

      for (const direction of directions) {
        const neighbor = { x: x + direction.x, y: y + direction.y };
        if (grid[neighbor.y]?.[neighbor.x] === false) {
          wallArray.push(neighbor);
        }
      }
    }
  }

  return wallArray;
};

const applyLegacyShortcutBridges = (
  grid: boolean[][],
  rng: () => number,
  shortcutCount: number,
  sourceWallArray?: LegacyPoint[]
): {
  createdTiles: LegacyPoint[];
  stats: NonNullable<LegacyMazeSnapshot['shortcutStats']>;
} => {
  if (shortcutCount <= 0) {
    return {
      createdTiles: [],
      stats: {
        requested: 0,
        attempts: 0,
        wallArrayEntries: 0,
        uniqueWallCandidates: 0,
        created: 0,
        exhaustedWallArray: false
      }
    };
  }

  const wallArray = sourceWallArray?.map(clonePoint) ?? collectLegacyShortcutWallArray(grid);
  const uniqueWallCandidates = new Set(wallArray.map((point) => keyForPoint(point))).size;
  let created = 0;
  let attempts = 0;
  const createdTiles: LegacyPoint[] = [];

  while (created < shortcutCount && wallArray.length > 0) {
    attempts += 1;
    const candidateIndex = Math.floor(rng() * wallArray.length);
    const [candidate] = wallArray.splice(candidateIndex, 1);
    if (
      !candidate
      || !isLegacyShortcutBridgeCandidate(grid, candidate)
      || wouldCreateLegacyOpenTwoByTwoFloorBlock(grid, candidate)
    ) {
      continue;
    }

    grid[candidate.y]![candidate.x] = true;
    createdTiles.push(clonePoint(candidate));
    created += 1;
  }

  return {
    createdTiles,
    stats: {
      requested: shortcutCount,
      attempts,
      wallArrayEntries: attempts + wallArray.length,
      uniqueWallCandidates,
      created,
      exhaustedWallArray: wallArray.length === 0 && created < shortcutCount
    }
  };
};

const reinforceLegacyRouteQuality = (
  grid: boolean[][],
  rng: () => number,
  start: LegacyPoint,
  goal: LegacyPoint,
  solutionPath: LegacyPoint[],
  routeQualityStats: NonNullable<LegacyMazeSnapshot['routeQualityStats']>,
  maxExtraShortcuts: number,
  workspace: LegacyGridSearchWorkspace
): {
  routeQualityStats: NonNullable<LegacyMazeSnapshot['routeQualityStats']>;
  solutionPath: LegacyPoint[];
  attempts: number;
  created: number;
  createdTiles: LegacyPoint[];
} => {
  if (routeQualityStats.routeQuality === 'multi-route' || maxExtraShortcuts <= 0) {
    return {
      routeQualityStats,
      solutionPath,
      attempts: 0,
      created: 0,
      createdTiles: []
    };
  }

  const wallArray = collectLegacyShortcutWallArray(grid);
  let attempts = 0;
  let created = 0;
  const createdTiles: LegacyPoint[] = [];
  let nextSolutionPath = solutionPath;
  let nextRouteQualityStats = routeQualityStats;
  const scoreRouteQualityStats = (stats: NonNullable<LegacyMazeSnapshot['routeQualityStats']>): number => (
    (stats.routeQuality === 'multi-route' ? 1_000_000 : 0)
    + (stats.meaningfulBypassableRouteBands * 10_000)
    + (stats.meaningfulBypassableSolutionEdges * 100)
    + (stats.bypassableRouteBands * 10)
    + stats.bypassableSolutionEdges
  );

  while (
    created < maxExtraShortcuts
    && wallArray.length > 0
    && nextRouteQualityStats.routeQuality !== 'multi-route'
  ) {
    // Random valid bridges can cluster in one route band; sample and score before committing.
    const currentScore = scoreRouteQualityStats(nextRouteQualityStats);
    const sampleCount = Math.min(wallArray.length, 18);
    let bestCandidate: LegacyPoint | null = null;
    let bestCandidateIndex = -1;
    let bestSolutionPath = nextSolutionPath;
    let bestRouteQualityStats = nextRouteQualityStats;
    let bestScore = Number.NEGATIVE_INFINITY;

    for (let sampleIndex = 0; sampleIndex < sampleCount; sampleIndex += 1) {
      attempts += 1;
      const candidateIndex = Math.floor(rng() * wallArray.length);
      const candidate = wallArray[candidateIndex];
      if (
        !candidate
        || !isLegacyShortcutBridgeCandidate(grid, candidate)
        || wouldCreateLegacyOpenTwoByTwoFloorBlock(grid, candidate)
      ) {
        continue;
      }

      grid[candidate.y]![candidate.x] = true;
      const candidateSolutionPath = buildShortestPath(grid, start, goal);
      const candidateRouteQualityStats = measureLegacyRouteQuality(
        grid,
        start,
        goal,
        candidateSolutionPath,
        workspace
      );
      grid[candidate.y]![candidate.x] = false;

      const candidateScore = scoreRouteQualityStats(candidateRouteQualityStats);
      if (candidateScore > bestScore) {
        bestCandidate = candidate;
        bestCandidateIndex = candidateIndex;
        bestSolutionPath = candidateSolutionPath;
        bestRouteQualityStats = candidateRouteQualityStats;
        bestScore = candidateScore;
      }
    }

    if (!bestCandidate || bestCandidateIndex < 0) {
      wallArray.splice(Math.floor(rng() * wallArray.length), 1);
      continue;
    }

    wallArray.splice(bestCandidateIndex, 1);
    if (bestScore < currentScore && created > 0) {
      continue;
    }

    grid[bestCandidate.y]![bestCandidate.x] = true;
    createdTiles.push(clonePoint(bestCandidate));
    created += 1;
    nextSolutionPath = bestSolutionPath;
    nextRouteQualityStats = bestRouteQualityStats;
  }

  return {
    routeQualityStats: nextRouteQualityStats,
    solutionPath: nextSolutionPath,
    attempts,
    created,
    createdTiles
  };
};

// `minDistance` is the old behaviour (the goal must beat the route it replaces). `requiredDistance` is the
// route floor in edges (minimumSolutionPathLength - 1): when the farthest tile reaches it, the span-aware pick
// may only choose a tile at or past it, so a goal under the floor can never win just because it is far on
// the board (MAZER-GEN-021 review finding). When even the farthest tile is short of the floor the floor
// cannot be met and the pick keeps the old rule.
export const resolveFarthestReachableFloor = (
  grid: boolean[][],
  start: LegacyPoint,
  minDistance = 0,
  requiredDistance = 0,
  avoid?: LegacyTileAvoid
): { distance: number; point: LegacyPoint } => {
  let farthest = { distance: 0, point: clonePoint(start) };
  const reachable = resolveReachableFloorDistances(grid, start);

  for (const entry of reachable.values()) {
    if (entry.distance > farthest.distance) {
      farthest = entry;
    }
  }

  const floorDistance = farthest.distance >= requiredDistance ? Math.max(minDistance, requiredDistance) : minDistance;
  const picked = pickLegacySpanAwareGoal(reachable.values(), start, farthest, floorDistance, avoid);
  return {
    distance: picked.distance,
    point: clonePoint(picked.point)
  };
};

const resolveLegacyFinalRouteState = (
  grid: boolean[][],
  start: LegacyPoint,
  goal: LegacyPoint,
  minimumSolutionPathLength: number,
  playableTopologyStats: NonNullable<LegacyMazeSnapshot['playableTopologyStats']>,
  workspace: LegacyGridSearchWorkspace,
  avoid?: LegacyTileAvoid
): {
  goal: LegacyPoint;
  routeQualityStats: NonNullable<LegacyMazeSnapshot['routeQualityStats']>;
  solutionPath: LegacyPoint[];
} => {
  let resolvedGoal = clonePoint(goal);
  let solutionPath = buildShortestPath(grid, start, resolvedGoal);

  if (solutionPath.length < minimumSolutionPathLength) {
    const farthest = resolveFarthestReachableFloor(grid, start, solutionPath.length, minimumSolutionPathLength - 1, avoid);
    if (farthest.distance + 1 > solutionPath.length) {
      resolvedGoal = farthest.point;
      solutionPath = buildShortestPath(grid, start, resolvedGoal);
      playableTopologyStats.goalRebasedToFarthestReachableFloor = true;
      playableTopologyStats.resolvedGoalDistance = Math.max(
        playableTopologyStats.resolvedGoalDistance,
        Math.max(0, solutionPath.length - 1)
      );
    }
  }

  return {
    goal: resolvedGoal,
    routeQualityStats: measureLegacyRouteQuality(grid, start, resolvedGoal, solutionPath, workspace),
    solutionPath
  };
};

const isLegacyBorderPoint = (width: number, height: number, point: LegacyPoint): boolean => (
  point.x === 0 || point.y === 0 || point.x === width - 1 || point.y === height - 1
);

const isLegacyCornerBorderPoint = (width: number, height: number, point: LegacyPoint): boolean => (
  (point.x === 0 || point.x === width - 1) && (point.y === 0 || point.y === height - 1)
);

const resolveLegacyOppositeBorderPoint = (width: number, height: number, point: LegacyPoint): LegacyPoint | null => {
  if (!isLegacyBorderPoint(width, height, point) || isLegacyCornerBorderPoint(width, height, point)) {
    return null;
  }

  if (point.x === 0) {
    return { x: width - 1, y: point.y };
  }
  if (point.x === width - 1) {
    return { x: 0, y: point.y };
  }
  if (point.y === 0) {
    return { x: point.x, y: height - 1 };
  }
  if (point.y === height - 1) {
    return { x: point.x, y: 0 };
  }

  return null;
};

const resolveLegacyOppositeBorderConnectorStep = (width: number, point: LegacyPoint): LegacyPoint => {
  if (point.x === 0) {
    return { x: 1, y: 0 };
  }
  if (point.x === width - 1) {
    return { x: -1, y: 0 };
  }
  if (point.y === 0) {
    return { x: 0, y: 1 };
  }

  return { x: 0, y: -1 };
};

const applyLegacyOppositeBorderConnections = (
  grid: boolean[][],
  requiredConnections: LegacyMazeGenerationProfile['requiredOppositeBorderConnections']
): LegacyPoint[] => {
  const height = grid.length;
  const width = grid[0]?.length ?? 0;
  const createdTiles: LegacyPoint[] = [];
  const seen = new Set<string>();
  const sourceBorderPoints: LegacyPoint[] = [];

  for (let y = 0; y < height; y += 1) {
    for (let x = 0; x < width; x += 1) {
      const point = { x, y };
      if (
        grid[y]?.[x] === true
        && isLegacyBorderPoint(width, height, point)
        && !isLegacyCornerBorderPoint(width, height, point)
      ) {
        sourceBorderPoints.push(point);
      }
    }
  }

  for (const source of sourceBorderPoints) {
    if (
      (source.x === 0 || source.x === width - 1)
        ? !requiredConnections.horizontal
        : !requiredConnections.vertical
    ) {
      continue;
    }

    const opposite = resolveLegacyOppositeBorderPoint(width, height, source);
    if (!opposite || grid[opposite.y]?.[opposite.x] === true) {
      continue;
    }

    const step = resolveLegacyOppositeBorderConnectorStep(width, opposite);
    let cursor = clonePoint(opposite);
    while (
      cursor.x >= 0
      && cursor.y >= 0
      && cursor.x < width
      && cursor.y < height
    ) {
      if (grid[cursor.y]?.[cursor.x] === true) {
        break;
      }

      grid[cursor.y]![cursor.x] = true;
      const key = keyForPoint(cursor);
      if (!seen.has(key)) {
        seen.add(key);
        createdTiles.push(clonePoint(cursor));
      }

      cursor = { x: cursor.x + step.x, y: cursor.y + step.y };
    }
  }

  return createdTiles;
};

type LegacyOppositeBorderAxis = 'horizontal' | 'vertical';
type LegacyBorderFeederSide = 'bottom' | 'left' | 'right' | 'top';

// "line" means different things per axis: for the horizontal axis (pairing
// the left/right borders) a line is a row position, bounded by height; for
// the vertical axis (pairing top/bottom) it's a column position, bounded by
// width. axisLength is whichever of those the caller means.
const isLegacyBorderFeederLineReserved = (axisLength: number, line: number): boolean => {
  const center = Math.floor(axisLength / 2);
  const centerReserve = Math.max(2, Math.ceil(axisLength * 0.045));
  return line <= 1
    || line >= axisLength - 2
    || Math.abs(line - center) <= centerReserve;
};

const hasLegacyOppositeBorderAxisConnection = (
  grid: boolean[][],
  axis: LegacyOppositeBorderAxis
): boolean => {
  const height = grid.length;
  const width = grid[0]?.length ?? 0;
  const axisLength = axis === 'horizontal' ? height : width;
  for (let index = 1; index < axisLength - 1; index += 1) {
    if (
      axis === 'horizontal'
        ? grid[index]?.[0] === true && grid[index]?.[width - 1] === true
        : grid[0]?.[index] === true && grid[height - 1]?.[index] === true
    ) {
      return true;
    }
  }

  return false;
};

const measureLegacyBorderSpokeOpenBlockHazards = (
  grid: boolean[][],
  origin: LegacyPoint,
  step: LegacyPoint
): number => {
  const height = grid.length;
  const width = grid[0]?.length ?? 0;
  const opened: LegacyPoint[] = [];
  let cursor = clonePoint(origin);
  let hazards = 0;

  while (cursor.x >= 0 && cursor.y >= 0 && cursor.x < width && cursor.y < height) {
    if (grid[cursor.y]?.[cursor.x] === true) {
      break;
    }

    if (wouldCreateLegacyOpenTwoByTwoFloorBlock(grid, cursor)) {
      hazards += 1;
    }
    grid[cursor.y]![cursor.x] = true;
    opened.push(clonePoint(cursor));
    cursor = { x: cursor.x + step.x, y: cursor.y + step.y };
  }

  for (const point of opened) {
    grid[point.y]![point.x] = false;
  }
  return hazards;
};

const resolveLegacyMandatoryBorderLineCost = (
  grid: boolean[][],
  axis: LegacyOppositeBorderAxis,
  line: number
): number => {
  const height = grid.length;
  const width = grid[0]?.length ?? 0;
  // The offset walks along the OPPOSITE axis from "line" -- horizontal
  // connections carve along a row (bounded by width), vertical along a
  // column (bounded by height).
  const offsetBound = axis === 'horizontal' ? width : height;
  let firstDistance = offsetBound;
  let secondDistance = offsetBound;

  for (let offset = 1; offset < offsetBound - 1; offset += 1) {
    const firstPoint = axis === 'horizontal'
      ? { x: offset, y: line }
      : { x: line, y: offset };
    const secondPoint = axis === 'horizontal'
      ? { x: offsetBound - 1 - offset, y: line }
      : { x: line, y: offsetBound - 1 - offset };

    if (firstDistance === offsetBound && grid[firstPoint.y]?.[firstPoint.x] === true) {
      firstDistance = offset;
    }
    if (secondDistance === offsetBound && grid[secondPoint.y]?.[secondPoint.x] === true) {
      secondDistance = offset;
    }
    if (firstDistance !== offsetBound && secondDistance !== offsetBound) {
      break;
    }
  }

  return firstDistance + secondDistance;
};

const resolveLegacyMandatoryBorderLineOpenBlockHazards = (
  grid: boolean[][],
  axis: LegacyOppositeBorderAxis,
  line: number
): number => {
  const height = grid.length;
  const width = grid[0]?.length ?? 0;
  return axis === 'horizontal'
    ? measureLegacyBorderSpokeOpenBlockHazards(grid, { x: 0, y: line }, { x: 1, y: 0 })
      + measureLegacyBorderSpokeOpenBlockHazards(grid, { x: width - 1, y: line }, { x: -1, y: 0 })
    : measureLegacyBorderSpokeOpenBlockHazards(grid, { x: line, y: 0 }, { x: 0, y: 1 })
      + measureLegacyBorderSpokeOpenBlockHazards(grid, { x: line, y: height - 1 }, { x: 0, y: -1 });
};

const resolveLegacyMandatoryBorderLine = (
  grid: boolean[][],
  axis: LegacyOppositeBorderAxis,
  seed: number
): number => {
  const height = grid.length;
  const width = grid[0]?.length ?? 0;
  const axisLength = axis === 'horizontal' ? height : width;
  let bestLine = Math.max(1, Math.floor(axisLength / 2));
  let bestScore = Number.POSITIVE_INFINITY;

  for (let line = 1; line < axisLength - 1; line += 1) {
    if (isLegacyBorderFeederLineReserved(axisLength, line)) {
      continue;
    }

    const hazards = resolveLegacyMandatoryBorderLineOpenBlockHazards(grid, axis, line);
    const cost = resolveLegacyMandatoryBorderLineCost(grid, axis, line) + (hazards * width * height);
    const tie = ((Math.imul(line + 1, axis === 'horizontal' ? 2654435761 : 2246822519) ^ seed) >>> 0) / 0x100000000;
    const score = cost + tie;
    if (score < bestScore) {
      bestLine = line;
      bestScore = score;
    }
  }

  return bestLine;
};

const carveLegacyBorderSpoke = (
  grid: boolean[][],
  origin: LegacyPoint,
  step: LegacyPoint,
  createdTiles: LegacyPoint[],
  seen: Set<string>
): void => {
  const height = grid.length;
  const width = grid[0]?.length ?? 0;
  let cursor = clonePoint(origin);
  let carvedBeyondBorder = false;

  while (
    cursor.x >= 0
    && cursor.y >= 0
    && cursor.x < width
    && cursor.y < height
  ) {
    const wasPath = grid[cursor.y]?.[cursor.x] === true;
    grid[cursor.y]![cursor.x] = true;
    if (!wasPath) {
      const key = keyForPoint(cursor);
      if (!seen.has(key)) {
        seen.add(key);
        createdTiles.push(clonePoint(cursor));
      }
    }

    if (wasPath && carvedBeyondBorder) {
      break;
    }

    carvedBeyondBorder = true;
    cursor = { x: cursor.x + step.x, y: cursor.y + step.y };
  }
};

interface LegacyBleedPlacementContext {
  start: LegacyPoint;
  goal: LegacyPoint;
}

// MAZER-L8 earlier placement: try each open candidate line on a copy of the grid, carve the same spokes the
// real pass would, and keep the line whose wrap saves closest to BLEED_TARGET_SAVING_RATIO of the route: a
// real but modest shortcut (ties: the seeded pick, then lower line).
const resolveLeastSavingBleedLine = (
  grid: boolean[][],
  axis: LegacyOppositeBorderAxis,
  start: LegacyPoint,
  goal: LegacyPoint,
  seededLine: number,
  // Wrap ladder: an extra line filter (spacing from the axis's existing wraps). Absent = every line.
  allow?: (line: number) => boolean
): number => {
  const height = grid.length;
  const width = grid[0]?.length ?? 0;
  const axisLength = axis === 'horizontal' ? height : width;
  let bestLine = seededLine;
  let bestMiss = Number.POSITIVE_INFINITY;
  for (let line = 1; line < axisLength - 1; line += 1) {
    if (
      isLegacyBorderFeederLineReserved(axisLength, line)
      || (allow !== undefined && !allow(line))
      || resolveLegacyMandatoryBorderLineOpenBlockHazards(grid, axis, line) > 0
    ) {
      continue;
    }
    const trial = grid.map((row) => [...row]);
    const sink: LegacyPoint[] = [];
    const seenTrial = new Set<string>();
    if (axis === 'horizontal') {
      carveLegacyBorderSpoke(trial, { x: 0, y: line }, { x: 1, y: 0 }, sink, seenTrial);
      carveLegacyBorderSpoke(trial, { x: width - 1, y: line }, { x: -1, y: 0 }, sink, seenTrial);
    } else {
      carveLegacyBorderSpoke(trial, { x: line, y: 0 }, { x: 0, y: 1 }, sink, seenTrial);
      carveLegacyBorderSpoke(trial, { x: line, y: height - 1 }, { x: 0, y: -1 }, sink, seenTrial);
    }
    const steps = measureBleedShortestSteps(trial, start, goal);
    const trialDirect = measureBleedShortestSteps(trial, start, goal, new Set([`${axis}:${line}`]));
    if (steps === null || trialDirect === null) {
      continue;
    }
    const saving = Math.max(0, trialDirect - steps);
    const miss = Math.abs((saving / Math.max(1, trialDirect)) - BLEED_TARGET_SAVING_RATIO);
    if (miss < bestMiss || (miss === bestMiss && line === seededLine)) {
      bestMiss = miss;
      bestLine = line;
    }
  }
  return bestLine;
};

const applyLegacyMandatoryOppositeBorderAxisConnection = (
  grid: boolean[][],
  axis: LegacyOppositeBorderAxis,
  seed: number,
  createdTiles: LegacyPoint[],
  seen: Set<string>,
  placement?: LegacyBleedPlacementContext
): void => {
  if (hasLegacyOppositeBorderAxisConnection(grid, axis)) {
    return;
  }

  const height = grid.length;
  const width = grid[0]?.length ?? 0;
  const line = placement
    ? resolveLeastSavingBleedLine(grid, axis, placement.start, placement.goal, resolveLegacyMandatoryBorderLine(grid, axis, seed))
    : resolveLegacyMandatoryBorderLine(grid, axis, seed);
  if (axis === 'horizontal') {
    carveLegacyBorderSpoke(grid, { x: 0, y: line }, { x: 1, y: 0 }, createdTiles, seen);
    carveLegacyBorderSpoke(grid, { x: width - 1, y: line }, { x: -1, y: 0 }, createdTiles, seen);
    return;
  }

  carveLegacyBorderSpoke(grid, { x: line, y: 0 }, { x: 0, y: 1 }, createdTiles, seen);
  carveLegacyBorderSpoke(grid, { x: line, y: height - 1 }, { x: 0, y: -1 }, createdTiles, seen);
};

const applyLegacyMandatoryOppositeBorderConnections = (
  grid: boolean[][],
  seed: number,
  requiredConnections: LegacyMazeGenerationProfile['requiredOppositeBorderConnections'],
  placement?: LegacyBleedPlacementContext
): LegacyPoint[] => {
  const createdTiles: LegacyPoint[] = [];
  const seen = new Set<string>();

  if (requiredConnections.horizontal) {
    applyLegacyMandatoryOppositeBorderAxisConnection(grid, 'horizontal', seed ^ 0x2c1b3c6d, createdTiles, seen, placement);
  }
  if (requiredConnections.vertical) {
    applyLegacyMandatoryOppositeBorderAxisConnection(grid, 'vertical', seed ^ 0x7f4a7c15, createdTiles, seen, placement);
  }

  return createdTiles;
};

// left/right feeder "lines" are row positions (bounded by height); top/
// bottom feeder "lines" are column positions (bounded by width).
const resolveLegacyBorderFeederSideAxisLength = (side: LegacyBorderFeederSide, width: number, height: number): number => (
  side === 'left' || side === 'right' ? height : width
);

const resolveLegacyBorderFeederTargetPerSide = (axisLength: number): number => (
  Math.max(2, Math.min(6, Math.floor(axisLength / 18)))
);

// Hard floor on how close two bleed-off/wrap openings on the same side can
// land -- "never side by side" has no fallback exception, unlike minSpacing
// above (which is a soft preference that relaxes under pressure).
const LEGACY_BORDER_FEEDER_MIN_ADJACENT_SPACING = 2;

// Wrap ladder (pick 11B): a doubled axis gets its second wrap carved directly, the same way as the mandatory one
// (both spokes, least-saving line), on a line far enough from the axis's existing wraps for the bleed limits to keep
// both. Feeders were tried first and left the second wrap missing on most big boards: a feeder needs an inner anchor
// and a hazard-free spoke on the far side, so few landed paired. Returns the carved tiles.
const applyLegacyWrapLadderSecondWraps = (
  grid: boolean[][],
  shape: { horizontal: number; vertical: number },
  placement: LegacyBleedPlacementContext
): LegacyPoint[] => {
  const height = grid.length;
  const width = grid[0]?.length ?? 0;
  const createdTiles: LegacyPoint[] = [];
  const seen = new Set<string>();
  for (const axis of ['horizontal', 'vertical'] as const) {
    const axisLength = axis === 'horizontal' ? height : width;
    const separation = BLEED_LADDER_MIN_SEPARATION(axisLength);
    for (let guard = 0; guard < 2; guard += 1) {
      const wrapLines = listBleedPaths(grid).filter((path) => path.axis === axis).map((path) => path.line);
      if (wrapLines.length === 0 || wrapLines.length >= shape[axis]) {
        break;
      }
      const openings: number[] = [];
      for (let line = 1; line < axisLength - 1; line += 1) {
        const open = axis === 'horizontal'
          ? grid[line]?.[0] === true || grid[line]?.[width - 1] === true
          : grid[0]?.[line] === true || grid[height - 1]?.[line] === true;
        if (open) {
          openings.push(line);
        }
      }
      const line = resolveLeastSavingBleedLine(
        grid,
        axis,
        placement.start,
        placement.goal,
        -1,
        (candidate) => wrapLines.every((existing) => Math.abs(existing - candidate) >= separation)
          && openings.every((existing) => Math.abs(existing - candidate) >= LEGACY_BORDER_FEEDER_MIN_ADJACENT_SPACING)
      );
      if (line < 0) {
        break;
      }
      if (axis === 'horizontal') {
        carveLegacyBorderSpoke(grid, { x: 0, y: line }, { x: 1, y: 0 }, createdTiles, seen);
        carveLegacyBorderSpoke(grid, { x: width - 1, y: line }, { x: -1, y: 0 }, createdTiles, seen);
      } else {
        carveLegacyBorderSpoke(grid, { x: line, y: 0 }, { x: 0, y: 1 }, createdTiles, seen);
        carveLegacyBorderSpoke(grid, { x: line, y: height - 1 }, { x: 0, y: -1 }, createdTiles, seen);
      }
    }
  }
  return createdTiles;
};

const isLegacyBorderFeederPresent = (
  grid: boolean[][],
  side: LegacyBorderFeederSide,
  line: number
): boolean => {
  const height = grid.length;
  const width = grid[0]?.length ?? 0;
  if (side === 'left') {
    return grid[line]?.[0] === true;
  }
  if (side === 'right') {
    return grid[line]?.[width - 1] === true;
  }
  if (side === 'top') {
    return grid[0]?.[line] === true;
  }
  return grid[height - 1]?.[line] === true;
};

const hasLegacyBorderFeederInnerAnchor = (
  grid: boolean[][],
  side: LegacyBorderFeederSide,
  line: number
): boolean => {
  const height = grid.length;
  const width = grid[0]?.length ?? 0;
  if (side === 'left') {
    return grid[line]?.[1] === true;
  }
  if (side === 'right') {
    return grid[line]?.[width - 2] === true;
  }
  if (side === 'top') {
    return grid[1]?.[line] === true;
  }
  return grid[height - 2]?.[line] === true;
};

const carveLegacyBorderFeeder = (
  grid: boolean[][],
  side: LegacyBorderFeederSide,
  line: number,
  createdTiles: LegacyPoint[],
  seen: Set<string>
): void => {
  const height = grid.length;
  const width = grid[0]?.length ?? 0;
  const point = side === 'left'
    ? { x: 0, y: line }
    : side === 'right'
      ? { x: width - 1, y: line }
      : side === 'top'
        ? { x: line, y: 0 }
        : { x: line, y: height - 1 };

  if (grid[point.y]?.[point.x] === true) {
    return;
  }

  grid[point.y]![point.x] = true;
  const key = keyForPoint(point);
  if (!seen.has(key)) {
    seen.add(key);
    createdTiles.push(clonePoint(point));
  }
};

const resolveLegacyBorderFeederCandidateLines = (
  grid: boolean[][],
  side: LegacyBorderFeederSide,
  seed: number
): number[] => {
  const width = grid[0]?.length ?? 0;
  const axisLength = resolveLegacyBorderFeederSideAxisLength(side, width, grid.length);
  const scored: Array<{ line: number; score: number }> = [];

  for (let line = 2; line < axisLength - 2; line += 1) {
    if (
      isLegacyBorderFeederLineReserved(axisLength, line)
      || isLegacyBorderFeederPresent(grid, side, line)
      || !hasLegacyBorderFeederInnerAnchor(grid, side, line)
    ) {
      continue;
    }

    const hash = Math.imul(line + 17, 2654435761)
      ^ Math.imul(seed + 31, side === 'left' ? 2246822519 : side === 'right' ? 3266489917 : side === 'top' ? 668265263 : 374761393);
    scored.push({
      line,
      score: (hash >>> 0) / 0x100000000
    });
  }

  return scored
    .sort((left, right) => left.score - right.score)
    .map((candidate) => candidate.line);
};

const collectLegacyBorderFeederLinesOnSide = (
  grid: boolean[][],
  side: LegacyBorderFeederSide
): number[] => {
  const width = grid[0]?.length ?? 0;
  const axisLength = resolveLegacyBorderFeederSideAxisLength(side, width, grid.length);
  const lines: number[] = [];

  for (let line = 2; line < axisLength - 2; line += 1) {
    if (
      !isLegacyBorderFeederLineReserved(axisLength, line)
      && isLegacyBorderFeederPresent(grid, side, line)
      && hasLegacyBorderFeederInnerAnchor(grid, side, line)
    ) {
      lines.push(line);
    }
  }

  return lines;
};

const resolveLegacyOppositeBorderFeederSide = (side: LegacyBorderFeederSide): LegacyBorderFeederSide => {
  if (side === 'left') {
    return 'right';
  }
  if (side === 'right') {
    return 'left';
  }
  if (side === 'top') {
    return 'bottom';
  }
  return 'top';
};

const measureLegacyPairedBorderFeederOpenBlockHazards = (
  grid: boolean[][],
  side: LegacyBorderFeederSide,
  line: number
): number => {
  const height = grid.length;
  const width = grid[0]?.length ?? 0;
  const oppositeSide = resolveLegacyOppositeBorderFeederSide(side);
  if (hasLegacyBorderFeederInnerAnchor(grid, oppositeSide, line)) {
    return 0;
  }

  if (oppositeSide === 'left') {
    return measureLegacyBorderSpokeOpenBlockHazards(grid, { x: 0, y: line }, { x: 1, y: 0 });
  }
  if (oppositeSide === 'right') {
    return measureLegacyBorderSpokeOpenBlockHazards(grid, { x: width - 1, y: line }, { x: -1, y: 0 });
  }
  if (oppositeSide === 'top') {
    return measureLegacyBorderSpokeOpenBlockHazards(grid, { x: line, y: 0 }, { x: 0, y: 1 });
  }
  return measureLegacyBorderSpokeOpenBlockHazards(grid, { x: line, y: height - 1 }, { x: 0, y: -1 });
};

const applyLegacyPerimeterFeederConnections = (
  grid: boolean[][],
  seed: number,
  targetPerSideOverride: number | null | undefined,
  pairedConnections: LegacyMazeGenerationProfile['requiredOppositeBorderConnections']
): LegacyPoint[] => {
  const height = grid.length;
  const width = grid[0]?.length ?? 0;
  const createdTiles: LegacyPoint[] = [];
  const seen = new Set<string>();
  const sides: LegacyBorderFeederSide[] = ['left', 'right', 'top', 'bottom'];

  for (const side of sides) {
    const axisLength = resolveLegacyBorderFeederSideAxisLength(side, width, height);
    const targetPerSide = targetPerSideOverride === undefined || targetPerSideOverride === null
      ? resolveLegacyBorderFeederTargetPerSide(axisLength)
      : clampInteger(targetPerSideOverride, 0, 8);
    if (targetPerSide <= 0) {
      continue;
    }

    // Existing bleed-off points already on this side (for example, ones the
    // mandatory opposite-border connection mechanism placed before this
    // pass) count against this side's feeder budget. For paired axes, spacing
    // must also account for the opposite side because the pairing pass below
    // unions both sets of lines onto both borders. Keep the side-local budget
    // so this correction does not halve feeder density; if the remaining
    // candidates cannot satisfy the hard spacing floor, leave the side below
    // its supplemental target rather than create adjacent exits.
    const sideExistingLines = collectLegacyBorderFeederLinesOnSide(grid, side);
    const axisIsPaired = side === 'left' || side === 'right'
      ? pairedConnections.horizontal
      : pairedConnections.vertical;
    const spacingLines = axisIsPaired
      ? Array.from(new Set([
          ...sideExistingLines,
          ...collectLegacyBorderFeederLinesOnSide(grid, resolveLegacyOppositeBorderFeederSide(side))
        ])).sort((left, right) => left - right)
      : sideExistingLines;
    let currentCount = sideExistingLines.length;
    if (currentCount >= targetPerSide) {
      continue;
    }

    const candidates = resolveLegacyBorderFeederCandidateLines(grid, side, seed);
    const chosenLines: number[] = [];
    const minSpacing = Math.max(3, Math.floor(axisLength / Math.max(3, targetPerSide * 2)));
    for (const line of candidates) {
      if (currentCount >= targetPerSide) {
        break;
      }

      // Existing (including opposite-side lines that will be paired) enforce
      // the hard no-adjacency contract. The wider distribution preference is
      // applied only among supplemental choices from this pass; applying it
      // to established topology can unnecessarily suppress useful routes.
      if (
        spacingLines.some(
          (selectedLine) => Math.abs(selectedLine - line) < LEGACY_BORDER_FEEDER_MIN_ADJACENT_SPACING
        )
        || (axisIsPaired && measureLegacyPairedBorderFeederOpenBlockHazards(grid, side, line) > 0)
        || chosenLines.some((chosenLine) => Math.abs(chosenLine - line) < minSpacing)
      ) {
        continue;
      }

      carveLegacyBorderFeeder(grid, side, line, createdTiles, seen);
      chosenLines.push(line);
      currentCount += 1;
    }

    // Falls back to relaxed spacing when minSpacing left the side under
    // target, but "never side by side" is a hard rule with no exceptions --
    // LEGACY_BORDER_FEEDER_MIN_ADJACENT_SPACING is the absolute floor
    // (guarantees at least one empty border tile between any two feeders),
    // so this only relaxes how close together they can land, never all the
    // way to touching/adjacent.
    for (const line of candidates) {
      if (currentCount >= targetPerSide) {
        break;
      }

      if (isLegacyBorderFeederPresent(grid, side, line)) {
        continue;
      }

      if (
        [...spacingLines, ...chosenLines]
          .some((selectedLine) => Math.abs(selectedLine - line) < LEGACY_BORDER_FEEDER_MIN_ADJACENT_SPACING)
        || (axisIsPaired && measureLegacyPairedBorderFeederOpenBlockHazards(grid, side, line) > 0)
      ) {
        continue;
      }

      carveLegacyBorderFeeder(grid, side, line, createdTiles, seen);
      chosenLines.push(line);
      currentCount += 1;
    }
  }

  return createdTiles;
};

const normalizeLegacyAdjacentBorderOpenings = (grid: boolean[][], seed: number): LegacyPoint[] => {
  const height = grid.length;
  const width = grid[0]?.length ?? 0;
  const removed: LegacyPoint[] = [];
  const normalizeAxis = (axis: LegacyOppositeBorderAxis): void => {
    const axisLength = axis === 'horizontal' ? height : width;
    const lines: number[] = [];
    for (let line = 1; line < axisLength - 1; line += 1) {
      const hasOpening = axis === 'horizontal'
        ? grid[line]?.[0] === true || grid[line]?.[width - 1] === true
        : grid[0]?.[line] === true || grid[height - 1]?.[line] === true;
      if (hasOpening) {
        lines.push(line);
      }
    }

    for (let index = 1; index < lines.length; index += 1) {
      const previous = lines[index - 1];
      const current = lines[index];
      if (previous === undefined || current === undefined || current - previous >= LEGACY_BORDER_FEEDER_MIN_ADJACENT_SPACING) {
        continue;
      }

      const closeCurrent = ((Math.imul(current + 1, 2654435761) ^ seed) >>> 0) % 2 === 0;
      const line = closeCurrent ? current : previous;
      const points = axis === 'horizontal'
        ? [{ x: 0, y: line }, { x: width - 1, y: line }]
        : [{ x: line, y: 0 }, { x: line, y: height - 1 }];
      for (const point of points) {
        if (grid[point.y]?.[point.x] === true) {
          grid[point.y]![point.x] = false;
          removed.push(point);
        }
      }

      lines.splice(closeCurrent ? index : index - 1, 1);
      index = Math.max(0, index - 1);
    }
  };

  normalizeAxis('horizontal');
  normalizeAxis('vertical');
  return removed;
};

const collectLegacyProtectedBorderTopology = (grid: boolean[][]): LegacyPoint[] => {
  const height = grid.length;
  const width = grid[0]?.length ?? 0;
  const protectedPoints: LegacyPoint[] = [];
  const seen = new Set<string>();

  for (let y = 0; y < height; y += 1) {
    for (let x = 0; x < width; x += 1) {
      const point = { x, y };
      if (
        grid[y]?.[x] !== true
        || !isLegacyBorderPoint(width, height, point)
        || isLegacyCornerBorderPoint(width, height, point)
      ) {
        continue;
      }

      const inwardStep = resolveLegacyOppositeBorderConnectorStep(width, point);
      for (const protectedPoint of [point, { x: point.x + inwardStep.x, y: point.y + inwardStep.y }]) {
        const key = keyForPoint(protectedPoint);
        if (grid[protectedPoint.y]?.[protectedPoint.x] === true && !seen.has(key)) {
          seen.add(key);
          protectedPoints.push(protectedPoint);
        }
      }
    }
  }

  return protectedPoints;
};

interface LegacyCheckpointPathBuilderResult {
  grid: boolean[][];
  goal: LegacyPoint;
  generationBuildTrace: Pick<NonNullable<LegacyMazeSnapshot['generationBuildTrace']>, 'checkpointTiles' | 'pathTiles' | 'sourceGoal' | 'start'>;
  pathBuilderStats: NonNullable<LegacyMazeSnapshot['pathBuilderStats']>;
  start: LegacyPoint;
  wallArray: LegacyPoint[];
}

const LEGACY_STEP_DIRECTIONS: readonly LegacyPoint[] = [
  { x: 0, y: -1 },
  { x: 0, y: 1 },
  { x: -1, y: 0 },
  { x: 1, y: 0 }
];

const isSamePoint = (left: LegacyPoint, right: LegacyPoint): boolean => (
  left.x === right.x && left.y === right.y
);

const distanceBetween = (left: LegacyPoint, right: LegacyPoint): number => (
  Math.hypot(left.x - right.x, left.y - right.y)
);

const hasFullLegacyNeighborContext = (width: number, height: number, point: LegacyPoint): boolean => (
  point.x > 0 && point.y > 0 && point.x < width - 1 && point.y < height - 1
);

const isPathAt = (pathMask: boolean[][], point: LegacyPoint): boolean => (
  pathMask[point.y]?.[point.x] === true
);

const countPathNeighbors = (
  pathMask: boolean[][],
  point: LegacyPoint,
  ignored: readonly LegacyPoint[]
): number => {
  let count = 0;

  for (const direction of LEGACY_STEP_DIRECTIONS) {
    const neighbor = { x: point.x + direction.x, y: point.y + direction.y };
    if (ignored.some((ignoredPoint) => isSamePoint(ignoredPoint, neighbor))) {
      continue;
    }

    if (isPathAt(pathMask, neighbor)) {
      count += 1;
    }
  }

  return count;
};

const canUseLegacyNextTile = (
  width: number,
  height: number,
  pathMask: boolean[][],
  current: LegacyPoint,
  next: LegacyPoint,
  start: LegacyPoint,
  checkpoint: LegacyPoint,
  backtracking: boolean
): boolean => {
  if (!hasFullLegacyNeighborContext(width, height, next) || isPathAt(pathMask, next)) {
    return false;
  }

  if (isSamePoint(next, checkpoint)) {
    return true;
  }

  const neighborPathCount = countPathNeighbors(pathMask, next, [start, current]);
  return backtracking ? neighborPathCount <= 1 : neighborPathCount === 0;
};

const findClosestLegacyNextTile = (
  width: number,
  height: number,
  pathMask: boolean[][],
  current: LegacyPoint,
  checkpoint: LegacyPoint,
  start: LegacyPoint,
  backtracking: boolean
): LegacyPoint | null => {
  let best: LegacyPoint | null = null;
  let bestDistance = Number.POSITIVE_INFINITY;

  for (const direction of LEGACY_STEP_DIRECTIONS) {
    const next = { x: current.x + direction.x, y: current.y + direction.y };
    if (!canUseLegacyNextTile(width, height, pathMask, current, next, start, checkpoint, backtracking)) {
      continue;
    }

    if (isSamePoint(next, checkpoint)) {
      return next;
    }

    const distance = distanceBetween(next, checkpoint);
    if (distance < bestDistance) {
      best = next;
      bestDistance = distance;
    }
  }

  return best;
};

const findRandomLegacyNextTile = (
  width: number,
  height: number,
  pathMask: boolean[][],
  current: LegacyPoint,
  checkpoint: LegacyPoint,
  start: LegacyPoint,
  backtracking: boolean,
  rng: () => number
): LegacyPoint | null => {
  const direction = LEGACY_STEP_DIRECTIONS[Math.floor(rng() * LEGACY_STEP_DIRECTIONS.length)];
  if (!direction) {
    return null;
  }

  const next = { x: current.x + direction.x, y: current.y + direction.y };
  return canUseLegacyNextTile(width, height, pathMask, current, next, start, checkpoint, backtracking) ? next : null;
};

const findPreferredLegacyNextTile = (
  width: number,
  height: number,
  pathMask: boolean[][],
  current: LegacyPoint,
  checkpoint: LegacyPoint,
  start: LegacyPoint,
  backtracking: boolean
): LegacyPoint | null => {
  const deltaX = checkpoint.x - current.x;
  const deltaY = checkpoint.y - current.y;
  const direction = Math.abs(deltaX) <= Math.abs(deltaY)
    ? { x: deltaX > 0 ? 1 : -1, y: 0 }
    : { x: 0, y: deltaY > 0 ? 1 : -1 };
  const next = { x: current.x + direction.x, y: current.y + direction.y };
  return canUseLegacyNextTile(width, height, pathMask, current, next, start, checkpoint, backtracking) ? next : null;
};

const findLegacyNextTile = (
  width: number,
  height: number,
  pathMask: boolean[][],
  current: LegacyPoint,
  checkpoint: LegacyPoint,
  start: LegacyPoint,
  backtracking: boolean,
  rng: () => number,
  preferredDirection: LegacyPoint | null = null,
  straightnessBias = 0
): LegacyPoint | null => {
  if (!backtracking && preferredDirection && straightnessBias > 0 && rng() < straightnessBias) {
    const next = { x: current.x + preferredDirection.x, y: current.y + preferredDirection.y };
    if (canUseLegacyNextTile(width, height, pathMask, current, next, start, checkpoint, backtracking)) {
      return next;
    }
  }

  const selectors = [0, 1, 2];

  while (selectors.length > 0) {
    const selectorIndex = Math.floor(rng() * selectors.length);
    const [selector] = selectors.splice(selectorIndex, 1);

    if (selector === 0) {
      const next = findClosestLegacyNextTile(width, height, pathMask, current, checkpoint, start, backtracking);
      if (next) {
        return next;
      }
    } else if (selector === 1) {
      const next = findRandomLegacyNextTile(width, height, pathMask, current, checkpoint, start, backtracking, rng);
      if (next) {
        return next;
      }
    } else {
      const next = findPreferredLegacyNextTile(width, height, pathMask, current, checkpoint, start, backtracking);
      if (next) {
        return next;
      }
    }
  }

  return null;
};

const hasNeighboringPath = (pathMask: boolean[][], point: LegacyPoint): boolean => (
  LEGACY_STEP_DIRECTIONS.some((direction) => isPathAt(pathMask, {
    x: point.x + direction.x,
    y: point.y + direction.y
  }))
);

const isAdjacentTo = (left: LegacyPoint, right: LegacyPoint): boolean => (
  Math.abs(left.x - right.x) + Math.abs(left.y - right.y) === 1
);

const resolveLegacyCheckpoint = (
  width: number,
  height: number,
  pathMask: boolean[][],
  start: LegacyPoint,
  remainingCheckpoints: number,
  rng: () => number
): { checkpoint: LegacyPoint | null; remainingCheckpoints: number } => {
  const subScale = width * 3;
  const gridSize = width * height;
  let attempts = 0;
  let remaining = remainingCheckpoints;

  while (remaining > 0) {
    attempts += 1;
    if (attempts % 10 === 0) {
      remaining -= 1;
      if (remaining <= 0) {
        break;
      }
    }

    const tileIndex = subScale + Math.floor(rng() * Math.max(1, gridSize - subScale));
    const checkpoint = { x: tileIndex % width, y: Math.floor(tileIndex / width) };

    if (
      hasFullLegacyNeighborContext(width, height, checkpoint)
      && !isSamePoint(checkpoint, start)
      && !isAdjacentTo(checkpoint, start)
      && !isPathAt(pathMask, checkpoint)
      && !hasNeighboringPath(pathMask, checkpoint)
    ) {
      return { checkpoint, remainingCheckpoints: remaining - 1 };
    }
  }

  return { checkpoint: null, remainingCheckpoints: 0 };
};

const backtrackLegacyPath = (
  width: number,
  height: number,
  pathMask: boolean[][],
  pathTiles: LegacyPoint[],
  checkpoint: LegacyPoint,
  start: LegacyPoint,
  rng: () => number
): LegacyPoint | null => {
  const potentialPathArray: LegacyPoint[] = [];
  let smallestDistance = Number.POSITIVE_INFINITY;

  for (const pathTile of pathTiles) {
    const distance = distanceBetween(pathTile, checkpoint);
    if (distance < smallestDistance) {
      smallestDistance = distance;
      potentialPathArray.push(pathTile);
    }
  }

  if (potentialPathArray.length === 0) {
    return null;
  }

  if (Math.floor(rng() * 4) === 3) {
    const candidate = potentialPathArray[Math.floor(rng() * potentialPathArray.length)];
    if (!candidate) {
      return null;
    }

    return findLegacyNextTile(width, height, pathMask, candidate, checkpoint, start, true, rng);
  }

  for (let index = potentialPathArray.length - 1; index >= 0; index -= 1) {
    const candidate = potentialPathArray[index];
    if (!candidate) {
      continue;
    }

    const next = findLegacyNextTile(width, height, pathMask, candidate, checkpoint, start, true, rng);
    if (next) {
      return next;
    }
  }

  return null;
};

// MAZER-GEN-021 journey plan: where a maze starts, which waypoints the carve walks through and where it ends.
// The board's long axis is the journey axis (a phone board runs top to bottom, a desktop board left to right). The
// start sits in one end band of it, the goal in the opposite end band and on the opposite half of the cross axis,
// so start and goal are far apart by construction; the legs between them zigzag across the cross axis (a
// serpentine), each waypoint a corner of the walk. Seeded: which end is the start, and every position.
const JOURNEY_END_BAND_SHARE = 0.18;
const JOURNEY_CROSS_EDGE_SHARE = 0.18;

export interface LegacyJourneyPlan {
  start: LegacyPoint;
  // Waypoints in walk order; the last one is the goal.
  waypoints: LegacyPoint[];
}

// HUD keep-out: the nearest interior cell (by Chebyshev radius, then reading order) that is not avoided. No RNG is
// drawn, so a plan whose start and goal are clear is the exact plan it was, and a nudged one leaves every later draw alone.
const nudgeLegacyPointOffAvoid = (width: number, height: number, point: LegacyPoint, avoid: LegacyTileAvoid): LegacyPoint => {
  if (!avoid(point)) { return point; }
  const reach = Math.max(width, height);
  for (let radius = 1; radius <= reach; radius += 1) {
    for (let dy = -radius; dy <= radius; dy += 1) {
      for (let dx = -radius; dx <= radius; dx += 1) {
        if (Math.max(Math.abs(dx), Math.abs(dy)) !== radius) { continue; }
        const next = { x: point.x + dx, y: point.y + dy };
        if (hasFullLegacyNeighborContext(width, height, next) && !avoid(next)) { return next; }
      }
    }
  }
  return point;
};

export const planLegacyJourney = (
  width: number,
  height: number,
  legs: number,
  rng: () => number,
  avoid?: LegacyTileAvoid
): LegacyJourneyPlan => {
  const alongIsY = height >= width;
  const alongSize = alongIsY ? height : width;
  const crossSize = alongIsY ? width : height;
  // Interior cells only: 1 .. size - 2 (a border cell has no full neighbour context).
  const alongSpan = alongSize - 2;
  const crossSpan = crossSize - 2;
  const band = Math.max(2, Math.round(alongSpan * JOURNEY_END_BAND_SHARE));
  const edge = Math.max(2, Math.round(crossSpan * JOURNEY_CROSS_EDGE_SHARE));
  const reversed = rng() < 0.5;
  const pick = (low: number, size: number): number => low + Math.floor(rng() * Math.max(1, size));
  // Along coordinates are chosen as if the start end were 1 and the goal end alongSize - 2, then mirrored.
  const toPoint = (along: number, cross: number): LegacyPoint => {
    const a = reversed ? (alongSize - 1 - along) : along;
    return alongIsY ? { x: cross, y: a } : { x: a, y: cross };
  };
  const startCrossLow = rng() < 0.5;
  const reach = edge + Math.floor(crossSpan * 0.25);
  const sideCross = (low: boolean): number => (low ? pick(1, reach) : crossSize - 2 - pick(0, reach));
  const plannedStart = toPoint(pick(1, band), sideCross(startCrossLow));
  const start = avoid === undefined ? plannedStart : nudgeLegacyPointOffAvoid(width, height, plannedStart, avoid);
  const waypoints: LegacyPoint[] = [];
  for (let leg = 1; leg < legs; leg += 1) {
    const along = 1 + Math.round((alongSpan - 1) * (leg / legs)) + Math.floor(rng() * 3) - 1;
    // First waypoint on the side opposite the start, then alternating.
    waypoints.push(toPoint(along, sideCross(startCrossLow === (leg % 2 === 0))));
  }
  // The goal is ALWAYS on the side opposite the start (a diagonal), whatever the leg count. It used to follow the
  // leg parity (an even count ended on the start's side), which put the star of every 2-leg level (L4-9) in a
  // U-shape with the start; owner pick 2026-12-10 (option B). Pinned for 1 to 4 legs in tests/legacy-runtime/legacyJourneyPlan.test.ts.
  const goalLow = !startCrossLow;
  const plannedGoal = toPoint(alongSize - 2 - pick(0, band), sideCross(goalLow));
  waypoints.push(avoid === undefined ? plannedGoal : nudgeLegacyPointOffAvoid(width, height, plannedGoal, avoid));
  return { start, waypoints };
};

// The nearest acceptable checkpoint tile to a planned waypoint (spiral by Chebyshev radius), or null.
const resolveLegacyJourneyCheckpoint = (
  width: number,
  height: number,
  pathMask: boolean[][],
  start: LegacyPoint,
  planned: LegacyPoint,
  avoid?: LegacyTileAvoid
): LegacyPoint | null => {
  const acceptable = (point: LegacyPoint): boolean => (
    hasFullLegacyNeighborContext(width, height, point)
    && (avoid === undefined || !avoid(point))
    && !isSamePoint(point, start)
    && !isAdjacentTo(point, start)
    && !isPathAt(pathMask, point)
    && !hasNeighboringPath(pathMask, point)
  );
  for (let radius = 0; radius <= 5; radius += 1) {
    for (let dy = -radius; dy <= radius; dy += 1) {
      for (let dx = -radius; dx <= radius; dx += 1) {
        if (Math.max(Math.abs(dx), Math.abs(dy)) !== radius) { continue; }
        const point = { x: planned.x + dx, y: planned.y + dy };
        if (acceptable(point)) { return point; }
      }
    }
  }
  return null;
};

const createLegacyCheckpointPathMaze = (
  width: number,
  height: number,
  seed: number,
  generationProfile?: Partial<LegacyMazeGenerationProfile> | null,
  hudAvoid?: LegacyTileAvoid
): LegacyCheckpointPathBuilderResult => {
  const rng = createSeededRng(seed);
  const profile = normalizeLegacyMazeGenerationProfile(generationProfile);
  // A single "linear" size figure for formulas that scaled with one square
  // dimension before (checkpoint budget, safety limits) -- the average of
  // width and height reduces to the exact old value when they're equal.
  const linearSize = (width + height) / 2;
  const requestedCheckpoints = profile.journeyLegs !== undefined ? profile.journeyLegs : clampInteger(
    profile.checkpointCountOverride
      ?? Math.trunc((linearSize + (linearSize * legacyTuning.board.checkPointModifier)) * profile.checkpointCountMultiplier),
    profile.minCheckpoints,
    Math.trunc(linearSize * 2)
  );
  const pathMask = createEmptyGrid(width, height);
  const pathTiles: LegacyPoint[] = [];
  const pathLengths = new Map<string, number>();
  // 'legs': the plan IS the walk. 'ends': random checkpoints, then one last leg to the planned goal.
  const journey = profile.journeyLegs === undefined && profile.journeyStart !== true
    ? null
    : planLegacyJourney(width, height, profile.journeyLegs ?? 1, rng, hudAvoid);
  const randomStartIndex = journey === null ? Math.floor(rng() * (width * height)) : 0;
  const rawStart = journey?.start ?? { x: randomStartIndex % width, y: Math.floor(randomStartIndex / width) };
  const deterministicSafetyStart = !hasFullLegacyNeighborContext(width, height, rawStart);
  const start = deterministicSafetyStart ? { x: 1, y: 1 } : rawStart;
  // journeyStart alone pins only the start: the walk stays the profile's random checkpoint walk.
  const journeyWaypoints = profile.journeyLegs === undefined ? [] : (journey?.waypoints.slice() ?? []);
  let journeyGoal: LegacyPoint | null = null;
  let current = clonePoint(start);
  let remainingCheckpoints = requestedCheckpoints;
  let acceptedCheckpoints = 0;
  let backtracks = 0;
  let longestPathLength = 0;
  let goal = clonePoint(start);
  const checkpointTiles: LegacyPoint[] = [];
  let pathLengthCount = 0;
  let safetyIterations = 0;
  const safetyIterationLimit = Math.max(width * height * 8, requestedCheckpoints * linearSize * 4);
  // Reset whenever a checkpoint is reached (new leg, no heading to continue)
  // or a backtrack fires (current teleports to a different tile, so the
  // previous heading is no longer meaningful).
  let lastDirection: LegacyPoint | null = null;

  while (remainingCheckpoints > 0 && safetyIterations < safetyIterationLimit) {
    const plannedWaypoint = journeyWaypoints.shift();
    const journeyCheckpoint = plannedWaypoint === undefined
      ? null
      : resolveLegacyJourneyCheckpoint(
        width, height, pathMask, start, plannedWaypoint,
        // Only the last waypoint (the goal) keeps clear of the HUD; the corners of the walk are not marked tiles.
        journeyWaypoints.length === 0 ? hudAvoid : undefined
      );
    // A journey follows its plan; a waypoint with no acceptable tile near it falls back to the random pick.
    const checkpointResult = journeyCheckpoint !== null
      ? { checkpoint: journeyCheckpoint, remainingCheckpoints: remainingCheckpoints - 1 }
      : resolveLegacyCheckpoint(width, height, pathMask, start, remainingCheckpoints, rng);
    remainingCheckpoints = checkpointResult.remainingCheckpoints;
    const checkpoint = checkpointResult.checkpoint;
    if (!checkpoint) {
      break;
    }

    acceptedCheckpoints += 1;
    checkpointTiles.push(clonePoint(checkpoint));
    lastDirection = null;

    while (safetyIterations < safetyIterationLimit) {
      safetyIterations += 1;
      if (!isPathAt(pathMask, current)) {
        pathMask[current.y]![current.x] = true;
        pathTiles.push(clonePoint(current));
      }
      pathLengths.set(keyForPoint(current), pathLengthCount);

      if (isSamePoint(current, checkpoint)) {
        // The last waypoint reached is the goal of a journey.
        journeyGoal = journey === null ? null : clonePoint(checkpoint);
        break;
      }

      const previous = clonePoint(current);
      const next = findLegacyNextTile(
        width, height, pathMask, current, checkpoint, start, false, rng,
        lastDirection, profile.straightnessBias
      );
      if (next) {
        lastDirection = { x: next.x - current.x, y: next.y - current.y };
        current = next;
        pathLengthCount += 1;
        continue;
      }

      if (pathLengthCount > longestPathLength) {
        longestPathLength = pathLengthCount;
        goal = previous;
      }

      const backtracked = backtrackLegacyPath(width, height, pathMask, pathTiles, checkpoint, start, rng);
      backtracks += 1;
      if (!backtracked) {
        break;
      }

      lastDirection = null;
      current = backtracked;
      pathLengthCount = pathLengths.get(keyForPoint(current)) ?? 0;
    }
  }

  if (journeyGoal !== null && !isSamePoint(journeyGoal, start)) {
    goal = journeyGoal;
    longestPathLength = Math.max(longestPathLength, pathLengthCount);
  }
  if (isSamePoint(goal, start) && pathTiles.length > 1) {
    goal = pathTiles[pathTiles.length - 1] ?? start;
    longestPathLength = Math.max(longestPathLength, pathTiles.length - 1);
  }

  const grid = createLegacyFloorGrid(width, height);
  const wallArray: LegacyPoint[] = [];

  for (const pathTile of pathTiles) {
    for (const direction of LEGACY_STEP_DIRECTIONS) {
      const neighbor = { x: pathTile.x + direction.x, y: pathTile.y + direction.y };
      if (
        hasFullLegacyNeighborContext(width, height, neighbor)
        && !isPathAt(pathMask, neighbor)
        && !isSamePoint(neighbor, goal)
      ) {
        grid[neighbor.y]![neighbor.x] = false;
        wallArray.push(neighbor);
      }
    }
  }

  for (const pathTile of pathTiles) {
    grid[pathTile.y]![pathTile.x] = true;
  }

  return {
    grid,
    start,
    goal,
    generationBuildTrace: {
      checkpointTiles,
      pathTiles: pathTiles.map(clonePoint),
      sourceGoal: clonePoint(goal),
      start: clonePoint(start)
    },
    wallArray,
    pathBuilderStats: {
      topology: 'legacy-checkpoint-path-builder',
      requestedCheckpoints,
      acceptedCheckpoints,
      pathTiles: pathTiles.length,
      wallArrayEntries: wallArray.length,
      backtracks,
      exhaustedCheckpoints: remainingCheckpoints === 0,
      longestPathLength,
      deterministicSafetyStart
    }
  };
};

// Walls off dead-end leaf tiles (<=1 walkable neighbor) one at a time, down
// to maxDeadEndCount, retreating naturally: removing a leaf can expose its
// former only-neighbor as a new leaf, so the dead-end set is recomputed each
// iteration. Never touches start/goal/solutionPath tiles, so the solution
// route's reachability and length are unaffected by pruning.
const pruneLegacyDeadEnds = (
  grid: boolean[][],
  start: LegacyPoint,
  goal: LegacyPoint,
  solutionPath: readonly LegacyPoint[],
  maxDeadEndCount: number,
  rng: () => number
): LegacyPoint[] => {
  const height = grid.length;
  const width = grid[0]?.length ?? 0;
  const protectedTiles = new Set<string>([
    keyForPoint(start),
    keyForPoint(goal),
    ...solutionPath.map(keyForPoint)
  ]);
  const prunedTiles: LegacyPoint[] = [];

  const countWalkableNeighbors = (point: LegacyPoint): number => (
    LEGACY_STEP_DIRECTIONS.filter((direction) => {
      const neighbor = { x: point.x + direction.x, y: point.y + direction.y };
      return hasFullLegacyNeighborContext(width, height, neighbor) && grid[neighbor.y]![neighbor.x] === true;
    }).length
  );

  const collectDeadEnds = (): LegacyPoint[] => {
    const deadEnds: LegacyPoint[] = [];
    for (let y = 1; y < height - 1; y += 1) {
      for (let x = 1; x < width - 1; x += 1) {
        if (!grid[y]![x] || protectedTiles.has(keyForPoint({ x, y }))) {
          continue;
        }
        if (countWalkableNeighbors({ x, y }) <= 1) {
          deadEnds.push({ x, y });
        }
      }
    }
    return deadEnds;
  };

  let deadEnds = collectDeadEnds();
  let guard = 0;
  const guardLimit = width * height * 4;

  while (deadEnds.length > maxDeadEndCount && guard < guardLimit) {
    guard += 1;
    const tile = deadEnds[Math.floor(rng() * deadEnds.length)];
    if (!tile) {
      break;
    }

    grid[tile.y]![tile.x] = false;
    prunedTiles.push(clonePoint(tile));
    deadEnds = collectDeadEnds();
  }

  return prunedTiles;
};

// Level 1 "straight line" layout. Deliberately independent of the checkpoint
// random walk and of every post-carve stage (minimum-solution-length goal
// rebasing, 2x2 normalisation, shortcuts, reinforcement, dead-end pruning,
// border wrap/feeder carving): all of those exist to add or repair
// structure, and a corridor must have none. The border ring (x=0, y=0,
// x=w-1, y=h-1) stays wall so the corridor can never touch an edge and wrap.
// The output is seed-independent; `seed` is only echoed back on the snapshot.
const createLegacyCorridorMaze = (
  width: number,
  height: number,
  seed: number
): LegacyMazeSnapshot => {
  const grid = createEmptyGrid(width, height);
  const pathTiles: LegacyPoint[] = [];
  // Runs along the board's longer axis so a portrait board gets a tall line
  // (the long way up the screen) and a landscape or square board a wide one.
  // Square boards stay horizontal. Reading order: start at the top/left end.
  if (height > width) {
    const columnX = Math.floor(width / 2);
    for (let y = 1; y <= height - 2; y += 1) {
      grid[y]![columnX] = true;
      pathTiles.push({ x: columnX, y });
    }
  } else {
    const rowY = Math.floor(height / 2);
    for (let x = 1; x <= width - 2; x += 1) {
      grid[rowY]![x] = true;
      pathTiles.push({ x, y: rowY });
    }
  }

  const start = clonePoint(pathTiles[0]!);
  const goal = clonePoint(pathTiles[pathTiles.length - 1]!);
  const searchWorkspace = createLegacyGridSearchWorkspace(grid);
  const { goal: normalizedGoal, stats: playableTopologyStats } = normalizeLegacyPlayableTopology(grid, start, goal);
  const solutionPath = buildShortestPath(grid, start, normalizedGoal);
  const routeQualityStats = measureLegacyRouteQuality(grid, start, normalizedGoal, solutionPath, searchWorkspace);
  playableTopologyStats.reachableFloors = resolveReachableFloorDistances(grid, start).size;
  playableTopologyStats.resolvedGoalDistance = Math.max(0, solutionPath.length - 1);
  const wrapTopologyDiagnostics = resolveLegacyWrapTopologyDiagnostics({
    goal: normalizedGoal,
    grid,
    width,
    height,
    solutionPath,
    start
  // A corridor never carries wrap endpoints, so no wrap axis is "required"
  // here whatever the caller's profile defaults say; otherwise a bare
  // { layout: 'corridor' } profile would report an unsatisfied requirement.
  }, { horizontal: false, vertical: false });
  latestLegacyMazeSearchDiagnostics = {
    ...searchWorkspace.diagnostics
  };

  return {
    source: 'play-generated',
    width,
    height,
    grid,
    start: clonePoint(start),
    goal: clonePoint(normalizedGoal),
    solutionPath,
    seed,
    wrapTopologyDiagnostics,
    generationBuildTrace: {
      checkpointTiles: [clonePoint(goal)],
      deadEndPrunedTiles: [],
      finalGoal: clonePoint(normalizedGoal),
      pathTiles: pathTiles.map(clonePoint),
      reinforcementShortcutTiles: [],
      shortcutTiles: [],
      sourceGoal: clonePoint(goal),
      start: clonePoint(start)
    },
    pathBuilderStats: {
      topology: 'legacy-checkpoint-path-builder',
      requestedCheckpoints: 1,
      acceptedCheckpoints: 1,
      pathTiles: pathTiles.length,
      wallArrayEntries: 0,
      backtracks: 0,
      exhaustedCheckpoints: true,
      longestPathLength: pathTiles.length - 1,
      deterministicSafetyStart: false
    },
    playableTopologyStats,
    routeQualityStats,
    shortcutsCreated: 0,
    shortcutStats: {
      requested: 0,
      attempts: 0,
      wallArrayEntries: 0,
      uniqueWallCandidates: 0,
      created: 0,
      exhaustedWallArray: false,
      qualityReinforcementBudget: 0
    }
  };
};

/**
 * The maze for a seed. A profile with a HUD footprint keeps the start and the end star out from under it (the
 * lifecycle only passes the footprint when the plain maze for the seed collides: legacyGenerationLifecycle.ts).
 */
export const createLegacyMaze = (
  width: number,
  height: number,
  seed: number,
  shortcutCount?: number,
  generationProfile?: Partial<LegacyMazeGenerationProfile> | null
): LegacyMazeSnapshot => buildLegacyMaze(width, height, seed, shortcutCount, generationProfile, resolveLegacyHudAvoid(generationProfile));

const buildLegacyMaze = (
  width: number,
  height: number,
  seed: number,
  shortcutCount: number | undefined,
  generationProfile: Partial<LegacyMazeGenerationProfile> | null | undefined,
  hudAvoid: LegacyTileAvoid | undefined
): LegacyMazeSnapshot => {
  const minGridAxis = generationProfile?.minGridAxis;
  const normalizedWidth = normalizeGridDimension(width, minGridAxis);
  const normalizedHeight = normalizeGridDimension(height, minGridAxis);
  const linearSize = (normalizedWidth + normalizedHeight) / 2;
  const profile = normalizeLegacyMazeGenerationProfile(generationProfile);
  if (profile.layout === 'corridor') {
    return createLegacyCorridorMaze(normalizedWidth, normalizedHeight, seed);
  }
  const {
    grid,
    start: sourceStart,
    goal: sourceGoal,
    generationBuildTrace,
    wallArray,
    pathBuilderStats
  } = createLegacyCheckpointPathMaze(normalizedWidth, normalizedHeight, seed, profile, hudAvoid);
  const searchWorkspace = createLegacyGridSearchWorkspace(grid);
  let start = clonePoint(sourceStart);
  const rng = createSeededRng(seed ^ 0x5a17c0de);
  const baseShortcutCount = linearSize > 35
    ? (shortcutCount ?? Math.trunc(linearSize * legacyTuning.board.shortcutCountModifier.game))
    : 0;
  const resolvedShortcutCount = clampInteger(
    Math.trunc(baseShortcutCount * profile.shortcutCountMultiplier),
    0,
    Math.max(0, baseShortcutCount * 2)
  );
  const { goal: normalizedGoal, stats: playableTopologyStats } = normalizeLegacyPlayableTopology(grid, start, sourceGoal, hudAvoid);
  const minimumSolutionPathLength = Math.max(LEGACY_MIN_SCALE, Math.floor(linearSize * 1.5));
  let {
    goal,
    routeQualityStats,
    solutionPath
  } = resolveLegacyFinalRouteState(
    grid,
    start,
    normalizedGoal,
    minimumSolutionPathLength,
    playableTopologyStats,
    searchWorkspace,
    hudAvoid
  );

  normalizeLegacyOpenTwoByTwoFloorBlocks(
    grid,
    start,
    [goal],
    solutionPath,
    seed ^ 0x6d2b79f5,
    searchWorkspace
  );
  ({
    goal,
    routeQualityStats,
    solutionPath
  } = resolveLegacyFinalRouteState(
    grid,
    start,
    goal,
    minimumSolutionPathLength,
    playableTopologyStats,
    searchWorkspace,
    hudAvoid
  ));

  const shortcutResult = applyLegacyShortcutBridges(grid, rng, resolvedShortcutCount, wallArray);
  const shortcutStats = shortcutResult.stats;
  ({
    goal,
    routeQualityStats,
    solutionPath
  } = resolveLegacyFinalRouteState(
    grid,
    start,
    goal,
    minimumSolutionPathLength,
    playableTopologyStats,
    searchWorkspace,
    hudAvoid
  ));

  const routeQualityReinforcementBudget = resolvedShortcutCount > 0
    ? Math.trunc(Math.max(8, resolvedShortcutCount * 3) * profile.routeQualityReinforcementMultiplier)
    : 0;
  shortcutStats.qualityReinforcementBudget = routeQualityReinforcementBudget;
  const resolveRemainingRouteQualityReinforcementBudget = (created: number): number => Math.max(
    0,
    routeQualityReinforcementBudget - created
  );
  const reinforcementStats = reinforceLegacyRouteQuality(
    grid,
    rng,
    start,
    goal,
    solutionPath,
    routeQualityStats,
    resolveRemainingRouteQualityReinforcementBudget(0),
    searchWorkspace
  );
  if (reinforcementStats.created > 0) {
    solutionPath = reinforcementStats.solutionPath;
    routeQualityStats = reinforcementStats.routeQualityStats;
    shortcutStats.created += reinforcementStats.created;
    shortcutStats.qualityReinforcementAttempts = reinforcementStats.attempts;
    shortcutStats.qualityReinforcementCreated = reinforcementStats.created;
  }

  if (solutionPath.length < minimumSolutionPathLength) {
    ({
      goal,
      routeQualityStats,
      solutionPath
    } = resolveLegacyFinalRouteState(
      grid,
      start,
      goal,
      minimumSolutionPathLength,
      playableTopologyStats,
      searchWorkspace,
      hudAvoid
    ));
  }

  // Dead-end pruning must run before the border-wrap/feeder stages below:
  // those stages carve single-tile-deep spokes from the border inward, which
  // can legitimately look like a dead end (<=1 walkable neighbor) until the
  // wrap pairing on the far side is accounted for. Pruning after them would
  // wall off freshly-carved wrap connectors and break wrap-topology
  // diagnostics; pruning before them only ever touches interior tiles from
  // the checkpoint/shortcut/reinforcement stages, which the wrap stages then
  // carve around normally.
  const deadEndPruneTiles = profile.maxDeadEndCount === null
    ? []
    : pruneLegacyDeadEnds(grid, start, goal, solutionPath, profile.maxDeadEndCount, rng);

  const feederPairingConnections = (
    profile.borderFeederTargetPerSide === 1
    && !profile.requiredOppositeBorderConnections.horizontal
    && profile.requiredOppositeBorderConnections.vertical
  )
    ? {
        horizontal: true,
        vertical: profile.requiredOppositeBorderConnections.vertical
      }
    : profile.requiredOppositeBorderConnections;
  const mandatoryBorderWrapTiles = applyLegacyMandatoryOppositeBorderConnections(
    grid,
    seed,
    feederPairingConnections,
    profile.bleedPlacement === 'least-saving' ? { start, goal } : undefined
  );
  const wrapShape = profile.wrapShape;
  const ladderDoubled = wrapShape !== undefined && (wrapShape.horizontal > 1 || wrapShape.vertical > 1);
  if (wrapShape !== undefined && ladderDoubled) {
    mandatoryBorderWrapTiles.push(...applyLegacyWrapLadderSecondWraps(grid, wrapShape, { start, goal }));
  }
  const perimeterFeederTiles = applyLegacyPerimeterFeederConnections(
    grid,
    seed,
    profile.borderFeederTargetPerSide,
    profile.requiredOppositeBorderConnections
  );
  const borderWrapTiles = applyLegacyOppositeBorderConnections(grid, profile.requiredOppositeBorderConnections);
  normalizeLegacyAdjacentBorderOpenings(grid, seed ^ 0x4cf5ad43);
  // MAZER-L8: cap bleed-off paths per axis, keep two on one axis far apart, and reject any that cuts the
  // route below the floor (a required axis always keeps its least harmful path).
  // Gameplay profiles only (the budget ladder, or a profile that opts in with bleedPlacement). The main-menu demo
  // reads the ladder profile too (MAZER-MENU-BLEED); only the default profile keeps its many openings.
  const bleedLimitClosedTiles = (profile.geometryBudgetLevel !== undefined || profile.bleedPlacement !== undefined)
    ? enforceBleedPathLimits(grid, start, goal, {
    // Wrap ladder: the shape's count per axis (the ladder already holds a doubled axis to >= 41 cells).
    capPerAxis: wrapShape !== undefined
      ? { horizontal: wrapShape.horizontal, vertical: wrapShape.vertical }
      : {
        horizontal: resolveBleedAxisCap(normalizedHeight, profile.borderFeederTargetPerSide),
        vertical: resolveBleedAxisCap(normalizedWidth, profile.borderFeederTargetPerSide)
      },
    requiredAxes: profile.requiredOppositeBorderConnections,
    minRouteRatio: ladderDoubled ? BLEED_LADDER_MIN_ROUTE_RATIO : BLEED_DEFAULT_MIN_ROUTE_RATIO,
    maxSingleSavingRatio: ladderDoubled ? BLEED_LADDER_MAX_SINGLE_SAVING_RATIO : BLEED_DEFAULT_MAX_SINGLE_SAVING_RATIO,
    minSeparation: ladderDoubled ? BLEED_LADDER_MIN_SEPARATION : DEFAULT_MIN_SEPARATION
  }).clearedTiles
    : [];
  normalizeLegacyOpenTwoByTwoFloorBlocks(
    grid,
    start,
    [goal, ...collectLegacyProtectedBorderTopology(grid)],
    solutionPath,
    seed ^ 0x1b873593,
    searchWorkspace
  );
  solutionPath = buildShortestPath(grid, start, goal);
  routeQualityStats = measureLegacyRouteQuality(grid, start, goal, solutionPath, searchWorkspace);
  const finalReinforcementStats = reinforceLegacyRouteQuality(
    grid,
    rng,
    start,
    goal,
    solutionPath,
    routeQualityStats,
    resolveRemainingRouteQualityReinforcementBudget(reinforcementStats.created),
    searchWorkspace
  );
  if (finalReinforcementStats.created > 0) {
    solutionPath = finalReinforcementStats.solutionPath;
    routeQualityStats = finalReinforcementStats.routeQualityStats;
    shortcutStats.created += finalReinforcementStats.created;
    shortcutStats.qualityReinforcementAttempts = (
      (shortcutStats.qualityReinforcementAttempts ?? 0) + finalReinforcementStats.attempts
    );
    shortcutStats.qualityReinforcementCreated = (
      (shortcutStats.qualityReinforcementCreated ?? 0) + finalReinforcementStats.created
    );
  }
  // MAZER-GEN-005: floor the start cannot reach (a mandatory wrap spoke chosen on a column with no floor
  // runs the whole column and never joins the maze) is walled back up. The route, start and goal are
  // untouched: an unreachable cell is by definition off every route.
  const baseIslandCells = fillFloorIslands({ width: normalizedWidth, height: normalizedHeight, grid, start }).length;
  playableTopologyStats.reachableFloors = resolveReachableFloorDistances(grid, start).size;
  playableTopologyStats.resolvedGoalDistance = Math.max(0, solutionPath.length - 1);
  const wrapTopologyDiagnostics = resolveLegacyWrapTopologyDiagnostics({
    goal,
    grid,
    width: normalizedWidth,
    height: normalizedHeight,
    solutionPath,
    start
  }, profile.requiredOppositeBorderConnections);
  latestLegacyMazeSearchDiagnostics = {
    ...searchWorkspace.diagnostics
  };

  return {
    source: 'play-generated',
    width: normalizedWidth,
    height: normalizedHeight,
    grid,
    start: clonePoint(start),
    goal: clonePoint(goal),
    solutionPath,
    seed,
    ...(profile.hudKeepOut !== undefined ? { hudKeepOut: profile.hudKeepOut } : {}),
    wrapTopologyDiagnostics,
    generationBuildTrace: {
      ...generationBuildTrace,
      deadEndPrunedTiles: [...deadEndPruneTiles, ...bleedLimitClosedTiles].map(clonePoint),
      finalGoal: clonePoint(goal),
      reinforcementShortcutTiles: [
        ...reinforcementStats.createdTiles,
        ...finalReinforcementStats.createdTiles,
        ...mandatoryBorderWrapTiles,
        ...perimeterFeederTiles,
        ...borderWrapTiles
      ].map(clonePoint),
      start: clonePoint(start),
      shortcutTiles: shortcutResult.createdTiles.map(clonePoint)
    },
    pathBuilderStats,
    playableTopologyStats,
    routeQualityStats,
    shortcutsCreated: shortcutStats.created,
    shortcutStats,
    ...(baseIslandCells > 0 ? { islandStats: { base: baseIslandCells, dropped: 0, forced: 0 } } : {})
  };
};

export const createLegacyGeneratedMenuMaze = (
  width: number,
  height: number,
  seed: number,
  shortcutCount?: number,
  generationProfile?: Partial<LegacyMazeGenerationProfile> | null
): LegacyMazeSnapshot => ({
  ...createLegacyMaze(
    width,
    height,
    seed,
    shortcutCount ?? resolveLegacyGeneratedMenuShortcutCount(width, height),
    generationProfile
  ),
  source: 'menu-generated'
});

// The hand-authored snapshot blueprint is a fixed, pre-baked layout (not
// dynamically fit to the live screen), so it stays square by design --
// width and height are just both the blueprint's one size.
export const createLegacyMenuMaze = (seed: number): LegacyMazeSnapshot => {
  const blueprint = resolveLegacyMenuSnapshotBlueprint();
  const size = blueprint.size;
  const grid = createEmptyGrid(size, size);
  const solutionPath = blueprint.solutionPath.map((point) => ({ ...point }));

  carvePolyline(grid, solutionPath);
  for (const branch of blueprint.branches) {
    carvePolyline(grid, branch.points);
  }

  const start = solutionPath[0]!;
  const goal = solutionPath.at(-1)!;

  return {
    source: 'menu-snapshot',
    width: size,
    height: size,
    grid,
    start,
    goal,
    solutionPath,
    seed,
    shortcutsCreated: 0,
    shortcutStats: {
      requested: 0,
      attempts: 0,
      wallArrayEntries: 0,
      uniqueWallCandidates: 0,
      created: 0,
      exhaustedWallArray: false
    }
  };
};

export const isWalkableTile = (maze: Pick<LegacyMazeSnapshot, 'grid'>, point: LegacyPoint): boolean => (
  maze.grid[point.y]?.[point.x] === true
);

// A gated bleed-off path's border cells are closed (wall) until its gate is lit (MAZER-L10).
export const resolveLegacyNavigationTarget = (
  maze: Pick<LegacyMazeSnapshot, 'grid'> & Partial<Pick<LegacyMazeSnapshot, 'bleedGates' | 'width' | 'height'>>,
  point: LegacyPoint,
  deltaX: number,
  deltaY: number
): LegacyPoint | null => {
  const target = {
    x: point.x + Math.sign(deltaX),
    y: point.y + Math.sign(deltaY)
  };
  if (isWalkableTile(maze, target)) {
    return isLegacyBleedGateCellHidden(maze, target.x, target.y) ? null : target;
  }

  const wrapped = resolveWrappedGridPoint(maze.grid, target);
  return wrapped && isWalkableTile(maze, wrapped) && !isLegacyBleedGateCellHidden(maze, wrapped.x, wrapped.y) ? wrapped : null;
};

export const isLegacyWrappedStepTransition = (from: LegacyPoint, to: LegacyPoint): boolean => (
  Math.abs(to.x - from.x) > 1 || Math.abs(to.y - from.y) > 1
);

export const movePoint = (point: LegacyPoint, deltaX: number, deltaY: number): LegacyPoint => ({
  x: point.x + deltaX,
  y: point.y + deltaY
});
