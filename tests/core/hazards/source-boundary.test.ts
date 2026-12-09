import { readFileSync, readdirSync } from 'node:fs';
import { describe, expect, test } from 'vitest';

const hazardsDirectory = new URL('../../../src/mazer-core/hazards/', import.meta.url);
const hazardFiles = readdirSync(hazardsDirectory).filter((name) => name.endsWith('.ts')).sort();
const read = (url: URL): string => readFileSync(url, 'utf8');

describe('hazard source boundary (DRAFT, dormant)', () => {
  test('the hazards directory holds exactly the expected modules', () => {
    expect(hazardFiles).toEqual(['chaserEngine.ts', 'chaserSolvability.ts', 'chaserValidation.ts', 'contact.ts', 'exposure.ts', 'graphContract.ts', 'hunterEngine.ts', 'hunterRun.ts', 'hunterVerdict.ts', 'index.ts', 'liveKinds.ts', 'loadout.ts', 'overlay.ts', 'placement.ts', 'rewind.ts', 'schedule.ts', 'sentry.ts', 'serialization.ts', 'shardPlacementRules.ts', 'shardSolvability.ts', 'shards.ts', 'solvability.ts', 'validation.ts']);
  });

  test('stays pure, runtime-agnostic and bounded to mazer-core', () => {
    for (const name of hazardFiles) {
      const source = read(new URL(name, hazardsDirectory));
      expect(source, name).not.toMatch(/from\s+['"][^'"]*(visual-proof|future-runtime|proofRuntime|scenarioLibrary|manifestLoader|manifestTypes)/);
      expect(source, name).not.toMatch(/from\s+['"][^'"]*(legacy-runtime|scenes|phaser)/i);
      expect(source, name).not.toMatch(/\bDOM\b|\bCSS\b|\bwindow\b|\bdocument\b/);
      expect(source, name).not.toMatch(/\bMath\.random\b|\bDate\.now\b|\bperformance\.now\b|\bnew Date\b/);
      expect(source, name).not.toMatch(/from\s+['"][^'"]*(cortex|atlas)/i);
    }
  });

  test('is not re-exported from the mazer-core barrel and not imported by any scene', () => {
    expect(read(new URL('../../../src/mazer-core/index.ts', import.meta.url))).not.toMatch(/hazards/);
    const scenes = new URL('../../../src/scenes/', import.meta.url);
    for (const name of readdirSync(scenes).filter((entry) => entry.endsWith('.ts'))) {
      expect(read(new URL(name, scenes)), name).not.toMatch(/hazards|HazardGraph/);
    }
  });

  test('the legacy adapter, the H2 overlay, the H3 Pulse Gate controller, the H6 onboarding, the H8 shard run and hint and the keys-behind-Switches plan and run (manifest v4) are the only legacy-runtime files that mention the hazard graph', () => {
    const legacy = new URL('../../../src/legacy-runtime/', import.meta.url);
    const mentions = readdirSync(legacy)
      .filter((entry) => entry.endsWith('.ts'))
      .filter((entry) => /mazer-core\/hazards/.test(read(new URL(entry, legacy))));
    expect(mentions).toEqual(['legacyGatedKeyPlan.ts', 'legacyGatedKeyRun.ts', 'legacyHazardGateController.ts', 'legacyHazardGraphAdapter.ts', 'legacyHazardOnboarding.ts', 'legacyHazardOverlay.ts', 'legacyShardHint.ts', 'legacyShardRun.ts']);
  });
});
