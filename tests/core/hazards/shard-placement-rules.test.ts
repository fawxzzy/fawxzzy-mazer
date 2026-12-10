// Shard placement contract v2 (2026-12-01): the pure rule in src/mazer-core/hazards/shardPlacementRules.ts and its
// use by computeShardLayer. Real mazes from the production generator, no mocks.
import { describe, expect, test } from 'vitest';
import {
  SHARD_END_CLEARANCE_TILES,
  SHARD_PLACEMENT_CONTRACT,
  computeShardLayer,
  createShardPlacementRules,
  resolveShardDetourBand,
  resolveShardDetourRange,
  resolveShardEndClearance,
  resolveShardHudCells,
  resolveShardPairSpacing,
  resolveShardPlacementProfile,
  resolveShardPlayHudKeepOut,
  resolveShardRoutePlan,
  shardFloorDistances,
  type HazardCellId,
  type HazardGraph,
  type HazardSpec
} from '../../../src/mazer-core/hazards';
import { createLegacyMaze } from '../../../src/legacy-runtime/legacyMaze';
import { createLegacyMazeHazardGraph } from '../../../src/legacy-runtime/legacyHazardGraphAdapter';

const read = (size: number, seed: number) => createLegacyMazeHazardGraph(createLegacyMaze(size, size, seed, undefined, null));
const NO_SPECS: HazardSpec[] = [];
// These cases pin the placement rules at the key counts they were written for (manifest v3). Manifest v4's schedule C
// adds keys from level 80; the play profile capped to the old count keeps every other input the same. Schedule C
// itself is pinned in schedule.test.ts and shards.test.ts.
const playCapped = (graph: HazardGraph, maxCount: number) => ({ ...resolveShardPlacementProfile('play', graph), maxCount });
const chebyshev = (graph: HazardGraph, a: HazardCellId, b: HazardCellId): number => (
  Math.max(Math.abs(graph.cellX(a) - graph.cellX(b)), Math.abs(graph.cellY(a) - graph.cellY(b)))
);

describe('placement contract v2: the pure formulas', () => {
  test('rule 2 detour range and band', () => {
    // Deep side branch: the floor is a quarter of d.
    expect(resolveShardDetourRange(100, 200)).toEqual({ min: 25, max: 60 });
    // Shallow maze: half the deepest branch, never below 4.
    expect(resolveShardDetourRange(100, 20)).toEqual({ min: 10, max: 60 });
    expect(resolveShardDetourRange(100, 2)).toEqual({ min: 4, max: 60 });
    // Tiny d: the ceiling never drops under the floor.
    expect(resolveShardDetourRange(5, 50)).toEqual({ min: 4, max: 4 });
    expect(resolveShardDetourBand(100, 200)).toEqual({ min: 125, max: 160 });
    expect(resolveShardDetourBand(100, 200, 3)).toEqual({ min: 125, max: 280 });
  });

  test('rules 3 and 4: end clearance and pair spacing', () => {
    expect(resolveShardEndClearance(10)).toBe(8);
    expect(resolveShardEndClearance(100)).toBe(20);
    expect(resolveShardPairSpacing(40, 2)).toBe(12);
    expect(resolveShardPairSpacing(600, 2)).toBe(100);
    expect(resolveShardPairSpacing(600, 5)).toBe(50);
    expect(SHARD_END_CLEARANCE_TILES).toBe(4);
  });

  test('rule 5: the play HUD zone is top-RIGHT (under the Menu button), at most 8 tiles wide, and covers exactly that rectangle', () => {
    expect(resolveShardPlayHudKeepOut({ width: 59, height: 131 })).toEqual({ cols: 8, rows: 6 });
    expect(resolveShardPlayHudKeepOut({ width: 117, height: 65 })).toEqual({ cols: 8, rows: 5 });
    expect(resolveShardPlayHudKeepOut({ width: 9, height: 9 })).toEqual({ cols: 3, rows: 2 });
    const { graph } = read(31, 4242);
    const cells = resolveShardHudCells(graph, { cols: 8, rows: 6 });
    expect(cells.size).toBe(48);
    for (const cell of cells) {
      expect(graph.cellX(cell)).toBeGreaterThanOrEqual(graph.width - 8);
      expect(graph.cellX(cell)).toBeLessThan(graph.width);
      expect(graph.cellY(cell)).toBeLessThan(6);
    }
    // The top-left corner is free again.
    expect(cells.has(0)).toBe(false);
    expect(cells.has(graph.width - 1)).toBe(true);
    expect(resolveShardHudCells(graph, null).size).toBe(0);
  });

  test('profiles: play is strict past saturation with a HUD zone; menu is never strict, capped by board area, no zone', () => {
    expect(resolveShardPlacementProfile('play', { width: 59, height: 131 })).toEqual({
      id: 'play', strictTail: true, maxCount: null, hudKeepOut: { cols: 8, rows: 6 }
    });
    expect(resolveShardPlacementProfile('menu', { width: 21, height: 21 })).toMatchObject({ id: 'menu', strictTail: false, maxCount: 1, hudKeepOut: null });
    expect(resolveShardPlacementProfile('menu', { width: 41, height: 41 }).maxCount).toBe(2);
    expect(resolveShardPlacementProfile('menu', { width: 117, height: 65 }).maxCount).toBe(3);
    const menu = resolveShardPlacementProfile('menu', { width: 41, height: 41 });
    const plan = resolveShardRoutePlan(400, { saturationLevel: 288, profile: menu });
    expect(plan.strict).toBe(false);
    expect(plan.count).toBe(2);
    expect(resolveShardRoutePlan(400, { saturationLevel: 288 }).strict).toBe(true);
  });
});

