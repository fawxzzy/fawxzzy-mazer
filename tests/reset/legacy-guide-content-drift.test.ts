import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, test } from 'vitest';
import { MAZER_ACCESSIBILITY_SHORTCUTS } from '../../src/boot/accessibilitySurface';
import { resolveHumanKeyboardActionKind } from '../../src/input-human/keyboard';
import { FIRST_TIME_GATED_GUIDE_ROWS } from '../../src/legacy-runtime/legacyFirstTimeGuide';
import { resolveLegacyGuideMechanicIcon } from '../../src/legacy-runtime/legacyGuideIconRoute';
import {
  LEGACY_GUIDE_CLOSE_LABEL,
  LEGACY_GUIDE_HAZARD_ROWS,
  LEGACY_GUIDE_HELP_MENU_ROW,
  LEGACY_GUIDE_HELP_ROW,
  LEGACY_GUIDE_ROWS_WITH_HELP,
  LEGACY_GUIDE_KEY_BINDINGS,
  LEGACY_GUIDE_PENDING_ROWS,
  LEGACY_GUIDE_ROWS,
  LEGACY_GUIDE_TITLE,
  buildLegacyGuideKeyboardLine,
  buildLegacyGuideSheetModel,
  type LegacyGuideRow
} from '../../src/legacy-runtime/legacyGuideContent';
import {
  GEOMETRY_BUDGET_WRAP_FADE_FROM_LEVEL,
  GEOMETRY_BUDGET_WRAP_FADE_TO_LEVEL,
  resolveGeometryBudgetLoopPlan,
  resolveGeometryBudgetWrapRungs
} from '../../src/legacy-runtime/legacyGeometryBudget';
import { LEGACY_MODE_SELECT_COMING_SOON_LABEL, LEGACY_MODE_SELECT_TITLE } from '../../src/legacy-runtime/legacyModeSelectPlan';
import { resolveLegacyNavigationTarget } from '../../src/legacy-runtime/legacyMaze';
import { resolveFirstTimeCard } from '../../src/legacy-runtime/legacyFirstTimeCards';
import { BLEED_GATE_FIRST_LEVEL, isBleedGateLevel } from '../../src/legacy-runtime/legacyBleedGates';
import { resetLegacyBleedGates, syncLegacyBleedGatePassOver } from '../../src/legacy-runtime/legacyBleedGateState';
import { GEOMETRY_BUDGET_WRAP_FADE_TO_LEVEL as GATE_WRAP_FADE_TO_LEVEL } from '../../src/legacy-runtime/legacyGeometryBudget';
import * as bleedGateRenderer from '../../src/render/bleedGateRenderer';
import * as lockedPadlock from '../../src/render/lockedPadlock';
import { legacyLoopPlanSize } from '../../src/legacy-runtime/legacyMazeLoops';
import {
  incrementLegacyProgressionOrdinal,
  resolveLegacyProgressionDifficultyProfile
} from '../../src/legacy-runtime/legacyProgression';
import {
  LEGACY_SETTINGS_GROUP_ROWS,
  buildLegacySettingsSheetModel
} from '../../src/legacy-runtime/legacySettingsSheetPlan';
import * as boardTileBake from '../../src/render/boardTileBake';
import * as edgeMarkers from '../../src/render/edgeMarkers';
import * as chipTileGraphics from '../../src/render/chipTileGraphics';
import * as boardTileStyleModule from '../../src/render/boardTileStyle';
import * as menuDropdownArt from '../../src/render/menuDropdownArt';
import { LEGACY_MENU_DROPDOWN_ITEMS } from '../../src/legacy-runtime/legacyMenuDropdown';
import { LEGACY_MENU_QUICK_IDS, LEGACY_MENU_ROW_LABELS, buildLegacyMenuRows, resolveLegacyMenuRowIds } from '../../src/legacy-runtime/legacyMenuRows';
import { HELP_SCREEN_BUILD_DEFAULT } from '../../src/legacy-runtime/legacyHelpFlag';
import { LEGACY_PLAY_MENU_LABELS, LEGACY_PLAY_MENU_ROW_IDS } from '../../src/legacy-runtime/legacyPlayMenu';
import * as presenceCounterView from '../../src/render/presenceCounterView';
import * as updateReadyArt from '../../src/render/updateReadyArt';
import * as mailArt from '../../src/render/mailArt';
import * as sparkPlayerSkin from '../../src/render/sparkPlayerSkin';
import { TRAIL_LIMIT } from '../../src/render/trailLengthLimit';

/**
 * Guide drift guard. Standing rule (Zac, 2026-11-06): any PR that changes
 * controls, tiles/markers, wrap/diamonds, levels/ranks, settings or pause
 * updates the guide in the same PR. This test is the mechanical half: every
 * claim in src/legacy-runtime/legacyGuideContent.ts is checked against live
 * constants, exports or (for private scene methods) the scene source text.
 * If it fails, update the guide module (and its icons), not just the test.
 */

const read = (path: string): string => readFileSync(resolve(process.cwd(), path), 'utf8').replace(/\r\n?/g, '\n');
const MENU_SCENE = read('src/scenes/MenuScene.ts');
const row = (id: LegacyGuideRow['id']): LegacyGuideRow => LEGACY_GUIDE_ROWS.find((r) => r.id === id)!;
const sceneMethod = (signature: string): string => {
  const start = MENU_SCENE.indexOf(signature);
  expect(start, signature).toBeGreaterThanOrEqual(0);
  return MENU_SCENE.slice(start, MENU_SCENE.indexOf('\n  }\n', start));
};
const exportsOf = (module: string): Record<string, unknown> | null => {
  if (module === 'src/render/boardTileBake.ts') return boardTileBake as Record<string, unknown>;
  if (module === 'src/render/chipTileGraphics.ts') return chipTileGraphics as Record<string, unknown>;
  if (module === 'src/render/boardTileStyle.ts') return boardTileStyleModule as Record<string, unknown>;
  if (module === 'src/render/edgeMarkers.ts') return edgeMarkers as Record<string, unknown>;
  if (module === 'src/render/sparkPlayerSkin.ts') return sparkPlayerSkin as Record<string, unknown>;
  if (module === 'src/render/menuDropdownArt.ts') return menuDropdownArt as Record<string, unknown>;
  if (module === 'src/render/presenceCounterView.ts') return presenceCounterView as Record<string, unknown>;
  if (module === 'src/render/bleedGateRenderer.ts') return bleedGateRenderer as Record<string, unknown>;
  if (module === 'src/render/lockedPadlock.ts') return lockedPadlock as Record<string, unknown>;
  if (module === 'src/render/updateReadyArt.ts') return updateReadyArt as Record<string, unknown>;
  if (module === 'src/render/mailArt.ts') return mailArt as Record<string, unknown>;
  return null;
};

