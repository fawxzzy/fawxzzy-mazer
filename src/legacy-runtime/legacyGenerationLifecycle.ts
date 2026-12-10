import { isCellInHudKeepOut, normalizeLegacyHudKeepOut } from './legacyHudKeepOut';
import {
  createLegacyGeneratedMenuMaze,
  createLegacyMaze,
  LEGACY_MIN_GRID_AXIS,
  normalizeGridDimension,
  normalizeLegacyMazeGenerationProfile,
  resolveLegacyShortestPath,
  resolveLegacyWrapTopologyDiagnostics,
  type LegacyMazeSnapshot,
  type LegacyMazeGenerationProfile,
  type LegacyPoint
} from './legacyMaze';
import { timeLegacyMazeGeneration } from './legacyGenerationTiming';
import type { LegacyBleedGate } from './legacyBleedGateState';
import {
  isBleedGateLevel,
  measureLegacyBleedGateWrapPenalty,
  placeLegacyBleedGateSet,
  resolveLegacyBleedGatesForLevel,
  type LegacyBleedGatePlacement
} from './legacyBleedGates';
import { listBleedPaths } from './legacyBleedPaths';
import {
  countWrapLadderShape,
  isWrapLadderDoubled,
  resolveSwitchLadderCap,
  resolveWrapLadderShape,
  reduceWrapLadderShape,
  type WrapLadderShape
} from './legacyWrapLadder';
import {
  GEOMETRY_BUDGET_BASE_CANDIDATES,
  GEOMETRY_BUDGET_WINDOW,
  GEOMETRY_BUDGET_CEILING,
  scaleGeometryBudgetFelt,
  GEOMETRY_BUDGET_LOOP_BASE_ATTEMPTS,
  GEOMETRY_BUDGET_TIE_RETRY_BASES,
  GEOMETRY_BUDGET_TUNE_ATTEMPTS,
  GEOMETRY_BUDGET_WRAP_BASE_ATTEMPTS,
  resolveGeometryBudgetCandidateSeed,
  resolveGeometryBudgetFeltLevel,
  resolveGeometryBudgetForks,
  resolveGeometryBudgetBoardFeltPermille,
  resolveGeometryBudgetBoardFillFloor,
  resolveGeometryBudgetFillFloor,
  resolveGeometryBudgetFringeCells,
  resolveGeometryBudgetLoopPlan,
  resolveGeometryBudgetMaxBranch,
  resolveGeometryBudgetReverseFloor,
  resolveGeometryBudgetRouteBranch,
  resolveGeometryBudgetRouteTarget,
  resolveGeometryBudgetTarget,
  resolveGeometryBudgetGateSearch,
  resolveGeometryBudgetLoneWrapAxis,
  resolveGeometryBudgetWrapCeilingAllowance
} from './legacyGeometryBudget';
import { LEGACY_EMPTY_LOOP_PLAN, type LegacyLoopPlan } from './legacyMazeLoops';
import { forceRemoveOneTileStubs } from './legacyMazeStubs';
import { applyOneTileStubRule } from './legacyMazeStubPass';
import { applyStaircasePass, readLegacyStaircaseFlagFromLocation } from './legacyMazeStaircase';
import { measureFelt } from './legacyMazeFeltDifficulty';
import { applyMazeQualityPass, isMazeQualityPassEnabled, resolveQualityLoopPlan } from './legacyMazeQualityPass';
import { FELT_TIE_DEVIATION_LIMIT_PERCENT, FELT_WRAP_PRICE_PERCENT, tuneMazeFeltToTarget } from './legacyMazeFeltTuning';
import { normalizeLegacyRuntimeSeed } from './legacyRuntimeSeed';
import { clampInteger } from './legacyDefaults';
import { LEGACY_BOARD_SIZE_RULE2_CAP_SCALE, resolveLegacyBoardDimensions } from './legacyBoardScale';
import { applyLegacyGridGrowth } from './legacyBoardFullHeight';
import { resolveLegacyMazeComplexity } from './legacyProgression';
import { legacyTuning } from '../config/tuning';

export type LegacyGenerationMode = 'menu' | 'play';
export type LegacyMazeBuildKind = 'menu-generated' | 'play-generated';
export type LegacyGenerationProcessStageId = 0 | 3 | 4 | 5 | 6 | 7 | 8;
export type LegacyGenerationStageName = 'CreateGrid' | 'MapPath' | 'CreatePath' | 'CreateShortCuts' | 'Draw' | 'Finalize' | 'Reset';
export type LegacyGenerationDelayDurationSource = 'legacy-variable-unrecovered';
export type LegacyGenerationCompletionSignal =
  | 'grid-spawn-complete'
  | 'checkpoint-budget-exhausted'
  | 'path-array-exhausted'
  | 'shortcut-budget-exhausted'
  | 'draw-iteration-complete'
  | 'player-finalized'
  | 'menu-reset-delay-rearmed'
  | 'play-reset-template-return';
export type LegacyGenerationStageExecutionKind =
  | 'full-stage'
  | 'row-slice'
  | 'checkpoint-pass'
  | 'path-batch'
  | 'shortcut-attempt'
  | 'finalize-state'
  | 'reset-branch';
export type LegacyGenerationStageBatchUnit = 'rows' | 'checkpoint-passes' | 'path-tiles' | 'shortcut-attempts' | null;
export type LegacyGenerationEntryStageId = 0;
export type LegacyGenerationStageCursorPhase = 'queued-entry' | 'consumed-finalized' | 'reset-branch';
export type LegacyGenerationRequestReason =
  | 'boot-menu'
  | 'play-start'
  | 'menu-return'
  | 'menu-demo-goal-reset'
  | 'menu-demo-missing-episode'
  | 'play-goal-reset'
  | 'overlay-rebuild';

export interface LegacyGenerationStageContract {
  advancesToStageId: LegacyGenerationProcessStageId | null;
  batchSize: number | null;
  batchUnit: LegacyGenerationStageBatchUnit;
  completionSignal: LegacyGenerationCompletionSignal;
  executionKind: LegacyGenerationStageExecutionKind;
  id: LegacyGenerationProcessStageId;
  name: LegacyGenerationStageName;
  skipToStageIdWhenDisabled: LegacyGenerationProcessStageId | null;
}

export interface LegacyGenerationStageCursor {
  completionSignal: LegacyGenerationCompletionSignal;
  currentStageId: LegacyGenerationProcessStageId;
  phase: LegacyGenerationStageCursorPhase;
  previousStageIds: LegacyGenerationProcessStageId[];
  processComplete: boolean;
  remainingStageIds: LegacyGenerationProcessStageId[];
}

export interface LegacyGenerationBudgetContract {
  checkpointCount: number;
  checkpointModifier: number;
  scale: number;
  shortcutCount: number;
  shortcutCountModifier: number;
  shortcutStageEnabled: boolean;
}

export interface LegacyGenerationTickGateContract {
  armsDelayStartOnQueue: boolean;
  consumesWhileInitialized: boolean;
  consumesWhileUninitialized: boolean;
  entryStageId: LegacyGenerationEntryStageId;
  initializedResetBypassesDelayGate: boolean;
  levelBuildingDelayDurationMs: number | null;
  levelBuildingDelayDurationSource: LegacyGenerationDelayDurationSource;
  requiresLevelBuildingDelayStartedFlag: boolean;
  requiresLevelBuildingStartTime: boolean;
  resetsLevelBuildingTimerAfterConsume: boolean;
  waitsForLevelBuildingDelay: boolean;
}

export interface LegacyGenerationRequest {
  aspectRatio?: number;
  budget: LegacyGenerationBudgetContract;
  buildKind: LegacyMazeBuildKind;
  dueAtMs: number;
  executionPlan: LegacyGenerationStageContract[];
  gate: LegacyGenerationTickGateContract;
  generationProfile?: LegacyMazeGenerationProfile;
  mode: LegacyGenerationMode;
  // Set only when the request was built with precompute: true -- lets
  // consumeLegacyGenerationRequest skip a second (redundant, and
  // identically-seeded so never different) generation pass. See that
  // option's own comment on createLegacyGenerationRequest for why this
  // exists.
  precomputedMaze?: LegacyMazeSnapshot;
  processStageIds: LegacyGenerationProcessStageId[];
  queuedAtMs: number;
  reason: LegacyGenerationRequestReason;
  selectionCandidateCount?: number;
  selectionTolerance?: number;
  seed: number;
  stageCursor: LegacyGenerationStageCursor;
  targetComplexity?: number;
}

export interface LegacyGenerationConsumption {
  initialPlayer: LegacyPoint;
  initialTrail: LegacyPoint[];
  maze: LegacyMazeSnapshot;
  startsPlayTimer: boolean;
  titleVisible: boolean;
}

export interface LegacyGenerationSelectionOptions {
  candidateCount?: number;
  // Analysis and tests only: replaces a ladder level's own loop plan (multiple
  // routes). LEGACY_EMPTY_LOOP_PLAN forces a single-route maze. Production callers
  // leave it undefined so the level's plan applies.
  loopPlan?: LegacyLoopPlan;
  // Analysis and tests only: replaces the wrap rungs a ladder maze owns (0 = plain base,
  // 1 = one wrap corridor on the seeded axis, 2 = both) and the percent of the wrap saving priced into
  // the target. Production callers leave both undefined so the level's fade and
  // FELT_WRAP_PRICE_PERCENT apply.
  wrapPricePercent?: number;
  wrapRungs?: number;
  targetComplexity?: number | null;
  tolerance?: number;
  // MAZER-GEN-020 (flagged prototype, QA only): true re-lays corridors as staircases after the build (legacyMazeStaircase.ts).
  // Undefined reads the page's ?staircase=1; absent and off leave every maze byte-identical.
  staircase?: boolean;
}

export interface LegacyGenerationSelectionReview {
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
}

export const LEGACY_REQUIRED_GENERATION_PROCESS_STAGE_IDS: readonly LegacyGenerationProcessStageId[] = [0, 3, 4, 6, 7, 8];
export const LEGACY_OPTIONAL_SHORTCUT_PROCESS_STAGE_ID: LegacyGenerationProcessStageId = 5;
export const LEGACY_GENERATION_ENTRY_STAGE_ID: LegacyGenerationEntryStageId = 0;
export const LEGACY_LEVEL_BUILDING_DELAY_DURATION_MS: number | null = null;
export const LEGACY_LEVEL_BUILDING_DELAY_DURATION_SOURCE: LegacyGenerationDelayDurationSource = 'legacy-variable-unrecovered';

