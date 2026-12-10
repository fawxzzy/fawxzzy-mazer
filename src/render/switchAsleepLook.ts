// The ASLEEP Switch (not yet walked on), Zac's pick 2026-12-09 (decisions 12 B + F3 D): on a big board the pale plate is
// easy to miss, so it draws attention to itself two ways.
//
//   Halo (always): a soft tile-shaped glow hugging the plate that slowly swells and fades.
//   Guide line (now and then): a faint line from the Switch to the two board-edge openings it will make, with small signals
//       running out along it. It shows for 2 s (fades included), first once the Switch has been fully on screen for 6 s, then
//       again every 45 s while the Switch is still asleep. It stops for good once the Switch is lit (only asleep Switches are
//       painted). The guide clock only runs while the board is in play: it holds while an overlay, a menu or a key pick-up fly
//       is up (noteSwitchGuideHold), so a showing never passes unseen behind the pause sheet and a slot is never burned there.
//
// Rules this module keeps:
//   - Sizes are SCREEN px (clamped), not tile fractions, so a ~6 px tile on a huge phone board still carries a visible glow.
//   - Cost: no per-frame allocation and no Graphics of its own. It draws into the dynamic board graphics the Switch's own
//     marks are repainted in (bleedGateSceneLayer.ts): 10 calls per asleep Switch for the halo, plus the line while it shows.
//   - Reduce Motion: a still halo; the line is still (no moving signals) and shows in the same windows. Never a loop.
//   - Distinct from the LIT Switch (round cyan rings, dark floor) by SHAPE (tile outline) and colour (pale mint-white), and
//     from the key sonar (key-shaped, gold) by shape, colour and cadence.
//
// The guide schedule keeps a tiny "first seen" record per maze (keyed by the maze's gates array, like the lit state in
// legacyBleedGateState.ts), so a new level starts fresh. Pure otherwise: no Phaser, DOM, randomness or wall clock (the caller
// passes the scene clock).

import type { LegacyBleedGate } from '../legacy-runtime/legacyBleedGateState';
import { BLEED_GATE_TILE_BRACKET } from './palette';

/** Pale mint-white (the gate's own bracket tone): the sleeping plate's family, so it reads as "this tile", not as the lit cyan. */
export const SWITCH_ASLEEP_COLOR = BLEED_GATE_TILE_BRACKET;

export const SWITCH_ASLEEP = Object.freeze({
  halo: Object.freeze({
    periodMs: 2600,
    /** Reach past the tile edge in screen px: a share of the tile, clamped so a 6 px tile still glows. */
    reachShareOfTile: 0.6,
    minReachPx: 8,
    maxReachPx: 18,
    steps: 5,
    /** Alpha of each stacked stroke at the breath's peak (they add up toward the tile). */
    stepAlpha: 0.22,
    /** The halo swings between this share of its peak and all of it. */
    swing: 0.12,
    /** Still (Reduce Motion) share of the peak. */
    staticShare: 0.7
  }),
  line: Object.freeze({
    periodMs: 2400,
    /** The faint line, Switch to opening. */
    lineAlpha: 0.5,
    minLinePx: 1.5,
    maxLinePx: 2.5,
    /** Signals that run out of the tile, per side, staggered evenly over the period. */
    packetsPerSide: 3,
    /** Signal length and head size in screen px. */
    packetLengthPx: 14,
    minPacketPx: 3.5,
    packetPeakAlpha: 0.95,
    /** A signal fades with distance down to this share. */
    endFade: 0.25,
    /** The openings it will make: the border cell outlined, pulsing. */
    mouthAlpha: 0.7
  })
});

