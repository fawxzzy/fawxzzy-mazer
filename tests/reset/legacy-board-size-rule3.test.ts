import { describe, expect, test } from 'vitest';
import {
  LEGACY_BOARD_SIZE_RULE2_CAP_SCALE,
  LEGACY_BOARD_SIZE_RULE2_MIN_TILE_PX,
  LEGACY_BOARD_SIZE_RULE2_RAMP,
  LEGACY_BOARD_SIZE_RULE2_START_SCALE,
  LEGACY_BOARD_SIZE_RULE3_CAP_LEVEL,
  LEGACY_BOARD_SIZE_RULE3_CAP_SCALE,
  LEGACY_BOARD_SIZE_RULE3_MIN_TILE_PX,
  LEGACY_BOARD_SIZE_RULE_LATEST,
  resolveLegacyBoardScaleForLevel,
  resolveLegacyBoardScaleForLevelRule2,
  resolveLegacyBoardScaleForLevelRule3,
  resolveLegacyBoardDimensions,
  resolveLegacyBoardScaleForRule,
  resolveLegacyBoardSizeRuleSpec,
  type LegacyBoardSizeRule
} from '../../src/legacy-runtime/legacyBoardScale';
import { applyLegacyGridGrowth } from '../../src/legacy-runtime/legacyBoardFullHeight';
import { planLegacyBoard } from '../../src/legacy-runtime/legacyBoardPlan';
import { resolveLegacyMenuLayout } from '../../src/legacy-runtime/legacyMenuLayout';
import { createShippedPlayJobInput } from '../../scripts/analysis/lib/shardPlacementSweep';
import { createLegacyRuntimeMazeForMode } from '../../src/legacy-runtime/legacyGenerationLifecycle';
import {
  GEOMETRY_BUDGET_FELT_SATURATION_LEVEL,
  GEOMETRY_BUDGET_MIN_STEP,
  resolveGeometryBudgetBoardFeltPermille,
  resolveGeometryBudgetTarget,
  scaleGeometryBudgetFelt
} from '../../src/legacy-runtime/legacyGeometryBudget';
import { LEGACY_MIN_GRID_AXIS } from '../../src/legacy-runtime/legacyMaze';
import {
  createEmptyLegacyProgressionState,
  LEGACY_PROGRESSION_MIN_COMPLEXITY,
  resolveLegacyBoardSizeRuleForSurface,
  resolveLegacyMazeGenerationProfileForProgression,
  resolveLegacyProgressionScaleDetail
} from '../../src/legacy-runtime/legacyProgression';

// Board size rule 3 (owner picks 2026-12-09, combined options page decisions 8 and 9; legacyBoardScale.ts):
//   9D: the board reaches its biggest size at level 600 (rule 2: level 250), so boards stay smaller for longer;
//   8:  the biggest size is scale 112 (rule 2: 88). Phones are held by the 5.5 px tile floor below 112, so they end on
//       the same board max 100 would give them; only wide screens (tablet, laptop, desktop) get the extra room.
// These tests pin the pattern (monotone growth, the floor, the cap exactly at 600, device classes) and fail if the cap
// level, the top scale or the floor drifts.

const baselineTrack = createEmptyLegacyProgressionState().tracks.player;
const trackForLevel = (level: number) => ({
  ...baselineTrack,
  level: String(level),
  targetComplexity: Math.min(400, LEGACY_PROGRESSION_MIN_COMPLEXITY + ((level - 1) * 4))
});

const PHONES = [
  { name: '320x568', width: 320, height: 568 },
  { name: '360x640', width: 360, height: 640 },
  { name: '375x667', width: 375, height: 667 },
  { name: '390x844', width: 390, height: 844 },
  { name: '390x844 safe', width: 390, height: 844, safeArea: { top: 47, bottom: 34 } },
  { name: '412x915', width: 412, height: 915 },
  { name: '430x932', width: 430, height: 932 }
] as const;
const WIDE = [
  { name: 'iPad 768x1024', width: 768, height: 1024 },
  { name: 'laptop 1280x720', width: 1280, height: 720 },
  { name: '1440x900', width: 1440, height: 900 },
  { name: 'desktop 1920x1080', width: 1920, height: 1080 }
] as const;
const VIEWPORTS = [...PHONES, ...WIDE];
type Viewport = typeof VIEWPORTS[number];

