// Zac's picks 2026-12-09 (production, no flag): Switch beams in the player colour (staggered when several light), the asleep
// Switch's breathing halo and its guide line on a 6 s / 45 s schedule, the board-scaled find-me ping, and the pill-only edge
// coach. Pure modules plus the scene layer, recorded through narrow Graphics fakes.
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, test } from 'vitest';
import { syncLegacyBleedGatePassOver, type LegacyBleedGate } from '../../src/legacy-runtime/legacyBleedGateState';
import { resolveFirstTimeCard, LEGACY_FIRST_TIME_CARDS } from '../../src/legacy-runtime/legacyFirstTimeCards';
import {
  drawLegacyBleedGateLayer,
  hasLegacyBleedGateLayerMotion,
  syncSwitchLayerFrameGate,
  type BleedGateLayerGraphics
} from '../../src/render/bleedGateSceneLayer';
import { PLAYER_LOCATOR, PlayerLocatorState, resolveScaledPingTravel } from '../../src/render/playerLocator';
import {
  PLAYER_LOCATOR_PING_SCALE,
  resolveBoardGrowth,
  resolvePlayerLocatorPingScale
} from '../../src/render/playerLocatorPingScale';
import {
  createSparkFrame,
  createSparkMaterial,
  drawSparkPlayer,
  resolveSparkFrame,
  resolveSparkMaterial,
  type SparkGraphics
} from '../../src/render/sparkPlayerSkin';
import {
  SWITCH_ASLEEP_COLOR,
  SWITCH_GUIDE,
  drawSwitchAsleep,
  isSwitchGuideHeld,
  noteSwitchGuideHold,
  noteSwitchSeen,
  readSwitchSeenAtMs,
  resolveSwitchGuideEnvelope,
  resolveSwitchGuideSinceSeenMs,
  resolveSwitchGuideStartMs,
  resolveSwitchHaloBreath,
  resolveSwitchHaloReachPx
} from '../../src/render/switchAsleepLook';
import {
  SWITCH_BEAM_FLIGHT_MS,
  SWITCH_BEAM_MAX_SPAN_MS,
  SWITCH_BEAM_STAGGER_STEP_MS,
  SWITCH_BEAM_WINDOW_MS,
  drawSwitchBeamHints,
  isSwitchBeamHintActive,
  resolveSwitchBeamFrame,
  resolveSwitchBeamStagger
} from '../../src/render/switchBeamHint';

const record = () => {
  const log: string[] = [];
  const graphics = new Proxy({}, {
    get: (_target, key) => (...args: unknown[]) => {
      log.push(`${String(key)}(${args.map((a) => (typeof a === 'number' ? Number(a.toFixed(4)) : String(a))).join(',')})`);
      return graphics;
    }
  }) as BleedGateLayerGraphics;
  return { graphics, log };
};

const gate = (x: number, y: number, axis: LegacyBleedGate['axis'], line: number): LegacyBleedGate => (
  { axis, line, x, y, pathDistance: 3, ungatedSaving: 10, gatedSaving: 6 }
);

const W = 17;
const H = 39;
const mazeWith = (gates: LegacyBleedGate[]) => ({
  width: W,
  height: H,
  grid: Array.from({ length: H }, () => Array.from({ length: W }, () => true)),
  bleedGates: gates
});

const layerInput = (maze: ReturnType<typeof mazeWith>, nowMs: number, extra: Record<string, unknown> = {}) => ({
  maze, mazeLeft: 0, mazeTop: 0, tileSize: 20, nowMs, reducedMotion: false, fieldColor: 0, ...extra
});