describe('guide structure', () => {
  test('rows are unique, ordered and short enough to wrap in two lines at 14px on 320 wide', () => {
    expect(LEGACY_GUIDE_ROWS.map((r) => r.id)).toEqual(['goal', 'start', 'you', 'move', 'trail', 'wrap', 'bleed-gate', 'locked-gate', 'modes', 'online', 'menu', 'update', 'mail', 'menu-play', 'sound']);
    expect(new Set(LEGACY_GUIDE_ROWS.map((r) => r.id)).size).toBe(LEGACY_GUIDE_ROWS.length);
    for (const r of LEGACY_GUIDE_ROWS) {
      expect(r.heading.length, r.id).toBeLessThanOrEqual(12);
      expect(r.text.length, r.id).toBeLessThanOrEqual(90);
    }
    expect(LEGACY_GUIDE_TITLE).toBe('How to play');
    expect(LEGACY_GUIDE_CLOSE_LABEL).toBe('Got it');
  });

  test('both contexts get the same rows from one module, opened from the Guide row of either Menu dropdown (MAZER-UI-095/096)', () => {
    const menu = buildLegacyGuideSheetModel('menu', { hasKeyboard: true });
    const pause = buildLegacyGuideSheetModel('pause', { hasKeyboard: true });
    expect(menu.rows).toBe(pause.rows);
    expect(menu.keyboardLine).toBe(pause.keyboardLine);
    expect(buildLegacyGuideSheetModel('menu').keyboardLine).toBeNull();
    // The Guide is its own Menu row on both screens (no longer a Settings row) and opens the same sheet.
    for (const context of ['menu', 'pause'] as const) {
      const rows = buildLegacySettingsSheetModel(context, { signedIn: true }).sections.flatMap((s) => s.rows);
      expect(rows.some((r) => r.id === 'how-to-play'), context).toBe(false);
    }
    // Zac 2026-12-09: Guide is a header chip left of the open Menu button (not a row) on both screens.
    expect(LEGACY_MENU_QUICK_IDS).toContain('guide');
    expect(LEGACY_PLAY_MENU_ROW_IDS).not.toContain('guide');
    expect(LEGACY_MENU_DROPDOWN_ITEMS.map((item) => item.id)).not.toContain('guide');
    expect(sceneMethod('private selectLegacyPlayMenuRow(')).toMatch(/case 'guide':\n\s+this\.settingsGuideOpen = true;/);
    expect(sceneMethod('private selectLegacyMainMenuRow(')).toMatch(/case 'guide':[\s\S]*?this\.settingsGuideOpen = true;/);
  });

  test('MAZER-UI-095/096: the Menu row names Dark mode under Settings, and the Sound row points at the Menu (both Menus have a Sound chip)', () => {
    expect(row('menu').text).toMatch(/Settings \(Dark mode\)/);
    expect(MENU_SCENE).toContain('this.drawLegacyPlayMenuControl(controls.pause, time);');
    expect(row('sound').text).toMatch(/Turn it off from the Menu\.$/);
    // Menu > Sound on both screens; no Settings sheet carries a Sound row any more.
    expect(LEGACY_PLAY_MENU_LABELS.sound).toBe('Sound');
    expect(LEGACY_MENU_ROW_LABELS.sound).toBe('Sound');
    expect(LEGACY_MENU_QUICK_IDS).toContain('sound');
    expect(LEGACY_SETTINGS_GROUP_ROWS.some((r) => r.id === 'sound')).toBe(false);
  });

  test('the pending auto-pause row names a behaviour the scene really has (so the row cannot go stale before it ships)', () => {
    expect(LEGACY_GUIDE_PENDING_ROWS.find((p) => p.id === 'auto-pause')?.blockedOn).toBe('guide-icon-construction');
    expect(MENU_SCENE).toContain("this.handleLegacyPageLeave('visibility-hidden');");
    expect(MENU_SCENE).toContain('shouldAutoPauseLegacyRun({ mode: this.mode, overlay: this.overlay })');
  });

  test('pending rows are never shown, and each names what must land first', () => {
    const shown = new Set<string>(LEGACY_GUIDE_ROWS.map((r) => r.id));
    for (const pending of LEGACY_GUIDE_PENDING_ROWS) {
      expect(shown.has(pending.id)).toBe(false);
      expect(pending.reasonId).toMatch(/^[a-z0-9]+(-[a-z0-9]+){2,}$/);
    }
    // The Start row left the pending list when Chip was wired (the start marker is on the board now).
    // The first-run coach left it with first-time cards slice 9 (the level-1 hint card and its "Reach these" goal coach).
    expect(LEGACY_GUIDE_PENDING_ROWS.map((p) => p.id)).toEqual(['auto-pause']);
  });
});