/** When the guide line shows (scene clock, ms). */
export const SWITCH_GUIDE = Object.freeze({
  /** The Switch must have been fully on screen this long before the first line. */
  firstDelayMs: 6000,
  /** Then again this often while it is still asleep. */
  periodMs: 45000,
  /** One showing, start to end, fades included (Zac's pick: 2 s). */
  showMs: 2000,
  fadeInMs: 300,
  fadeOutMs: 500,
  /** A Switch counts as "on screen" once its fade-in (icon reveal) is at least this far along. */
  seenAlpha: 0.95
});

const clamp = (value: number, lo: number, hi: number): number => Math.max(lo, Math.min(hi, value));

/** Halo reach past the tile edge, screen px. */
export const resolveSwitchHaloReachPx = (tileSize: number): number => {
  const h = SWITCH_ASLEEP.halo;
  return clamp(tileSize * h.reachShareOfTile, h.minReachPx, h.maxReachPx);
};

/** 0..1 breath: `swing` at the trough, 1 at the peak (smooth, periodic). Reduce Motion: the still share. */
export const resolveSwitchHaloBreath = (nowMs: number, reducedMotion: boolean): number => {
  const h = SWITCH_ASLEEP.halo;
  if (reducedMotion) return h.staticShare;
  const wave = 0.5 - (0.5 * Math.cos((nowMs / h.periodMs) * Math.PI * 2));
  return h.swing + ((1 - h.swing) * wave);
};

/** Run-out position of line signal `index` of `count` at `nowMs`: 0 = at the Switch, 1 = at the opening. */
export const resolveSwitchGuidePacketProgress = (nowMs: number, index: number, count: number): number => {
  const period = SWITCH_ASLEEP.line.periodMs;
  return ((((nowMs / period) + (index / count)) % 1) + 1) % 1;
};

export const resolveSwitchGuideLineWidthPx = (tileSize: number): number => (
  clamp(tileSize * 0.1, SWITCH_ASLEEP.line.minLinePx, SWITCH_ASLEEP.line.maxLinePx)
);
export const resolveSwitchGuidePacketPx = (tileSize: number): number => clamp(tileSize * 0.3, SWITCH_ASLEEP.line.minPacketPx, 5);

/** Pulse of the opening's outline: brightest once per period, as the lead signal arrives, then decaying. */
export const resolveSwitchGuideMouthPulse = (nowMs: number): number => {
  const period = SWITCH_ASLEEP.line.periodMs;
  const phase = (((nowMs / period) % 1) + 1) % 1;
  return (1 - phase) ** 3;
};

// ---- guide schedule ---------------------------------------------------------------------------------------------------

/** 0..1 strength of the guide line `sinceSeenMs` after the Switch was first fully on screen (0 = not showing). */
export const resolveSwitchGuideEnvelope = (sinceSeenMs: number): number => {
  const g = SWITCH_GUIDE;
  const t = sinceSeenMs - g.firstDelayMs;
  if (!Number.isFinite(t) || t < 0) return 0;
  const local = t % g.periodMs;
  if (local >= g.showMs) return 0;
  const fadeIn = Math.min(1, local / g.fadeInMs);
  const fadeOut = Math.min(1, (g.showMs - local) / g.fadeOutMs);
  return Math.max(0, Math.min(fadeIn, fadeOut));
};

/** Milliseconds from first sight until showing number `n` (0-based) starts. */
export const resolveSwitchGuideStartMs = (n: number): number => SWITCH_GUIDE.firstDelayMs + (n * SWITCH_GUIDE.periodMs);

const sightings = new WeakMap<readonly LegacyBleedGate[], Map<number, number>>();
/** Per maze: the guide clock's held time so far (ms) and the start of the current hold (null = running). */
const holds = new WeakMap<readonly LegacyBleedGate[], { heldMs: number; since: number | null }>();
/** Per maze and Switch: the held time already spent when it was first seen (held time before that does not count). */
const heldAtSighting = new WeakMap<readonly LegacyBleedGate[], Map<number, number>>();

// Numeric cell key (no string built per frame); boards are far under 65536 tiles a side.
const cellKey = (gate: Pick<LegacyBleedGate, 'x' | 'y'>): number => (gate.y * 65536) + gate.x;