// MAZER-UI-098: the scale floor follows the board's grid-axis floor: 25 for every profile, 15 for a size-rule-2
// play profile (minGridAxis), whose early levels sit below scale 25 (level 1 at 22).
const LEGACY_MIN_SCALE = 25;
const LEGACY_MAX_SCALE = 150;
export const LEGACY_GENERATION_SELECTION_DEFAULT_CANDIDATES = 3;
export const LEGACY_GENERATION_SELECTION_DEFAULT_TOLERANCE = 8;
export const LEGACY_GENERATION_SELECTION_MAX_CANDIDATES = 9;
export const LEGACY_GENERATION_SELECTION_ADAPTIVE_RETRY_CANDIDATES = 3;
export const LEGACY_GENERATION_SELECTION_PRESSURE_RETRY_CANDIDATES = 3;
export const LEGACY_GENERATION_SELECTION_PRESSURE_RETRY_MIN_TARGET = 46;
const LEGACY_MENU_MIN_SHORTCUT_COUNT = 6;

// MAZER-PROG-020: the scale may be fractional (the board grows smoothly with the level), so it is
// clamped, not rounded to a whole number; whole-number scales behave exactly as before. Rounded to
// 1e-4 so a scale that arrives as 38.00000000000001 and 38 are one key.
const resolveLegacyGenerationScale = (scale: number, minScale: number = LEGACY_MIN_SCALE): number => (
  Math.max(minScale, Math.min(LEGACY_MAX_SCALE, Math.round(scale * 10000) / 10000))
);

const resolveLegacyShortcutCountModifier = (mode: LegacyGenerationMode): number => (
  mode === 'menu'
    ? legacyTuning.board.shortcutCountModifier.menu
    : legacyTuning.board.shortcutCountModifier.game
);

const resolveLegacyShortcutCount = (
  mode: LegacyGenerationMode,
  normalizedScale: number,
  shortcutCountModifier: number
): number => {
  const formulaCount = Math.trunc(normalizedScale * shortcutCountModifier);
  if (mode !== 'menu' || normalizedScale <= 35) {
    return formulaCount;
  }

  return Math.max(LEGACY_MENU_MIN_SHORTCUT_COUNT, formulaCount);
};

export const resolveLegacyGenerationBudgetContract = (
  mode: LegacyGenerationMode,
  scale: number,
  generationProfile?: Partial<LegacyMazeGenerationProfile> | null
): LegacyGenerationBudgetContract => {
  const profile = normalizeLegacyMazeGenerationProfile(generationProfile);
  const normalizedScale = resolveLegacyGenerationScale(scale, profile.minGridAxis ?? LEGACY_MIN_SCALE);
  const checkpointModifier = legacyTuning.board.checkPointModifier;
  const shortcutCountModifier = resolveLegacyShortcutCountModifier(mode);
  const baseCheckpointCount = Math.trunc(normalizedScale + (normalizedScale * checkpointModifier));
  const shortcutCount = clampInteger(
    Math.trunc(resolveLegacyShortcutCount(mode, normalizedScale, shortcutCountModifier) * profile.shortcutCountMultiplier),
    0,
    normalizedScale
  );

  return {
    scale: normalizedScale,
    checkpointModifier,
    checkpointCount: clampInteger(
      Math.trunc(baseCheckpointCount * profile.checkpointCountMultiplier),
      4,
      Math.trunc(normalizedScale * 2)
    ),
    shortcutCountModifier,
    shortcutCount,
    shortcutStageEnabled: normalizedScale > 35 && shortcutCount > 0
  };
};

export const resolveLegacyGenerationTickGateContract = (): LegacyGenerationTickGateContract => ({
  entryStageId: LEGACY_GENERATION_ENTRY_STAGE_ID,
  waitsForLevelBuildingDelay: true,
  armsDelayStartOnQueue: true,
  consumesWhileUninitialized: true,
  consumesWhileInitialized: false,
  requiresLevelBuildingStartTime: true,
  requiresLevelBuildingDelayStartedFlag: true,
  levelBuildingDelayDurationMs: LEGACY_LEVEL_BUILDING_DELAY_DURATION_MS,
  levelBuildingDelayDurationSource: LEGACY_LEVEL_BUILDING_DELAY_DURATION_SOURCE,
  initializedResetBypassesDelayGate: true,
  resetsLevelBuildingTimerAfterConsume: true
});

export const resolveLegacyGenerationProcessStageIds = (
  scale: number,
  generationProfile?: Partial<LegacyMazeGenerationProfile> | null,
  mode: LegacyGenerationMode = 'play'
): LegacyGenerationProcessStageId[] => (
  resolveLegacyGenerationBudgetContract(mode, scale, generationProfile).shortcutStageEnabled
    ? [...LEGACY_REQUIRED_GENERATION_PROCESS_STAGE_IDS.slice(0, 3), LEGACY_OPTIONAL_SHORTCUT_PROCESS_STAGE_ID, ...LEGACY_REQUIRED_GENERATION_PROCESS_STAGE_IDS.slice(3)]
    : [...LEGACY_REQUIRED_GENERATION_PROCESS_STAGE_IDS]
);

export const resolveLegacyMazeBuildKind = (mode: LegacyGenerationMode): LegacyMazeBuildKind => (
  mode === 'menu' ? 'menu-generated' : 'play-generated'
);

const resolveLegacyGenerationStageName = (
  stageId: LegacyGenerationProcessStageId
): LegacyGenerationStageName => {
  switch (stageId) {
    case 0:
      return 'CreateGrid';
    case 3:
      return 'MapPath';
    case 4:
      return 'CreatePath';
    case 5:
      return 'CreateShortCuts';
    case 6:
      return 'Draw';
    case 7:
      return 'Finalize';
    case 8:
      return 'Reset';
    default:
      return stageId satisfies never;
  }
};

const createLegacyStageContract = (
  mode: LegacyGenerationMode,
  stageId: LegacyGenerationProcessStageId,
  shortcutStageEnabled: boolean
): LegacyGenerationStageContract => {
  const pathStageAdvanceTarget: LegacyGenerationProcessStageId = shortcutStageEnabled ? 5 : 6;

  if (mode === 'play') {
    switch (stageId) {
      case 7:
        return {
          advancesToStageId: null,
          id: stageId,
          name: resolveLegacyGenerationStageName(stageId),
          completionSignal: 'player-finalized',
          executionKind: 'finalize-state',
          batchSize: null,
          batchUnit: null,
          skipToStageIdWhenDisabled: null
        };
      case 8:
        return {
          advancesToStageId: null,
          id: stageId,
          name: resolveLegacyGenerationStageName(stageId),
          completionSignal: 'play-reset-template-return',
          executionKind: 'reset-branch',
          batchSize: null,
          batchUnit: null,
          skipToStageIdWhenDisabled: null
        };
      case 6:
        return {
          advancesToStageId: 7,
          id: stageId,
          name: resolveLegacyGenerationStageName(stageId),
          completionSignal: 'draw-iteration-complete',
          executionKind: 'row-slice',
          batchSize: 1,
          batchUnit: 'rows',
          skipToStageIdWhenDisabled: null
        };
      default:
        return {
          advancesToStageId: stageId === 0 ? 3 : stageId === 3 ? 4 : stageId === 4 ? pathStageAdvanceTarget : stageId === 5 ? 6 : 7,
          id: stageId,
          name: resolveLegacyGenerationStageName(stageId),
          completionSignal: stageId === 0
            ? 'grid-spawn-complete'
            : stageId === 3
              ? 'checkpoint-budget-exhausted'
              : stageId === 4
                ? 'path-array-exhausted'
                : stageId === 5
                  ? 'shortcut-budget-exhausted'
                  : 'draw-iteration-complete',
          executionKind: 'full-stage',
          batchSize: null,
          batchUnit: null,
          skipToStageIdWhenDisabled: stageId === 5 ? 6 : null
        };
    }
  }

  switch (stageId) {
    case 0:
      return {
        advancesToStageId: 3,
        id: stageId,
        name: resolveLegacyGenerationStageName(stageId),
        completionSignal: 'grid-spawn-complete',
        executionKind: 'row-slice',
        batchSize: 1,
        batchUnit: 'rows',
        skipToStageIdWhenDisabled: null
      };
    case 3:
      return {
        advancesToStageId: 4,
        id: stageId,
        name: resolveLegacyGenerationStageName(stageId),
        completionSignal: 'checkpoint-budget-exhausted',
        executionKind: 'checkpoint-pass',
        batchSize: 1,
        batchUnit: 'checkpoint-passes',
        skipToStageIdWhenDisabled: null
      };
    case 4:
      return {
        advancesToStageId: pathStageAdvanceTarget,
        id: stageId,
        name: resolveLegacyGenerationStageName(stageId),
        completionSignal: 'path-array-exhausted',
        executionKind: 'path-batch',
        batchSize: 4,
        batchUnit: 'path-tiles',
        skipToStageIdWhenDisabled: null
      };
    case 5:
      return {
        advancesToStageId: 6,
        id: stageId,
        name: resolveLegacyGenerationStageName(stageId),
        completionSignal: 'shortcut-budget-exhausted',
        executionKind: 'shortcut-attempt',
        batchSize: 1,
        batchUnit: 'shortcut-attempts',
        skipToStageIdWhenDisabled: 6
      };
    case 6:
      return {
        advancesToStageId: 7,
        id: stageId,
        name: resolveLegacyGenerationStageName(stageId),
        completionSignal: 'draw-iteration-complete',
        executionKind: 'row-slice',
        batchSize: 1,
        batchUnit: 'rows',
        skipToStageIdWhenDisabled: null
      };
    case 7:
      return {
        advancesToStageId: null,
        id: stageId,
        name: resolveLegacyGenerationStageName(stageId),
        completionSignal: 'player-finalized',
        executionKind: 'finalize-state',
        batchSize: null,
        batchUnit: null,
        skipToStageIdWhenDisabled: null
      };
    case 8:
      return {
        advancesToStageId: LEGACY_GENERATION_ENTRY_STAGE_ID,
        id: stageId,
        name: resolveLegacyGenerationStageName(stageId),
        completionSignal: 'menu-reset-delay-rearmed',
        executionKind: 'reset-branch',
        batchSize: null,
        batchUnit: null,
        skipToStageIdWhenDisabled: null
      };
    default:
      return stageId satisfies never;
  }
};

export const resolveLegacyGenerationExecutionPlan = (
  mode: LegacyGenerationMode,
  scale: number,
  generationProfile?: Partial<LegacyMazeGenerationProfile> | null
): LegacyGenerationStageContract[] => {
  const budget = resolveLegacyGenerationBudgetContract(mode, scale, generationProfile);

  return resolveLegacyGenerationProcessStageIds(scale, generationProfile, mode)
    .map((stageId) => createLegacyStageContract(mode, stageId, budget.shortcutStageEnabled));
};