describe('placement contract v2: the rule on a real maze', () => {
  const { graph, start, goal } = read(41, 11);
  const play = resolveShardPlacementProfile('play', graph);
  const rules = createShardPlacementRules(graph, { start, goal, count: 1, profile: play });
  const all = Array.from({ length: graph.cellCount }, (_, cell) => cell).filter((cell) => graph.isWalkable(cell) && cell !== start && cell !== goal);

  test('the tiers are best first: dead ends off the route, clear of both ends and the HUD, then corridor cells', () => {
    expect(rules.contract).toBe(SHARD_PLACEMENT_CONTRACT);
    const tiers = rules.rankCandidates(all, []);
    expect(tiers.length).toBe(2);
    const [deadEnds, corridor] = tiers;
    const d = rules.startGoalDistance;
    for (const cell of corridor!) {
      expect(rules.fromStart[cell]! + rules.toGoal[cell]!).toBeGreaterThan(d);
      expect(rules.fromStart[cell]!).toBeGreaterThanOrEqual(rules.endClearance);
      expect(rules.toGoal[cell]!).toBeGreaterThanOrEqual(rules.endClearance);
      expect(chebyshev(graph, cell, start)).toBeGreaterThanOrEqual(SHARD_END_CLEARANCE_TILES);
      expect(chebyshev(graph, cell, goal)).toBeGreaterThanOrEqual(SHARD_END_CLEARANCE_TILES);
      expect(rules.hudCells.has(cell)).toBe(false);
    }
    expect(deadEnds!.every((cell) => graph.degree(cell) === 1 && corridor!.includes(cell))).toBe(true);
    expect(corridor!.some((cell) => graph.degree(cell) > 1)).toBe(true);
  });

  test('rule 8: preferred dead ends come first; a preferred cell that is not a qualifying dead end is ignored', () => {
    const [deadEnds] = rules.rankCandidates(all, []);
    const corridorOnly = all.find((cell) => graph.degree(cell) === 2 && rules.fromStart[cell]! + rules.toGoal[cell]! > rules.startGoalDistance + 2)!;
    const flavoured = createShardPlacementRules(graph, { start, goal, count: 1, profile: play, preferredCells: [deadEnds![0]!, corridorOnly] });
    const tiers = flavoured.rankCandidates(all, []);
    expect(tiers[0]).toEqual([deadEnds![0]]);
    expect(tiers[1]).toEqual(deadEnds);
  });

  test('rule 5 drops out only when the HUD zone would leave no cell that passes rules 1, 3 and 4', () => {
    // A tall zone (the top half) so the zone holds qualifying cells and the route runs outside it.
    const rules = createShardPlacementRules(graph, { start, goal, count: 1, profile: { ...play, hudKeepOut: { cols: graph.width, rows: 20 } } });
    const zone = [...rules.hudCells];
    expect(zone.length).toBeGreaterThan(0);
    const inZone = zone.filter((cell) => graph.isWalkable(cell));
    const qualifyingInZone = rules.rankCandidates(inZone, []).flat();
    expect(qualifyingInZone.length).toBeGreaterThan(0);
    expect(qualifyingInZone.every((cell) => rules.hudCells.has(cell))).toBe(true);
    // Cells outside the zone that all fail the rule (on the route) do not shut the zone's qualifying cells out:
    // the qualifying cell under the HUD beats the v1 fallback.
    const route = all.filter((cell) => !rules.hudCells.has(cell) && rules.fromStart[cell]! + rules.toGoal[cell]! === rules.startGoalDistance);
    expect(route.length).toBeGreaterThan(0);
    expect(rules.rankCandidates([...route, ...inZone], [])).toEqual(rules.rankCandidates(inZone, []));
    // A qualifying cell outside the zone still wins over the zone.
    const outside = rules.rankCandidates(all, []).flat();
    expect(rules.rankCandidates([...outside, ...inZone], []).flat().some((cell) => rules.hudCells.has(cell))).toBe(false);
  });

  test('rule 4: a later key keeps the pair spacing and never doubles back toward the start', () => {
    const two = createShardPlacementRules(graph, { start, goal, count: 2, profile: play });
    const [firstTier] = two.rankCandidates(all, []);
    const first = firstTier![0]!;
    const fromFirst = shardFloorDistances(graph, first);
    for (const cell of two.rankCandidates(all, [first]).flat()) {
      expect(fromFirst[cell]!).toBeGreaterThanOrEqual(two.pairSpacing);
      expect(two.fromStart[cell]!).toBeGreaterThan(two.fromStart[first]!);
    }
  });

  test('rule 7: when nothing qualifies the rule returns no tier (the caller keeps the v1 pick)', () => {
    const route = all.filter((cell) => rules.fromStart[cell]! + rules.toGoal[cell]! === rules.startGoalDistance);
    expect(route.length).toBeGreaterThan(0);
    expect(rules.rankCandidates(route, [])).toEqual([]);
  });
});