describe('guide copy only names things that exist', () => {
  const allText = [
    ...LEGACY_GUIDE_ROWS.flatMap((r) => [r.heading, r.text]),
    buildLegacyGuideKeyboardLine(),
    LEGACY_GUIDE_TITLE,
    LEGACY_GUIDE_CLOSE_LABEL
  ].join(' \n ');

  test('retired or non-visible vocabulary is absent: gold start, compass, Teleport, Skill, Exit; no rank wording at all (the rank caption is retired)', () => {
    expect(allText).not.toMatch(/\bgold\b/i);
    // Owner, 2026-11-11: the "Level N" caption above the level numeral and the rank-up caption are removed, so no
    // rank letter is shown anywhere and the Guide must not mention ranks.
    expect(allText).not.toMatch(/rank/i);
    expect(row('modes').text).not.toMatch(/ranks? flash/);
    expect(MENU_SCENE).not.toContain('FlowBeat');
    expect(allText).not.toMatch(/compass/i);
    expect(allText).not.toMatch(/teleport/i);
    expect(allText).not.toMatch(/skill/i);
    expect(allText).not.toMatch(/\bexit\b/i);
  });

  test('the Guide names no Close pill or back arrow (the settings sheets have none; Esc and Got it are the only exits it mentions)', () => {
    expect(allText).not.toMatch(/close/i);
    expect(allText).not.toMatch(/[<‹←×✕]|back arrow|arrow button/i);
    expect(LEGACY_GUIDE_CLOSE_LABEL).toBe('Got it');
    // The scene no longer paints a Close pill, so the copy cannot be pointing at one.
    expect(MENU_SCENE).not.toContain('createOverlayClosePill');
  });

  test('Menu row (L6): names every dropdown destination by its visible label, and the corner icons it replaced are gone', () => {
    for (const item of LEGACY_MENU_DROPDOWN_ITEMS) {
      expect(row('menu').text, item.id).toContain(item.label);
    }
    // The header chips (Guide, Sound) are named too, as "icons" (Zac 2026-12-09).
    expect(row('menu').text).toMatch(/Guide and Sound icons/);
    expect(row('menu').text).toMatch(/top right/i);
    // Zac 2026-11-25: no Feedback row any more (the rating offers itself on main-menu entry), so the Guide names none.
    expect(row('menu').text).not.toMatch(/feedback/i);
    expect(row('online').text).not.toMatch(/icon/);
    expect(MENU_SCENE).not.toContain('createLegacyMenuLeaderboardButton');
    expect(MENU_SCENE).not.toContain('createLegacyMenuProfileButton');
  });

  test('MAZER-UI-100: the Guide never places Sign out or Reset progress in Settings (they live on the account page via Profile)', () => {
    expect(allText).not.toMatch(/sign out|reset progress|log out/i);
    for (const r of LEGACY_GUIDE_ROWS) {
      expect(r.text.length, r.id).toBeLessThanOrEqual(90);
    }
  });

  test('Start row: Chip draws the start end marker (the Pinwheel, MAZER-VIS-065; it replaced the Seed spiral) and the Guide has a Start row drawn by the same function; the copy names no colour', () => {
    expect(LEGACY_GUIDE_ROWS.some((r) => r.id === 'start')).toBe(true);
    expect(row('start').text).toMatch(/spinning pinwheel on the first tile is where you set off/);
    expect(row('start').text).not.toMatch(/spiral/i);
    // the default start skin is the Pinwheel, drawn by drawBoardMarkers (Guide) and baked once as a strip (play scene)
    expect(read('src/render/endpointTileSkins.ts')).toContain("DEFAULT_START_TILE_SKIN: DrawableStartTileSkinId = 'blade-pinwheel'");
    expect(read('src/render/boardTileBake.ts')).toMatch(/drawStartPinwheel\(/);
    expect(read('src/render/startPinwheelLayer.ts')).toMatch(/drawStartPinwheel\(/);
    expect(row('start').text).not.toMatch(/ring|tile pad|tinted/i);
    expect(row('start').text).not.toMatch(/bracket/i);
    expect(row('start').icon.chipDraw?.marker).toBe('start');
    expect(row('start').icon.boardDraw).toEqual({ module: 'src/render/boardTileBake.ts', symbol: 'drawBoardMarkers' });
    expect(boardTileBake.drawBoardMarkers).toBeTypeOf('function');
    // The start end marker is drawn by drawBoardMarkers' start branch: a two-arm spiral, turned by the same clock as the star.
    expect(read('src/render/boardTileBake.ts')).toMatch(/spec.spiral/);
    expect(read('src/render/boardTileBake.ts')).toMatch(/resolveStartSpiralArm/);
    expect(read('src/render/endpointTiles.ts')).toMatch(/startSpiralOuterOfRadius/);
    expect(read('src/render/endpointSpiral.ts')).toMatch(/GOAL_STAR_SPIN/);
    expect(read('src/render/boardTileBake.ts')).not.toMatch(/spec.play|startArm/);
  });

  test('You: the player is the Spark skin, a kite that points the way it moves (L7, skinRegistry.ts)', () => {
    expect(row('you').text).toMatch(/spark\. It points the way you move/);
    // one draw for the board, the menu demo's AI and the Guide icon: the kite lives in one module and turns to the heading
    expect(read('src/render/skinRegistry.ts')).toContain("DEFAULT_PLAYER_SKIN: PlayerSkinId = 'spark'");
    expect(sceneMethod('private fillLegacyPlayerMarkerTile(')).toContain('this.sparkHeading.update(');
    expect(MENU_SCENE).not.toContain('LEGACY_PLAY_PLAYER_MARKER_SQUARE_FILL_RATIO');
  });

  test('Trail row: the copy says the route is twinkling star dust, and the board and legend draw the Star dust skin', () => {
    expect(row('trail').text).toMatch(/star dust marks your last steps/i);
    expect(read('src/render/skinRegistry.ts')).toContain("DEFAULT_TRAIL_SKIN: TrailSkinId = 'star-dust'");
    expect(sceneMethod('private drawTrailCanvasSegments(')).toContain('drawStarDustTrailToCanvasContext(');
    expect(read('src/render/trailPalette.ts')).toMatch(/export const sampleIridescentTrail/);
  });

  test('Trail row: the copy says the trail is your LAST steps, and the scene draws only the newest tiles (2026-12-03)', () => {
    // The drawn trail is the newest TRAIL_LIMIT.defaultTiles tiles (src/render/trailLengthLimit.ts); the row's 90-character
    // cap leaves no room for the number, so the copy says "last steps". If the limit is ever removed, change the copy.
    expect(row('trail').text).toMatch(/your last steps/);
    expect(TRAIL_LIMIT.defaultTiles).toBeGreaterThan(0);
    expect(MENU_SCENE).toContain('const tailTrim = resolveTrailTailTrim(resampledVertices, geometry.totalLength, tileSize);');
  });

  test('Trail row: the copy says back-steps are drawn too, and the scene draws the steps trail with nothing un-written (2026-12-03)', () => {
    // Zac 2026-12-03 picked "last 25 steps": a step back is written like any other step, so the old "step back to wipe it"
    // would now be false. The route rule itself is pinned in tests/reset/legacy-steps-trail.test.ts.
    expect(row('trail').text).toMatch(/back-steps too/);
    expect(row('trail').text).not.toMatch(/wipe/);
    expect(sceneMethod('private computeLegacyPlayPerfectPathTrail(')).toContain('resolveLegacyStepsTrail(this.trail, this.player)');
  });

  test('Trail row names the Settings toggle by its live label, and no Guide row names a removed setting', () => {
    const reduceMotion = LEGACY_SETTINGS_GROUP_ROWS.find((r) => r.id === 'reduce-motion')!;
    expect(reduceMotion.kind).toBe('toggle');
    expect(row('trail').text).toContain(reduceMotion.label);
    expect(row('trail').text).toMatch(/in Settings/);
    for (const removed of ['Trail Fade', 'Trail Shine', 'Animated Background']) {
      expect(LEGACY_GUIDE_ROWS.map((r) => r.text).join(' ')).not.toContain(removed);
    }
  });

  test('Goal is a star: the Chip marker module draws a star path and the scene calls it for the board and the Guide', () => {
    expect(row('goal').text).toMatch(/twin stars/);
    expect(read('src/render/endpointTileSkins.ts')).toContain("DEFAULT_END_TILE_SKIN: DrawableEndTileSkinId = 'twin-stars'");
    expect(MENU_SCENE).not.toMatch(/drawLegacyGoalStarMarker/);
    expect(MENU_SCENE).toMatch(/drawBoardMarkers\(/);
    expect(read('src/render/boardTileBake.ts')).toMatch(/const starPath = /);
  });

  test('You are colour-shifting: the spark takes the trail palette at the trail head, not a fixed colour', () => {
    expect(row('you').text).toMatch(/colour-shifting spark/);
    expect(row('you').text).not.toMatch(/green/);
    expect(read('src/render/sparkPlayerSkin.ts')).toContain('samplePlayerColour(distance, time, stopped, SAMPLE_HEAD)');
    // ...and that shared player colour is the trail palette today (playerColour.ts samples it), so the guide claim still holds.
    expect(read('src/render/playerColour.ts')).toContain('sampleIridescentTrail(distanceTiles, timeMs, motionStopped, out)');
    expect(sceneMethod('private fillLegacyPlayerMarkerTile(')).toContain('resolveSparkMaterial(this.trailPaletteHead, time, reducedMotion,');
  });

  test('Move: touch uses the floating stick that spawns where the thumb lands, and there is no control-style toggle to contradict it', () => {
    expect(row('move').text).toMatch(/Touch and drag anywhere to move\. With a mouse, click and drag/);
    expect(MENU_SCENE).toMatch(/playFloatingStickOrigin/);
    expect(MENU_SCENE).toMatch(/private handleLegacyPlayTouchControl\(/);
    expect(MENU_SCENE).toMatch(/private drawLegacyPlayTouchStick\(/);
    const ids = LEGACY_SETTINGS_GROUP_ROWS.map((r) => r.settingKey);
    expect(ids).not.toContain('controlMode');
  });

  test('Wrap: leaving an open edge cell lands on the opposite open edge cell, and a closed far edge blocks it', () => {
    const open = { grid: [[false, false, false], [true, true, true], [false, false, false]] };
    expect(resolveLegacyNavigationTarget(open, { x: 0, y: 1 }, -1, 0)).toEqual({ x: 2, y: 1 });
    expect(resolveLegacyNavigationTarget(open, { x: 2, y: 1 }, 1, 0)).toEqual({ x: 0, y: 1 });
    const vertical = { grid: [[false, true, false], [false, true, false], [false, true, false]] };
    expect(resolveLegacyNavigationTarget(vertical, { x: 1, y: 0 }, 0, -1)).toEqual({ x: 1, y: 2 });
    const closed = { grid: [[false, false, false], [true, true, false], [false, false, false]] };
    expect(resolveLegacyNavigationTarget(closed, { x: 0, y: 1 }, -1, 0)).toBeNull();
  });

  test('Wrap: the perimeter diamond exists and generation still plans wraps for some levels, none for the tutorial band', () => {
    expect(edgeMarkers.EDGE_STATION_COUNT).toBe(8);
    expect(edgeMarkers.drawEdgeMarker).toBeTypeOf('function');
    // The guide icon is NOT the edge stars (Zac 2026-12-08): it is the board's dock; the intro/outro orbit moves the ring, never the meaning.
    expect(edgeMarkers.resolveOrbitingEdgeStations({ width: 390, height: 844 }, 0)).toEqual(edgeMarkers.resolveEdgeStations({ width: 390, height: 844 }));
    const tutorial = resolveLegacyProgressionDifficultyProfile(1);
    expect(tutorial.band).toBe('tutorial');
    expect(tutorial.expectedEdgeWraps).toEqual({ horizontal: 0, vertical: 0 });
    const late = resolveLegacyProgressionDifficultyProfile(400);
    expect(late.expectedEdgeWraps.horizontal + late.expectedEdgeWraps.vertical).toBeGreaterThan(0);
    // First-time cards (spec section 7): the row is the wrap card's body, so it describes the step just taken.
    expect(row('wrap').text).toMatch(/^Open edges wrap: walk off one to come back on the far side\./);
    expect(row('wrap').text).not.toMatch(/Edge stars/);
    expect(row('wrap').icon.glyph).toBe('wrap-dock');
  });

  test('Switch (MAZER-L10 bleed gate, first-time cards D1): later mazes hide a wrap behind a ring you walk over; the board draw is the icon', () => {
    // "Later mazes": no gate before the first gate level, which sits after the first wrapped levels, and some
    // levels between it and the end of the wrap fade ask for one.
    expect(BLEED_GATE_FIRST_LEVEL).toBeGreaterThan(10);
    for (let level = 1; level < BLEED_GATE_FIRST_LEVEL; level += 1) {
      expect(isBleedGateLevel(level), String(level)).toBe(false);
    }
    const asking = Array.from({ length: GATE_WRAP_FADE_TO_LEVEL - BLEED_GATE_FIRST_LEVEL }, (_, index) => BLEED_GATE_FIRST_LEVEL + index)
      .filter(isBleedGateLevel);
    expect(asking.length).toBeGreaterThan(0);
    // "Hide a wrap ... walk over the ring to open it": the wrap is closed until the gate tile is walked over.
    const maze = {
      grid: [[false, false, false, false], [true, true, true, true], [false, true, true, false], [false, false, false, false]],
      width: 4,
      height: 4,
      bleedGates: [{ axis: 'horizontal' as const, line: 1, x: 2, y: 2, pathDistance: 2, ungatedSaving: 2, gatedSaving: 1 }]
    };
    expect(resolveLegacyNavigationTarget(maze, { x: 1, y: 1 }, -1, 0)).toBeNull();
    syncLegacyBleedGatePassOver(maze, { x: 2, y: 2 }, [], 0);
    expect(resolveLegacyNavigationTarget(maze, { x: 1, y: 1 }, -1, 0)).toEqual({ x: 0, y: 1 });
    expect(resolveLegacyNavigationTarget(maze, { x: 0, y: 1 }, -1, 0)).toEqual({ x: 3, y: 1 });
    resetLegacyBleedGates(maze);
    expect(bleedGateRenderer.drawBleedGatePlan).toBeTypeOf('function');
    expect(row('bleed-gate').heading).toBe('Switch');
    expect(row('bleed-gate').text).toBe('The pale tile with two arrows. Walk onto it to open a hidden wrap. A key may wait past it.');
  });

  test('Shard and Pulse Gate (first-time cards slices 7 and 8): the hazard rows are the card bodies, word for word', () => {
    // The card reads its body from the Guide hazard row (spec R2), so a Guide edit is a card edit: pin both together.
    const hazard = (kind: string) => LEGACY_GUIDE_HAZARD_ROWS.find((entry) => entry.kind === kind)!;
    const shard = resolveFirstTimeCard('mechanic.locked-gate').notice;
    expect(shard.heading).toBe(hazard('shard').heading);
    expect(shard.body).toBe(hazard('shard').text);
    expect(hazard('shard').text).toBe('Take the keys in order. The star stays locked until you do.');
    const gate = resolveFirstTimeCard('mechanic.pulse-gate').notice;
    expect(gate.heading).toBe(hazard('pulseGate').heading);
    expect(gate.body).toBe(hazard('pulseGate').text);
    expect(hazard('pulseGate').text).toBe('Gates open and shut on a beat. Wait for the gap, then go through.');
  });

  test('Locked star: the row says what the board and the Key row say, and its icon is the board padlock over the dimmed goal', () => {
    const locked = row('locked-gate');
    expect(locked.heading).toBe('Locked star');
    expect(locked.text).toBe('A padlock sits on the twin stars until you take every key. Then they open.');
    // Agrees with the Key row and the first-time locked-gate card (both: "Take the keys ... the star stays locked until you do").
    const key = LEGACY_GUIDE_HAZARD_ROWS.find((entry) => entry.kind === 'shard')!;
    expect(key.text).toMatch(/keys/);
    expect(key.text).toMatch(/locked/);
    expect(locked.text).toMatch(/padlock/);
    expect(locked.text).toMatch(/every key/);
    expect(lockedPadlock.drawLockedPadlock).toBeTypeOf('function');
    expect(locked.icon.glyph).toBe('locked-star');
    expect(resolveLegacyGuideMechanicIcon('locked-star')).toBe('locked-star');
    // Hidden until the locked-gate card is met, like Wrap and Switch (legacyFirstTimeGuide.ts).
    expect(FIRST_TIME_GATED_GUIDE_ROWS['locked-gate']).toBe('mechanic.locked-gate');
  });

  test('Wrap: the ladder really gives some mazes a wrap corridor (never early, fading out to none, never all of a level while it fades)', () => {
    // The Wrap row is only true if mazes really have open edges: wrap corridors from level 10, a seeded
    // share of every level while they fade out, none once the fade is over.
    const seeds = Array.from({ length: 200 }, (_, index) => 1337 + (index * 104729));
    const rungs = (level: number) => seeds.map((seed) => resolveGeometryBudgetWrapRungs(level, seed));
    expect(rungs(5).every((count) => count === 0)).toBe(true);
    expect(rungs(60).every((count) => count === 2)).toBe(true);
    // A quarter of the way into the fade the expected count is a fraction: some mazes of the level
    // wrap and some do not. (At the midpoint it is exactly one rung, so every maze wraps once.)
    const quarter = Math.floor((3 * GEOMETRY_BUDGET_WRAP_FADE_FROM_LEVEL + GEOMETRY_BUDGET_WRAP_FADE_TO_LEVEL) / 4);
    const lateQuarter = Math.floor((GEOMETRY_BUDGET_WRAP_FADE_FROM_LEVEL + (3 * GEOMETRY_BUDGET_WRAP_FADE_TO_LEVEL)) / 4);
    expect(rungs(quarter).some((count) => count > 0)).toBe(true);
    expect(rungs(lateQuarter).some((count) => count > 0)).toBe(true);
    expect(rungs(lateQuarter).some((count) => count === 0)).toBe(true);
    expect(rungs(GEOMETRY_BUDGET_WRAP_FADE_TO_LEVEL).every((count) => count === 0)).toBe(true);
    expect(rungs(198).every((count) => count === 0)).toBe(true);
  });

  test('Levels: a clear raises the level ordinal by one and later difficulty bands differ from the tutorial', () => {
    expect(incrementLegacyProgressionOrdinal('1')).toBe('2');
    expect(incrementLegacyProgressionOrdinal('9')).toBe('10');
    expect(resolveLegacyProgressionDifficultyProfile(400).band).not.toBe(resolveLegacyProgressionDifficultyProfile(1).band);
    // The Modes row names the picker Play opens, the one playable mode and the locked rest, and promises no dates.
    expect(row('modes').text).toBe('Play opens the maze picker. Endless is ready to enter; the rest are coming soon.');
    expect(row('modes').text).not.toMatch(/\d|Hazards|Sprint|Daily/);
    expect(LEGACY_MODE_SELECT_TITLE).toBe('Choose a maze');
    expect(LEGACY_MODE_SELECT_COMING_SOON_LABEL.toLowerCase()).toBe('coming soon');
    // Generation still plans shortcuts and loops for harder mazes (never early, for some seeds late, never for every seed).
    expect(read('src/legacy-runtime/legacyGameModes.ts')).toContain("label: 'Endless'");
    const seeds = Array.from({ length: 200 }, (_, index) => 1337 + (index * 104729));
    const plans = (level: number) => seeds.map((seed) => resolveGeometryBudgetLoopPlan(level, seed, 1275));
    expect(plans(5).every((plan) => legacyLoopPlanSize(plan) === 0)).toBe(true);
    expect(plans(60).some((plan) => plan.shortcuts > 0)).toBe(true);
    expect(plans(198).some((plan) => legacyLoopPlanSize(plan) > 0)).toBe(true);
    expect(plans(198).some((plan) => legacyLoopPlanSize(plan) === 0)).toBe(true);
    // No rank is shown anywhere (the rank-up caption is gone too); the board draws no level or rank badge.
    expect(MENU_SCENE).toMatch(/private drawLegacyProgressionBadge\(\): VisualRect \| null \{\s*this\.clearLegacyPlayerProgressionBadge\(\);\s*this\.clearLegacyMenuAiProgressionBadge\(\);\s*return null;\s*\}/);
  });
});

describe('keyboard line resolves against the live input maps', () => {
  test('every key in the guide resolves to the claimed action in the human-input keymap', () => {
    for (const binding of LEGACY_GUIDE_KEY_BINDINGS) {
      for (const key of binding.keys) {
        const kind = resolveHumanKeyboardActionKind({ key });
        if (binding.expectedAction === 'move') {
          expect(kind, `${binding.label} ${key}`).toMatch(/^move_(up|down|left|right)$/);
        } else if (binding.expectedAction === 'pause') {
          expect(kind, `${binding.label} ${key}`).toBe('pause');
        }
      }
    }
  });

  test('the scene still handles the same keys: movement keys, P, Escape', () => {
    expect(MENU_SCENE).toMatch(/lower === 'w' \|\| event\.key === 'ArrowUp'/);
    expect(MENU_SCENE).toMatch(/lower === 's' \|\| event\.key === 'ArrowDown'/);
    expect(MENU_SCENE).toMatch(/lower === 'a' \|\| event\.key === 'ArrowLeft'/);
    expect(MENU_SCENE).toMatch(/lower === 'd' \|\| event\.key === 'ArrowRight'/);
    expect(MENU_SCENE).toMatch(/lowerKey === 'p' && this\.mode === 'play'/);
    expect(MENU_SCENE).toMatch(/lowerKey === 'q' && this\.mode === 'play' && this\.overlay === 'pause'/);
    expect(MENU_SCENE).toMatch(/event\.key === 'Escape'/);
  });

  test('the accessibility shortcut list agrees on pause and back', () => {
    const keys = new Map<string, string>(MAZER_ACCESSIBILITY_SHORTCUTS.map((s) => [s.command, s.key]));
    expect(keys.get('pause')).toBe('P');
    expect(keys.get('back')).toBe('Escape');
  });

  test('the keyboard line is built from the bindings and reads as expected', () => {
    expect(buildLegacyGuideKeyboardLine()).toBe('Arrow keys or WASD to move. P pauses. Esc goes back. Q twice quits while paused.');
  });
});

describe('guide icons are tied to the draw functions the board uses', () => {
  const scene = (symbol: string): boolean => new RegExp(`(?:private |public |function |const )${symbol}\\b`).test(MENU_SCENE);

  test('every board draw reference still exists (scene method or module export)', () => {
    for (const r of LEGACY_GUIDE_ROWS) {
      const draw = r.icon.boardDraw;
      if (draw === null) {
        continue;
      }
      if (draw.module === 'src/scenes/MenuScene.ts') {
        expect(scene(draw.symbol), `${r.id} -> ${draw.symbol}`).toBe(true);
      } else {
        expect(exportsOf(draw.module)?.[draw.symbol], `${r.id} -> ${draw.symbol}`).toBeTypeOf('function');
      }
    }
  });

  test('every Chip marker reference is exported by the Chip module and the marker is one drawBoardMarkers draws', () => {
    for (const r of LEGACY_GUIDE_ROWS) {
      const chip = r.icon.chipDraw;
      if (chip === null) {
        continue;
      }
      expect(exportsOf(chip.module)?.[chip.symbol], `${r.id}`).toBeTypeOf('function');
      expect(['start', 'goal', 'player']).toContain(chip.marker);
    }
    expect(row('goal').icon.chipDraw?.marker).toBe('goal');
    expect(row('you').icon.chipDraw?.marker).toBe('player');
  });

  test('status bookkeeping is honest: todo rows name a lane and why, shared rows name a board draw, guide-local rows say so', () => {
    for (const r of [...LEGACY_GUIDE_ROWS, ...LEGACY_GUIDE_HAZARD_ROWS]) {
      expect(r.icon.reasonId, r.id).toMatch(/^[a-z0-9]+(-[a-z0-9]+){2,}$/);
      if (r.icon.status === 'todo-wiring') {
        expect(r.icon.lane, r.id).not.toBeNull();
      } else {
        expect(r.icon.lane, r.id).toBeNull();
      }
      if (r.icon.status === 'shared-with-board') {
        expect(r.icon.boardDraw, r.id).not.toBeNull();
      }
    }
  });

  test('Chip wiring closed every chip-wiring todo: goal, start, you, trail, wrap, bleed-gate, locked-gate, modes, online, menu and update share a board draw; move and sound are guide-local', () => {
    const byStatus = (status: string): string[] => LEGACY_GUIDE_ROWS.filter((r) => r.icon.status === status).map((r) => r.id);
    expect(byStatus('shared-with-board')).toEqual(['goal', 'start', 'you', 'trail', 'wrap', 'bleed-gate', 'locked-gate', 'modes', 'online', 'menu', 'update', 'mail']);
    expect(byStatus('guide-local')).toEqual(['move', 'menu-play', 'sound']);
    expect(byStatus('todo-wiring')).toEqual([]);
    expect(LEGACY_GUIDE_ROWS.filter((r) => r.icon.lane === 'chip-wiring').map((r) => r.id)).toEqual([]);
  });
});

describe('the scene paints exactly what the guide data declares', () => {
  const method = (signature: string): string => {
    const start = MENU_SCENE.indexOf(signature);
    expect(start, signature).toBeGreaterThanOrEqual(0);
    return MENU_SCENE.slice(start, MENU_SCENE.indexOf('\n  }\n', start));
  };

  test('every glyph the data names has a draw case in the scene, and nothing else is drawn', () => {
    const icon = method('\n  drawLegacyGuideIcon(');
    const drawn = [...icon.matchAll(/case '([a-z-]+)':/g)].map((m) => m[1]).sort();
    // Slice H6: the hazard rows (shown only while the hazard layer is on) are drawn by the same method.
    // Every row has its own glyph (the Menu and In a maze rows no longer share the burger); the set is deduplicated anyway.
    // The Help row (shown only while the Help flag is on) is drawn by the same method.
    const declared = [...new Set([...LEGACY_GUIDE_ROWS_WITH_HELP, ...LEGACY_GUIDE_HAZARD_ROWS].map((r) => r.icon.glyph))].sort();
    expect(drawn).toEqual(declared);
  });

  test('icons declared shared-with-board call the board draw function itself, not a copy', () => {
    const icon = method('\n  drawLegacyGuideIcon(');
    const shared = LEGACY_GUIDE_ROWS.filter((r) => r.icon.status === 'shared-with-board');
    expect(shared.map((r) => r.id)).toEqual(['goal', 'start', 'you', 'trail', 'wrap', 'bleed-gate', 'locked-gate', 'modes', 'online', 'menu', 'update', 'mail']);
    // goal and start: one helper that paints a chip tile and then calls drawBoardMarkers itself.
    expect(icon).toContain("this.drawLegacyGuideBoardMarker(graphics, 'goal',");
    expect(icon).toContain("this.drawLegacyGuideBoardMarker(graphics, 'start',");
    const marker = method('private drawLegacyGuideBoardMarker(');
    expect(marker).toContain('drawBoardMarkers(context, {');
    expect(marker).toContain('new PhaserGraphicsTileContext(graphics)');
    // trail: chip tiles from the board's computeChipGeometry (via resolveChipGridGeometry), plus the board's own star dust.
    expect(icon).toContain('this.drawLegacyOptionsGuideTrailGlyph(');
    expect(method('private drawLegacyOptionsGuideTrailGlyph(')).toContain('drawStarDustToGraphics(graphics, segments, {');
    expect(method('private drawLegacyGuideChipCells(')).toContain('resolveChipGridGeometry(');
    expect(read('src/render/chipTileGraphics.ts')).toContain('computeChipGeometry(');
    // wrap: the board's dock (a chip tile and the fading chips), drawn by the registry.
    expect(icon).toContain("drawMechanicIconGlyph(graphics as unknown as IconGraphics, 'wrap',");
    // wrap gate: the board's own asleep Switch through the registry (MAZER-L10): the gate draw plus the board's halo
    // painter, one drawing path (2026-12-09 Switch picks).
    expect(icon).toContain("drawMechanicIconGlyph(graphics as unknown as IconGraphics, 'switch',");
    const switchGlyph = read('src/render/mechanicIcons.ts');
    expect(switchGlyph).toContain('drawBleedGatePlan(g, resolveBleedGateDrawPlan({');
    expect(switchGlyph).toContain('drawSwitchHalo(g, {');
    // levels: the dot-matrix wordmark chip renderer, same as the level announcer.
    expect(icon).toContain('this.drawLegacyGlyphWordTileBlock(graphics, layout, 0, 1, 1, false)');
    // online (Zac 2026-12-08): the Guide icon is the presence dot the Leaderboard sheet header's "<n> online" counter
    // draws, from the one shared helper (the Menu row that drew it before is gone).
    expect(icon).toContain('drawPresenceDot(graphics, LEGACY_PRESENCE_CHIP_FILL,');
    expect(read('src/render/presenceCounterView.ts')).toContain('export const drawPresenceDot = (');
    expect(read('src/render/leaderboardSheetHeaderView.ts')).toContain('drawPresenceDot(this.dot, this.dotColor,');
    expect(read('src/scenes/MenuScene.ts')).toContain('dot: LEGACY_PRESENCE_CHIP_FILL');
    expect(read('src/scenes/MenuScene.ts')).not.toContain('drawLegacyMenuPresenceCounter');
    // you: the board's own Spark draw (src/render/sparkPlayerSkin.ts: ping, keyline, four facets), frozen for the icon,
    // the same function fillLegacyPlayerMarkerTile calls for the human player and for the menu demo's AI.
    expect(method('private drawLegacyOptionsGuidePlayerGlyph(')).toContain('drawSparkPlayer(graphics, frame, {');
    expect(method('private drawLegacyOptionsGuidePlayerGlyph(')).toContain('resolveSparkFrame(');
    expect(method('private fillLegacyPlayerMarkerTile(')).toContain('drawSparkPlayer(this.boardDynamicGraphics, frame, {');
    // menu (L6): the header menu button's own three-line draw, the same export the toggle paints with.
    expect(icon).toContain('drawMenuBurgerGlyph(graphics, centerX, centerY,');
    expect(read('src/render/menuDropdownButtons.ts')).toContain('drawMenuBurgerGlyph(graphics, 0, 0, size, progress,');
    expect(method('private rebuildUi(): void')).toContain('this.uiButtons.push(...this.buildLegacyMenuDropdownButtons());');
    // move mirrors the Halo ring controller (MAZER-CTRL-006): the icon and the board share the look module.
    expect(method('private drawLegacyOptionsGuideMoveGlyph(')).toContain('drawControllerHaloGuideGlyph(graphics, centerX, centerY, size)');
    expect(method('private drawLegacyPlayTouchStick(')).toContain('this.updateLegacyControllerHalo(');
    expect(read('src/render/controllerHaloLook.ts')).toContain('export const drawControllerHaloGuideGlyph');
    expect(icon).toContain('this.progressionState.tracks.player.level');
  });

  test('the scene holds no guide copy of its own: rows come from the data, headings and text both', () => {
    const guide = method('private buildLegacyGuideSheetOverlay(context: LegacySettingsContext): void');
    const painter = read('src/legacy-runtime/legacyGuideGlossaryPainter.ts');
    for (const r of [...LEGACY_GUIDE_ROWS_WITH_HELP, ...LEGACY_GUIDE_HAZARD_ROWS]) {
      expect(MENU_SCENE, r.id).not.toContain(r.text);
      expect(guide).not.toContain(`'${r.heading}'`);
    }
    // The scene hands the data model to the glossary painter, which reads each row's heading and text.
    expect(guide).toContain('paintGuideGlossarySheet(this, model)');
    expect(painter).toContain('row.heading,');
    expect(painter).toContain('row.text,');
    expect(MENU_SCENE).not.toContain(buildLegacyGuideKeyboardLine());
  });

  test('the keyboard line is shown only for a fine pointer with hover (desktop), never on touch', () => {
    const keyboard = method('private resolveLegacyGuideHasKeyboard(): boolean');
    expect(keyboard).toContain("(pointer: fine)");
    expect(keyboard).toContain("(hover: hover)");
  });

  test('the old Guide dropdown and its stale rows are gone from the scene', () => {
    expect(MENU_SCENE).not.toContain('createLegacyOptionsInfoSection');
    expect(MENU_SCENE).not.toContain('createLegacyOptionsGuideHeaderButton');
    expect(MENU_SCENE).not.toContain('overlayGuideExpanded');
    expect(MENU_SCENE).not.toMatch(/'begin at gold'|'reach the star'|'touch and drag anywhere'/);
  });
});

describe('Help rows (MAZER-ONB-001 family, only while the Help flag is on)', () => {
  const withHelp = buildLegacyGuideSheetModel('menu', { help: true }).rows;

  test('flag off: the sheet is exactly the unchanged rows (the build default is on in browsers, off in node)', () => {
    expect(HELP_SCREEN_BUILD_DEFAULT).toBe(true);
    expect(buildLegacyGuideSheetModel('menu').rows).toBe(LEGACY_GUIDE_ROWS);
    expect(buildLegacyGuideSheetModel('pause', { help: false }).rows).toBe(LEGACY_GUIDE_ROWS);
    expect(LEGACY_GUIDE_ROWS.some((r) => r.id === 'help')).toBe(false);
    expect(row('menu').text).not.toMatch(/\bhelp\b/i);
  });

  test('flag on: the Menu row names Help and a Help row follows "In a maze"; nothing else moves', () => {
    expect(withHelp.map((r) => r.id)).toEqual(['goal', 'start', 'you', 'move', 'trail', 'wrap', 'bleed-gate', 'locked-gate', 'modes', 'online', 'menu', 'update', 'mail', 'menu-play', 'help', 'sound']);
    expect(withHelp.find((r) => r.id === 'menu')).toBe(LEGACY_GUIDE_HELP_MENU_ROW);
    expect(withHelp.find((r) => r.id === 'help')).toBe(LEGACY_GUIDE_HELP_ROW);
    expect(buildLegacyGuideSheetModel('pause', { help: true }).rows).toBe(withHelp);
    for (const r of withHelp.filter((r) => r.id !== 'menu' && r.id !== 'help')) {
      expect(r, r.id).toBe(row(r.id));
    }
    // The hazard rows still come last while both layers are on.
    const both = buildLegacyGuideSheetModel('menu', { hazardKinds: ['shard'], help: true }).rows;
    expect(both.slice(0, withHelp.length)).toEqual(withHelp);
    expect(both.at(-1)?.id).toBe('hazard-shard');
  });

  test('the Help Menu row names every row the main Menu shows with Help on, in the same words, and keeps Dark mode', () => {
    const items = buildLegacyMenuRows('main', { helpAvailable: true, soundEnabled: true });
    expect(items.map((item) => item.id)).toContain('help');
    for (const item of items) {
      expect(LEGACY_GUIDE_HELP_MENU_ROW.text, item.id).toContain(item.label);
    }
    expect(LEGACY_GUIDE_HELP_MENU_ROW.text).toMatch(/Settings \(Dark mode\)/);
    expect(LEGACY_GUIDE_HELP_MENU_ROW.text).toMatch(/top right/i);
    // Guide and Sound are the header icons; Help sits right after Settings in the copy, as in the Menu (Zac 2026-12-09).
    expect(LEGACY_GUIDE_HELP_MENU_ROW.text).toContain('Settings (Dark mode), Help');
  });

  test('the Help copy keeps the caps and the Guide vocabulary rules (no Close, no rank, no Feedback)', () => {
    for (const r of [LEGACY_GUIDE_HELP_MENU_ROW, LEGACY_GUIDE_HELP_ROW]) {
      expect(r.heading.length, r.id).toBeLessThanOrEqual(12);
      expect(r.text.length, r.id).toBeLessThanOrEqual(90);
      expect(r.text, r.id).not.toMatch(/close|rank|feedback|teleport|skill|\bexit\b|compass|\bgold\b/i);
    }
    // The row says what the sheet really has (redesign 1B, helpState.ts copy): topic tiles that open the form, and the
    // short answers under "Quick fixes".
    expect(LEGACY_GUIDE_HELP_ROW.text).toMatch(/Menu/);
    expect(LEGACY_GUIDE_HELP_ROW.text).toMatch(/topic/);
    expect(LEGACY_GUIDE_HELP_ROW.text).toMatch(/Quick fixes/);
    expect(LEGACY_GUIDE_HELP_ROW.text).toMatch(/answers/);
  });

  test('the Help icon is guide-local and draws the Menu row icon (lifebuoy) through guideHelpGlyph.ts', () => {
    expect(LEGACY_GUIDE_HELP_ROW.icon.status).toBe('guide-local');
    expect(LEGACY_GUIDE_HELP_ROW.icon.glyph).toBe('help-lifebuoy');
    const glyph = read('src/render/guideHelpGlyph.ts');
    expect(glyph).toContain("drawButtonIconGraphics(graphics, 'lifebuoy',");
    expect(MENU_SCENE).toMatch(/case 'help-lifebuoy':\n\s+\/\/[^\n]*\n\s+drawGuideHelpGlyph\(/);
  });

  test('the scene feeds the flag to the Guide model, and "All tips" moves to Help with it', () => {
    const guide = sceneMethod('private buildLegacyGuideSheetOverlay(context: LegacySettingsContext): void');
    expect(guide).toContain('help: this.helpLauncher.isEnabled()');
    expect(guide).toContain('resolveLegacyFirstTimeGuideSheetOptions(this, { allTipsInHelp: this.helpLauncher.isEnabled() })');
  });
});

describe('guide glossary copy (Guide option C, 2026-11-23)', () => {
  test('every Guide row keeps its copy within the 90-character cap, hazard rows included', () => {
    for (const r of [...LEGACY_GUIDE_ROWS, ...LEGACY_GUIDE_HAZARD_ROWS]) {
      expect(r.text.length, r.id).toBeLessThanOrEqual(90);
    }
  });

  test('the Menu pair names every menu row, including the two only a running maze has', () => {
    const menu = LEGACY_GUIDE_ROWS.find((r) => r.id === 'menu')!.text;
    const play = LEGACY_GUIDE_ROWS.find((r) => r.id === 'menu-play')!.text;
    for (const name of ['Settings', 'Guide', 'Sound', 'Profile', 'Leaderboard']) {
      expect(menu).toContain(name);
    }
    expect(play).toContain('Reset level');
    expect(play).toContain('Main menu');
    expect(play.length).toBeLessThanOrEqual(90);
  });

  test(`the glossary grid is four tiles across: ${LEGACY_GUIDE_ROWS.length} rows fill ${Math.ceil(LEGACY_GUIDE_ROWS.length / 4)} lines, all ${LEGACY_GUIDE_ROWS.length + LEGACY_GUIDE_HAZARD_ROWS.length} (hazards on) fill ${Math.ceil((LEGACY_GUIDE_ROWS.length + LEGACY_GUIDE_HAZARD_ROWS.length) / 4)}`, async () => {
    const painter = await import('../../src/legacy-runtime/legacyGuideGlossaryPainter');
    expect(painter.GUIDE_GLOSSARY_COLUMNS).toBe(4);
    const line = painter.GUIDE_GLOSSARY_TILE_HEIGHT + painter.GUIDE_GLOSSARY_TILE_GAP;
    expect(painter.resolveGuideGlossaryGridHeight(LEGACY_GUIDE_ROWS.length) + painter.GUIDE_GLOSSARY_TILE_GAP).toBe(Math.ceil(LEGACY_GUIDE_ROWS.length / 4) * line);
    expect(painter.resolveGuideGlossaryGridHeight(LEGACY_GUIDE_ROWS.length + LEGACY_GUIDE_HAZARD_ROWS.length) + painter.GUIDE_GLOSSARY_TILE_GAP).toBe(Math.ceil((LEGACY_GUIDE_ROWS.length + LEGACY_GUIDE_HAZARD_ROWS.length) / 4) * line);
  });
});

describe('Mail row (MAZER-MSG-003): the Guide names the real Menu row and draws the in-game envelope', () => {
  test('the Guide row is pinned to the real main-menu row id "mail": near the top, main dropdown only, never in a maze', () => {
    const mail = row('mail');
    expect(mail.heading).toBe('Mail');
    expect(mail.text).toContain(LEGACY_MENU_ROW_LABELS.mail);
    expect(resolveLegacyMenuRowIds('main', { mailRow: { unread: false }, soundEnabled: true })).toContain('mail');
    expect(resolveLegacyMenuRowIds('main', { soundEnabled: true })).not.toContain('mail');
    expect(resolveLegacyMenuRowIds('play', { mailRow: { unread: true }, soundEnabled: true })).not.toContain('mail');
    expect(sceneMethod('private selectLegacyMainMenuRow(')).toMatch(/case 'mail':[^\n]*\n\s+this\.mailHook\.open\(\);/);
  });

  test('the icon is the in-game envelope painter itself: the Guide case, the Menu row and the symbol share paintMailEnvelopeGlyph', () => {
    const mail = row('mail');
    expect(mail.icon).toMatchObject({ glyph: 'mail-envelope', status: 'shared-with-board' });
    expect(mail.icon.boardDraw).toEqual({ module: 'src/render/mailArt.ts', symbol: 'paintMailEnvelopeGlyph' });
    expect(read('src/render/mailArt.ts')).toContain('export const paintMailEnvelopeGlyph');
    expect(read('src/render/mailArt.ts')).toMatch(/drawMailRowIcon[\s\S]*paintMailEnvelopeGlyph\(graphics/);
    expect(MENU_SCENE).toMatch(/case 'mail-envelope':\n\s+\/\/[^\n]*\n\s+paintMailEnvelopeGlyph\(graphics, centerX, centerY,/);
    expect(MENU_SCENE).toContain("case 'mail-envelope': return MAIL_ACCENT;");
  });
});

describe('"Update ready" row (MAZER-PWA-009): the Guide names the real Menu row and draws its icon', () => {
  test('the Guide row is pinned to the real main-menu row id "update": same label, leads the main Menu, never in a maze', () => {
    const update = row('update');
    expect(update.heading).toBe('Update');
    expect(update.text).toContain(LEGACY_MENU_ROW_LABELS.update);
    expect(LEGACY_MENU_ROW_LABELS.update).toBe('Update ready');
    // "tops the Menu": the row leads the main dropdown while an update waits, and is absent otherwise.
    expect(update.text).toMatch(/tops the Menu/);
    expect(resolveLegacyMenuRowIds('main', { soundEnabled: true, updateReady: true })[0]).toBe('update');
    expect(resolveLegacyMenuRowIds('main', { soundEnabled: true })).not.toContain('update');
    // "Never mid-run": the in-game dropdown never carries it.
    expect(update.text.endsWith('Never mid-run.')).toBe(true);
    expect(resolveLegacyMenuRowIds('play', { soundEnabled: true, updateReady: true })).not.toContain('update');
    // "a ! marks it": the Menu button badge draws an exclamation mark; "Tap to restart": the row reloads.
    expect(update.text).toContain('a ! marks it');
    expect(read('src/render/updateReadyArt.ts')).toContain('An exclamation mark (bar + dot)');
    expect(read('src/render/menuDropdownButtons.ts')).toContain('drawUpdateReadyBadge(badgeGraphics, plan);');
    expect(update.text).toContain('Tap to restart.');
    expect(sceneMethod('private selectLegacyMainMenuRow(')).toMatch(/case 'update':\s+mazerUpdateReady\.applyUpdate\(\);/);
  });

  test('the icon is the row refresh painter itself: the Guide case and the Menu row both paint through paintUpdateReadyRefreshGlyph', () => {
    const update = row('update');
    expect(update.icon).toMatchObject({ glyph: 'update-refresh', status: 'shared-with-board' });
    expect(update.icon.boardDraw).toEqual({ module: 'src/render/updateReadyArt.ts', symbol: 'paintUpdateReadyRefreshGlyph' });
    expect(updateReadyArt.paintUpdateReadyRefreshGlyph).toBeTypeOf('function');
    // The Menu row draws drawUpdateReadyRefreshIcon, which paints through the same function.
    expect(read('src/render/menuDropdownButtons.ts')).toContain('drawUpdateReadyRefreshIcon(noticeIconGraphics,');
    expect(read('src/render/updateReadyArt.ts')).toMatch(/graphics\.setVisible\(true\)\.setAlpha\(alpha\);\n\s+paintUpdateReadyRefreshGlyph\(graphics, centerX, centerY, size\);/);
    expect(MENU_SCENE).toMatch(/case 'update-refresh':\n\s+\/\/[^\n]*\n\s+paintUpdateReadyRefreshGlyph\(graphics, centerX, centerY,/);
    expect(MENU_SCENE).toContain("case 'update-refresh': return UPDATE_READY_ACCENT;");
  });
});
