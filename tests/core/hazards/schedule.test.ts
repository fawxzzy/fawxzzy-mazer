import { readFileSync } from 'node:fs';
import { describe, expect, test } from 'vitest';
import {
  HAZARD_CAPS,
  HAZARD_CATALOGUE_SCHEDULE,
  HAZARD_EXPOSURE_STAGE_MAX,
  HAZARD_EXPOSURE_STAGE_MIN,
  HAZARD_FAIRNESS,
  HAZARD_INTRO_SCHEDULE,
  HAZARD_LIVE_UNIT_KINDS,
  HAZARD_SCHEDULE_MANIFEST_ID,
  HAZARD_SCHEDULE_VERSION,
  HAZARD_SHARD_ENTRY_LEVEL,
  HAZARD_SHARD_COUNT_THRESHOLDS,
  HAZARD_SHARD_LOCK,
  HAZARD_TAIL,
  HUNTER_SPEED_DIVISORS,
  MAX_GATE_TIER,
  MAX_PATROL_TIER,
  allocateHazardUnits,
  isShardLockLevel,
  nextHazardTailUnit,
  resolveHazardKindFirstLevel,
  resolveScheduledStage,
  resolveShardFirstLockLevel,
  resolveShardLockChance,
  type HazardAllocation,
  type HazardUnitKind
} from '../../../src/mazer-core/hazards';

const manifest = JSON.parse(readFileSync(new URL('../../../docs/contracts/mazer-hazard-schedule.v4.json', import.meta.url), 'utf8'));

/*
 * Golden (manifest v4, curve A compressed to 30): every level in 10..29 whose lock roll says "lock", level 10 always. From
 * 30 every level locks. A change here changes which levels lock their star; the 14 are pinned in the manifest too.
 */
const LOCK_LEVELS_BELOW_FULL = [10, 11, 12, 14, 16, 17, 18, 19, 21, 22, 24, 26, 28, 29];
const SATURATION = 288;
const DORMANT_ENEMIES: readonly HazardUnitKind[] = ['pulseGate', 'sentry', 'hunter'];
const allocate = (level: number, exposureStage?: number): HazardAllocation => (
  allocateHazardUnits(level, { saturationLevel: SATURATION, exposureStage })
);
// The gated-off machinery (manifest v3 dormant kinds): the v2 schedule without shards, passed explicitly.
const allocateDormant = (level: number, exposureStage?: number): HazardAllocation => (
  allocateHazardUnits(level, { saturationLevel: SATURATION, exposureStage, liveKinds: DORMANT_ENEMIES })
);