/** Total held time of this maze's guide clock up to `nowMs` (the current hold included). */
const heldTotalMs = (gates: readonly LegacyBleedGate[], nowMs: number): number => {
  const hold = holds.get(gates);
  if (hold === undefined) return 0;
  return hold.heldMs + (hold.since === null ? 0 : Math.max(0, nowMs - hold.since));
};

/**
 * Holds (`held` true) or runs this maze's guide clock. The scene calls it every frame: held while an overlay, a menu or a
 * dropdown is open, or a key pick-up fly is running. While held the guide clock stands still, so no showing starts and no
 * slot passes; the next showing comes after the same amount of PLAY time. No allocation once the maze has a record.
 */
export const noteSwitchGuideHold = (gates: readonly LegacyBleedGate[], nowMs: number, held: boolean): void => {
  let hold = holds.get(gates);
  if (!held) {
    if (hold !== undefined && hold.since !== null) {
      hold.heldMs += Math.max(0, nowMs - hold.since);
      hold.since = null;
    }
    return;
  }
  if (hold === undefined) {
    hold = { heldMs: 0, since: null };
    holds.set(gates, hold);
  }
  if (hold.since === null) hold.since = nowMs;
};

/** True while this maze's guide clock is held (noteSwitchGuideHold). */
export const isSwitchGuideHeld = (gates: readonly LegacyBleedGate[]): boolean => (holds.get(gates)?.since ?? null) !== null;

/**
 * When (scene clock) this Switch was first seen fully on screen on this maze; recorded on the first call. Keyed by the maze's
 * gates array, so a spread copy of the maze shares it and a new maze (the next level) starts fresh.
 */
export const noteSwitchSeen = (gates: readonly LegacyBleedGate[], gate: Pick<LegacyBleedGate, 'x' | 'y'>, nowMs: number): number => {
  let seen = sightings.get(gates);
  if (seen === undefined) {
    seen = new Map();
    sightings.set(gates, seen);
  }
  const key = cellKey(gate);
  const known = seen.get(key);
  if (known !== undefined) return known;
  seen.set(key, nowMs);
  let baseline = heldAtSighting.get(gates);
  if (baseline === undefined) {
    baseline = new Map();
    heldAtSighting.set(gates, baseline);
  }
  baseline.set(key, heldTotalMs(gates, nowMs));
  return nowMs;
};

/**
 * PLAY time (guide clock) since this Switch was first seen: the scene time since then minus the time the clock was held
 * since then. Null when it was never seen. Feed it to resolveSwitchGuideEnvelope.
 */
export const resolveSwitchGuideSinceSeenMs = (
  gates: readonly LegacyBleedGate[],
  gate: Pick<LegacyBleedGate, 'x' | 'y'>,
  nowMs: number
): number | null => {
  const seenAt = readSwitchSeenAtMs(gates, gate);
  if (seenAt === null) return null;
  const held = heldTotalMs(gates, nowMs) - (heldAtSighting.get(gates)?.get(cellKey(gate)) ?? 0);
  return Math.max(0, nowMs - seenAt - held);
};

/** The first-seen time already recorded for this Switch, or null (never records). */
export const readSwitchSeenAtMs = (gates: readonly LegacyBleedGate[], gate: Pick<LegacyBleedGate, 'x' | 'y'>): number | null => (
  sightings.get(gates)?.get(cellKey(gate)) ?? null
);

// ---- painter ----------------------------------------------------------------------------------------------------------

/** The slice of Phaser.GameObjects.Graphics the painter uses (narrow so tests can record calls). */
export interface SwitchAsleepGraphics {
  lineStyle(width: number, color: number, alpha?: number): unknown;
  strokeRoundedRect(x: number, y: number, width: number, height: number, radius: number): unknown;
  strokeRect(x: number, y: number, width: number, height: number): unknown;
  beginPath(): unknown;
  strokePath(): unknown;
  moveTo(x: number, y: number): unknown;
  lineTo(x: number, y: number): unknown;
  fillStyle(color: number, alpha?: number): unknown;
  fillRect(x: number, y: number, width: number, height: number): unknown;
}