export const resolveLegacyGenerationStageCursor = (
  executionPlan: readonly LegacyGenerationStageContract[],
  phase: LegacyGenerationStageCursorPhase
): LegacyGenerationStageCursor => {
  const fallbackStage = executionPlan[0];
  const stage = executionPlan.find((candidate) => (
    phase === 'queued-entry'
      ? candidate.id === LEGACY_GENERATION_ENTRY_STAGE_ID
      : phase === 'consumed-finalized'
        ? candidate.id === 7
        : candidate.id === 8
  )) ?? fallbackStage;

  if (!stage) {
    throw new Error('Legacy generation stage cursor requires a non-empty execution plan.');
  }

  const stageIndex = executionPlan.findIndex((candidate) => candidate.id === stage.id);

  return {
    phase,
    currentStageId: stage.id,
    completionSignal: stage.completionSignal,
    previousStageIds: executionPlan.slice(0, Math.max(0, stageIndex)).map((candidate) => candidate.id),
    remainingStageIds: executionPlan.slice(stageIndex + 1).map((candidate) => candidate.id),
    processComplete: phase === 'consumed-finalized'
  };
};

const classifyLegacyGenerationDelivery = (
  difference: number,
  tolerance: number
): LegacyGenerationSelectionReview['delivery'] => {
  if (difference < -tolerance) {
    return 'under-target';
  }
  if (difference > tolerance) {
    return 'over-target';
  }
  return 'on-target';
};

const resolveLegacyGenerationDefaultCandidateCount = (targetComplexity: number): number => {
  if (targetComplexity >= 144) {
    return 9;
  }
  if (targetComplexity >= 112) {
    return 7;
  }
  if (targetComplexity >= 72) {
    return 5;
  }
  return LEGACY_GENERATION_SELECTION_DEFAULT_CANDIDATES;
};

// Difficulty/complexity tuning stays anchored to the single "scale" figure
// exactly as before -- only the final grid shape is split into
// width/height, using aspectRatio (width/height) to distribute the same
// approximate cell count (scale x scale) across a non-square grid instead
// of a square one. aspectRatio defaults to 1 (square), so every existing
// caller that doesn't pass it keeps generating exactly the same mazes as
// before this change.
export const resolveLegacyMazeDimensionsForScale = resolveLegacyBoardDimensions;

const buildLegacyRuntimeMazeForMode = (
  mode: LegacyGenerationMode,
  scale: number,
  seed: number,
  generationProfile?: Partial<LegacyMazeGenerationProfile> | null,
  aspectRatio = 1
): Omit<LegacyMazeSnapshot, 'generation'> => {
  const buildKind = resolveLegacyMazeBuildKind(mode);
  const profile = normalizeLegacyMazeGenerationProfile(generationProfile);
  const budget = resolveLegacyGenerationBudgetContract(mode, scale, profile);
  const resolvedShortcutCount = budget.shortcutStageEnabled ? budget.shortcutCount : 0;
  // MAZER-UI-101: profile.gridGrowth (full-height play boards) adds whole rows/columns to the resolved grid.
  const { width, height } = applyLegacyGridGrowth(
    resolveLegacyMazeDimensionsForScale(scale, aspectRatio),
    profile.gridGrowth,
    profile.minGridAxis
  );
  return buildKind === 'menu-generated'
    ? createLegacyGeneratedMenuMaze(width, height, seed, resolvedShortcutCount, profile)
    : createLegacyMaze(width, height, seed, resolvedShortcutCount, profile);
};

// Wrap ladder: the grid size buildLegacyRuntimeMazeForMode builds for a scale and profile (seed-independent), read
// before any base is built so the ladder can shape its wraps for the board (legacyWrapLadder.ts).
export const resolveLegacyBuildGridSize = (
  _mode: LegacyGenerationMode,
  scale: number,
  generationProfile: Partial<LegacyMazeGenerationProfile> | null | undefined,
  aspectRatio: number
): { width: number; height: number } => {
  const profile = normalizeLegacyMazeGenerationProfile(generationProfile);
  const { width, height } = applyLegacyGridGrowth(
    resolveLegacyMazeDimensionsForScale(scale, aspectRatio),
    profile.gridGrowth,
    profile.minGridAxis
  );
  return { width: normalizeGridDimension(width, profile.minGridAxis), height: normalizeGridDimension(height, profile.minGridAxis) };
};

// MAZER-GEN-006: every maze that does not go through the budget ladder's felt tuner (the menu demo,
// profiles without a geometryBudgetLevel) gets the one-tile stub rule as a post-pass of its build. The
// ladder's own bases keep calling buildLegacyRuntimeMazeForMode: its tuner clears stubs under verification.
const buildLegacyRuntimeMazeWithStubRule = (
  mode: LegacyGenerationMode,
  scale: number,
  seed: number,
  generationProfile?: Partial<LegacyMazeGenerationProfile> | null,
  aspectRatio = 1
): Omit<LegacyMazeSnapshot, 'generation'> => applyOneTileStubRule(
  buildLegacyRuntimeMazeForMode(mode, scale, seed, generationProfile, aspectRatio)
);

const createLegacyUnderTargetPressureProfile = (
  generationProfile?: Partial<LegacyMazeGenerationProfile> | null
): LegacyMazeGenerationProfile => {
  const profile = normalizeLegacyMazeGenerationProfile(generationProfile);
  return normalizeLegacyMazeGenerationProfile({
    journeyLegs: profile.journeyLegs,
    journeyStart: profile.journeyStart,
    borderFeederTargetPerSide: Math.min(8, Math.max(2, (profile.borderFeederTargetPerSide ?? 0) + 1)),
    checkpointCountMultiplier: profile.checkpointCountMultiplier * 1.16,
    requiredOppositeBorderConnections: {
      horizontal: true,
      vertical: true
    },
    routeQualityReinforcementMultiplier: Math.max(0.65, profile.routeQualityReinforcementMultiplier * 1.18),
    shortcutCountMultiplier: Math.max(0.65, profile.shortcutCountMultiplier * 1.18)
  });
};

const createLegacyAdaptiveUnderTargetProfile = (
  generationProfile?: Partial<LegacyMazeGenerationProfile> | null
): LegacyMazeGenerationProfile => {
  const profile = normalizeLegacyMazeGenerationProfile(generationProfile);
  return normalizeLegacyMazeGenerationProfile({
    journeyLegs: profile.journeyLegs,
    journeyStart: profile.journeyStart,
    borderFeederTargetPerSide: Math.min(8, Math.max(3, (profile.borderFeederTargetPerSide ?? 0) + 2)),
    checkpointCountMultiplier: profile.checkpointCountMultiplier * 1.28,
    requiredOppositeBorderConnections: {
      horizontal: true,
      vertical: true
    },
    routeQualityReinforcementMultiplier: Math.max(0.82, profile.routeQualityReinforcementMultiplier * 1.32),
    shortcutCountMultiplier: Math.max(0.82, profile.shortcutCountMultiplier * 1.28)
  });
};

export const resolveLegacyAdaptiveUnderTargetScale = (scale: number): number => {
  const normalizedScale = resolveLegacyGenerationScale(scale, LEGACY_MIN_GRID_AXIS);
  if (normalizedScale >= LEGACY_MAX_SCALE) {
    return normalizedScale;
  }

  // MAZER-UI-098: the retry never grows a board past the size cap (scale 88). A board already at or above it
  // retries at its own scale. Rule-1 boards (38 to 40, retried at 44 to 46) are unaffected. Kept at 88 under size
  // rule 3 (top 112) on purpose: every play level from 2 on is a geometry-budget profile, which never runs this retry,
  // so only non-budget (menu demo, rule 1) boards reach it, and growing a board to 112 here could push a phone tile
  // below its 5.5 px floor (the retry does not read the device). A rule-3 board above 88 retries at its own scale.
  return clampInteger(
    Math.max(normalizedScale + 2, Math.ceil(normalizedScale * 1.14)),
    LEGACY_MIN_GRID_AXIS,
    Math.min(LEGACY_MAX_SCALE, Math.max(normalizedScale, LEGACY_BOARD_SIZE_RULE2_CAP_SCALE))
  );
};

// Rank penalty of a base whose wrap spoke was walled back up (below one whole window step, so an on-window
// plain maze still beats an off-window one, and above the 0.5 of a coin-flip landing).
const WRAP_LOST_RANK_PENALTY = 0.75;

// MAZER-GEN-031: rank of a landed base of a gate level that carries no priced gate (its wrap saves nothing, or no tile
// can guard it): a gate outranks a coin-flip landing (0.5), a gateless landing is below 1 either way, so an on-window
// maze without a gate still beats an off-window one.
const GATE_MISSED_RANK_PENALTY = 0.6;
const GATE_MISSED_TIE_RANK_PENALTY = 0.4;
// Bases at the end of the budget that stay plain on a gate level that keeps its wrap.
const GATE_PLAIN_FALLBACK_BASES = 4;
// Wrap ladder: rank penalty per wrap or Switch a landed base is short of its shape, capped so a short landing still
// outranks a gateless one (GATE_MISSED_RANK_PENALTY) and every on-window landing outranks an off-window one.
const LADDER_SHORTFALL_RANK_PENALTY = 0.08;
const LADDER_SHORTFALL_RANK_CAP = 0.32;
// Wrap ladder: bases searched for a landing that carries the whole shape (every wrap and Switch) before the best
// landing so far is taken. Measured on the device table (wrap ladder PR): searching every wrapped base for a full
// shape cost up to 20 bases and ~2.5 s at level 400 on a phone, because the most Switches the cap allows rarely all
// find a tile.
const LADDER_SHAPE_SEARCH_BASES = 4;
// Wrap ladder step-down: once the LADDER_SHAPE_SEARCH_BASES shape bases are spent, every further block of
// LADDER_STEP_DOWN_BASES wrapped bases asks for one wrap fewer (reduceWrapLadderShape; a two-wrap shape on one long
// axis becomes one wrap per axis first). A level without a Switch steps down to a lone wrap; a Switch level to one
// wrap per axis (stepping a Switch level to a lone wrap the same way cost Switches: measured 37% vs 42% of 390-phone
// mazes at levels 100-114 carried one). The first version stepped down only on the last 8 wrapped bases (10 of 100
// plain at level 100 on a 390 phone, main 0); the second stopped at one wrap per axis on every level, and main's wrap
// fade, which asks more mazes for ONE wrap from level 101 (about 70% at level 114), left fewer plain mazes: 153 vs 65 of
// 1,500 on a 390 phone at levels 100-114 (37 vs 8 at level 114). The tables are in the wrap ladder PR.
const LADDER_STEP_DOWN_BASES = 4;
// A level without a Switch that steps down searches this many wrapped bases more than GEOMETRY_BUDGET_WRAP_BASE_ATTEMPTS
// (its lone-wrap stage would otherwise get no bases). Only a board that misses its shape reaches them.
const LADDER_STEP_DOWN_EXTRA_BASES = 4;
// A Switch level whose step-down ends at one wrap per axis asks for a lone wrap (on the shape's own axis) on its last
// this-many wrapped bases, before its plain fallback bases, while no wrapped base has landed yet (see wrappedLanded).
// Measured at levels 100-114 (salt 77, 100 seeds per level): without it 57/41/16 of 1,500 mazes were plain on the
// 390/320/1440 boards, with it 18/13/5 (main 65/48/28).
const LADDER_GATE_LONE_WRAP_BASES = 4;
// Wrap ladder late step-down: a board that landed every wrap of its shape in the shape search bases (only a Switch
// short) keeps asking for the shape and steps down only on its last LADDER_LATE_STEP_DOWN_BASES wrapped bases. Measured
// at levels 283-400 (wrap ladder PR review): stepping down early there spent most bases on smaller shapes that rarely
// found their Switch either, and cost up to ~1.3 s at p90 on a phone; asking for the shape the board already carried
// landed a Switch sooner.
const LADDER_LATE_STEP_DOWN_BASES = 8;

