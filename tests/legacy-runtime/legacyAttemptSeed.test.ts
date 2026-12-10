import { describe, expect, it } from 'vitest';
import {
  clearLegacyAttemptSeed,
  isAttemptGenerationCurrent,
  LEGACY_ATTEMPT_GENERATION_LATEST,
  LEGACY_ATTEMPT_SEED_STORAGE_KEY as KEY,
  clearScopedLegacyAttemptSeed,
  createLegacyAttemptSeedContext,
  readLegacyAttemptSeed,
  readScopedLegacyAttemptSeed,
  writeLegacyAttemptSeed,
  writeScopedLegacyAttemptSeed
} from '../../src/legacy-runtime/legacyAttemptSeed';

const makeStorage = () => {
  const map = new Map<string, string>();
  return {
    getItem: (k: string) => map.get(k) ?? null,
    removeItem: (k: string) => { map.delete(k); },
    setItem: (k: string, v: string) => { map.set(k, v); }
  };
};
const ctx = { aspectRatio: 0.4902, completedCycles: 2, level: 5 };

describe('legacyAttemptSeed', () => {
  it('restores the saved seed for the same level, cycles and aspect, across a reload (fresh reads)', () => {
    const storage = makeStorage();
    writeLegacyAttemptSeed(storage, KEY, ctx, 123456);
    expect(readLegacyAttemptSeed(storage, KEY, { ...ctx })).toBe(123456);
    expect(readLegacyAttemptSeed(storage, KEY, { ...ctx })).toBe(123456);
  });
  it('returns null when level, cycles or aspect differ (rotated phone gets a fresh maze)', () => {
    const storage = makeStorage();
    writeLegacyAttemptSeed(storage, KEY, ctx, 99);
    expect(readLegacyAttemptSeed(storage, KEY, { ...ctx, level: 6 })).toBeNull();
    expect(readLegacyAttemptSeed(storage, KEY, { ...ctx, completedCycles: 3 })).toBeNull();
    expect(readLegacyAttemptSeed(storage, KEY, { ...ctx, aspectRatio: 2.04 })).toBeNull();
  });
  it('MAZER-UI-098: an attempt is restored only under the board size rule it was saved with', () => {
    const storage = makeStorage();
    // Saved before size rules existed (no sizeRule field): built under rule 1, so a rule-2 Start rolls anew.
    storage.setItem(KEY, JSON.stringify({ aspect: 0.49, completedCycles: 2, level: 5, seed: 777, generation: 2 }));
    expect(readLegacyAttemptSeed(storage, KEY, ctx)).toBeNull();
    expect(readLegacyAttemptSeed(storage, KEY, { ...ctx, sizeRule: 1 })).toBe(777);
    // A new attempt records the latest rule (3 since 2026-12-09) and restores under it, not under rules 1 or 2.
    writeLegacyAttemptSeed(storage, KEY, ctx, 4242);
    expect(JSON.parse(storage.getItem(KEY)!).sizeRule).toBe(3);
    expect(readLegacyAttemptSeed(storage, KEY, ctx)).toBe(4242);
    expect(readLegacyAttemptSeed(storage, KEY, { ...ctx, sizeRule: 3 })).toBe(4242);
    expect(readLegacyAttemptSeed(storage, KEY, { ...ctx, sizeRule: 2 })).toBeNull();
    expect(readLegacyAttemptSeed(storage, KEY, { ...ctx, sizeRule: 1 })).toBeNull();
    // An attempt saved under rule 2 (before rule 3 shipped) is a different board: a rule-3 Start rolls anew.
    storage.setItem(KEY, JSON.stringify({ aspect: 0.49, completedCycles: 2, level: 5, seed: 555, sizeRule: 2, generation: 2 }));
    expect(readLegacyAttemptSeed(storage, KEY, ctx)).toBeNull();
    expect(readLegacyAttemptSeed(storage, KEY, { ...ctx, sizeRule: 2 })).toBe(555);
  });
  it('generation 2 (2026-12-10): an attempt saved before the 2-leg goal moved is not restored on L4-9, and only there', () => {
    expect(LEGACY_ATTEMPT_GENERATION_LATEST).toBe(2);
    const storage = makeStorage();
    // What every attempt saved before this change looks like: no generation field, built under size rule 3.
    const legacy = (level: number, seed: number) => JSON.stringify({ aspect: 0.49, completedCycles: 2, level, seed, sizeRule: 3 });
    for (const level of [4, 5, 7, 9]) {
      storage.setItem(KEY, legacy(level, 111));
      expect(readLegacyAttemptSeed(storage, KEY, { ...ctx, level }), `L${level}`).toBeNull();
    }
    // Levels whose maze did not change keep their attempt: 1-leg (L1-3) and 3-leg (L10+).
    for (const level of [1, 2, 3, 10, 11, 50, 600]) {
      storage.setItem(KEY, legacy(level, 222));
      expect(readLegacyAttemptSeed(storage, KEY, { ...ctx, level }), `L${level}`).toBe(222);
    }
    // A string level (the ordinals may be strings) is handled the same way.
    storage.setItem(KEY, JSON.stringify({ aspect: 0.49, completedCycles: 2, level: '6', seed: 333, sizeRule: 3 }));
    expect(readLegacyAttemptSeed(storage, KEY, { ...ctx, level: '6' })).toBeNull();
    // A new attempt records the revision and restores under it, on every level.
    for (const level of [4, 9, 12]) {
      writeLegacyAttemptSeed(storage, KEY, { ...ctx, level }, 444);
      expect(JSON.parse(storage.getItem(KEY)!).generation).toBe(2);
      expect(readLegacyAttemptSeed(storage, KEY, { ...ctx, level })).toBe(444);
    }
    expect(isAttemptGenerationCurrent(1, 5)).toBe(false);
    expect(isAttemptGenerationCurrent(1, 12)).toBe(true);
    expect(isAttemptGenerationCurrent(2, 5)).toBe(true);
    expect(isAttemptGenerationCurrent(1, 'not-a-level')).toBe(true);
  });
  it('clear removes the attempt', () => {
    const storage = makeStorage();
    writeLegacyAttemptSeed(storage, KEY, ctx, 99);
    clearLegacyAttemptSeed(storage, KEY);
    expect(readLegacyAttemptSeed(storage, KEY, ctx)).toBeNull();
  });
  it('tolerates missing, corrupt and throwing storage', () => {
    expect(readLegacyAttemptSeed(undefined, KEY, ctx)).toBeNull();
    const storage = makeStorage();
    storage.setItem(KEY, '{nope');
    expect(readLegacyAttemptSeed(storage, KEY, ctx)).toBeNull();
    const throwing = { getItem: () => { throw new Error('x'); }, removeItem: () => { throw new Error('x'); }, setItem: () => { throw new Error('x'); } };
    expect(() => writeLegacyAttemptSeed(throwing, KEY, ctx, 5)).not.toThrow();
    expect(readLegacyAttemptSeed(throwing, KEY, ctx)).toBeNull();
    expect(() => clearLegacyAttemptSeed(throwing, KEY)).not.toThrow();
  });
  it('ignores invalid seeds on write', () => {
    const storage = makeStorage();
    writeLegacyAttemptSeed(storage, KEY, ctx, 0);
    writeLegacyAttemptSeed(storage, KEY, ctx, Number.NaN);
    expect(storage.getItem(KEY)).toBeNull();
  });

  it('reload flow: a second session on the same storage resumes the seed; completion and reset clear it', () => {
    const storage = makeStorage();
    const user = { userId: 'user-1' };
    const c = createLegacyAttemptSeedContext(0.4902, { completedCycles: '0', level: '1' });
    writeScopedLegacyAttemptSeed(storage, user, c, 777);
    // "reload": new context object, same storage
    expect(readScopedLegacyAttemptSeed(storage, user, createLegacyAttemptSeedContext(0.4902, { completedCycles: '0', level: '1' }))).toBe(777);
    // another account does not see it
    expect(readScopedLegacyAttemptSeed(storage, { userId: 'user-2' }, c)).toBeNull();
    // completion / reset progress
    clearScopedLegacyAttemptSeed(storage, user);
    expect(readScopedLegacyAttemptSeed(storage, user, c)).toBeNull();
  });
});
