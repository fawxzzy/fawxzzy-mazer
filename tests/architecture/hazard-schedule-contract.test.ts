import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, test } from 'vitest';
import { HAZARD_LAYER_BUILD_DEFAULT, resolveHazardLayerEnabled } from '../../src/legacy-runtime/legacyHazardLayerFlag';

const read = (path: string): string => readFileSync(join(process.cwd(), path), 'utf8').replace(/\r\n/g, '\n');
const readJson = (path: string): any => JSON.parse(read(path));

const MANIFEST = 'docs/contracts/mazer-hazard-schedule.v1.json';
const SCHEMA = 'docs/contracts/mazer-hazard-schedule.v1.schema.json';
const PRODUCT_CONTRACT = 'docs/architecture/MAZER-HAZARD-PRODUCT-CONTRACT.md';
const GRAPH_CONTRACT = 'docs/architecture/MAZER-HAZARD-GRAPH-CONTRACT.md';

// Minimal structural validator for the keywords the schema file uses. The repo carries no direct
// JSON-schema dependency, so this stays local to the test.
const validate = (schema: any, value: unknown, path = '$'): string[] => {
  const errors: string[] = [];
  const typeOf = (v: unknown): string => (Array.isArray(v) ? 'array' : v === null ? 'null' : Number.isInteger(v) ? 'integer' : typeof v);
  if ('const' in schema && JSON.stringify(schema.const) !== JSON.stringify(value)) errors.push(`${path}: const`);
  if (schema.enum && !schema.enum.includes(value)) errors.push(`${path}: enum`);
  if (schema.type) {
    const actual = typeOf(value);
    const ok = schema.type === actual || (schema.type === 'number' && actual === 'integer');
    if (!ok) { errors.push(`${path}: type ${schema.type} got ${actual}`); return errors; }
  }
  if (typeof value === 'string') {
    if (schema.minLength !== undefined && value.length < schema.minLength) errors.push(`${path}: minLength`);
    if (schema.pattern && !new RegExp(schema.pattern).test(value)) errors.push(`${path}: pattern`);
  }
  if (typeof value === 'number') {
    if (schema.minimum !== undefined && value < schema.minimum) errors.push(`${path}: minimum`);
    if (schema.maximum !== undefined && value > schema.maximum) errors.push(`${path}: maximum`);
  }
  if (Array.isArray(value)) {
    if (schema.minItems !== undefined && value.length < schema.minItems) errors.push(`${path}: minItems`);
    if (schema.uniqueItems && new Set(value.map((v) => JSON.stringify(v))).size !== value.length) errors.push(`${path}: uniqueItems`);
    if (schema.items) value.forEach((item, i) => errors.push(...validate(schema.items, item, `${path}[${i}]`)));
  }
  if (value && typeof value === 'object' && !Array.isArray(value)) {
    const record = value as Record<string, unknown>;
    for (const key of schema.required ?? []) if (!(key in record)) errors.push(`${path}: missing ${key}`);
    if (schema.additionalProperties === false) {
      for (const key of Object.keys(record)) if (!(key in (schema.properties ?? {}))) errors.push(`${path}: unexpected ${key}`);
    }
    for (const [key, sub] of Object.entries<any>(schema.properties ?? {})) {
      if (key in record) errors.push(...validate(sub, record[key], `${path}.${key}`));
    }
  }
  return errors;
};