describe('hazard schedule (slice H2) follows manifest v4 (shards-only live schedule, keys locked from 30, schedule C)', () => {
  test('constants are the signed manifest values', () => {
    expect(HAZARD_SCHEDULE_MANIFEST_ID).toBe(manifest.manifestId);
    expect(HAZARD_SCHEDULE_VERSION).toBe(manifest.version);
    expect(manifest.version).toBe(4);
    expect([...HAZARD_LIVE_UNIT_KINDS]).toEqual(manifest.liveKinds);
    expect(HAZARD_INTRO_SCHEDULE.map((entry) => [entry.level, entry.unit])).toEqual(
      manifest.intro.map((entry: { level: number; unit: string }) => [entry.level, entry.unit])
    );
    // The catalogue is the live intro plus the gated-off intro, nothing else.
    const dormant = HAZARD_CATALOGUE_SCHEDULE.filter((entry) => !HAZARD_LIVE_UNIT_KINDS.includes(entry.unit));
    expect(dormant.map((entry) => [entry.level, entry.unit])).toEqual(
      manifest.dormantIntro.map((entry: { level: number; unit: string }) => [entry.level, entry.unit])
    );
    expect(HAZARD_CATALOGUE_SCHEDULE.map((entry) => entry.unit).sort()).toEqual(['hunter', 'pulseGate', 'sentry', 'shard']);
    expect(HAZARD_TAIL).toEqual({
      fromLevel: manifest.tail.fromLevel,
      everyLevels: manifest.tail.everyLevels,
      unitsPerStep: manifest.tail.unitsPerStep
    });
    expect(manifest.tail.blockersRemoved).toBe(true);
    expect(HAZARD_CAPS).toEqual({
      gates: manifest.caps.gates,
      sentries: manifest.caps.sentries,
      hunters: manifest.caps.hunters,
      enemiesTotal: manifest.caps.enemiesTotal
    });
    expect(HAZARD_FAIRNESS.escapeSlackRatioMin).toBe(manifest.fairness.escapeSlackRatioMin);
    expect(HAZARD_FAIRNESS.noFragileStepInFirstWitnessSteps).toBe(manifest.fairness.noFragileStepInFirstWitnessSteps);
    expect([HAZARD_EXPOSURE_STAGE_MIN, HAZARD_EXPOSURE_STAGE_MAX]).toEqual([manifest.exposure.stages.min, manifest.exposure.stages.max]);
    expect(HAZARD_EXPOSURE_STAGE_MAX).toBe(1);
    expect([...HAZARD_SHARD_COUNT_THRESHOLDS]).toEqual(manifest.forever.shardCountSchedule.addOneAtLevels);
    expect(1 + HAZARD_SHARD_COUNT_THRESHOLDS.length).toBe(manifest.forever.shardCountSchedule.maxKeys);
    expect(HUNTER_SPEED_DIVISORS[0]).toBe(manifest.kinds.hunter.speedDivisorAtIntro);
    expect(HUNTER_SPEED_DIVISORS[HUNTER_SPEED_DIVISORS.length - 1]).toBe(manifest.kinds.hunter.speedDivisorFloor);
    expect(HAZARD_SHARD_LOCK.salt).toBe(Number.parseInt(manifest.shardLock.salt, 16));
    expect(HAZARD_SHARD_LOCK.chanceAtEntry).toBe(manifest.shardLock.chanceAtEntry);
    expect(HAZARD_SHARD_LOCK.fullFromLevel).toBe(manifest.shardLock.fullFromLevel);
    expect(HAZARD_SHARD_LOCK.fullFromLevel).toBe(manifest.forever.shardsOnEveryLevelFrom);
    expect(HAZARD_SHARD_ENTRY_LEVEL).toBe(manifest.shardLock.entryLevel);
    expect(manifest.shardLock.entryAlwaysLocks).toBe(true);
    expect(resolveHazardKindFirstLevel('shard')).toBe(manifest.shardLock.firstLockLevel);
    expect(LOCK_LEVELS_BELOW_FULL).toHaveLength(manifest.shardLock.lockLevelsBelowFull);
  });

  test('curve A (compressed): 0 below 10, the entry level always locks, 70% at 10 rising linearly to 100% at 30, held', () => {
    expect(resolveShardLockChance(9)).toBe(0);
    expect(resolveShardLockChance(1)).toBe(0);
    expect(resolveShardLockChance(10)).toBeCloseTo(0.7, 12);
    expect(resolveShardLockChance(20)).toBeCloseTo(0.85, 12);
    expect(resolveShardLockChance(29)).toBeCloseTo(0.7 + (0.3 * 19) / 20, 12);
    expect(resolveShardLockChance(30)).toBe(1);
    expect(resolveShardLockChance(100)).toBe(1);
    expect(resolveShardLockChance(5000)).toBe(1);
    for (let level = 10; level < 30; level += 1) {
      expect(resolveShardLockChance(level + 1)).toBeGreaterThan(resolveShardLockChance(level));
    }
    expect(isShardLockLevel(10)).toBe(true);
  });

  test('golden: the lock levels in 10..29, all levels from 30, none below 10', () => {
    const locked: number[] = [];
    for (let level = 1; level <= 29; level += 1) {
      if (isShardLockLevel(level)) locked.push(level);
    }
    expect(locked).toEqual(LOCK_LEVELS_BELOW_FULL);
    expect(locked.slice(0, 5)).toEqual([10, 11, 12, 14, 16]);
    // The owner's capture levels: 10, 12 lock their star; from 30 every level locks (Zac 2026-12-09, pick 1B).
    for (const level of [10, 12, 30, 39]) expect(isShardLockLevel(level), `L${level}`).toBe(true);
    const band = (from: number, to: number): number => locked.filter((level) => level >= from && level <= to).length;
    // The same 14 levels v3 locked in 10..29 (the hash is unchanged and the chance only rose).
    expect([band(10, 19), band(20, 29)]).toEqual([8, 6]);
    for (let level = 30; level <= 3000; level += 1) expect(isShardLockLevel(level), `L${level}`).toBe(true);
    // Never two unlocked levels in a row after the entry level: a player sees a locked star at least every other level.
    for (let level = 11; level <= 29; level += 1) {
      expect(isShardLockLevel(level) || isShardLockLevel(level + 1), `L${level}/L${level + 1}`).toBe(true);
    }
    expect(resolveShardFirstLockLevel()).toBe(10);
    expect(resolveShardFirstLockLevel(13)).toBe(14);
    expect(resolveShardFirstLockLevel(100)).toBe(100);
    expect(resolveShardFirstLockLevel(27)).toBe(28);
    expect(resolveShardFirstLockLevel(30)).toBe(30);
    expect(resolveShardFirstLockLevel(1)).toBe(10);
  });

  test('no hazard of any kind before level 10', () => {
    for (let level = 1; level < 10; level += 1) {
      const a = allocate(level);
      expect([a.gates, a.sentries, a.hunters, a.shards, a.scheduledStage], `L${level}`).toEqual([0, 0, 0, 0, 0]);
      expect(a.firstEncounter).toBeNull();
      expect(a.tailUnits).toEqual([]);
    }
  });

  test('the live game never allocates a Pulse Gate, Sentry, Hunter, tier or tail unit, at any level', () => {
    for (let level = 1; level <= 1500; level += 1) {
      for (const stage of [undefined, 0, 1]) {
        const a = allocate(level, stage);
        expect([a.gates, a.sentries, a.hunters, a.gateTier, a.sentryTier, a.hunterTier], `L${level} stage ${String(stage)}`).toEqual([0, 0, 0, 0, 0, 0]);
        expect(a.hunterSpeedDivisor).toBeNull();
        expect(a.tailUnits).toEqual([]);
        expect(a.firstEncounter === null || a.firstEncounter === 'shard').toBe(true);
      }
    }
  });

  test('the shard is the one live kind: first met on level 10, one shard, locked star', () => {
    expect(allocate(9)).toMatchObject({ firstEncounter: null, shards: 0, scheduledStage: 0 });
    expect(allocate(10)).toMatchObject({ firstEncounter: 'shard', shards: 1, scheduledStage: 1, exposureStage: 1, gates: 0 });
    expect(allocate(11)).toMatchObject({ firstEncounter: null, shards: 1, scheduledStage: 1 });
    expect(allocate(13)).toMatchObject({ firstEncounter: null, shards: 0 });
    expect(allocate(20)).toMatchObject({ firstEncounter: null, sentries: 0, gates: 0 });
    expect(allocate(35)).toMatchObject({ firstEncounter: null, hunters: 0 });
    expect(allocate(30)).toMatchObject({ firstEncounter: null, shards: 1 });
    expect(allocate(79)).toMatchObject({ firstEncounter: null, shards: 1 });
    // Schedule C (v4): the second key from level 80.
    expect(allocate(100)).toMatchObject({ firstEncounter: null, shards: 2 });
    expect(allocate(120)).toMatchObject({ firstEncounter: null, shards: 2, gates: 0, sentries: 0, hunters: 0 });
    expect(allocatedKindsOf(allocate(10))).toEqual(['shard']);
  });

  test('levels only ever add (shards on every level from 30): the shard count never falls past the roll', () => {
    let previous = allocate(1);
    for (let level = 2; level <= 700; level += 1) {
      const a = allocate(level);
      // v4: a level carries shards exactly when it rolls a lock; from 30 every level does and the count never falls.
      expect(a.shards > 0, `L${level} shards`).toBe(isShardLockLevel(level));
      if (level > HAZARD_SHARD_LOCK.fullFromLevel) expect(a.shards, `L${level} shards`).toBeGreaterThanOrEqual(previous.shards);
      previous = a;
    }
  });

  test('past saturation only the shard count grows, on key schedule C', () => {
    const atSaturation = allocate(SATURATION);
    for (const level of [289, 337, 338, 388, 1000]) {
      const a = allocate(level);
      expect({ ...a, level: 0, allocationLevel: 0, shards: 0 }).toEqual({ ...atSaturation, level: 0, allocationLevel: 0, shards: 0, saturated: true });
    }
    expect(allocate(287).saturated).toBe(false);
  });

  test('key schedule C (Zac 2026-12-09, pick 2C): 1 key until 80, then keys 2..7 at 80, 170, 280, 420, 600, 820', () => {
    const steps: Array<[number, number]> = [
      [30, 1], [79, 1], [80, 2], [169, 2], [170, 3], [279, 3], [280, 4], [419, 4], [420, 5], [599, 5], [600, 6], [819, 6],
      [820, 7], [5000, 7], [1_000_000, 7]
    ];
    for (const [level, keys] of steps) expect(allocate(level).shards, `L${level}`).toBe(keys);
    // The count never reads the saturation level any more.
    for (const saturationLevel of [100, 288, 400, 900]) {
      for (const level of [79, 80, 420, 820]) {
        expect(allocateHazardUnits(level, { saturationLevel }).shards, `L${level} sat ${saturationLevel}`).toBe(allocate(level).shards);
      }
    }
    // Below 30 a lock level carries one key (the first threshold is 80).
    for (const level of LOCK_LEVELS_BELOW_FULL) expect(allocate(level).shards, `L${level}`).toBe(1);
  });

  test('the exposure stage can only slow the schedule down, never speed it up', () => {
    const stages = [undefined, Number.NaN, -1, 0, 1, 2, 99, Number.POSITIVE_INFINITY, Number.NEGATIVE_INFINITY];
    for (let level = 1; level <= 320; level += 3) {
      const scheduled = allocate(level);
      for (const stage of stages) {
        const a = allocate(level, stage);
        expect(a.exposureStage, `L${level} stage ${String(stage)}`).toBeGreaterThanOrEqual(0);
        expect(a.exposureStage).toBeLessThanOrEqual(scheduled.scheduledStage);
        expect(a.shards, `L${level} stage ${String(stage)}`).toBeLessThanOrEqual(scheduled.shards);
        if (a.exposureStage < a.scheduledStage) {
          // The skipped shard comes with the level's own allocation, on a lock level only, as one shard.
          expect(a.allocationLevel).toBe(level);
          expect(a.shards).toBe(isShardLockLevel(level) ? 1 : 0);
          expect(a.firstEncounter).toBe(isShardLockLevel(level) ? 'shard' : null);
        } else {
          expect(a).toEqual({ ...scheduled, exposureStage: a.exposureStage });
        }
      }
    }
    expect(allocate(100, Number.NaN).exposureStage).toBe(0);
    expect(allocate(100, 0.9).exposureStage).toBe(0);
    expect(allocate(100, 99).exposureStage).toBe(1);
    expect(allocate(9, 99).exposureStage).toBe(0);
  });

  test('a stage-0 player meets the shard on the first lock level they play, as one shard, even past saturation', () => {
    expect(allocate(13, 0)).toMatchObject({ exposureStage: 0, firstEncounter: null, shards: 0 });
    expect(allocate(14, 0)).toMatchObject({ exposureStage: 0, firstEncounter: 'shard', shards: 1, allocationLevel: 14 });
    expect(allocate(500, 0)).toMatchObject({ exposureStage: 0, firstEncounter: 'shard', shards: 1, allocationLevel: 500 });
    expect(allocate(500).shards).toBeGreaterThan(1);
    expect(resolveScheduledStage(9)).toBe(0);
    expect(resolveScheduledStage(10)).toBe(1);
  });

  test('rejects malformed input', () => {
    expect(() => allocate(0)).toThrow(RangeError);
    expect(() => allocate(1.5)).toThrow(RangeError);
    expect(() => allocate(Number.NaN)).toThrow(RangeError);
    expect(() => allocateHazardUnits(10, { saturationLevel: 0 })).toThrow(RangeError);
  });
});