// Selection for geometry-budget profiles (progression levels 2..LAST_BUDGET_LEVEL).
// There is no target-complexity search and no pressure/adaptive retry: those
// would resize the board and swap the profile, which the budget ladder forbids,
// and there is no candidate search either. ONE base maze is built from the
// level's fixed profile (mixed seed, see resolveGeometryBudgetCandidateSeed) and
// then felt-tuned into the level's window [T(N), T(N) + GEOMETRY_BUDGET_WINDOW]
// (legacyMazeFeltTuning.ts): the explorer's route is stretched toward the level's
// route target, then deep deceptive branches are added or trimmed. The window is
// narrower than the schedule's smallest step, so tuned mazes of adjacent ascending
// levels can never tie or invert, for any seeds. Cost: one maze build plus a few
// hundred ~20 microsecond explorer runs. selectionOptions.candidateCount is
// deliberately ignored.
const selectLegacyGeometryBudgetMaze = (
  mode: LegacyGenerationMode,
  scale: number,
  seed: number,
  generationProfile: LegacyMazeGenerationProfile,
  budgetLevel: number,
  selectionOptions: LegacyGenerationSelectionOptions,
  aspectRatio: number
): {
  maze: Omit<LegacyMazeSnapshot, 'generation'>;
  // The profile the selected maze was actually built from (its wrap rungs follow the
  // level's fade and the retry fallback, so it can differ from the level's own profile).
  profile: LegacyMazeGenerationProfile;
  review: LegacyGenerationSelectionReview;
} => {
  // The felt ladder stops at the felt saturation; the levels past it are the same felt maze
  // plus the fringe (legacyGeometryBudget.ts), so every felt rule reads the felt level.
  const feltLevel = resolveGeometryBudgetFeltLevel(budgetLevel);
  const fringeCells = resolveGeometryBudgetFringeCells(budgetLevel);
  const fillFloor = resolveGeometryBudgetFillFloor(budgetLevel);
  // MAZER-UI-098: a size-rule-2 board past the reference scale grows its felt targets with its cells (1000 = unchanged).
  const feltPermille = generationProfile.feltScalesWithBoard === true ? resolveGeometryBudgetBoardFeltPermille(scale) : 1000;
  const unscaledGateTarget = resolveGeometryBudgetTarget(feltLevel);
  const gateTarget = unscaledGateTarget === null ? null : scaleGeometryBudgetFelt(unscaledGateTarget, feltPermille);
  const routeTarget = scaleGeometryBudgetFelt(resolveGeometryBudgetRouteTarget(feltLevel), feltPermille);
  const maxBranch = resolveGeometryBudgetMaxBranch(feltLevel);
  const routeBranch = resolveGeometryBudgetRouteBranch(feltLevel);
  const forks = resolveGeometryBudgetForks(feltLevel);
  // Wrap ladder: the player's real level, which keeps counting past LAST_BUDGET_LEVEL (budgetLevel stops there).
  // It keys the wrap ladder, the Switch cap and the Switch cadence (up to LAST_BUDGET_LEVEL it IS budgetLevel).
  const ladderLevel = generationProfile.wrapLadderLevel ?? budgetLevel;
  // MAZER-GEN-024: a gate level's wrap is closed until lit, so the tuner prices the gate's detour (the gate is
  // placed after tuning, on the same cadence, attachLegacyBleedGates). Other levels pass nothing: unchanged.
  const gateLevel = isBleedGateLevel(ladderLevel);
  const profileRungs = generationProfile.requiredOppositeBorderConnections.horizontal
    ? 2
    : (generationProfile.requiredOppositeBorderConnections.vertical ? 1 : 0);
  // The wraps this maze asks for, per axis. Production mazes follow the wrap ladder (legacyWrapLadder.ts, Zac's pick
  // 11B): 1 wrap from level 10 up to 4 from level 200, shaped by what the board can carry. A forced wrapRungs option
  // (calibration, tests) keeps the old reading: the forced count capped by the level's profile, a lone rung on the
  // seeded axis (resolveGeometryBudgetLoneWrapAxis).
  const ladderGrid = selectionOptions.wrapRungs === undefined
    ? resolveLegacyBuildGridSize(mode, scale, generationProfile, aspectRatio)
    : null;
  const wrapShape = ((): WrapLadderShape => {
    if (ladderGrid !== null) {
      return resolveWrapLadderShape(ladderLevel, seed, ladderGrid.width, ladderGrid.height);
    }
    const rungs = Math.min(profileRungs, Math.max(0, Math.trunc(selectionOptions.wrapRungs ?? 0)));
    if (rungs === 1) {
      return resolveGeometryBudgetLoneWrapAxis(feltLevel, seed) === 'horizontal' ? { horizontal: 1, vertical: 0 } : { horizontal: 0, vertical: 1 };
    }
    return { horizontal: rungs >= 2 ? 1 : 0, vertical: rungs >= 1 ? 1 : 0 };
  })();
  const wrapRungs = countWrapLadderShape(wrapShape);
  // Switches a gate level's maze may carry: one per wrap, capped by level (legacyWrapLadder.ts). A forced wrapRungs
  // option keeps the single gate.
  const switchCap = gateLevel
    ? (selectionOptions.wrapRungs === undefined ? Math.min(wrapRungs, resolveSwitchLadderCap(ladderLevel)) : 1)
    : 0;
  // MAZER-GEN-031/033: a gate level with a wrap to guard searches for a base that lands with its gates. The wrap ladder
  // gives every gate level from level 20 a wrap, so this is every such level (the old reading for a forced option).
  const gateSearch = selectionOptions.wrapRungs === undefined
    ? gateLevel && wrapRungs > 0 && switchCap > 0
    : resolveGeometryBudgetGateSearch(feltLevel, gateLevel, wrapRungs);
  // The felt ceiling grows with the wraps a maze carries (legacyGeometryBudget.ts), so a wrapped maze at the top of
  // the ladder is not marked over the ceiling by a saving it gives back.
  const feltCeilingFor = (wraps: number): number => scaleGeometryBudgetFelt(GEOMETRY_BUDGET_CEILING + resolveGeometryBudgetWrapCeilingAllowance(wraps), feltPermille);
  const wrapPricePercent = selectionOptions.wrapPricePercent ?? FELT_WRAP_PRICE_PERCENT;
  const profileWithShape = (shape: WrapLadderShape): LegacyMazeGenerationProfile => {
    if (countWrapLadderShape(shape) === 0) {
      return profileRungs === 0
        ? generationProfile
        : { ...generationProfile, requiredOppositeBorderConnections: { horizontal: false, vertical: false } };
    }
    const required = { horizontal: shape.horizontal > 0, vertical: shape.vertical > 0 };
    const sameRequired = required.horizontal === generationProfile.requiredOppositeBorderConnections.horizontal
      && required.vertical === generationProfile.requiredOppositeBorderConnections.vertical;
    // Only a doubled axis carries the shape on the profile (second-wrap pass and per-axis caps, legacyMaze.ts): every shape of
    // at most one wrap per axis builds exactly the maze the same required axes always built.
    if (isWrapLadderDoubled(shape)) {
      return { ...generationProfile, requiredOppositeBorderConnections: required, wrapShape: { ...shape } };
    }
    return sameRequired ? generationProfile : { ...generationProfile, requiredOppositeBorderConnections: required };
  };
  // Wrap ladder: the shape a wrapped base asks for. The first LADDER_SHAPE_SEARCH_BASES bases ask for the whole shape.
  // If none of them landed it, each later block of LADDER_STEP_DOWN_BASES asks for one wrap fewer
  // (reduceWrapLadderShape) down to its floor, so a board that cannot carry the whole shape degrades to fewer wraps
  // before it falls back to plain. The floor is a lone wrap on a level without a Switch, and one wrap per axis on a
  // Switch level, whose last LADDER_GATE_LONE_WRAP_BASES wrapped bases then ask for a lone wrap (see those constants).
  // If one of them did land every wrap (a Switch short, or off its window), the board can carry the shape: the search
  // keeps asking for it and steps down only on the last LADDER_LATE_STEP_DOWN_BASES wrapped bases. A forced wrapRungs
  // option keeps its shape on every wrapped base.
  const stepDownShapes: WrapLadderShape[] = [wrapShape];
  if (ladderGrid !== null) {
    let shape = wrapShape;
    const floor = gateSearch ? 2 : 1;
    while (countWrapLadderShape(shape) > floor) {
      shape = countWrapLadderShape(shape) === 2 && isWrapLadderDoubled(shape)
        ? { horizontal: 1, vertical: 1 }
        : reduceWrapLadderShape(shape, ladderLevel, seed, ladderGrid.width, ladderGrid.height);
      stepDownShapes.push(shape);
    }
  }
  const stepDownStages = stepDownShapes.length - 1;
  const wrappedBaseCount = gateSearch
    ? GEOMETRY_BUDGET_BASE_CANDIDATES - GATE_PLAIN_FALLBACK_BASES
    : (ladderGrid !== null && stepDownStages > 0
      ? Math.min(GEOMETRY_BUDGET_BASE_CANDIDATES - GATE_PLAIN_FALLBACK_BASES, GEOMETRY_BUDGET_WRAP_BASE_ATTEMPTS + LADDER_STEP_DOWN_EXTRA_BASES)
      : GEOMETRY_BUDGET_WRAP_BASE_ATTEMPTS);
  // Set once a shape search base lands in its window carrying every wrap of the shape (only a Switch short, if
  // anything). Counting an off-window landing too was measured (wrap ladder PR review): it raised plain mazes at
  // level 100 to 4 of 40 seeds on a 320 phone (main: 1 of 100), so only an in-window landing counts.
  let shapeLanded = false;
  const lateStepDownFrom = Math.max(LADDER_SHAPE_SEARCH_BASES, wrappedBaseCount - LADDER_LATE_STEP_DOWN_BASES);
  // A Switch level's lone-wrap tail: one wrap on the board's own long axis (a doubled axis keeps one of its wraps).
  const gateLoneShape = gateSearch && ladderGrid !== null && countWrapLadderShape(stepDownShapes[stepDownStages]!) > 1
    ? reduceWrapLadderShape({ horizontal: Math.min(1, wrapShape.horizontal), vertical: Math.min(1, wrapShape.vertical) }, ladderLevel, seed, ladderGrid.width, ladderGrid.height)
    : null;
  // Set once any wrapped base lands in its window with its wraps joined. A Switch level asks its tail bases for a lone
  // wrap only while none has: then the maze would otherwise fall back to plain. Once one has, a gateless wrapped landing
  // already beats every plain base, and the tail keeps asking for one wrap per axis, which carries a Switch more often
  // (measured, 40 seeds x levels 200/283/300/400/600 x 3 boards: an unconditional tail left 558 of 600 mazes with a
  // Switch, this rule 574, the same as without the tail).
  let wrappedLanded = false;
  const shapeForBase = (index: number): WrapLadderShape => {
    if (gateLoneShape !== null && !wrappedLanded && index >= wrappedBaseCount - LADDER_GATE_LONE_WRAP_BASES) { return gateLoneShape; }
    if (stepDownStages === 0 || index < LADDER_SHAPE_SEARCH_BASES) { return wrapShape; }
    const from = shapeLanded ? lateStepDownFrom : LADDER_SHAPE_SEARCH_BASES;
    if (index < from) { return wrapShape; }
    const block = shapeLanded ? Math.max(1, Math.floor(LADDER_LATE_STEP_DOWN_BASES / stepDownStages)) : LADDER_STEP_DOWN_BASES;
    const stage = Math.floor((index - from) / block) + 1;
    return stepDownShapes[Math.min(stage, stepDownStages)]!;
  };
  // Only a play maze searches on for its whole shape. The menu demo (built on the main thread at boot, on a board too
  // small for a doubled axis) takes its first clean landing, as every maze did before the ladder, and stops looking
  // for a Switch once the shape search bases are spent (a landing without one is taken then). Measured at levels
  // 283-400 (wrap ladder PR review): before the ladder those menu mazes were plain (the wrap fade) and cost 20-80 ms;
  // the ladder's full Switch search cost them 240-300 ms at p90. A forced wrapRungs option never searches for a shape.
  const shapeSearch = mode === 'play' && selectionOptions.wrapRungs === undefined;
  const menuLadder = mode === 'menu' && selectionOptions.wrapRungs === undefined;
  // Wraps a tuned grid is short of the shape, and Switches short of the cap (each guards one landed wrap).
  const measureLadderShortfall = (grid: boolean[][], rungs: number, gates: number): { wraps: number; switches: number } => {
    if (rungs === 0) { return { wraps: countWrapLadderShape(wrapShape), switches: gateSearch ? switchCap : 0 }; }
    let horizontal = 0;
    let vertical = 0;
    for (const path of listBleedPaths(grid)) {
      if (path.axis === 'horizontal') { horizontal += 1; } else { vertical += 1; }
    }
    return {
      wraps: Math.max(0, wrapShape.horizontal - horizontal) + Math.max(0, wrapShape.vertical - vertical),
      switches: gateSearch ? Math.max(0, Math.min(switchCap, horizontal + vertical) - gates) : 0
    };
  };
  let selectedMaze: Omit<LegacyMazeSnapshot, 'generation'> | null = null;
  let selectedProfile: LegacyMazeGenerationProfile = generationProfile;
  let selectedDistance = Number.POSITIVE_INFINITY;
  let selectedRank = Number.POSITIVE_INFINITY;
  let selectedShortLanding = false;
  let selectedFringe: { x: number; y: number }[] = [];
  let searched = 0;
  // Wrap ladder rescue: when no base of the budget lands in its window, the bases that were tried wrapped are tried
  // again plain, with the same seeds, so the search covers every plain base a maze without the ladder would have
  // tried. Before the ladder the levels past the fade searched all GEOMETRY_BUDGET_BASE_CANDIDATES bases plain; with the
  // ladder only the last few stay plain, and a board too small for its shape (measured: a 45x27 board at level
  // 283-288, 3 of 8 seeds) otherwise kept an off-window maze up to 44 felt steps under its target. Landed mazes never
  // reach these bases, so they cost nothing there.
  const rescueBases = ladderGrid !== null && wrapRungs > 0 ? Math.min(wrappedBaseCount, GEOMETRY_BUDGET_BASE_CANDIDATES) : 0;
  // Usually the first base maze tunes into the window and the loop ends after one
  // build. A base can miss when its wrap corridors give the explorer a shortcut
  // the tuner cannot lengthen enough (its capacity is below the target), so the
  // next mixed-seed base is tried, up to GEOMETRY_BUDGET_BASE_CANDIDATES.
  for (let step = 0; step < GEOMETRY_BUDGET_BASE_CANDIDATES + rescueBases; step += 1) {
    const rescue = step >= GEOMETRY_BUDGET_BASE_CANDIDATES;
    if (rescue && selectedDistance === 0) { break; }
    const index = rescue ? step - GEOMETRY_BUDGET_BASE_CANDIDATES : step;
    const candidateSeed = resolveGeometryBudgetCandidateSeed(seed, feltLevel, index);
    // The rolled wraps are tried on the first few bases only; a base that cannot land
    // with them (priced, they raise the raw target) is retried plain.
    // MAZER-GEN-031: a gate level that must keep its wrap tries wrapped bases for most of the budget (the last few
    // bases stay plain so the ladder can still land when no wrapped base does). MAZER-GEN-033: so does a searching
    // gate level below the fade start.
    const wrappedBase = !rescue && wrapRungs > 0 && index < wrappedBaseCount;
    const baseShape: WrapLadderShape = wrappedBase ? shapeForBase(index) : { horizontal: 0, vertical: 0 };
    const baseRungs = countWrapLadderShape(baseShape);
    // Wrap ladder: past the wrapped bases, a landing already selected that is only short of its shape ends the search
    // (a plain base is short of the whole shape, so it cannot outrank it). Before the ladder such a landing broke the
    // loop at once; this keeps the extra search to the wrapped bases.
    if (baseRungs === 0 && wrapRungs > 0 && selectionOptions.wrapRungs === undefined && selectedMaze !== null && selectedRank <= LADDER_SHORTFALL_RANK_CAP) {
      break;
    }
    const baseProfile = profileWithShape(baseShape);
    // Every maze is double-lured and held to the reverse floor of its level and wrap rungs
    // (legacyGeometryBudget.ts).
    const reverseFloor = scaleGeometryBudgetFelt(resolveGeometryBudgetReverseFloor(feltLevel, baseRungs), feltPermille);
    const feltCeiling = feltCeilingFor(baseRungs);
    const base = buildLegacyRuntimeMazeForMode(mode, scale, candidateSeed, baseProfile, aspectRatio);
    searched += 1;
    let tuned: ReturnType<typeof tuneMazeFeltToTarget> | null = null;
    let distance = 0;
    let tieBiased = false;
    if (gateTarget !== null) {
      // The looped plan (multiple routes) is tried on the first few bases only; a
      // base that cannot land with loops is retried without them, so the ladder's
      // ordering guarantee always outranks the loop.
      const loops = index < GEOMETRY_BUDGET_LOOP_BASE_ATTEMPTS
        ? (selectionOptions.loopPlan ?? resolveQualityLoopPlan(feltLevel, base.width * base.height, resolveGeometryBudgetLoopPlan(feltLevel, seed, base.width * base.height)))
        : LEGACY_EMPTY_LOOP_PLAN;
      const bleedGatePrice = gateLevel
        ? (grid: boolean[][], hint?: readonly LegacyBleedGate[] | null) => measureLegacyBleedGateWrapPenalty(
          { width: grid[0]?.length ?? 0, height: grid.length, grid, start: base.start, goal: base.goal },
          hint,
          Math.max(1, switchCap)
        )
        : undefined;
      tuned = tuneMazeFeltToTarget(
        base,
        gateTarget,
        resolveGeometryBudgetCandidateSeed(seed, feltLevel, GEOMETRY_BUDGET_BASE_CANDIDATES + index),
        { overshoot: GEOMETRY_BUDGET_WINDOW, routeTarget, maxBranch, routeBranch, forks, loops, feltCeiling, wrapPricePercent, bleedGatePrice, fringeCells, attempts: GEOMETRY_BUDGET_TUNE_ATTEMPTS, doubleLure: true, straightBranches: true, fillFloor: resolveGeometryBudgetBoardFillFloor(fillFloor, base.width * base.height), reverseFloor }
      );
      distance = tuned.windowDistance;
      // A landed maze whose number is a coin flip for the explorer (a looped maze that
      // disagrees with its tie-averaged value) is accepted only after a few more bases.
      tieBiased = distance === 0 && tuned.tieDeviationPercent > FELT_TIE_DEVIATION_LIMIT_PERCENT;
    }
    // Rank: off-window by its distance; a coin-flip landing just behind a clean one.
    // A base whose wrap spoke could not join the maze was walled back up (MAZER-GEN-005): it is a plain maze
    // wearing a wrap profile, so a base that carries its wrap properly is preferred; it is the choice only
    // when every base in the budget is such a maze.
    const wrapLost = (base.islandStats?.base ?? 0) > 0 && baseRungs > 0;
    // MAZER-GEN-031: a gate level past the fade keeps trying bases (up to the budget) until one lands with a gate.
    // MAZER-GEN-033: a searching gate level below the fade does the same.
    const gateMissed = gateSearch && tuned !== null && tuned.pricedBleedGates.length === 0;
    const gateRankPenalty = gateMissed && distance === 0 ? (tieBiased ? GATE_MISSED_TIE_RANK_PENALTY : GATE_MISSED_RANK_PENALTY) : 0;
    // Wrap ladder: a landed base short of its shape (a wrap the bleed limits rejected, or a Switch that found no tile)
    // ranks a little behind one that carries the whole shape, so the search keeps going while wrapped bases remain,
    // and the best landing is kept: a short landing still outranks a gateless or off-window one.
    const ladderShortfall = tuned === null || ladderGrid === null
      ? null
      : measureLadderShortfall(tuned.grid, baseRungs, tuned.pricedBleedGates.length);
    if (ladderShortfall !== null && index < LADDER_SHAPE_SEARCH_BASES && distance === 0 && !wrapLost && baseRungs === wrapRungs && ladderShortfall.wraps === 0) {
      shapeLanded = true;
    }
    if (distance === 0 && !wrapLost && baseRungs > 0) {
      wrappedLanded = true;
    }
    const shortfall = ladderShortfall === null || !shapeSearch ? 0 : ladderShortfall.wraps + ladderShortfall.switches;
    const shortfallRankPenalty = Math.min(LADDER_SHORTFALL_RANK_CAP, shortfall * LADDER_SHORTFALL_RANK_PENALTY);
    const rank = (tieBiased ? distance + 0.5 : distance) + (wrapLost ? WRAP_LOST_RANK_PENALTY : gateRankPenalty) + shortfallRankPenalty;
    if (selectedMaze === null || rank < selectedRank) {
      // Only a maze that becomes the selection is assembled (route, wrap diagnostics): a base that
      // missed its window or floor is discarded for the price of the tuning alone.
      selectedMaze = tuned === null ? base : assembleTunedMaze(base, tuned, baseProfile, reverseFloor, gateLevel);
      selectedProfile = baseProfile;
      selectedFringe = tuned === null ? [] : tuned.fringeTiles;
      selectedDistance = distance;
      selectedRank = rank;
      selectedShortLanding = distance === 0 && !wrapLost && (!gateMissed || menuLadder) && !tieBiased;
    }
    if (distance === 0 && !wrapLost && !gateMissed && (baseRungs === 0 || shortfall === 0) && (!tieBiased || index >= GEOMETRY_BUDGET_TIE_RETRY_BASES - 1)) {
      break;
    }
    // A rescue base ends the search as soon as anything lands in its window.
    if (rescue && selectedDistance === 0) {
      break;
    }
    // Wrap ladder: once the shape search budget is spent, a clean landing already selected (in its window, wrap
    // joined, at least one Switch where the level has them) is taken even if it is short of the whole shape.
    if (selectedShortLanding && wrapRungs > 0 && index >= LADDER_SHAPE_SEARCH_BASES - 1) {
      break;
    }
  }
  if (selectedMaze === null) {
    selectedMaze = buildLegacyRuntimeMazeForMode(mode, scale, seed, generationProfile, aspectRatio);
  }
  // MAZER-GEN-030: the quality pass (stub pruning, decoy loops) on a maze the tuner landed in its window.
  if (isMazeQualityPassEnabled() && gateTarget !== null && selectedDistance === 0) {
    selectedMaze = applyQualityPassToMaze(selectedMaze, selectedProfile, budgetLevel, seed, selectedFringe);
  }
  const complexity = resolveLegacyMazeComplexity(selectedMaze);
  const reviewTarget = clampInteger(selectionOptions.targetComplexity ?? complexity.total, 0, 999);
  return {
    maze: selectedMaze,
    profile: selectedProfile,
    review: {
      adaptiveRetryCandidateCount: 0,
      adaptiveRetryScale: null,
      adaptiveRetryUsed: false,
      allCandidatesOverTarget: false,
      allCandidatesUnderTarget: false,
      candidateCount: GEOMETRY_BUDGET_BASE_CANDIDATES,
      candidateComplexityMax: complexity.total,
      candidateComplexityMin: complexity.total,
      // The 400-capped complexity target is not what budget levels are tuned
      // on, so the under/over-target label is cosmetic here and always
      // 'on-target'; the tuning distance is reported in selectedDistance.
      delivery: 'on-target',
      difference: complexity.total - reviewTarget,
      initialWindowOverTarget: false,
      initialWindowUnderTarget: false,
      measuredComplexity: complexity.total,
      pressureRetryCandidateCount: 0,
      pressureRetryUsed: false,
      searchedCandidateCount: searched,
      selectedDistance,
      selectedSeed: selectedMaze.seed,
      targetComplexity: reviewTarget,
      tolerance: 0
    }
  };
};