describe('MAZER-HAZ-002 hazard schedule manifest v1 (slice H0)', () => {
  const manifest = readJson(MANIFEST);
  const schema = readJson(SCHEMA);

  test('the manifest satisfies its structural schema', () => {
    expect(validate(schema, manifest)).toEqual([]);
  });

  test('the validator rejects a broken manifest, so the check above is not vacuous', () => {
    const broken = JSON.parse(JSON.stringify(manifest));
    broken.flag.buildDefaultEnabled = false;
    delete broken.caps.gates;
    broken.extra = 1;
    expect(validate(schema, broken).length).toBeGreaterThanOrEqual(3);
  });

  test('the signed intro schedule is gate 10, sentry 20, hunter 35, shard 60, strictly ascending', () => {
    expect(manifest.intro.map((entry: any) => [entry.level, entry.unit])).toEqual([
      [10, 'pulseGate'],
      [20, 'sentry'],
      [35, 'hunter'],
      [60, 'shard']
    ]);
    const levels = manifest.intro.map((entry: any) => entry.level);
    expect([...levels].sort((a, b) => a - b)).toEqual(levels);
    expect(manifest.rejected.draftUnlockLevels).toEqual([6, 11, 16]);
    expect(levels).not.toEqual(expect.arrayContaining(manifest.rejected.draftUnlockLevels));
    expect(manifest.tail).toMatchObject({ fromLevel: 36, everyLevels: 15, blockersRemoved: true });
    expect(manifest.tail.fromLevel).toBeGreaterThan(levels[levels.length - 2]);
  });

  test('contact, eject, burnout and cap values match the signed contract', () => {
    expect(manifest.contact).toMatchObject({
      consequence: 'rewind-to-last-trail-junction',
      invulnerableTicksPlay: 4,
      invulnerableTicksValidator: 2,
      hunterBurnoutContacts: 3,
      gateCloseOnPlayer: 'eject-one-cell-back-no-contact'
    });
    expect(manifest.contact.invulnerableTicksPlay).toBeGreaterThanOrEqual(manifest.contact.invulnerableTicksValidator);
    expect(manifest.kinds.hunter).toMatchObject({ speedDivisorAtIntro: 3, speedDivisorFloor: 2 });
    expect(manifest.caps).toMatchObject({ gates: 6, sentries: 4, hunters: 2, enemiesTotal: 5, shards: 'tail-rule' });
    expect(manifest.caps.enemiesTotal).toBeLessThanOrEqual(manifest.caps.sentries + manifest.caps.hunters);
    expect(manifest.fairness.escapeSlackRatioMin).toBe(0.9);
    expect(manifest.forever).toMatchObject({ axis: 'shard-route-target', shardCountGrowsEveryLevels: 50 });
  });

  test('the product contract is signed with the owner words and carries every scheduled number', () => {
    const doc = read(PRODUCT_CONTRACT);
    const record = doc.split('\n## 1.')[0];
    expect(record).toContain('SIGNED 2026-11-15');
    expect(record).toContain('Zac (owner), 2026-11-15, via chat');
    expect(record).toContain('"yes to all four"');
    expect(manifest.contract.signedBy).toBe('Zac, 2026-11-15, via chat');
    expect(manifest.contract.signedWords).toBe('yes to all four');
    for (const phrase of ['Pulse Gate', 'Sentry', 'Hunter', 'Shard', 'last junction on their own trail', '**4 ticks**', 'third contact with the same Hunter']) {
      expect(doc).toContain(phrase);
    }
    expect(doc).toContain('docs/contracts/mazer-hazard-schedule.v1.json');
    expect(doc).not.toContain('pending Zac');
    expect(read(manifest.contract.doc)).toBe(doc);
    expect(read(manifest.contract.graphContract)).toBe(read(GRAPH_CONTRACT));
  });

  test('the hazard graph contract carries the signed amendments A1 to A6', () => {
    const doc = read(GRAPH_CONTRACT);
    expect(doc.split('\n## Ownership')[0]).toContain('SIGNED 2026-11-15');
    expect(doc).toContain('## Signed amendments (2026-11-15)');
    for (const id of ['A1', 'A2', 'A3', 'A4', 'A5', 'A6']) expect(doc).toContain(`### ${id}.`);
    expect(doc).toContain('real-time world clock');
    expect(doc).toContain('N = 4');
    expect(doc).toContain('ejected one cell back along the trail');
    expect(doc).toContain('The third contact with the same Hunter');
    expect(doc).toContain('The static `blocker` is dropped from the placement menu');
    expect(doc).toContain('docs/contracts/mazer-hazard-schedule.v1.json');
  });

  test('the build default is on (slice H9, 2026-11-28); no window (node) still resolves off', () => {
    expect(HAZARD_LAYER_BUILD_DEFAULT).toBe(true);
    expect(resolveHazardLayerEnabled()).toBe(false);
    expect(manifest.flag.buildDefaultEnabled).toBe(HAZARD_LAYER_BUILD_DEFAULT);
    expect(manifest.status).toBe('signed-not-wired');
  });
});