const playDetail = (level: number, viewport: Viewport) => (
  resolveLegacyProgressionScaleDetail(50, trackForLevel(level), { surface: 'play', viewport })
);
const playPlan = (level: number, viewport: Viewport) => {
  const detail = playDetail(level, viewport);
  return { detail, plan: planLegacyBoard(viewport, detail.scale, 'play', 50, resolveLegacyBoardSizeRuleSpec(detail.sizeRule).minGridAxis) };
};
// The board the player really gets: the play-start job input MenuScene posts (floating touch controls, full-height
// growth), the grid the generator builds from it and the tile the play layout draws it at. The same reading as
// scripts/analysis/measure-board-size-rule.ts, whose table is in the PR and PLAYBOOK_NOTES.
const shippedBoard = (level: number, viewport: Viewport, rule?: LegacyBoardSizeRule) => {
  const input = createShippedPlayJobInput(level, viewport, 11, rule);
  const base = resolveLegacyBoardDimensions(input.scale, input.aspectRatio);
  const grid = applyLegacyGridGrowth(base, input.profile.gridGrowth ?? { rows: 0, cols: 0 }, input.profile.minGridAxis);
  const layout = resolveLegacyMenuLayout(viewport.width, viewport.height, 50, grid.width, grid.height, 'play', {
    browserMobileParity: false, knownCellScale: input.scale, menuActionMode: 'guest', useFloatingTouchControls: true
  });
  return { scale: input.scale, grid: `${grid.width}x${grid.height}`, tile: layout.tileSize };
};

describe('board size rule 3: constants (a drift here is an owner decision, not a tuning tweak)', () => {
  test('cap level 600, top scale 112, tile floor 5.5 px; play builds with rule 3, the menu demo with rule 1', () => {
    expect(LEGACY_BOARD_SIZE_RULE3_CAP_LEVEL).toBe(600);
    expect(LEGACY_BOARD_SIZE_RULE3_CAP_SCALE).toBe(112);
    expect(LEGACY_BOARD_SIZE_RULE3_MIN_TILE_PX).toBe(5.5);
    expect(LEGACY_BOARD_SIZE_RULE3_MIN_TILE_PX).toBe(LEGACY_BOARD_SIZE_RULE2_MIN_TILE_PX);
    expect(LEGACY_BOARD_SIZE_RULE_LATEST).toBe(3);
    expect(resolveLegacyBoardSizeRuleForSurface('play')).toBe(3);
    expect(resolveLegacyBoardSizeRuleForSurface('menu')).toBe(1);
    expect(resolveLegacyBoardSizeRuleForSurface(undefined)).toBe(1);
    expect(resolveLegacyBoardSizeRuleSpec(3)).toMatchObject({
      rule: 3,
      baseScale: LEGACY_BOARD_SIZE_RULE2_START_SCALE,
      maxScale: 112,
      minTilePx: 5.5,
      minScale: 22,
      minGridAxis: LEGACY_MIN_GRID_AXIS
    });
    // Rule 2 is untouched (saved attempts and replays name their rule).
    expect(resolveLegacyBoardSizeRuleSpec(2)).toMatchObject({ rule: 2, maxScale: 88, minTilePx: 5.5 });
    expect(LEGACY_BOARD_SIZE_RULE2_CAP_SCALE).toBe(88);
  });

  test('the selector routes each rule to its own curve', () => {
    for (const level of [1, 10, 40, 41, 100, 250, 300, 600, 1000]) {
      expect(resolveLegacyBoardScaleForRule(level, 1)).toBe(resolveLegacyBoardScaleForLevel(level));
      expect(resolveLegacyBoardScaleForRule(level, 2)).toBe(resolveLegacyBoardScaleForLevelRule2(level));
      expect(resolveLegacyBoardScaleForRule(level, 3)).toBe(resolveLegacyBoardScaleForLevelRule3(level));
    }
  });
});