// The tuned grid plus everything derived from the route: the solution path is
// recomputed with the same direct-floor shortest-path search the carve uses (the
// stretch lever lengthens the route), and the wrap diagnostics follow it.
const assembleTunedMaze = (
  base: Omit<LegacyMazeSnapshot, 'generation'>,
  tuned: ReturnType<typeof tuneMazeFeltToTarget>,
  generationProfile: LegacyMazeGenerationProfile,
  reverseFloor: number,
  gateLevel = false
): Omit<LegacyMazeSnapshot, 'generation'> => {
  const routed = tuned.bumps > 0 || tuned.loops.length > 0 || tuned.cyclesBroken > 0
    ? resolveLegacyShortestPath(tuned.grid, base.start, base.goal, 'direct-floor')
    : null;
  const solutionPath = routed !== null && routed.found ? routed.path : base.solutionPath;
  const next: Omit<LegacyMazeSnapshot, 'generation'> = { ...base, grid: tuned.grid, solutionPath };
  // Last resort of the one-tile stub rule (legacyMazeStubs.ts): a tip the tuner could not clear
  // without moving the landed felt number is walled up anyway (a leaf: route, connectivity, start
  // and goal are untouched). Reported in stubStats.forced; expected to be 0 on every maze.
  const forcedStubs = tuned.stubRemaining > 0 ? forceRemoveOneTileStubs(next as typeof next & { grid: boolean[][] }) : [];
  if (tuned.stubLengthened.length > 0 || tuned.stubRemoved.length > 0 || forcedStubs.length > 0) {
    next.stubStats = { lengthened: tuned.stubLengthened.length, removed: tuned.stubRemoved.length, forced: forcedStubs.length };
  }
  // Floor-island rule (legacyMazeIslands.ts): what the base build and the tune had to wall back up.
  const islandBase = base.islandStats?.base ?? 0;
  if (islandBase > 0 || tuned.islandCellsDropped > 0 || tuned.islandCellsForced > 0) {
    next.islandStats = { base: islandBase, dropped: tuned.islandCellsDropped, forced: tuned.islandCellsForced };
  }
  if (tuned.loops.length > 0) {
    next.loopStats = {
      alternates: tuned.loops.filter((loop) => loop.kind === 'alternate').length,
      cells: tuned.loopTiles.length,
      decoys: tuned.loops.filter((loop) => loop.kind === 'decoy').length,
      saved: tuned.loopSaving,
      shortcuts: tuned.loops.filter((loop) => loop.kind === 'shortcut').length
    };
  }
  // The wrap corridors the base was built with, and the steps they give back to a player
  // who knows the map (priced into the felt target like a loop saving).
  // Wrap ladder: a doubled axis can carry two, so a wrap-ladder shape counts the wraps that landed.
  const wraps = generationProfile.wrapShape !== undefined
    ? listBleedPaths(tuned.grid).length
    : (generationProfile.requiredOppositeBorderConnections.vertical ? 1 : 0)
      + (generationProfile.requiredOppositeBorderConnections.horizontal ? 1 : 0);
  if (wraps > 0 || tuned.wrapSaving > 0) {
    // MAZER-GEN-024: a gated wrap is closed until lit, so what it saves is net of the detour to the gate.
    next.wrapStats = { rungs: wraps, saved: Math.max(0, tuned.wrapSaving - tuned.gatePenalty) };
  }
  // Zero-felt-cost side stubs of the levels past the felt saturation (legacyMazeFeltTuning.ts, lever 3).
  if (tuned.fringeTiles.length > 0) {
    next.fringeStats = { cells: tuned.fringeTiles.length };
  }
  // What the maze costs a solver working from the goal end, and the floor it was held to.
  next.reverseStats = { reverseFelt: tuned.reverseFelt, floor: reverseFloor };
  if (routed !== null && routed.found) {
    next.wrapTopologyDiagnostics = resolveLegacyWrapTopologyDiagnostics(
      next,
      generationProfile.requiredOppositeBorderConnections
    );
    if (base.playableTopologyStats) {
      next.playableTopologyStats = {
        ...base.playableTopologyStats,
        resolvedGoalDistance: Math.max(0, solutionPath.length - 1)
      };
    }
  }
  if (base.generationBuildTrace) {
    next.generationBuildTrace = {
      ...base.generationBuildTrace,
      decoyTiles: [...tuned.loopTiles, ...tuned.stretchTiles, ...tuned.addedTiles, ...tuned.fringeTiles, ...tuned.fillTiles, ...tuned.stubLengthened].map((point) => ({ ...point })),
      decoyPrunedTiles: [...tuned.stretchRemovedTiles, ...tuned.trimmedTiles, ...tuned.stubRemoved, ...forcedStubs].map((point) => ({ ...point }))
    };
  }
  // MAZER-GEN-024: a tuned gate level carries exactly the gate its price was built on (it goes on the finished
  // maze when still valid there), or none: a gate that first appears on the finished grid (the tuner's side
  // branches can create the far tile it needs) would be a gate the level was not priced for.
  // Wrap ladder: the same for a set of Switches, all or none.
  if (gateLevel) {
    gateDecidedMazes.add(next);
    if (tuned.pricedBleedGates.length > 0) {
      const placements = placeLegacyBleedGateSet(next, tuned.pricedBleedGates.length, tuned.pricedBleedGates);
      if (placements !== null && placements.length > 0) { next.bleedGates = placements.map((placement) => placement.gate); }
    }
  }
  return next;
};