describe('Switch beams (player colour, one after another)', () => {
  test('the beam flies out, lands, and its ripple ends inside the window', () => {
    const start = resolveSwitchBeamFrame(0);
    expect(start.head).toBe(0);
    expect(start.ripple).toBe(0);
    const landed = resolveSwitchBeamFrame(SWITCH_BEAM_FLIGHT_MS);
    expect(landed.head).toBeCloseTo(1, 6);
    expect(landed.tail).toBeLessThan(landed.head);
    const end = resolveSwitchBeamFrame(SWITCH_BEAM_WINDOW_MS);
    expect(end.tail).toBeCloseTo(1, 6);
    expect(end.ripple).toBe(1);
  });

  test('a lone Switch never waits; a second Switch lit while the first runs waits one step; a late one does not', () => {
    expect(resolveSwitchBeamStagger([0], 0)).toBe(0);
    expect(resolveSwitchBeamStagger([0, 300], 1)).toBe(SWITCH_BEAM_STAGGER_STEP_MS);
    expect(resolveSwitchBeamStagger([0, 300], 0)).toBe(0);
    expect(resolveSwitchBeamStagger([0, 0], 1)).toBe(SWITCH_BEAM_STAGGER_STEP_MS);
    expect(resolveSwitchBeamStagger([0, 5000], 1)).toBe(0);
    expect(resolveSwitchBeamStagger([0, 10, 20, 30, 40], 4)).toBe(SWITCH_BEAM_STAGGER_STEP_MS * 3);
    expect(resolveSwitchBeamStagger([null, 0], 0)).toBe(0);
  });

  test('drawn in the passed player colour, only inside the window, never for an asleep Switch', () => {
    const maze = mazeWith([gate(8, 10, 'horizontal', 20)]);
    const colour = 0x5ad1ff;
    const dpr = 3;
    const beforeLit = record();
    expect(drawSwitchBeamHints(beforeLit.graphics, {
      maze, cellCenter: (x, y) => ({ x: x * 20, y: y * 20 }), tileSize: 20, nowMs: 100, reducedMotion: false, devicePixelRatio: dpr, colour
    })).toBe(false);
    expect(beforeLit.log).toHaveLength(0);
    syncLegacyBleedGatePassOver(maze, { x: 8, y: 10 }, [], 1000);
    expect(isSwitchBeamHintActive(maze, 1000)).toBe(true);
    const mid = record();
    expect(drawSwitchBeamHints(mid.graphics, {
      maze, cellCenter: (x, y) => ({ x: x * 20, y: y * 20 }), tileSize: 20, nowMs: 1000 + 300, reducedMotion: false, devicePixelRatio: dpr, colour
    })).toBe(true);
    expect(mid.log.length).toBeGreaterThan(0);
    expect(isSwitchBeamHintActive(maze, 1000 + SWITCH_BEAM_MAX_SPAN_MS)).toBe(false);
    const after = record();
    expect(drawSwitchBeamHints(after.graphics, {
      maze, cellCenter: (x, y) => ({ x: x * 20, y: y * 20 }), tileSize: 20, nowMs: 1000 + SWITCH_BEAM_WINDOW_MS, reducedMotion: false, devicePixelRatio: dpr, colour
    })).toBe(false);
  });

  test('Reduce Motion: a still ring in the player colour at each opening, no travel', () => {
    const maze = mazeWith([gate(8, 10, 'vertical', 4)]);
    syncLegacyBleedGatePassOver(maze, { x: 8, y: 10 }, [], 0);
    const { graphics, log } = record();
    drawSwitchBeamHints(graphics, {
      maze, cellCenter: (x, y) => ({ x: x * 20, y: y * 20 }), tileSize: 20, nowMs: 200, reducedMotion: true, devicePixelRatio: 2, colour: 0x123456
    });
    expect(log.filter((c) => c.startsWith('strokeCircle('))).toEqual(['strokeCircle(80,0,14)', `strokeCircle(80,${(H - 1) * 20},14)`]);
    expect(log.filter((c) => c.startsWith('lineStyle(')).every((c) => c.includes(`,${0x123456},`))).toBe(true);
  });

  test('two Switches lit together: the second waits, so only the first one draws at first', () => {
    const maze = mazeWith([gate(3, 10, 'horizontal', 20), gate(12, 30, 'vertical', 6)]);
    syncLegacyBleedGatePassOver(maze, { x: 3, y: 10 }, [{ x: 12, y: 30 }], 0);
    const centres: string[] = [];
    const run = (nowMs: number) => {
      centres.length = 0;
      drawSwitchBeamHints(record().graphics, {
        maze,
        cellCenter: (x, y) => { centres.push(`${x},${y}`); return { x: x * 20, y: y * 20 }; },
        tileSize: 20, nowMs, reducedMotion: false, devicePixelRatio: 2, colour: 0xffffff
      });
      return [...centres];
    };
    expect(run(100).includes('12,30')).toBe(false);
    expect(run(SWITCH_BEAM_STAGGER_STEP_MS + 100).includes('12,30')).toBe(true);
  });
});