describe('board size rule 3: level curve', () => {
  test('same ramp as rule 2 to level 40, then strictly rising to exactly 112 at level 600 and held there', () => {
    const [rampEndLevel] = LEGACY_BOARD_SIZE_RULE2_RAMP[LEGACY_BOARD_SIZE_RULE2_RAMP.length - 1]!;
    expect(rampEndLevel).toBe(40);
    for (let level = 1; level <= rampEndLevel; level += 1) {
      expect(resolveLegacyBoardScaleForLevelRule3(level)).toBe(resolveLegacyBoardScaleForLevelRule2(level));
    }
    expect(resolveLegacyBoardScaleForLevelRule3(1)).toBe(22);
    expect(resolveLegacyBoardScaleForLevelRule3(40)).toBe(28);
    let previous = 0;
    for (let level = 1; level <= LEGACY_BOARD_SIZE_RULE3_CAP_LEVEL; level += 1) {
      const scale = resolveLegacyBoardScaleForLevelRule3(level);
      expect(scale).toBeGreaterThan(previous);
      // No visible jump between neighbouring levels: the ramp's steepest leg is 0.5 per level (levels 10..16, as in
      // rule 2); past level 40 the power-1.5 ease's largest step is at the cap, about 1.5 * 84 / 560 = 0.225.
      if (level > 1) {
        expect(scale - previous).toBeLessThanOrEqual(level > rampEndLevel ? 0.226 : 0.5);
      }
      previous = scale;
    }
    // The cap is reached exactly at level 600, not before.
    expect(resolveLegacyBoardScaleForLevelRule3(599)).toBeLessThan(112);
    expect(resolveLegacyBoardScaleForLevelRule3(600)).toBe(112);
    for (const level of [601, 750, 1000, 1e9]) {
      expect(resolveLegacyBoardScaleForLevelRule3(level)).toBe(112);
    }
  });

  test('garbage levels read as level 1', () => {
    for (const level of [Number.NaN, 0, -5, Number.NEGATIVE_INFINITY, Number.POSITIVE_INFINITY]) {
      expect(resolveLegacyBoardScaleForLevelRule3(level)).toBe(22);
    }
  });

  test('smaller for longer: under rule 2 from level 62 until rule 2 had been held at 88 for 237 levels', () => {
    // Levels 41..61: the power-1.5 ease leaves level 40 up to 0.07 scale faster than rule 2's quadratic. Even that can
    // flip a board (1440x900 level 57 grew 35x21 -> 35x23 in review), so rule 3 is held to rule 2's scale there: levels
    // 1..61 are rule 2's scale exactly, and the next describe pins the shipped boards. From 62 to 487 rule 3 is smaller.
    for (let level = 1; level <= 61; level += 1) {
      expect(resolveLegacyBoardScaleForLevelRule3(level)).toBe(resolveLegacyBoardScaleForLevelRule2(level));
    }
    for (let level = 62; level <= 487; level += 1) {
      expect(resolveLegacyBoardScaleForLevelRule3(level)).toBeLessThan(resolveLegacyBoardScaleForLevelRule2(level));
    }
    // The max-112 curve's power-1.5 ease (lab curve D) stretched to level 600, the curve the owner previewed.
    expect(resolveLegacyBoardScaleForLevelRule3(100)).toBe(30.9459);
    expect(resolveLegacyBoardScaleForLevelRule3(200)).toBe(40.8285);
    expect(resolveLegacyBoardScaleForLevelRule3(300)).toBe(54.574);
    expect(resolveLegacyBoardScaleForLevelRule3(450)).toBe(80.6227);
  });
});

describe('board size rule 3: levels 1..61 are rule 2 on every screen (owner pick: early levels stay as they are)', () => {
  // Pin for the review of #809: rule 3 once snapped small phones differently from rule 2 (320x568 at levels 3/30/35/36,
  // 360x640 and 375x667 at levels 2/3/18/20/21, 15x29 -> 17x31) and 1440x900 at level 57 (35x21 -> 35x23). Any
  // difference in the shipped board (scale, grid, tile, aspect, growth, profile, seed, felt targets) fails here.
  test('the shipped play-start job input and board are identical under rules 2 and 3', () => {
    for (const viewport of VIEWPORTS) {
      for (let level = 1; level <= 61; level += 1) {
        const rule2 = shippedBoard(level, viewport, 2);
        const rule3 = shippedBoard(level, viewport, 3);
        expect({ viewport: viewport.name, level, ...rule3 }).toEqual({ viewport: viewport.name, level, ...rule2 });
        expect(JSON.stringify(createShippedPlayJobInput(level, viewport, 11, 3)))
          .toBe(JSON.stringify(createShippedPlayJobInput(level, viewport, 11, 2)));
      }
    }
  }, 240_000);
});

