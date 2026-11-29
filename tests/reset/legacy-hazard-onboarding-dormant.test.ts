// The gated-off Pulse Gate / Sentry / Hunter onboarding (hazard manifest v3): intro cards, Guide rows and tier pips for the
// kinds that no longer ship. The three kinds are switched live here (the shard stays off, as in the v1/v2 schedule this
// machinery was built against). Bringing the kinds back needs a new signed manifest; until then this is the proof the
// machinery still works.
import { describe, expect, test, vi } from 'vitest';
import { createEmptyHazardExposureRecord, type HazardExposureRecord } from '../../src/mazer-core/hazards';
import { GEOMETRY_BUDGET_SATURATION_LEVEL } from '../../src/legacy-runtime/legacyGeometryBudget';
import { LEGACY_GUIDE_HAZARD_ROWS } from '../../src/legacy-runtime/legacyGuideContent';
import {
  HAZARD_EXPOSURE_STORAGE_KEY,
  createHazardOnboarding,
  resolveHazardGuideKinds,
  resolveHazardLevelMoments,
  type HazardExposureStorage
} from '../../src/legacy-runtime/legacyHazardOnboarding';

vi.mock('../../src/mazer-core/hazards/liveKinds', () => ({ HAZARD_LIVE_UNIT_KINDS: Object.freeze(['pulseGate', 'sentry', 'hunter']) }));

const SATURATION = GEOMETRY_BUDGET_SATURATION_LEVEL;
const ENEMY_KINDS = ['pulseGate', 'sentry', 'hunter'] as const;

const memoryStorage = (): HazardExposureStorage & { data: Map<string, string> } => {
  const data = new Map<string, string>();
  return { data, getItem: (key) => data.get(key) ?? null, setItem: (key, value) => { data.set(key, value); } };
};
const record = (patch: Partial<HazardExposureRecord> = {}): HazardExposureRecord => ({ ...createEmptyHazardExposureRecord(), ...patch });

describe('dormant hazard onboarding (Pulse Gate, Sentry, Hunter live by mock)', () => {
  test('the Pulse Gate card shows once on level 10 and carries the Guide copy', () => {
    const storage = memoryStorage();
    const live = createHazardOnboarding({ enabled: true, resolveStorage: () => storage, saturationLevel: SATURATION, liveKinds: ['pulseGate'] })!;
    expect(live.levelStart(9).introCard).toBeNull();
    expect(live.levelStart(10).introCard).toEqual({
      kind: 'pulseGate',
      glyph: 'hazard-gate',
      heading: LEGACY_GUIDE_HAZARD_ROWS[0]!.heading,
      text: LEGACY_GUIDE_HAZARD_ROWS[0]!.text
    });
    expect(live.record().introsShown).toEqual(['pulseGate']);
    expect(live.levelStart(10).introCard).toBeNull();
    expect(live.guideKinds()).toEqual(['pulseGate']);
  });

  test('kinds that are not drawn get no card and no Guide row, but the stage still advances on schedule', () => {
    const storage = memoryStorage();
    const live = createHazardOnboarding({ enabled: true, resolveStorage: () => storage, saturationLevel: SATURATION, liveKinds: ['pulseGate'] })!;
    for (let level = 1; level <= 36; level += 1) {
      live.levelStart(level);
      live.levelCleared(level);
    }
    expect(live.record().stage).toBe(3);
    expect(live.record().introsShown).toEqual(['pulseGate']);
    expect(live.guideKinds()).toEqual(['pulseGate']);
    expect(resolveHazardGuideKinds(live.record(), { enabled: true, liveKinds: [...ENEMY_KINDS] })).toEqual([...ENEMY_KINDS]);
  });

  test('a migrated player behind the schedule sees the card of the next kind they actually meet', () => {
    const moments = resolveHazardLevelMoments({
      enabled: true,
      level: 99,
      record: record({ stage: 1, introsShown: ['pulseGate'] }),
      saturationLevel: SATURATION,
      liveKinds: [...ENEMY_KINDS]
    });
    expect(moments.introCard?.kind).toBe('sentry');
    expect(moments.tierPip).toBeNull();
  });

  test('R5: no intro card for a registry-owned Pulse Gate, and nothing is marked in introsShown', () => {
    expect(resolveHazardLevelMoments({ enabled: true, level: 10, record: record(), saturationLevel: SATURATION }).introCard?.kind).toBe('pulseGate');
    const gate = resolveHazardLevelMoments({ enabled: true, level: 10, record: record(), saturationLevel: SATURATION, registryOwnedKinds: ['pulseGate'] });
    expect(gate.introCard).toBeNull();
    expect(gate.allocation?.firstEncounter).toBe('pulseGate');
    const storage = memoryStorage();
    const live = createHazardOnboarding({ enabled: true, resolveStorage: () => storage, saturationLevel: SATURATION, liveKinds: ['pulseGate'], registryOwnedKinds: ['pulseGate'] })!;
    expect(live.levelStart(10).introCard).toBeNull();
    expect(storage.data.has(HAZARD_EXPOSURE_STORAGE_KEY)).toBe(false);
    live.levelCleared(10);
    expect(live.guideKinds()).toEqual(['pulseGate']);
  });

  test('tier pips: at the 36/51 tail steps, only for a live unit, never twice, never on an intro', () => {
    const met = record({ stage: 3, introsShown: [...ENEMY_KINDS] });
    const at = (level: number, rec = met, liveKinds: readonly string[] = ['pulseGate']) => resolveHazardLevelMoments({
      enabled: true,
      level,
      record: rec,
      saturationLevel: SATURATION,
      liveKinds: liveKinds as typeof ENEMY_KINDS[number][]
    }).tierPip;
    expect(at(36)).toMatchObject({ level: 36, tier: 1, unit: 'gateTier', label: 'Gate tier up', glyph: 'hazard-gate' });
    expect(at(51)).toMatchObject({ level: 51, tier: 2, unit: 'gate', label: 'Gate +1' });
    expect(at(66)).toBeNull();
    expect(at(66, met, [...ENEMY_KINDS])).toMatchObject({ tier: 3, unit: 'sentryTier', glyph: 'hazard-sentry' });
    expect(at(37)).toBeNull();
    expect(at(50)).toBeNull();
    expect(at(51, record({ ...met, tierPipThrough: 51 }))).toBeNull();
    expect(at(SATURATION + 3)).toBeNull();
    const storage = memoryStorage();
    storage.setItem(HAZARD_EXPOSURE_STORAGE_KEY, JSON.stringify(met));
    const live = createHazardOnboarding({ enabled: true, resolveStorage: () => storage, saturationLevel: SATURATION, liveKinds: ['pulseGate'] })!;
    expect(live.levelStart(36).tierPip?.level).toBe(36);
    expect(live.levelStart(36).tierPip).toBeNull();
    expect(live.record().tierPipThrough).toBe(36);
  });
});