export interface SwitchAsleepPaintInput {
  /** The Switch's cell rect, css px (the same rounded rect its chevrons use). */
  rect: { x: number; y: number; width: number; height: number };
  axis: LegacyBleedGate['axis'];
  /** The gate's opening line: the row (horizontal axis) or column (vertical axis) of its two board-edge openings. */
  line: number;
  tileSize: number;
  nowMs: number;
  reducedMotion: boolean;
  /** Per-Switch fade (the icon-reveal beam contact), 0..1. */
  alpha: number;
  /** The board's rect, css px: the line runs to its edges. */
  board: { left: number; top: number; right: number; bottom: number };
  /** 0..1 strength of the guide line right now (resolveSwitchGuideEnvelope; 0 = not showing). */
  guide: number;
}

/** The two Graphics calls the halo uses (Phaser Graphics and the icon registry's IconGraphics both have them). */
export type SwitchHaloGraphics = Pick<SwitchAsleepGraphics, 'lineStyle' | 'strokeRoundedRect'>;

export interface SwitchHaloInput {
  /** The plate the halo rings, css px. */
  rect: { x: number; y: number; width: number; height: number };
  tileSize: number;
  nowMs: number;
  reducedMotion: boolean;
  alpha: number;
  /** Reach past the plate edge; default the board's (resolveSwitchHaloReachPx). Icons pass their own share of the badge. */
  reachPx?: number;
  /** Plate corner radius; default the board tile's (0.22 of the tile). A round icon plate passes half its width. */
  cornerPx?: number;
}

/**
 * The asleep Switch's halo: nested strokes from the plate edge outward, stroke i covering [0, reach * (i + 1) / steps]
 * past the edge, so the glow falls off. ONE painter for the board (drawSwitchAsleep) and the Guide / notice / coach icon
 * (mechanicIcons drawSwitchGlyph, still).
 */
export const drawSwitchHalo = (g: SwitchHaloGraphics, input: SwitchHaloInput): void => {
  const { rect, tileSize } = input;
  const h = SWITCH_ASLEEP.halo;
  const reach = input.reachPx ?? resolveSwitchHaloReachPx(tileSize);
  const corner = input.cornerPx ?? (tileSize * 0.22);
  const a = h.stepAlpha * resolveSwitchHaloBreath(input.nowMs, input.reducedMotion) * input.alpha;
  if (a <= 0.004 || reach <= 0) return;
  for (let i = h.steps - 1; i >= 0; i -= 1) {
    const e = (reach * (i + 1)) / h.steps;
    g.lineStyle(e, SWITCH_ASLEEP_COLOR, a);
    g.strokeRoundedRect(rect.x - (e / 2), rect.y - (e / 2), rect.width + e, rect.height + e, corner + (e / 2));
  }
};

const pt = { x: 0, y: 0 };

/** Point at distance `d` along the two-leg route start -> corner -> end, written into `pt`. */
const pointAlong = (sx: number, sy: number, kx: number, ky: number, ex: number, ey: number, d: number): void => {
  const l1 = Math.hypot(kx - sx, ky - sy);
  if (d <= l1 && l1 > 0) {
    pt.x = sx + ((kx - sx) * (d / l1));
    pt.y = sy + ((ky - sy) * (d / l1));
    return;
  }
  const l2 = Math.hypot(ex - kx, ey - ky);
  const t = l2 > 0 ? Math.min(1, (d - l1) / l2) : 1;
  pt.x = kx + ((ex - kx) * t);
  pt.y = ky + ((ey - ky) * t);
};