describe('board size rule 3: every board fits its screen', () => {
  test('levels 1..650 on phones, tablet, laptop and desktop: tiles at least 5.5 px, inside the screen, never above the curve, never shrinking', () => {
    for (const viewport of VIEWPORTS) {
      let previousScale = 0;
      let smallestTile = Number.POSITIVE_INFINITY;
      for (let level = 1; level <= 650; level += 1) {
        const { detail, plan } = playPlan(level, viewport);
        expect(detail.sizeRule).toBe(3);
        expect(detail.scale).toBeLessThanOrEqual(resolveLegacyBoardScaleForLevelRule3(level));
        expect(detail.scale).toBeGreaterThanOrEqual(previousScale);
        expect(plan.tileSize).toBeGreaterThanOrEqual(LEGACY_BOARD_SIZE_RULE3_MIN_TILE_PX);
        expect(plan.width * plan.tileSize).toBeLessThanOrEqual(viewport.width);
        expect(plan.height * plan.tileSize).toBeLessThanOrEqual(viewport.height);
        // Same 6% rounding allowance as rule 2 (an odd grid can trade two cells between axes; see the rule-2 test), or
        // one pixel: wide layouts draw whole-pixel tiles, so the same trade reads 14 -> 15 px (1280x720, level 355),
        // which rule 2 never reached because its board stopped at scale 88.
        expect(plan.tileSize).toBeLessThanOrEqual(Math.max(smallestTile * 1.06, smallestTile + 1));
        previousScale = detail.scale;
        smallestTile = Math.min(smallestTile, plan.tileSize);
      }
    }
  }, 240_000);

  test('a 390 and a 412 px phone get exactly the curve until the tile floor holds them', () => {
    for (const viewport of PHONES.filter((entry) => entry.name === '390x844' || entry.name === '412x915')) {
      for (const level of [1, 2, 5, 10, 16, 24, 40, 41, 60, 100, 150, 200, 250, 300, 400, 450]) {
        expect(playDetail(level, viewport).scale).toBe(resolveLegacyBoardScaleForLevelRule3(level));
      }
    }
  });

  test('device classes at the cap: phones are held by the 5.5 px floor, wide screens get the full scale-112 board', () => {
    const at = (name: string, level = LEGACY_BOARD_SIZE_RULE3_CAP_LEVEL) => shippedBoard(level, VIEWPORTS.find((entry) => entry.name === name)!);
    // Phones: the floor holds them below 112 (a 390 px phone tops out near scale 97), never under 5.5 px.
    for (const phone of PHONES) {
      const cap = at(phone.name);
      expect(cap.scale).toBeLessThan(112);
      expect(cap.tile).toBeGreaterThanOrEqual(5.5);
      // The held board is the same from the cap on.
      expect(at(phone.name, 1000)).toEqual(cap);
    }
    expect(at('390x844').grid).toBe('65x145');
    expect(at('412x915').grid).toBe('69x149');
    // Wide screens: exactly the top scale, and more room than rule 2's scale-88 board.
    expect(at('iPad 768x1024')).toMatchObject({ scale: 112, grid: '107x145' });
    expect(at('laptop 1280x720')).toMatchObject({ scale: 112, grid: '149x83' });
    expect(at('desktop 1920x1080')).toMatchObject({ scale: 112, grid: '149x83' });
    expect(at('desktop 1920x1080').tile).toBeGreaterThanOrEqual(12);
    expect(at('laptop 1280x720').tile).toBeGreaterThanOrEqual(8);
    expect(at('iPad 768x1024').tile).toBeGreaterThanOrEqual(7);
    // Early boards are unchanged from rule 2 (same ramp): level 1 on a 390 px phone is 15 x 33.
    expect(at('390x844', 1).grid).toBe('15x33');
  });
});

describe('board size rule 3: generation', () => {
  test('a rule-3 profile carries the 15-cell axis floor and grows its felt with the board', () => {
    const profile = resolveLegacyMazeGenerationProfileForProgression(trackForLevel(300), { fraction: 1, sizeRule: 3 });
    expect(profile.minGridAxis).toBe(15);
    expect(profile.feltScalesWithBoard).toBe(true);
  });

  test('scaled level targets still rise by at least the schedule step on every phone and wide screen', () => {
    for (const viewport of VIEWPORTS) {
      let previous = 0;
      for (let level = 2; level <= GEOMETRY_BUDGET_FELT_SATURATION_LEVEL; level += 1) {
        const { scale } = playDetail(level, viewport);
        const target = scaleGeometryBudgetFelt(resolveGeometryBudgetTarget(level)!, resolveGeometryBudgetBoardFeltPermille(scale));
        expect(target - previous).toBeGreaterThanOrEqual(GEOMETRY_BUDGET_MIN_STEP);
        previous = target;
      }
    }
  });

  test('the generator builds exactly the planned grid at the cap (phone and laptop), deterministically', () => {
    for (const name of ['390x844', 'laptop 1280x720']) {
      const viewport = VIEWPORTS.find((entry) => entry.name === name)!;
      const level = LEGACY_BOARD_SIZE_RULE3_CAP_LEVEL;
      const track = trackForLevel(level);
      const { detail, plan } = playPlan(level, viewport);
      const build = () => createLegacyRuntimeMazeForMode(
        'play',
        detail.scale,
        6000 + level,
        resolveLegacyMazeGenerationProfileForProgression(track, { fraction: detail.fraction, sizeRule: detail.sizeRule }),
        { targetComplexity: track.targetComplexity },
        plan.aspectRatio
      );
      const a = build();
      expect({ width: a.width, height: a.height }).toEqual({ width: plan.width, height: plan.height });
      const b = build();
      expect(b.grid).toEqual(a.grid);
      expect(b.solutionPath).toEqual(a.solutionPath);
    }
  }, 120_000);
});