// MAZER-GEN-024: tuned gate-level mazes whose gate (or lack of one) the tuner's price already decided.
const gateDecidedMazes = new WeakSet<object>();

// MAZER-GEN-030: the quality pass on the finished maze (legacyMazeQualityPass.ts). Felt steps, the shortest route
// (torus and planar) and the reverse floor are unchanged by construction, so the landed window, the ladder order,
// the loop and wrap savings and a gate's priced detour are those of the tuner's landing. The route, the wrap
// diagnostics, the reverse figure, the build trace and the gate follow the new grid.
const applyQualityPassToMaze = (
  maze: Omit<LegacyMazeSnapshot, 'generation'>,
  profile: LegacyMazeGenerationProfile,
  level: number,
  seed: number,
  fringe: ReadonlyArray<{ readonly x: number; readonly y: number }>
): Omit<LegacyMazeSnapshot, 'generation'> => {
  const loopConnectors = maze.loopStats === undefined ? [] : (maze.generationBuildTrace?.decoyTiles ?? []).slice(0, maze.loopStats.cells);
  const savings = (maze.loopStats?.saved ?? 0) + (maze.wrapStats?.saved ?? 0);
  const floor = maze.reverseStats?.floor ?? 0;
  // MAZER-GEN-031: on a gate level every edit must leave the gate landing again with exactly the saving it was priced at
  // (gated and ungated), so the pass cleans the maze edit by edit and the gate's puzzle is untouched.
  // Wrap ladder: every Switch of the set must land again with its savings.
  const pricedGates = gateDecidedMazes.has(maze) && (maze.bleedGates?.length ?? 0) > 0 ? maze.bleedGates! : undefined;
  const sameGates = (placements: LegacyBleedGatePlacement[] | null, gates: readonly LegacyBleedGate[]): boolean => (
    placements !== null
    && placements.length === gates.length
    && placements.every((placement, index) => (
      placement.gate.gatedSaving === gates[index]!.gatedSaving && placement.gate.ungatedSaving === gates[index]!.ungatedSaving
    ))
  );
  const keepsGate = pricedGates === undefined
    ? undefined
    : (grid: boolean[][]): boolean => sameGates(
      placeLegacyBleedGateSet({ width: maze.width, height: maze.height, grid, start: maze.start, goal: maze.goal }, pricedGates.length, pricedGates),
      pricedGates
    );
  const pass = applyMazeQualityPass(maze, level, seed, floor > 0 ? floor + savings : 0, fringe, loopConnectors, keepsGate);
  if (!pass.changed) { return maze; }
  const routed = resolveLegacyShortestPath(pass.grid, maze.start, maze.goal, 'direct-floor');
  const next: Omit<LegacyMazeSnapshot, 'generation'> = { ...maze, grid: pass.grid, solutionPath: routed.found ? routed.path : maze.solutionPath };
  if (routed.found && maze.wrapTopologyDiagnostics) {
    next.wrapTopologyDiagnostics = resolveLegacyWrapTopologyDiagnostics(next, profile.requiredOppositeBorderConnections);
  }
  if (maze.reverseStats) {
    next.reverseStats = { ...maze.reverseStats, reverseFelt: measureFelt({ ...next, start: next.goal, goal: next.start }).steps - savings };
  }
  if (maze.generationBuildTrace) {
    next.generationBuildTrace = {
      ...maze.generationBuildTrace,
      decoyTiles: [...(maze.generationBuildTrace.decoyTiles ?? []), ...pass.added],
      decoyPrunedTiles: [...(maze.generationBuildTrace.decoyPrunedTiles ?? []), ...pass.removed]
    };
  }
  if (gateDecidedMazes.has(maze)) {
    const old = maze.bleedGates ?? [];
    if (old.length > 0) {
      // The tuner priced this maze for its gates (the detour to them is part of the felt number), so the edit stays only
      // if every gate lands again with exactly the same gated and ungated saving; otherwise the maze is left as tuned.
      const placements = placeLegacyBleedGateSet(next, old.length, old);
      if (!sameGates(placements, old)) { return maze; }
      next.bleedGates = placements!.map((placement) => placement.gate);
    }
    gateDecidedMazes.add(next);
  }
  return next;
};