describe('asleep Switch: breathing halo, guide line at 6 s then every 45 s', () => {
  test('the guide schedule: nothing before 6 s, about 2 s at 6 s, then again 45 s later', () => {
    expect(resolveSwitchGuideEnvelope(0)).toBe(0);
    expect(resolveSwitchGuideEnvelope(SWITCH_GUIDE.firstDelayMs - 1)).toBe(0);
    expect(resolveSwitchGuideEnvelope(SWITCH_GUIDE.firstDelayMs + 1000)).toBe(1);
    expect(resolveSwitchGuideEnvelope(SWITCH_GUIDE.firstDelayMs + SWITCH_GUIDE.showMs)).toBe(0);
    expect(resolveSwitchGuideEnvelope(SWITCH_GUIDE.firstDelayMs + 20000)).toBe(0);
    expect(resolveSwitchGuideStartMs(1)).toBe(51000);
    expect(resolveSwitchGuideEnvelope(resolveSwitchGuideStartMs(1) + 1000)).toBe(1);
    // Zac's pick: 2 s in total, the fades inside it (review of #812, 2026-12-10; was 2200).
    expect(SWITCH_GUIDE.showMs).toBe(2000);
    expect(SWITCH_GUIDE.fadeInMs + SWITCH_GUIDE.fadeOutMs).toBeLessThan(SWITCH_GUIDE.showMs);
    expect(resolveSwitchGuideEnvelope(SWITCH_GUIDE.firstDelayMs - 0.5)).toBe(0);
    expect(resolveSwitchGuideEnvelope(SWITCH_GUIDE.firstDelayMs + 1)).toBeGreaterThan(0);
    expect(resolveSwitchGuideEnvelope(SWITCH_GUIDE.firstDelayMs + 1999)).toBeGreaterThan(0);
    expect(resolveSwitchGuideEnvelope(SWITCH_GUIDE.firstDelayMs + 2000)).toBe(0);
  });

  test('the guide clock holds behind overlays and during a key fly: no showing starts there and no slot is burned', () => {
    const gates = [gate(4, 4, 'vertical', 2)];
    noteSwitchSeen(gates, gates[0]!, 1000);
    expect(resolveSwitchGuideSinceSeenMs(gates, gates[0]!, 3000)).toBe(2000);
    // Paused at 3 s of play for 10 s: the clock stands at 2 s, so the 6 s showing does not come (or pass) while paused.
    noteSwitchGuideHold(gates, 3000, true);
    expect(isSwitchGuideHeld(gates)).toBe(true);
    expect(resolveSwitchGuideSinceSeenMs(gates, gates[0]!, 8000)).toBe(2000);
    expect(resolveSwitchGuideEnvelope(resolveSwitchGuideSinceSeenMs(gates, gates[0]!, 8000)!)).toBe(0);
    noteSwitchGuideHold(gates, 13000, true); // still held: the start of the hold is kept
    noteSwitchGuideHold(gates, 13000, false);
    expect(isSwitchGuideHeld(gates)).toBe(false);
    // Resumed: the showing comes after 4 more seconds of PLAY.
    expect(resolveSwitchGuideSinceSeenMs(gates, gates[0]!, 17000 - 1)).toBe(SWITCH_GUIDE.firstDelayMs - 1);
    expect(resolveSwitchGuideEnvelope(resolveSwitchGuideSinceSeenMs(gates, gates[0]!, 17000 + 1000)!)).toBe(1);
    // A hold that starts mid-showing (a key fly) freezes it; the rest plays after the hold, not lost.
    noteSwitchGuideHold(gates, 17500, true);
    noteSwitchGuideHold(gates, 77500, false);
    expect(resolveSwitchGuideSinceSeenMs(gates, gates[0]!, 77500)).toBe(SWITCH_GUIDE.firstDelayMs + 500);
    expect(resolveSwitchGuideEnvelope(resolveSwitchGuideSinceSeenMs(gates, gates[0]!, 78000)!)).toBe(1);
  });

  test('held time before a Switch is first seen does not count against it; a running clock never allocates a hold', () => {
    const gates = [gate(1, 1, 'horizontal', 3), gate(9, 9, 'vertical', 5)];
    noteSwitchGuideHold(gates, 0, true);
    noteSwitchGuideHold(gates, 5000, false);
    noteSwitchSeen(gates, gates[0]!, 6000);
    expect(resolveSwitchGuideSinceSeenMs(gates, gates[0]!, 7000)).toBe(1000);
    // First seen DURING a hold: its clock starts when the hold ends.
    noteSwitchGuideHold(gates, 8000, true);
    noteSwitchSeen(gates, gates[1]!, 9000);
    expect(resolveSwitchGuideSinceSeenMs(gates, gates[1]!, 12000)).toBe(0);
    noteSwitchGuideHold(gates, 12000, false);
    expect(resolveSwitchGuideSinceSeenMs(gates, gates[1]!, 13000)).toBe(1000);
    expect(resolveSwitchGuideSinceSeenMs(gates, gates[0]!, 13000)).toBe(3000);
    expect(resolveSwitchGuideSinceSeenMs([gate(2, 2, 'vertical', 1)], gate(2, 2, 'vertical', 1), 100)).toBeNull();
    const fresh = [gate(3, 3, 'vertical', 1)];
    noteSwitchGuideHold(fresh, 100, false);
    expect(isSwitchGuideHeld(fresh)).toBe(false);
  });

  test('scene frame gate: no Switch motion repaint behind an overlay or a menu; the guide clock also holds during a key fly', () => {
    const maze = mazeWith([gate(8, 10, 'horizontal', 20)]);
    const free = { overlayOpen: false, menuOpen: false, keyFlying: false };
    expect(syncSwitchLayerFrameGate(maze, 0, free)).toBe(true);
    expect(isSwitchGuideHeld(maze.bleedGates)).toBe(false);
    expect(syncSwitchLayerFrameGate(maze, 100, { ...free, overlayOpen: true })).toBe(false);
    expect(isSwitchGuideHeld(maze.bleedGates)).toBe(true);
    expect(syncSwitchLayerFrameGate(maze, 200, { ...free, menuOpen: true })).toBe(false);
    expect(isSwitchGuideHeld(maze.bleedGates)).toBe(true);
    expect(syncSwitchLayerFrameGate(maze, 300, { ...free, keyFlying: true })).toBe(true);
    expect(isSwitchGuideHeld(maze.bleedGates)).toBe(true);
    expect(syncSwitchLayerFrameGate(maze, 400, free)).toBe(true);
    expect(isSwitchGuideHeld(maze.bleedGates)).toBe(false);
    // A board without Switches: nothing to hold; the gate still answers for the overlay.
    expect(syncSwitchLayerFrameGate({ width: 3, height: 3, grid: [] }, 0, { ...free, overlayOpen: true })).toBe(false);
  });

  test('scene hook: the Switch motion branches are gated by the frame gate (source pin)', () => {
    const scene = readFileSync(resolve(__dirname, '../../src/scenes/MenuScene.ts'), 'utf8');
    const hook = scene.slice(scene.indexOf('private syncLegacyBleedGateFrame('), scene.indexOf('private hasLegacyBleedOffGlowPendingFrame('));
    expect(hook).toContain('const live = syncSwitchLayerFrameGate(this.maze, time, {');
    expect(hook).toContain("overlayOpen: this.overlay !== 'none'");
    expect(hook).toContain('keyFlying: this.shards?.isKeyFlying(time, reducedMotion) === true');
    expect(hook).toMatch(/live && !reducedMotion && readLegacyBleedGateTriggeredKeys/);
    expect(hook).toMatch(/live && hasLegacyBleedGateLayerMotion\(/);
  });

  test('the halo breathes in full motion and holds still in Reduce Motion; its reach is clamped in screen px', () => {
    expect(resolveSwitchHaloBreath(0, false)).not.toBeCloseTo(resolveSwitchHaloBreath(1300, false), 3);
    expect(resolveSwitchHaloBreath(0, true)).toBe(resolveSwitchHaloBreath(1300, true));
    expect(resolveSwitchHaloReachPx(6)).toBe(8);
    expect(resolveSwitchHaloReachPx(200)).toBe(18);
  });

  test('cost: the halo alone is 10 calls; the guide line adds the line, the openings and the signals', () => {
    const base = {
      rect: { x: 100, y: 100, width: 20, height: 20 }, axis: 'horizontal' as const, line: 20, tileSize: 20, nowMs: 700,
      reducedMotion: false, alpha: 1, board: { left: 0, top: 0, right: W * 20, bottom: H * 20 }
    };
    const halo = record();
    drawSwitchAsleep(halo.graphics, { ...base, guide: 0 });
    expect(halo.log).toHaveLength(10);
    expect(halo.log.filter((c) => c.startsWith('lineStyle(')).every((c) => c.includes(`,${SWITCH_ASLEEP_COLOR},`))).toBe(true);
    const withLine = record();
    drawSwitchAsleep(withLine.graphics, { ...base, guide: 1 });
    expect(withLine.log.length).toBeGreaterThan(10);
    expect(withLine.log.length).toBeLessThanOrEqual(80);
    // The line ends at the two openings' centres (first and last cell of row 20).
    expect(withLine.log).toContain('lineTo(10,410)');
    expect(withLine.log).toContain(`lineTo(${(W * 20) - 10},410)`);
    const still = record();
    drawSwitchAsleep(still.graphics, { ...base, guide: 1, reducedMotion: true });
    expect(still.log.some((c) => c.startsWith('fillRect('))).toBe(false);
  });

  test('the first-seen clock starts once the Switch is fully on screen and is kept per maze', () => {
    const gates = [gate(2, 2, 'horizontal', 5)];
    expect(readSwitchSeenAtMs(gates, gates[0]!)).toBeNull();
    expect(noteSwitchSeen(gates, gates[0]!, 400)).toBe(400);
    expect(noteSwitchSeen(gates, gates[0]!, 9000)).toBe(400);
    expect(readSwitchSeenAtMs([...gates], gates[0]!)).toBeNull();
  });

  test('scene layer: a half-faded Switch does not start the clock; the line shows 6 s after it is fully seen', () => {
    const maze = mazeWith([gate(8, 10, 'horizontal', 20)]);
    const faded = record();
    drawLegacyBleedGateLayer(faded.graphics, layerInput(maze, 0, { alphaAt: () => 0.5 }));
    expect(readSwitchSeenAtMs(maze.bleedGates, maze.bleedGates[0]!)).toBeNull();
    drawLegacyBleedGateLayer(record().graphics, layerInput(maze, 1000));
    expect(readSwitchSeenAtMs(maze.bleedGates, maze.bleedGates[0]!)).toBe(1000);
    const early = record();
    drawLegacyBleedGateLayer(early.graphics, layerInput(maze, 1000 + SWITCH_GUIDE.firstDelayMs - 10));
    const showing = record();
    drawLegacyBleedGateLayer(showing.graphics, layerInput(maze, 1000 + SWITCH_GUIDE.firstDelayMs + 1000));
    expect(showing.log.length).toBeGreaterThan(early.log.length + 10);
    // Lit: no halo, no line.
    syncLegacyBleedGatePassOver(maze, { x: 8, y: 10 }, [], 60000);
    const lit = record();
    drawLegacyBleedGateLayer(lit.graphics, layerInput(maze, 60000 + 3000));
    expect(lit.log.some((c) => c.includes(`,${SWITCH_ASLEEP_COLOR},`))).toBe(false);
  });

  test('scene layer: beams only when the caller passes them (play), drawn first', () => {
    const maze = mazeWith([gate(8, 10, 'horizontal', 20)]);
    syncLegacyBleedGatePassOver(maze, { x: 8, y: 10 }, [], 0);
    const without = record();
    drawLegacyBleedGateLayer(without.graphics, layerInput(maze, 300));
    const withBeams = record();
    drawLegacyBleedGateLayer(withBeams.graphics, layerInput(maze, 300, { beams: { colour: 0xabcdef, devicePixelRatio: 2 } }));
    const extra = withBeams.log.length - without.log.length;
    expect(extra).toBeGreaterThan(0);
    expect(withBeams.log.slice(extra)).toEqual(without.log);
  });

  test('redraw demand: asleep halo in full motion; in Reduce Motion only inside a guide showing; beams while they run', () => {
    const maze = mazeWith([gate(8, 10, 'horizontal', 20)]);
    expect(hasLegacyBleedGateLayerMotion(maze, 0, false)).toBe(true);
    expect(hasLegacyBleedGateLayerMotion(maze, 0, true)).toBe(false);
    noteSwitchSeen(maze.bleedGates, maze.bleedGates[0]!, 0);
    expect(hasLegacyBleedGateLayerMotion(maze, SWITCH_GUIDE.firstDelayMs + 500, true)).toBe(true);
    expect(hasLegacyBleedGateLayerMotion(maze, SWITCH_GUIDE.firstDelayMs + 10000, true)).toBe(false);
    syncLegacyBleedGatePassOver(maze, { x: 8, y: 10 }, [], 20000);
    expect(hasLegacyBleedGateLayerMotion(maze, 20500, true)).toBe(true);
    expect(hasLegacyBleedGateLayerMotion(maze, 20000 + SWITCH_BEAM_MAX_SPAN_MS + 1, false)).toBe(false);
    expect(hasLegacyBleedGateLayerMotion({ width: 3, height: 3, grid: [] }, 0, false)).toBe(false);
  });
});

describe('find-me ping scaled by the board (first ping stays at 5 s)', () => {
  test('small boards unchanged, 43 short side ~4.8 s and +30%, 65+ 3.0 s and +60%', () => {
    expect(resolvePlayerLocatorPingScale(17, 39)).toEqual({ repeatMs: PLAYER_LOCATOR.idleRepeatMs, travelScale: 1 });
    const mid = resolvePlayerLocatorPingScale(43, 95);
    expect(mid.repeatMs).toBeGreaterThanOrEqual(4700);
    expect(mid.repeatMs).toBeLessThanOrEqual(4800);
    expect(mid.travelScale).toBeCloseTo(1.3, 6);
    expect(resolvePlayerLocatorPingScale(65, 140)).toEqual({ repeatMs: PLAYER_LOCATOR_PING_SCALE.bigRepeatMs, travelScale: 1.6 });
    expect(resolvePlayerLocatorPingScale(120, 260)).toEqual({ repeatMs: 3000, travelScale: 1.6 });
    // By the short side, whichever way round.
    expect(resolveBoardGrowth(95, 43)).toBe(resolveBoardGrowth(43, 95));
    expect(resolveBoardGrowth(Number.NaN, 10)).toBe(0);
  });

  test('the same board hands back the same frozen answer (no allocation per frame)', () => {
    const a = resolvePlayerLocatorPingScale(51, 111);
    expect(resolvePlayerLocatorPingScale(51, 111)).toBe(a);
    expect(Object.isFrozen(a)).toBe(true);
  });

  test('the scheduler: first ping at idleMs, repeats at the passed period; Reduce Motion never starts one', () => {
    const s = new PlayerLocatorState();
    s.update(0, true, 3, 3, false, 3000);
    s.update(PLAYER_LOCATOR.idleMs, true, 3, 3, false, 3000);
    expect(s.activePingStartMs).toBe(PLAYER_LOCATOR.idleMs);
    s.update(PLAYER_LOCATOR.idleMs + 2990, true, 3, 3, false, 3000);
    expect(s.activePingStartMs).toBe(-1);
    s.update(PLAYER_LOCATOR.idleMs + 3000, true, 3, 3, false, 3000);
    expect(s.activePingStartMs).toBe(PLAYER_LOCATOR.idleMs + 3000);
    const bad = new PlayerLocatorState();
    bad.update(0, true, 0, 0, false, Number.NaN);
    bad.update(PLAYER_LOCATOR.idleMs, true, 0, 0, false, Number.NaN);
    bad.update(PLAYER_LOCATOR.idleMs + 3000, true, 0, 0, false, Number.NaN);
    expect(bad.activePingStartMs).toBe(-1);
    // An invalid period falls back to today's 6.5 s.
    bad.update(PLAYER_LOCATOR.idleMs + PLAYER_LOCATOR.idleRepeatMs, true, 0, 0, false, Number.NaN);
    expect(bad.activePingStartMs).toBe(PLAYER_LOCATOR.idleMs + PLAYER_LOCATOR.idleRepeatMs);
    const reduced = new PlayerLocatorState();
    reduced.update(0, true, 0, 0, true, 3000);
    reduced.update(PLAYER_LOCATOR.idleMs + 3000, true, 0, 0, true, 3000);
    expect(reduced.activePingStartMs).toBe(-1);
  });

  test('the reach scale reaches the live Spark skin (not just the unused locator draw)', () => {
    expect(resolveScaledPingTravel(10, 1.6)).toBe(16);
    expect(resolveScaledPingTravel(10, undefined)).toBe(10);
    expect(resolveScaledPingTravel(10, 0)).toBe(10);
    const reach = (pingTravelScale?: number) => {
      let max = 0;
      const g = {
        lineStyle: () => g, fillStyle: () => g, beginPath: () => g, closePath: () => g, strokePath: () => g, fillPath: () => g,
        moveTo: (x: number, y: number) => { max = Math.max(max, Math.hypot(x - 100, y - 200)); return g; },
        lineTo: (x: number, y: number) => { max = Math.max(max, Math.hypot(x - 100, y - 200)); return g; }
      } as unknown as SparkGraphics;
      const frame = resolveSparkFrame({ centerX: 100, centerY: 200, tileSize: 10, devicePixelRatio: 3, timeMs: 0, reducedMotion: true, angle: 0, motionAmount: 0 }, createSparkFrame());
      drawSparkPlayer(g, frame, {
        tileSize: 10, devicePixelRatio: 3, alpha: 1, timeMs: 900, material: resolveSparkMaterial(null, 0, true, createSparkMaterial()),
        pingStartMs: 0, reducedMotion: false, ...(pingTravelScale === undefined ? {} : { pingTravelScale })
      });
      return max;
    };
    expect(reach(1.6)).toBeGreaterThan(reach() * 1.2);
    expect(reach(1)).toBeCloseTo(reach(), 6);
  });
});

describe('edge coach: the pill only, no dotted ring', () => {
  test('the Switch and wrap coaches drop the ring; every other coach keeps it', () => {
    expect(resolveFirstTimeCard('mechanic.switch').coach).toMatchObject({ label: 'Open edge', ring: 'none' });
    expect(resolveFirstTimeCard('mechanic.wrap').coach?.ring).toBe('none');
    for (const card of LEGACY_FIRST_TIME_CARDS) {
      if (card.coach && card.id !== 'mechanic.switch' && card.id !== 'mechanic.wrap') expect(card.coach.ring).toBe('dotted');
    }
  });
});