describe('hazard schedule manifest v2 (first-time cards spec slice 6, D4)', () => {
  const MANIFEST_V2 = 'docs/contracts/mazer-hazard-schedule.v2.json';
  const SCHEMA_V2 = 'docs/contracts/mazer-hazard-schedule.v2.schema.json';
  const SPEC = 'docs/design/MAZER-FIRST-TIME-CARDS-SPEC-2026-11-26.md';
  const v1 = readJson(MANIFEST);
  const v2 = readJson(MANIFEST_V2);
  const schemaV2 = readJson(SCHEMA_V2);

  test('the v2 manifest satisfies its schema, and the validator still rejects a broken one', () => {
    expect(validate(schemaV2, v2)).toEqual([]);
    const broken = JSON.parse(JSON.stringify(v2));
    broken.shardLock.curve = 'B';
    delete broken.shardLock.salt;
    broken.version = 1;
    expect(validate(schemaV2, broken).length).toBeGreaterThanOrEqual(3);
  });

  test('v2 moves only the shard entry (60 -> 100) and adds the curve-A lock layer; v1 stays the signed record', () => {
    expect(v2.supersedes).toBe(MANIFEST);
    expect(v2.intro.map((entry: any) => [entry.level, entry.unit])).toEqual([
      [10, 'pulseGate'],
      [20, 'sentry'],
      [35, 'hunter'],
      [100, 'shard']
    ]);
    expect(v1.intro.map((entry: any) => entry.level)).toEqual([10, 20, 35, 60]);
    expect(v2.shardLock).toMatchObject({
      curve: 'A',
      salt: '0x4c4f434b',
      chanceBelowEntry: 0,
      chanceAtEntry: 0.3,
      fullFromLevel: 283,
      firstLockLevel: 102,
      lockLevelsBelowFull: 105
    });
    // Everything outside the shard entry, the lock layer, the exposure rule and the record is v1 unchanged.
    for (const key of ['manifestId', 'flag', 'kinds', 'tail', 'caps', 'fairness', 'rejected']) {
      expect(v2[key], key).toEqual(v1[key]);
    }
    expect(v2.intro.slice(0, 3)).toEqual(v1.intro.slice(0, 3));
    expect({ ...v2.forever, shardsOnEveryLevelFrom: undefined }).toEqual({ ...v1.forever, shardsOnEveryLevelFrom: undefined });
    expect(v2.forever.shardsOnEveryLevelFrom).toBe(v2.shardLock.fullFromLevel);
    expect(v2.flag.buildDefaultEnabled).toBe(HAZARD_LAYER_BUILD_DEFAULT);
  });

  test('v2 is signed by the D4 decision and the product contract carries the amendment', () => {
    const spec = read(SPEC);
    expect(v2.contract.signedBy).toBe('Zac, 2026-11-27, via chat');
    expect(spec).toContain(v2.contract.signedWords);
    expect(spec).toContain('| D4 | Curve and schedule |');
    expect(v2.shardLock.decision).toContain(SPEC);
    const doc = read(PRODUCT_CONTRACT);
    expect(doc).toContain('## Amendment 2026-11-27, manifest v2 (locked gates from 100, curve A)');
    expect(doc).toContain(MANIFEST_V2);
    expect(doc).toContain(v2.contract.signedWords);
    expect(read(v2.contract.doc)).toBe(doc);
  });
});

describe('hazard schedule manifest v3 (shards only, from level 10)', () => {
  const MANIFEST_V2 = 'docs/contracts/mazer-hazard-schedule.v2.json';
  const MANIFEST_V3 = 'docs/contracts/mazer-hazard-schedule.v3.json';
  const SCHEMA_V3 = 'docs/contracts/mazer-hazard-schedule.v3.schema.json';
  const v1 = readJson(MANIFEST);
  const v2 = readJson(MANIFEST_V2);
  const v3 = readJson(MANIFEST_V3);
  const schemaV3 = readJson(SCHEMA_V3);

  test('the v3 manifest satisfies its schema, and the validator still rejects a broken one', () => {
    expect(validate(schemaV3, v3)).toEqual([]);
    const broken = JSON.parse(JSON.stringify(v3));
    broken.shardLock.entryAlwaysLocks = false;
    delete broken.liveKinds;
    broken.version = 2;
    expect(validate(schemaV3, broken).length).toBeGreaterThanOrEqual(3);
  });

  test('v3 gates the Pulse Gate / Sentry / Hunter off and moves the shard entry to 10; v1 and v2 stay the signed history', () => {
    expect(v3.supersedes).toBe(MANIFEST_V2);
    expect(v3.liveKinds).toEqual(['shard']);
    expect(v3.intro.map((entry: any) => [entry.level, entry.unit])).toEqual([[10, 'shard']]);
    expect(v3.dormantIntro.map((entry: any) => [entry.level, entry.unit])).toEqual([[10, 'pulseGate'], [20, 'sentry'], [35, 'hunter']]);
    expect(v3.dormantIntro).toEqual(v2.intro.slice(0, 3));
    expect(v2.intro.map((entry: any) => entry.level)).toEqual([10, 20, 35, 100]);
    expect(v1.intro.map((entry: any) => entry.level)).toEqual([10, 20, 35, 60]);
    expect(v3.shardLock).toMatchObject({
      curve: 'A',
      salt: '0x4c4f434b',
      chanceBelowEntry: 0,
      entryLevel: 10,
      entryAlwaysLocks: true,
      chanceAtEntry: 0.7,
      fullFromLevel: 100,
      firstLockLevel: 10,
      lockLevelsBelowFull: 79
    });
    // Everything the shard layer and live kinds do not touch is the signed record unchanged.
    for (const key of ['manifestId', 'kinds', 'tail', 'caps', 'fairness', 'rejected']) {
      expect(v3[key], key).toEqual(v2[key]);
    }
    expect(v3.forever.shardsOnEveryLevelFrom).toBe(v3.shardLock.fullFromLevel);
    expect(v3.flag.buildDefaultEnabled).toBe(HAZARD_LAYER_BUILD_DEFAULT);
    expect(v3.exposure.stages).toEqual({ min: 0, max: 1 });
  });

  test('v3 is signed by the owner decision and the product contract carries the amendment', () => {
    expect(v3.contract.signedBy).toContain('Zac');
    const doc = read(PRODUCT_CONTRACT);
    expect(doc).toContain('## Amendment 2026-11-29, manifest v3 (shards only, from level 10)');
    expect(doc).toContain(MANIFEST_V3);
    expect(doc).toContain('endless progression is a locked end tile plus collecting shards');
    expect(v3.contract.signedWords).toContain('endless progression = locked end tile + collect shards');
    expect(read(v3.contract.doc)).toBe(doc);
  });
});