// MAZER-L10: a ladder level's bleed gates, placed on the finished maze (the grid is not changed, so the
// level's golden fingerprint holds). Keyed on the level, see legacyBleedGates.ts for the cadence.
const attachLegacyBleedGates = <T extends { maze: Omit<LegacyMazeSnapshot, 'generation'> }>(result: T, level: number): T => {
  if (gateDecidedMazes.has(result.maze)) { return result; }
  // Wrap ladder: up to the level's Switch cap (each Switch still needs a wrap of its own to guard).
  const bleedGates = resolveLegacyBleedGatesForLevel(level, result.maze, Math.max(1, resolveSwitchLadderCap(level)));
  return bleedGates.length > 0 ? { ...result, maze: { ...result.maze, bleedGates } } : result;
};

const selectLegacyRuntimeMazeForMode = (
  mode: LegacyGenerationMode,
  scale: number,
  seed: number,
  generationProfile?: Partial<LegacyMazeGenerationProfile> | null,
  selectionOptions: LegacyGenerationSelectionOptions = {},
  aspectRatio = 1
): {
  maze: Omit<LegacyMazeSnapshot, 'generation'>;
  // Set only when the maze was built from a profile other than the one passed in
  // (a ladder level's wrap rungs follow its fade).
  profile?: LegacyMazeGenerationProfile;
  review?: LegacyGenerationSelectionReview;
} => {
  const budgetProfile = normalizeLegacyMazeGenerationProfile(generationProfile);
  if (budgetProfile.geometryBudgetLevel !== undefined) {
    return attachLegacyBleedGates(
      selectLegacyGeometryBudgetMaze(
        mode,
        scale,
        seed,
        budgetProfile,
        budgetProfile.geometryBudgetLevel,
        selectionOptions,
        aspectRatio
      ),
      budgetProfile.wrapLadderLevel ?? budgetProfile.geometryBudgetLevel
    );
  }
  const targetComplexity = selectionOptions.targetComplexity;
  if (targetComplexity === null || targetComplexity === undefined || !Number.isFinite(targetComplexity)) {
    return {
      maze: buildLegacyRuntimeMazeWithStubRule(mode, scale, seed, generationProfile, aspectRatio)
    };
  }

  const candidateCount = clampInteger(
    selectionOptions.candidateCount ?? resolveLegacyGenerationDefaultCandidateCount(targetComplexity),
    1,
    LEGACY_GENERATION_SELECTION_MAX_CANDIDATES
  );
  const tolerance = clampInteger(
    selectionOptions.tolerance ?? LEGACY_GENERATION_SELECTION_DEFAULT_TOLERANCE,
    0,
    999
  );
  const roundedTargetComplexity = clampInteger(targetComplexity, 0, 999);
  let bestMaze: Omit<LegacyMazeSnapshot, 'generation'> | null = null;
  let bestMeasuredComplexity = 0;
  let bestDifference = Number.POSITIVE_INFINITY;
  let bestDistance = Number.POSITIVE_INFINITY;
  let candidateComplexityMin = Number.POSITIVE_INFINITY;
  let candidateComplexityMax = Number.NEGATIVE_INFINITY;
  let initialCandidateComplexityMin = Number.POSITIVE_INFINITY;
  let initialCandidateComplexityMax = Number.NEGATIVE_INFINITY;
  let searchedCandidateCount = 0;
  let adaptiveRetryCandidateCount = 0;
  let adaptiveRetryScale: number | null = null;

  const inspectCandidate = (
    candidateSeed: number,
    candidateScale: number,
    profile?: Partial<LegacyMazeGenerationProfile> | null,
    isInitialWindow = false
  ): void => {
    searchedCandidateCount += 1;
    const candidateMaze = buildLegacyRuntimeMazeWithStubRule(mode, candidateScale, candidateSeed, profile, aspectRatio);
    const measuredComplexity = resolveLegacyMazeComplexity(candidateMaze).total;
    const difference = measuredComplexity - roundedTargetComplexity;
    const distance = Math.abs(difference);

    candidateComplexityMin = Math.min(candidateComplexityMin, measuredComplexity);
    candidateComplexityMax = Math.max(candidateComplexityMax, measuredComplexity);
    if (isInitialWindow) {
      initialCandidateComplexityMin = Math.min(initialCandidateComplexityMin, measuredComplexity);
      initialCandidateComplexityMax = Math.max(initialCandidateComplexityMax, measuredComplexity);
    }

    if (bestMaze === null || distance < bestDistance) {
      bestMaze = candidateMaze;
      bestMeasuredComplexity = measuredComplexity;
      bestDifference = difference;
      bestDistance = distance;
    }
  };

  for (let index = 0; index < candidateCount; index += 1) {
    const candidateSeed = (seed + index) >>> 0;
    inspectCandidate(candidateSeed, scale, generationProfile, true);
  }

  const initialWindowUnderTarget = initialCandidateComplexityMax < roundedTargetComplexity - tolerance;
  const initialWindowOverTarget = initialCandidateComplexityMin > roundedTargetComplexity + tolerance;
  // A corridor is seed-independent and its pressure/adaptive retry profiles
  // would drop the layout (and the adaptive retry would even resize the
  // board), so under-target retries never apply to it.
  const isCorridorLayout = normalizeLegacyMazeGenerationProfile(generationProfile).layout === 'corridor';
  const pressureRetryCandidateCount = initialWindowUnderTarget
    && !isCorridorLayout
    && roundedTargetComplexity >= LEGACY_GENERATION_SELECTION_PRESSURE_RETRY_MIN_TARGET
    ? LEGACY_GENERATION_SELECTION_PRESSURE_RETRY_CANDIDATES
    : 0;

  if (pressureRetryCandidateCount > 0) {
    const pressureProfile = createLegacyUnderTargetPressureProfile(generationProfile);
    for (let index = 0; index < pressureRetryCandidateCount; index += 1) {
      const candidateSeed = (seed + candidateCount + index) >>> 0;
      inspectCandidate(candidateSeed, scale, pressureProfile);
    }
  }

  const shouldRunAdaptiveRetry = pressureRetryCandidateCount > 0
    && candidateComplexityMax < roundedTargetComplexity - tolerance;
  if (shouldRunAdaptiveRetry) {
    const adaptiveProfile = createLegacyAdaptiveUnderTargetProfile(generationProfile);
    adaptiveRetryScale = resolveLegacyAdaptiveUnderTargetScale(scale);
    adaptiveRetryCandidateCount = LEGACY_GENERATION_SELECTION_ADAPTIVE_RETRY_CANDIDATES;
    for (let index = 0; index < adaptiveRetryCandidateCount; index += 1) {
      const candidateSeed = (seed + candidateCount + pressureRetryCandidateCount + index) >>> 0;
      inspectCandidate(candidateSeed, adaptiveRetryScale, adaptiveProfile);
    }
  }

  const selectedMaze = bestMaze ?? buildLegacyRuntimeMazeWithStubRule(mode, scale, seed, generationProfile, aspectRatio);

  return {
    maze: selectedMaze,
    review: {
      adaptiveRetryCandidateCount,
      adaptiveRetryScale,
      adaptiveRetryUsed: adaptiveRetryCandidateCount > 0,
      allCandidatesOverTarget: candidateComplexityMin > roundedTargetComplexity + tolerance,
      allCandidatesUnderTarget: candidateComplexityMax < roundedTargetComplexity - tolerance,
      candidateCount,
      candidateComplexityMax: Number.isFinite(candidateComplexityMax) ? candidateComplexityMax : bestMeasuredComplexity,
      candidateComplexityMin: Number.isFinite(candidateComplexityMin) ? candidateComplexityMin : bestMeasuredComplexity,
      delivery: classifyLegacyGenerationDelivery(bestDifference, tolerance),
      difference: bestDifference,
      initialWindowOverTarget,
      initialWindowUnderTarget,
      measuredComplexity: bestMeasuredComplexity,
      pressureRetryCandidateCount,
      pressureRetryUsed: pressureRetryCandidateCount > 0,
      searchedCandidateCount,
      selectedDistance: bestDistance,
      selectedSeed: selectedMaze.seed,
      targetComplexity: roundedTargetComplexity,
      tolerance
    }
  };
};

// HUD keep-out: a profile with a footprint builds the plain maze for the seed FIRST (the maze every seed always had); only
// when that maze's start or end star sits under the HUD is the whole selection rebuilt with those tiles kept clear. A seed
// that is already clear therefore stays byte-identical, and only a colliding seed changes. Either way the snapshot carries
// the footprint, because the key placers read it from there.
const generateLegacyRuntimeMazeForMode = (
  mode: LegacyGenerationMode,
  scale: number,
  seed: number,
  generationProfile?: Partial<LegacyMazeGenerationProfile> | null,
  selectionOptions: LegacyGenerationSelectionOptions = {},
  aspectRatio = 1
): LegacyMazeSnapshot => {
  const hudKeepOut = normalizeLegacyHudKeepOut(generationProfile?.hudKeepOut);
  if (hudKeepOut === null) {
    return generateSelectedLegacyRuntimeMaze(mode, scale, seed, generationProfile, selectionOptions, aspectRatio);
  }
  const { hudKeepOut: _footprint, ...plainProfile } = generationProfile ?? {};
  const plain = generateSelectedLegacyRuntimeMaze(mode, scale, seed, plainProfile, selectionOptions, aspectRatio);
  const collides = isCellInHudKeepOut(hudKeepOut, plain.start.x, plain.start.y) || isCellInHudKeepOut(hudKeepOut, plain.goal.x, plain.goal.y);
  const built = collides
    ? generateSelectedLegacyRuntimeMaze(mode, scale, seed, generationProfile, selectionOptions, aspectRatio)
    : plain;
  return { ...built, hudKeepOut };
};