// From the Switch, a guide line to each of the two board-edge openings it will make: along the Switch's cross direction to
// the opening's line, then out along that line to the edge. A guide only (the real path winds); signals run out along it.
const paintGuideLine = (g: SwitchAsleepGraphics, input: SwitchAsleepPaintInput, alpha: number): void => {
  const { rect, tileSize, board, axis, line } = input;
  const l = SWITCH_ASLEEP.line;
  const cx = rect.x + (rect.width / 2);
  const cy = rect.y + (rect.height / 2);
  const horizontal = axis === 'horizontal';
  const width = resolveSwitchGuideLineWidthPx(tileSize);
  // The opening line's centre (a row for a horizontal Switch, a column for a vertical one).
  const lineCoord = horizontal ? board.top + ((line + 0.5) * tileSize) : board.left + ((line + 0.5) * tileSize);
  const kx = horizontal ? cx : lineCoord;
  const ky = horizontal ? lineCoord : cy;
  const head = resolveSwitchGuidePacketPx(tileSize);
  const tailLen = Math.max(l.packetLengthPx, head * 3);
  const mouth = input.reducedMotion ? 0.5 : resolveSwitchGuideMouthPulse(input.nowMs);
  const l1 = Math.hypot(kx - cx, ky - cy);
  for (let side = 0; side < 2; side += 1) {
    // End points: the openings' centres (the first and last cells of the opening line).
    const ex = horizontal ? (side === 0 ? board.left + (tileSize / 2) : board.right - (tileSize / 2)) : lineCoord;
    const ey = horizontal ? lineCoord : (side === 0 ? board.top + (tileSize / 2) : board.bottom - (tileSize / 2));
    g.lineStyle(width, SWITCH_ASLEEP_COLOR, l.lineAlpha * alpha);
    g.beginPath();
    g.moveTo(cx, cy);
    g.lineTo(kx, ky);
    g.lineTo(ex, ey);
    g.strokePath();
    if (mouth > 0.02) {
      g.lineStyle(Math.max(1, width), SWITCH_ASLEEP_COLOR, l.mouthAlpha * mouth * alpha);
      g.strokeRect(ex - (tileSize / 2), ey - (tileSize / 2), tileSize, tileSize);
    }
    if (input.reducedMotion) continue;
    const total = l1 + Math.hypot(ex - kx, ey - ky);
    if (total <= 0) continue;
    for (let i = 0; i < l.packetsPerSide; i += 1) {
      const p = resolveSwitchGuidePacketProgress(input.nowMs, i, l.packetsPerSide);
      const a = l.packetPeakAlpha * (1 - ((1 - l.endFade) * p)) * (p < 0.08 ? p / 0.08 : 1) * alpha;
      if (a <= 0.02) continue;
      const d = p * total;
      const dTail = Math.max(0, d - tailLen);
      g.lineStyle(Math.max(1.5, width * 1.4), SWITCH_ASLEEP_COLOR, a);
      g.beginPath();
      pointAlong(cx, cy, kx, ky, ex, ey, dTail);
      g.moveTo(pt.x, pt.y);
      if (dTail < l1 && d > l1) g.lineTo(kx, ky);
      pointAlong(cx, cy, kx, ky, ex, ey, d);
      g.lineTo(pt.x, pt.y);
      g.strokePath();
      g.fillStyle(SWITCH_ASLEEP_COLOR, a);
      g.fillRect(pt.x - (head / 2), pt.y - (head / 2), head, head);
    }
  }
};

/** Paints ONE asleep Switch's halo, and its guide line while `guide` > 0. Returns true when it drew. */
export const drawSwitchAsleep = (g: SwitchAsleepGraphics, input: SwitchAsleepPaintInput): boolean => {
  if (input.alpha <= 0) return false;
  drawSwitchHalo(g, input);
  if (input.guide > 0.01) paintGuideLine(g, input, input.alpha * Math.min(1, input.guide));
  return true;
};