describe('hazard schedule manifest v4 (keys locked from 30, key schedule C, keys behind Switches)', () => {
  const MANIFEST_V3 = 'docs/contracts/mazer-hazard-schedule.v3.json';
  const MANIFEST_V4 = 'docs/contracts/mazer-hazard-schedule.v4.json';
  const SCHEMA_V4 = 'docs/contracts/mazer-hazard-schedule.v4.schema.json';
  const v3 = readJson(MANIFEST_V3);
  const v4 = readJson(MANIFEST_V4);
  const schemaV4 = readJson(SCHEMA_V4);

  test('the v4 manifest satisfies its schema, and the validator still rejects a broken one', () => {
    expect(validate(schemaV4, v4)).toEqual([]);
    const broken = JSON.parse(JSON.stringify(v4));
    broken.forever.shardCountSchedule.readsSaturation = true;
    delete broken.gatedKeys;
    broken.version = 3;
    expect(validate(schemaV4, broken).length).toBeGreaterThanOrEqual(3);
  });

  test('v4 changes only the lock curve end, the key count and the gated-key rule; v1..v3 stay the signed history', () => {
    expect(v4.supersedes).toBe(MANIFEST_V3);
    expect(v4.shardLock).toEqual({ ...v3.shardLock, decision: v4.shardLock.decision, fullFromLevel: 30, lockLevelsBelowFull: 14 });
    expect(v3.shardLock.fullFromLevel).toBe(100);
    expect(v4.forever.shardsOnEveryLevelFrom).toBe(v4.shardLock.fullFromLevel);
    expect(v4.forever.shardCountSchedule).toEqual({
      name: 'C',
      keysOnLockLevel: 1,
      addOneAtLevels: [80, 170, 280, 420, 600, 820],
      maxKeys: 7,
      readsSaturation: false
    });
    expect('shardCountGrowsEveryLevels' in v4.forever).toBe(false);
    expect(v4.gatedKeys.flag).toBe('none');
    for (const key of ['manifestId', 'status', 'flag', 'liveKinds', 'clock', 'contact', 'kinds', 'intro', 'dormantIntro', 'tail', 'caps', 'fairness', 'exposure', 'rejected']) {
      expect(v4[key], key).toEqual(v3[key]);
    }
    expect(v4.flag.buildDefaultEnabled).toBe(HAZARD_LAYER_BUILD_DEFAULT);
  });

  test('v4 is signed by the 2026-12-09 picks and the product contract carries the amendment', () => {
    expect(v4.contract.signedBy).toContain('Zac, 2026-12-09');
    expect(v4.contract.signedWords).toContain('key-locked from level 30');
    const doc = read(PRODUCT_CONTRACT);
    expect(doc).toContain('## Amendment 2026-12-09, manifest v4 (keys locked from 30, key schedule C, keys behind Switches)');
    expect(doc).toContain(MANIFEST_V4);
    expect(read(v4.contract.doc)).toBe(doc);
  });
});