describe('computeShardLayer on contract v2', () => {
  test('below saturation: one key in a dead end off the route, inside the rule-2 band, clear of both ends', () => {
    for (const [size, seed, level] of [[31, 4242, 60], [41, 11, 120], [61, 7, 200]] as const) {
      const { graph, start, goal } = read(size, seed);
      const layer = computeShardLayer(graph, { start, goal, mazeSeed: seed, level, saturationLevel: 288, specs: NO_SPECS, profile: playCapped(graph, 1) });
      expect(layer.status).toBe('placed');
      expect(layer.shards).toHaveLength(1);
      const rules = createShardPlacementRules(graph, { start, goal, count: 1, profile: resolveShardPlacementProfile('play', graph) });
      const key = layer.shards[0]!;
      expect(graph.degree(key)).toBe(1);
      const detour = rules.fromStart[key]! + rules.toGoal[key]! - rules.startGoalDistance;
      const range = resolveShardDetourRange(rules.startGoalDistance, rules.deepestDetour);
      expect(detour).toBeGreaterThanOrEqual(range.min);
      expect(detour).toBeLessThanOrEqual(range.max);
      expect(layer.band).toEqual(resolveShardDetourBand(rules.startGoalDistance, rules.deepestDetour));
      expect(layer.inBand).toBe(true);
      expect(rules.fromStart[key]!).toBeGreaterThanOrEqual(rules.endClearance);
      expect(rules.toGoal[key]!).toBeGreaterThanOrEqual(rules.endClearance);
      expect(rules.hudCells.has(key)).toBe(false);
    }
  });

  test('from saturation the band is unchanged and the key is the farthest qualifying dead end from the star inside it', () => {
    const { graph, start, goal } = read(61, 7);
    const options = { start, goal, mazeSeed: 7, level: 288, saturationLevel: 288, specs: NO_SPECS, profile: playCapped(graph, 1) };
    const v2 = computeShardLayer(graph, options);
    const v1 = computeShardLayer(graph, { ...options, placementRule: 'v1' });
    expect(v2.band).toEqual(v1.band);
    expect(v2).toMatchObject({ status: 'placed', inBand: true });
    const rules = createShardPlacementRules(graph, { start, goal, count: 1, profile: resolveShardPlacementProfile('play', graph) });
    const inBand = Array.from({ length: graph.cellCount }, (_, cell) => cell).filter((cell) => (
      graph.isWalkable(cell) && rules.fromStart[cell]! >= 0 && rules.toGoal[cell]! >= 0 && cell !== start && cell !== goal
      && rules.fromStart[cell]! + rules.toGoal[cell]! >= v2.band!.min && rules.fromStart[cell]! + rules.toGoal[cell]! <= v2.band!.max
    ));
    const [best] = rules.rankCandidates(inBand, []);
    const farthest = Math.max(...best!.map((cell) => rules.toGoal[cell]!));
    expect(rules.toGoal[v2.shards[0]!]).toBe(farthest);
  });

  test('strict rung with several keys: the band rules (rule 6), the run is verified and the keys are distinct', () => {
    const { graph, start, goal } = read(61, 7);
    const layer = computeShardLayer(graph, { start, goal, mazeSeed: 7, level: 400, saturationLevel: 288, specs: NO_SPECS, onStrictMiss: 'nearest' });
    const v1 = computeShardLayer(graph, { start, goal, mazeSeed: 7, level: 400, saturationLevel: 288, specs: NO_SPECS, onStrictMiss: 'nearest', placementRule: 'v1' });
    expect(layer).toMatchObject({ status: 'placed', inBand: true, band: v1.band });
    expect(layer.shards.length).toBeGreaterThan(1);
    expect(layer.verdict?.pass).toBe(true);
    expect(new Set(layer.shards).size).toBe(layer.shards.length);
  });

  test('several keys off the strict rung: ordered outward (no doubling back) and spaced (rule 4)', () => {
    const { graph, start, goal } = read(61, 7);
    const menu = resolveShardPlacementProfile('menu', graph);
    expect(menu.maxCount).toBe(3);
    const layer = computeShardLayer(graph, { start, goal, mazeSeed: 7, level: 400, saturationLevel: 288, specs: NO_SPECS, profile: menu });
    expect(layer.status).toBe('placed');
    expect(layer.shards).toHaveLength(3);
    expect(layer.verdict?.pass).toBe(true);
    const rules = createShardPlacementRules(graph, { start, goal, count: layer.shards.length, profile: resolveShardPlacementProfile('play', graph) });
    const steps = layer.shards.map((cell) => rules.fromStart[cell]!);
    for (let index = 1; index < steps.length; index += 1) expect(steps[index]!).toBeGreaterThan(steps[index - 1]!);
    for (let i = 0; i < layer.shards.length; i += 1) {
      const from = shardFloorDistances(graph, layer.shards[i]!);
      for (let j = i + 1; j < layer.shards.length; j += 1) expect(from[layer.shards[j]!]!).toBeGreaterThanOrEqual(rules.pairSpacing);
    }
  });

  test('same maze and seed give the same layer and digest; the digest names the rule', () => {
    const { graph, start, goal } = read(41, 11);
    const options = { start, goal, mazeSeed: 11, level: 120, saturationLevel: 288, specs: NO_SPECS };
    const a = computeShardLayer(graph, options);
    expect(computeShardLayer(graph, options)).toEqual(a);
    expect(a.digest).not.toBe('');
    expect(computeShardLayer(graph, { ...options, placementRule: 'v1' }).digest).not.toBe(a.digest);
    expect(computeShardLayer(graph, { ...options, mazeSeed: 12 }).digest).not.toBe(a.digest);
  });

  test("placementRule 'v1' reproduces the pre-v2 pick exactly (cells read from origin/main before the change)", () => {
    // Manifest v4 re-rolls the hazard seed (resolveHazardSeed mixes HAZARD_SCHEDULE_VERSION). The v3-seed cells were
    // [921], [1030], [1390, 949, 1911]; with HAZARD_SCHEDULE_VERSION set back to 3 this case still returns exactly those,
    // so the v1 pick itself is unchanged and only the seed moved.
    for (const [size, seed, level, cells] of [[31, 4242, 60, [147]], [41, 11, 120, [1131]], [61, 7, 400, [1053, 949, 1911]]] as const) {
      const { graph, start, goal } = read(size, seed);
      const layer = computeShardLayer(graph, {
        start, goal, mazeSeed: seed, level, saturationLevel: 288, specs: NO_SPECS, onStrictMiss: 'nearest', placementRule: 'v1',
        profile: playCapped(graph, cells.length)
      });
      expect(layer.shards).toEqual(cells);
    }
  });

  test('fail-open is unchanged: below the shard level nothing is placed; an unreachable star places nothing', () => {
    const { graph, start, goal } = read(31, 4242);
    const early = computeShardLayer(graph, { start, goal, mazeSeed: 4242, level: 1, saturationLevel: 288, specs: NO_SPECS });
    expect(early.shards).toEqual([]);
    expect(early.status).not.toBe('placed');
    const v1 = computeShardLayer(graph, { start, goal, mazeSeed: 4242, level: 1, saturationLevel: 288, specs: NO_SPECS, placementRule: 'v1' });
    expect(early.status).toBe(v1.status);
    // A strict miss still fails by default and ships the nearest route only when asked (same as v1).
    const strict = computeShardLayer(graph, { start, goal, mazeSeed: 4242, level: 288, saturationLevel: 288, specs: NO_SPECS, profile: playCapped(graph, 1) });
    expect(strict).toMatchObject({ status: 'failed', shards: [], digest: '' });
    // A star the start cannot reach (here the border wall cell) places nothing under either rule, even with 'nearest'.
    const walled = graph.cellId(0, 0);
    expect(graph.isWalkable(walled)).toBe(false);
    expect(shardFloorDistances(graph, start)[walled]).toBeLessThan(0);
    for (const level of [60, 400]) {
      for (const placementRule of ['v1', 'v2'] as const) {
        const layer = computeShardLayer(graph, {
          start, goal: walled, mazeSeed: 4242, level, saturationLevel: 288, specs: NO_SPECS, onStrictMiss: 'nearest', placementRule
        });
        expect(layer).toMatchObject({ status: 'failed', shards: [], digest: '' });
      }
    }
  });

  test('menu profile: never strict, key count capped by the board, rule-2 band at every level', () => {
    const { graph, start, goal } = read(41, 11);
    const menu = resolveShardPlacementProfile('menu', graph);
    const layer = computeShardLayer(graph, { start, goal, mazeSeed: 11, level: 600, saturationLevel: 288, specs: NO_SPECS, profile: menu });
    expect(layer.status).toBe('placed');
    expect(layer.shards.length).toBeLessThanOrEqual(menu.maxCount!);
    expect(layer.shards.length).toBeGreaterThan(0);
    const play = computeShardLayer(graph, { start, goal, mazeSeed: 11, level: 600, saturationLevel: 288, specs: NO_SPECS });
    expect(play.status).toBe('failed');
    expect(layer.digest).not.toBe(play.digest);
  });
});
