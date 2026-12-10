import { resolveLegacyAuthScopedStorageKey, type LegacyAuthSessionSnapshot } from './legacyAuth';
import { LEGACY_BOARD_SIZE_RULE_LATEST, type LegacyBoardSizeRule } from './legacyBoardScale';
import { resolveGeometryBudgetJourneyLegs } from './legacyGeometryBudget';

// MAZER-FLOW-016: the maze seed of the current play attempt, so quitting or reloading mid-level resumes
// the same maze instead of re-rolling it. Saved when a play maze is built, restored by the next Start only
// while level, completed cycles and board shape still match, cleared on completion and on reset progress.

export const LEGACY_ATTEMPT_SEED_STORAGE_KEY = 'mazer.attempt-seed.v1';

export interface LegacyAttemptSeedStorage {
  getItem(key: string): string | null;
  removeItem(key: string): void;
  setItem(key: string, value: string): void;
}

// Maze generation revision a saved attempt was built under. A seed is only the SAME maze under the generator that
// built it, so a change that re-rolls the maze of an existing seed stamps a new revision here; an attempt saved
// under an older revision is not restored for the levels that change took (the next Start rolls a new seed instead
// of showing the old seed as a different maze). An attempt saved before this field existed is revision 1.
//   2 (2026-12-10): the goal of a 2-leg journey (L4-9) moved to the side opposite the start (planLegacyJourney).
// Add the next revision's level range to `isAttemptGenerationCurrent`; levels a change does not touch keep their attempt.
export const LEGACY_ATTEMPT_GENERATION_LATEST = 2;

const resolveSavedGeneration = (value: unknown): number => (
  typeof value === 'number' && Number.isInteger(value) && value >= 1 ? value : 1
);

// Whether an attempt saved under `savedGeneration` still generates the same maze at `level` today.
export const isAttemptGenerationCurrent = (savedGeneration: number, level: number | string): boolean => {
  if (savedGeneration >= LEGACY_ATTEMPT_GENERATION_LATEST) {
    return true;
  }
  const ordinal = Number(level);
  // Revision 2 took exactly the two-leg levels (resolveGeometryBudgetJourneyLegs === 2, L4-9).
  return !(Number.isFinite(ordinal) && resolveGeometryBudgetJourneyLegs(ordinal) === 2);
};

export interface LegacyAttemptSeedContext {
  readonly aspectRatio: number;
  readonly completedCycles: number | string;
  readonly level: number | string;
  // MAZER-UI-098: the board size rule the attempt is built under (default: the latest rule).
  readonly sizeRule?: LegacyBoardSizeRule;
}

interface SavedAttempt {
  readonly aspect: number;
  readonly completedCycles: number | string;
  readonly level: number | string;
  readonly seed: number;
  // MAZER-UI-098: absent on attempts saved before size rules existed, which were built under rule 1. The
  // same seed under another rule is another maze (another board size), so an attempt is restored only
  // under the rule it was saved with; otherwise the next Start rolls a new maze.
  readonly sizeRule?: LegacyBoardSizeRule;
  // Maze generation revision (LEGACY_ATTEMPT_GENERATION_LATEST); absent on attempts saved before it existed.
  readonly generation?: number;
}

const resolveSavedSizeRule = (value: unknown): LegacyBoardSizeRule => (value === 2 || value === 3 ? value : 1);

const roundAspect = (aspectRatio: number): number => Math.round(aspectRatio * 1000) / 1000;

export const writeLegacyAttemptSeed = (
  storage: LegacyAttemptSeedStorage | undefined,
  storageKey: string,
  context: LegacyAttemptSeedContext,
  seed: number
): void => {
  if (!storage || !Number.isFinite(seed) || seed <= 0 || !Number.isFinite(context.aspectRatio)) {
    return;
  }
  const saved: SavedAttempt = {
    aspect: roundAspect(context.aspectRatio),
    completedCycles: context.completedCycles,
    level: context.level,
    seed: Math.trunc(seed),
    sizeRule: context.sizeRule ?? LEGACY_BOARD_SIZE_RULE_LATEST,
    generation: LEGACY_ATTEMPT_GENERATION_LATEST
  };
  try {
    storage.setItem(storageKey, JSON.stringify(saved));
  } catch {
    // Storage unavailable: the attempt simply is not remembered.
  }
};

export const readLegacyAttemptSeed = (
  storage: LegacyAttemptSeedStorage | undefined,
  storageKey: string,
  context: LegacyAttemptSeedContext
): number | null => {
  if (!storage) {
    return null;
  }
  try {
    const raw = storage.getItem(storageKey);
    if (raw === null) {
      return null;
    }
    const saved = JSON.parse(raw) as Partial<SavedAttempt> | null;
    if (
      saved !== null
      && typeof saved === 'object'
      && typeof saved.seed === 'number'
      && Number.isFinite(saved.seed)
      && saved.seed > 0
      && String(saved.level) === String(context.level)
      && String(saved.completedCycles) === String(context.completedCycles)
      && saved.aspect === roundAspect(context.aspectRatio)
      && resolveSavedSizeRule(saved.sizeRule) === (context.sizeRule ?? LEGACY_BOARD_SIZE_RULE_LATEST)
      && isAttemptGenerationCurrent(resolveSavedGeneration(saved.generation), saved.level ?? context.level)
    ) {
      return saved.seed;
    }
  } catch {
    // Corrupt or unavailable: treat as no saved attempt.
  }
  return null;
};

export const clearLegacyAttemptSeed = (
  storage: LegacyAttemptSeedStorage | undefined,
  storageKey: string
): void => {
  try {
    storage?.removeItem(storageKey);
  } catch {
    // Nothing to clear.
  }
};

// Account-scoped wrappers so the scene stays a one-line call per site.
type AttemptSnapshot = Pick<LegacyAuthSessionSnapshot, 'userId'>;

const resolveScopedKey = (snapshot: AttemptSnapshot): string =>
  resolveLegacyAuthScopedStorageKey(LEGACY_ATTEMPT_SEED_STORAGE_KEY, snapshot);

export const readScopedLegacyAttemptSeed = (
  storage: LegacyAttemptSeedStorage | undefined,
  snapshot: AttemptSnapshot,
  context: LegacyAttemptSeedContext
): number | null => readLegacyAttemptSeed(storage, resolveScopedKey(snapshot), context);

export const writeScopedLegacyAttemptSeed = (
  storage: LegacyAttemptSeedStorage | undefined,
  snapshot: AttemptSnapshot,
  context: LegacyAttemptSeedContext,
  seed: number
): void => writeLegacyAttemptSeed(storage, resolveScopedKey(snapshot), context, seed);

export const clearScopedLegacyAttemptSeed = (
  storage: LegacyAttemptSeedStorage | undefined,
  snapshot: AttemptSnapshot
): void => clearLegacyAttemptSeed(storage, resolveScopedKey(snapshot));

export const createLegacyAttemptSeedContext = (
  aspectRatio: number,
  track: { readonly completedCycles: number | string; readonly level: number | string }
): LegacyAttemptSeedContext => ({ aspectRatio, completedCycles: track.completedCycles, level: track.level });