describe('gated-off Pulse Gate / Sentry / Hunter machinery (dormant kinds, passed as liveKinds)', () => {
  test('each dormant kind is introduced alone on its intro level (v1/v2 signed record)', () => {
    expect(allocateDormant(9)).toMatchObject({ firstEncounter: null, gates: 0, scheduledStage: 0 });
    expect(allocateDormant(10)).toMatchObject({ firstEncounter: 'pulseGate', gates: 1, sentries: 0, hunters: 0, shards: 0, gateTier: 0 });
    expect(allocateDormant(19)).toMatchObject({ firstEncounter: null, gates: 1, sentries: 0 });
    expect(allocateDormant(20)).toMatchObject({ firstEncounter: 'sentry', gates: 1, sentries: 1, hunters: 0 });
    expect(allocateDormant(35)).toMatchObject({ firstEncounter: 'hunter', sentries: 1, hunters: 1, hunterSpeedDivisor: 3 });
    expect(allocateDormant(102)).toMatchObject({ firstEncounter: null, shards: 0, scheduledStage: 3 });
  });

  test('the tail tape matches an independent re-derivation from the convex prices', () => {
    // Independent replay: the price shapes and menu order written out again here.
    const state = { gates: 1, sentries: 1, hunters: 1, gateTier: 0, sentryTier: 0, hunterTier: 0 };
    const expected: string[] = [];
    for (let at = 36; at <= SATURATION; at += 15) {
      const menu: Array<[string, number]> = [];
      const enemies = state.sentries + state.hunters;
      if (state.gates < 6) menu.push(['gate', 4 * (1 + state.gates ** 2)]);
      if (state.gateTier < MAX_GATE_TIER) menu.push(['gateTier', 6 * (1 + state.gateTier) ** 2]);
      if (state.sentries < 4 && enemies < 5) menu.push(['sentry', 6 * (1 + state.sentries ** 2)]);
      if (state.sentryTier < MAX_PATROL_TIER) menu.push(['sentryTier', 9 * (1 + state.sentryTier) ** 2]);
      if (state.hunters < 2 && enemies < 5) menu.push(['hunter', 10 * (1 + state.hunters ** 2)]);
      if (state.hunterTier < 1) menu.push(['hunterTier', 12 * (1 + state.hunterTier) ** 2]);
      const pick = menu.reduce((best, entry) => (entry[1] < best[1] ? entry : best), ['none', Infinity] as [string, number]);
      expected.push(pick[0]);
      const field = ({ gate: 'gates', sentry: 'sentries', hunter: 'hunters' } as Record<string, string>)[pick[0]] ?? pick[0];
      if (field in state) {
        state[field as keyof typeof state] += 1;
      }
    }
    expect(allocateDormant(SATURATION).tailUnits).toEqual(expected);
    // Snapshot of the signed shape: 17 steps, first at 36, the menu runs dry with the last one (L276).
    expect(expected).toEqual([
      'gateTier', 'gate', 'sentryTier', 'sentry', 'hunterTier', 'gate', 'hunter', 'gateTier', 'sentry',
      'sentryTier', 'gate', 'gateTier', 'gate', 'sentryTier', 'gateTier', 'gate', 'sentryTier'
    ]);
    const end = allocateDormant(SATURATION);
    expect(nextHazardTailUnit(end)).toBe('none');
    expect(end).toMatchObject({ gates: 6, sentries: 3, hunters: 2, gateTier: MAX_GATE_TIER, sentryTier: MAX_PATROL_TIER, hunterTier: 1, hunterSpeedDivisor: 2 });
  });

  test('dormant levels only ever add: counts and tiers never fall, caps always hold', () => {
    let previous = allocateDormant(1);
    for (let level = 2; level <= 700; level += 1) {
      const a = allocateDormant(level);
      for (const key of ['gates', 'sentries', 'hunters', 'gateTier', 'sentryTier', 'hunterTier'] as const) {
        expect(a[key], `L${level} ${key}`).toBeGreaterThanOrEqual(previous[key]);
      }
      expect(a.shards).toBe(0);
      expect(a.gates).toBeLessThanOrEqual(HAZARD_CAPS.gates);
      expect(a.sentries).toBeLessThanOrEqual(HAZARD_CAPS.sentries);
      expect(a.hunters).toBeLessThanOrEqual(HAZARD_CAPS.hunters);
      expect(a.sentries + a.hunters).toBeLessThanOrEqual(HAZARD_CAPS.enemiesTotal);
      expect(a.tailUnits.length).toBe(level < 36 ? 0 : Math.floor((Math.min(level, SATURATION) - 36) / 15) + 1);
      expect(a.tailUnits).not.toContain('none');
      previous = a;
    }
  });

  test('a dormant player behind the schedule meets one skipped kind at a time, on its intro level shape', () => {
    for (let level = 1; level <= 320; level += 7) {
      const scheduled = allocateDormant(level);
      for (const stage of [undefined, 0, 1, 2, 3, 99]) {
        const a = allocateDormant(level, stage);
        expect(a.exposureStage).toBeLessThanOrEqual(scheduled.scheduledStage);
        if (a.exposureStage < a.scheduledStage) {
          const intro = HAZARD_CATALOGUE_SCHEDULE.filter((entry) => DORMANT_ENEMIES.includes(entry.unit))[a.exposureStage]!;
          expect(a.allocationLevel).toBe(intro.level);
          expect(a.firstEncounter).toBe(intro.unit);
        }
      }
    }
  });
});

const allocatedKindsOf = (allocation: HazardAllocation): string[] => {
  const kinds: string[] = [];
  if (allocation.gates > 0) kinds.push('pulseGate');
  if (allocation.sentries > 0) kinds.push('sentry');
  if (allocation.hunters > 0) kinds.push('hunter');
  if (allocation.shards > 0) kinds.push('shard');
  return kinds;
};