const generateSelectedLegacyRuntimeMaze = (
  mode: LegacyGenerationMode,
  scale: number,
  seed: number,
  generationProfile?: Partial<LegacyMazeGenerationProfile> | null,
  selectionOptions: LegacyGenerationSelectionOptions = {},
  aspectRatio = 1
): LegacyMazeSnapshot => {
  const buildKind = resolveLegacyMazeBuildKind(mode);
  const profile = normalizeLegacyMazeGenerationProfile(generationProfile);
  const executionPlan = resolveLegacyGenerationExecutionPlan(mode, scale, profile);
  const budget = resolveLegacyGenerationBudgetContract(mode, scale, profile);
  const gate = resolveLegacyGenerationTickGateContract();
  const selected = selectLegacyRuntimeMazeForMode(mode, scale, seed, profile, selectionOptions, aspectRatio);
  const { profile: builtProfile, review } = selected;
  const maze = (selectionOptions.staircase ?? readLegacyStaircaseFlagFromLocation()) ? applyStaircasePass(selected.maze) : selected.maze;

  return {
    ...maze,
    generation: {
      budget,
      buildKind,
      executionPlan,
      gate,
      profile: builtProfile ?? profile,
      processStageIds: resolveLegacyGenerationProcessStageIds(scale, profile, mode),
      ...(review ? { selection: review } : {}),
      stageCursor: resolveLegacyGenerationStageCursor(executionPlan, 'consumed-finalized')
    }
  };
};

// MAZER-PERF-009: the same call as before, recorded as a User Timing measure on the thread that ran it.
export const createLegacyRuntimeMazeForMode = (
  mode: LegacyGenerationMode,
  scale: number,
  seed: number,
  generationProfile?: Partial<LegacyMazeGenerationProfile> | null,
  selectionOptions: LegacyGenerationSelectionOptions = {},
  aspectRatio = 1
): LegacyMazeSnapshot => timeLegacyMazeGeneration(
  { mode, scale },
  () => generateLegacyRuntimeMazeForMode(mode, scale, seed, generationProfile, selectionOptions, aspectRatio)
);

export const stepLegacyGenerationSeed = (seed: number): number => (seed + 1) >>> 0;

export const createLegacyGenerationRequest = ({
  aspectRatio,
  currentSeed,
  dueAtMs,
  generationProfile,
  mode,
  precompute = false,
  precomputedMazeOverride,
  queuedAtMs = dueAtMs,
  reason,
  scale,
  selectionCandidateCount,
  selectionTolerance,
  seedOverride,
  stepSeed = false,
  targetComplexity
}: {
  aspectRatio?: number;
  currentSeed: number;
  dueAtMs: number;
  generationProfile?: Partial<LegacyMazeGenerationProfile> | null;
  mode: LegacyGenerationMode;
  // Runs the (potentially expensive -- real generations have measured well
  // into the hundreds of ms, occasionally seconds, at large scale/complexity)
  // maze build right here at queue time instead of leaving it for
  // consumeLegacyGenerationRequest to do later at the request's dueAtMs.
  // The deconstruct-triggered reset requests set this: dueAtMs for those is
  // the moment the OLD maze finishes its deconstruct animation and the
  // screen is empty, which is exactly the worst possible moment to block
  // the main thread -- a freeze against an otherwise-idle screen reads as
  // "did this break" in a way the same delay never does mid-deconstruct,
  // while tiles are still visibly animating away. Moving the computation to
  // queue time doesn't shorten it, it relocates it to where the deconstruct
  // animation's own motion covers it. Not the default: most callers queue
  // with delayMs 0 for same-tick consumption, where eager-at-queue vs.
  // lazy-at-consume is not a meaningfully different moment.
  //
  // Superseded in practice by precomputedMazeOverride below for the
  // deconstruct-triggered case specifically: even queue-time-in-this-
  // function eager computation still runs inside the SAME synchronous call
  // that arms the outbound player-transfer-energy timer and the bleed-dock
  // corridor's own clock (see MenuScene.armLegacyMenuStaticDeconstructStage)
  // -- those are wall-clock-timed, short (a few hundred ms) animation
  // windows, and a multi-hundred-ms generation stall INSIDE that same call
  // eats directly into them, so the very first frame rendered afterward can
  // already be past their entire visible window. The caller now
  // precomputes even earlier (at the goal-reached instant, well before the
  // arm call) and passes the already-built result via
  // precomputedMazeOverride instead, so the arm call itself does no
  // synchronous work at all. precompute stays supported as a fallback for
  // any caller that can't precompute that early.
  precompute?: boolean;
  // An already-built maze to use as-is, skipping generation entirely (not
  // even eagerly at queue time) -- see precompute's own comment for why
  // this exists. Takes priority over precompute when both are somehow set.
  precomputedMazeOverride?: LegacyMazeSnapshot;
  queuedAtMs?: number;
  reason: LegacyGenerationRequestReason;
  scale: number;
  selectionCandidateCount?: number;
  selectionTolerance?: number;
  seedOverride?: number;
  stepSeed?: boolean;
  targetComplexity?: number;
}): LegacyGenerationRequest => {
  const seed = seedOverride !== undefined
    ? normalizeLegacyRuntimeSeed(seedOverride, currentSeed)
    : stepSeed
      ? stepLegacyGenerationSeed(currentSeed)
      : currentSeed;
  const profile = generationProfile ? normalizeLegacyMazeGenerationProfile(generationProfile) : undefined;
  const executionPlan = resolveLegacyGenerationExecutionPlan(mode, scale, profile);
  const normalizedTargetComplexity = targetComplexity !== undefined
    ? clampInteger(targetComplexity, 0, 999)
    : undefined;
  // Precomputed with the exact same inputs consumeLegacyGenerationRequest
  // would otherwise use at due time -- same seed, same profile, same
  // aspect ratio, same selection options -- so this is not a second,
  // possibly-different generation; it's the one generation, just run
  // earlier and cached.
  const precomputedMaze = precomputedMazeOverride ?? (
    precompute
      ? createLegacyRuntimeMazeForMode(mode, scale, seed, profile, {
        candidateCount: selectionCandidateCount,
        targetComplexity: normalizedTargetComplexity,
        tolerance: selectionTolerance
      }, aspectRatio ?? 1)
      : undefined
  );

  return {
    mode,
    reason,
    seed,
    ...(aspectRatio !== undefined ? { aspectRatio } : {}),
    ...(precomputedMaze !== undefined ? { precomputedMaze } : {}),
    ...(selectionCandidateCount !== undefined ? { selectionCandidateCount } : {}),
    ...(selectionTolerance !== undefined ? { selectionTolerance } : {}),
    dueAtMs: Math.max(0, Math.round(dueAtMs)),
    queuedAtMs: Math.max(0, Math.round(queuedAtMs)),
    budget: resolveLegacyGenerationBudgetContract(mode, scale, profile),
    buildKind: resolveLegacyMazeBuildKind(mode),
    executionPlan,
    gate: resolveLegacyGenerationTickGateContract(),
    ...(profile ? { generationProfile: profile } : {}),
    ...(normalizedTargetComplexity !== undefined ? { targetComplexity: normalizedTargetComplexity } : {}),
    processStageIds: resolveLegacyGenerationProcessStageIds(scale, profile, mode),
    stageCursor: resolveLegacyGenerationStageCursor(executionPlan, 'queued-entry')
  };
};

export const createLegacyMenuResetGenerationRequest = ({
  aspectRatio,
  currentSeed,
  generationProfile,
  nowMs,
  precompute,
  precomputedMazeOverride,
  scale,
  targetComplexity
}: {
  aspectRatio?: number;
  currentSeed: number;
  generationProfile?: Partial<LegacyMazeGenerationProfile> | null;
  nowMs: number;
  precompute?: boolean;
  precomputedMazeOverride?: LegacyMazeSnapshot;
  scale: number;
  targetComplexity?: number;
}): LegacyGenerationRequest => createLegacyGenerationRequest({
  ...(aspectRatio !== undefined ? { aspectRatio } : {}),
  currentSeed,
  dueAtMs: nowMs,
  generationProfile,
  mode: 'menu',
  ...(precompute !== undefined ? { precompute } : {}),
  ...(precomputedMazeOverride !== undefined ? { precomputedMazeOverride } : {}),
  queuedAtMs: nowMs,
  reason: 'menu-demo-goal-reset',
  scale,
  stepSeed: true,
  ...(targetComplexity !== undefined ? { targetComplexity } : {})
});

export const createLegacyPlayResetGenerationRequest = ({
  aspectRatio,
  currentSeed,
  generationProfile,
  nowMs,
  precompute,
  precomputedMazeOverride,
  seedOverride,
  scale,
  targetComplexity
}: {
  aspectRatio?: number;
  currentSeed: number;
  generationProfile?: Partial<LegacyMazeGenerationProfile> | null;
  nowMs: number;
  precompute?: boolean;
  precomputedMazeOverride?: LegacyMazeSnapshot;
  seedOverride?: number;
  scale: number;
  targetComplexity?: number;
}): LegacyGenerationRequest => createLegacyGenerationRequest({
  ...(aspectRatio !== undefined ? { aspectRatio } : {}),
  currentSeed,
  dueAtMs: nowMs,
  generationProfile,
  mode: 'play',
  ...(precompute !== undefined ? { precompute } : {}),
  ...(precomputedMazeOverride !== undefined ? { precomputedMazeOverride } : {}),
  queuedAtMs: nowMs,
  reason: 'play-goal-reset',
  scale,
  seedOverride,
  stepSeed: true,
  ...(targetComplexity !== undefined ? { targetComplexity } : {})
});

export const shouldConsumeLegacyGenerationRequest = (
  request: LegacyGenerationRequest | null,
  nowMs: number
): boolean => request !== null && nowMs >= request.dueAtMs;

export const consumeLegacyGenerationRequest = (
  request: LegacyGenerationRequest,
  scale: number
): LegacyMazeSnapshot => request.precomputedMaze ?? createLegacyRuntimeMazeForMode(
  request.mode,
  scale,
  request.seed,
  request.generationProfile,
  {
    candidateCount: request.selectionCandidateCount,
    targetComplexity: request.targetComplexity,
    tolerance: request.selectionTolerance
  },
  request.aspectRatio ?? 1
);

export const consumeLegacyGenerationRequestState = (
  request: LegacyGenerationRequest,
  scale: number
): LegacyGenerationConsumption => {
  const maze = consumeLegacyGenerationRequest(request, scale);
  const initialPlayer = { ...maze.start };

  return {
    maze,
    initialPlayer,
    initialTrail: [{ ...maze.start }],
    startsPlayTimer: request.mode === 'play',
    titleVisible: request.mode === 'menu'
  };
};
