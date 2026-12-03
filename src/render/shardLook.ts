/**
 * Shard look v1 (H8 UI): the numbers and the pure geometry behind the shard visuals Zac picked on the
 * 2026-11-26 options page (docs/playbook-notes/2026-11-26-mazer-shards-ui-v1.md).
 *
 *  - Gem: look "A Gem", made sharper. A brilliant-cut rhombus whose girdle sits high, split into four
 *    flat facets (light upper-left to dark lower-right), a hard dark keyline and one bright sliver on
 *    the lit edge. The facet tones are mixes of the shard TONE toward `text.primary` and `bg.canvas`.
 *  - Tone (2026-12-01, Zac: "make the shard the rainbow shifting color and all of its connected color
 *    materials"): `resolveShardTone` drifts the hue round the whole wheel once per 2 x loop.drift, at
 *    the brightness (relative luminance) of the old gold `semantic.reward`, starting AT that gold. Frozen
 *    at gold under reduced motion. Everything that belongs to the shard reads the same tone in a frame:
 *    the gems, the next-gem ping, the collect pop, the gather flight, the burst, the dotted cage ring, the
 *    HUD gems and missing-gem dots, the coach ring and the shard notice accent. The end star keeps its own
 *    colours.
 *  - Next-gem ping: a thin gem outline in the tone grows out of the next gem and fades, once per breath.
 *  - Locked end star: a dotted cage ring (the shard tone) that turns while the star holds still,
 *    and a star-shaped ping that travels INWARD into the star. On unlock the cage fades out, the ping
 *    goes back to the beacon's outward ping and the star spins again.
 *  - Unlock moment: the gathered gems fly into the star one after another, a star-dust burst, then the
 *    in-flow notice.
 *  - Reduced motion: no turn, no ping, no flight, no burst. The cage is drawn still and the unlock is a
 *    crossfade, so every state keeps the same meaning.
 *
 * Every duration is a motion token (motionScale.ts); the cage turn and the ping reuse the goal star's
 * and the beacon's own constants. Pure: no Phaser, DOM, randomness or wall clock.
 */
import { GOAL_BEACON } from './goalBeacon';
import { GOAL_STAR_SPIN } from './goalStarSpin';
import { MOTION_DURATION_MS, MOTION_EASING, MOTION_LOOP_MS, MOTION_REDUCED_MS } from './motionScale';
import { TWIN_STARS } from './endpointTileSkins';
import { mixColor } from './boardTileStyle';
import { drawKeyGlyph, resolveKeyGlyphReach, resolveKeyGlyphShape } from './keyGlyph';
import { resolveShardGlyphVariant, type ShardGlyphVariant } from './shardGlyphVariant';
import { phaserMaterialAliases } from '../theme/tokens';

export const SHARD_LOOK = Object.freeze({
  gem: Object.freeze({
    /** Half-height and half-width of the gem, as shares of the tile. Taller than wide: a sharp crystal. */
    halfHeightOfTile: 0.4,
    halfWidthOfTile: 0.27,
    /** The girdle (widest line) sits this far ABOVE the centre, as a share of the half-height: a high crown. */
    girdleRise: 0.22,
    /** Facet tones: mix of the gold toward white (lit) or toward the board void (shade). */
    litMix: 0.55,
    sideMix: 0.18,
    shadeMix: 0.42,
    /** The bright sliver on the lit edge: alpha of text.primary. */
    sliverAlpha: 0.85,
    /** Later shards (not next in order) are drawn at this alpha so the order reads at a glance. */
    laterAlpha: 0.55,
    /** The next shard breathes between these scales, one cycle per loop.blink. */
    breatheMin: 0.92,
    breatheMax: 1.08,
    breathePeriodMs: MOTION_LOOP_MS.blink
  }),
  /** The next gem's mini ping: a gem outline growing from `fromScale` to `toScale` of the gem while it fades. */
  ping: Object.freeze({
    periodMs: MOTION_LOOP_MS.blink,
    /** Share of the period the ring is visible (it leaves at the breath's peak). */
    durationShare: 0.6,
    fromScale: 1.0,
    toScale: 1.9,
    peakAlpha: 0.75,
    strokeCss: 1
  }),
  /** One full trip round the hue wheel takes this long (2 x loop.drift: slow enough to read as a shimmer). */
  tone: Object.freeze({
    periodMs: MOTION_LOOP_MS.drift * 2,
    /** Hue steps per trip (one per degree); the tone is quantised so each step is computed once. */
    steps: 360
  }),
  /** The HUD pill fades out over this long once the burst is done (it has nothing left to count). */
  hud: Object.freeze({
    fadeMs: MOTION_DURATION_MS.slow
  }),
  cage: Object.freeze({
    /** Ring radius as a share of the tile (the star's tips sit at 0.35). */
    radiusOfTile: 0.6,
    dots: 12,
    dotRadiusOfTile: 0.05,
    minDotRadiusCss: 1,
    /** The ring turns twice as fast as the star does when free, so the turn reads on a still star. */
    periodMs: GOAL_STAR_SPIN.periodMs / 2,
    alpha: 0.92,
    /** The locked star is drawn at this opacity (dim, caged). */
    lockedStarOpacity: 0.62
  }),
  inwardPing: Object.freeze({
    periodMs: GOAL_BEACON.pingPeriodMs,
    durationMs: GOAL_BEACON.pingDurationMs,
    strokeCss: GOAL_BEACON.pingStrokeCss,
    peakAlpha: GOAL_BEACON.pingPeakAlpha,
    /** Starts at this multiple of the cage radius and closes to the star's tip radius. */
    startOfCage: 1.9,
    endOfTile: 0.35,
    innerShare: TWIN_STARS.pingInnerShare
  }),
  collect: Object.freeze({
    popMs: MOTION_DURATION_MS.base,
    popScale: 1.6
  }),
  gather: Object.freeze({
    staggerMs: MOTION_DURATION_MS.fast,
    flightMs: MOTION_DURATION_MS.reveal,
    /** Gems past this many share the last launch slot, so a long level never stalls the unlock. */
    maxStaggered: 8,
    /** Each flight bows sideways by up to this share of its length, alternating sides. */
    bow: 0.18,
    /** Gem scale at landing (it shrinks into the star). */
    landScale: 0.45
  }),
  burst: Object.freeze({
    ms: MOTION_DURATION_MS.long,
    sparks: 6,
    travelOfTile: 0.95,
    sparkRadiusOfTile: 0.16
  }),
  reducedCrossfadeMs: MOTION_REDUCED_MS.crossfade
});

/** Goal-hidden-while-locked toggle (Zac's open question; default decision). Flip to `true` to keep the
 * beacon halo and its outward ping while the star is caged. */
export const SHARD_LOCKED_GOAL_BEACON_VISIBLE = false;

export interface ShardPoint { readonly x: number; readonly y: number }

/** The gem's five key points about (cx, cy): top, right, bottom, left and the girdle centre. */
export interface ShardGemGeometry {
  readonly top: ShardPoint;
  readonly right: ShardPoint;
  readonly bottom: ShardPoint;
  readonly left: ShardPoint;
  readonly centre: ShardPoint;
}

export const resolveShardGemGeometry = (cx: number, cy: number, halfHeight: number, halfWidth: number): ShardGemGeometry => {
  const girdleY = cy - (halfHeight * SHARD_LOOK.gem.girdleRise);
  return {
    top: { x: cx, y: cy - halfHeight },
    right: { x: cx + halfWidth, y: girdleY },
    bottom: { x: cx, y: cy + halfHeight },
    left: { x: cx - halfWidth, y: girdleY },
    centre: { x: cx, y: girdleY }
  };
};

/** The four facets, lit to shade: upper-left, upper-right, lower-left, lower-right. */
export const resolveShardGemFacets = (g: ShardGemGeometry): readonly (readonly ShardPoint[])[] => [
  [g.top, g.centre, g.left],
  [g.top, g.right, g.centre],
  [g.left, g.centre, g.bottom],
  [g.centre, g.right, g.bottom]
];

/** The bright sliver just inside the lit upper-left edge. */
export const resolveShardGemSliver = (g: ShardGemGeometry): readonly ShardPoint[] => {
  const along = (a: ShardPoint, b: ShardPoint, t: number): ShardPoint => ({ x: a.x + ((b.x - a.x) * t), y: a.y + ((b.y - a.y) * t) });
  const inner = along(g.top, g.centre, 0.3);
  return [along(g.top, g.left, 0.08), along(g.top, g.left, 0.78), along(inner, g.left, 0.5)];
};

/** Points evenly spaced along the gem outline (a dotted "missing" gem). */
export const resolveShardGemOutlineDots = (g: ShardGemGeometry, perEdge: number): ShardPoint[] => {
  const ring = [g.top, g.right, g.bottom, g.left];
  const out: ShardPoint[] = [];
  const steps = Math.max(1, Math.floor(perEdge));
  for (let edge = 0; edge < 4; edge += 1) {
    const a = ring[edge]!;
    const b = ring[(edge + 1) % 4]!;
    for (let i = 0; i < steps; i += 1) {
      const t = i / steps;
      out.push({ x: a.x + ((b.x - a.x) * t), y: a.y + ((b.y - a.y) * t) });
    }
  }
  return out;
};

const wrap = (value: number, period: number): number => ((value % period) + period) % period;

/** Breath scale of the next shard; 1 under reduced motion. */
export const resolveShardBreathScale = (timeMs: number, reducedMotion: boolean): number => {
  if (reducedMotion || !Number.isFinite(timeMs)) return 1;
  const k = SHARD_LOOK.gem;
  const wave = (1 - Math.cos((wrap(timeMs, k.breathePeriodMs) / k.breathePeriodMs) * Math.PI * 2)) / 2;
  return k.breatheMin + ((k.breatheMax - k.breatheMin) * wave);
};

/**
 * Board fit (2026-12-02, Zac: "whatever key or shard we use needs to be centred in the tiles and not overlapping over
 * any edges"). The glyph is drawn about the tile centre, but the visible floor is smaller than the tile: a corridor
 * tile loses a lit rim and an inner shadow band on each closed side and a dead end is capped by a semicircle, so the
 * clean floor is a strip (and a disc at a dead end) only about 0.33 of a tile from the centre (measured on a 24.5 px
 * tile at DPR 3, 2026-12-02). The old box (0.8 tile tall, then x1.08 breathing and a keyline) reached the walls. The
 * outer edge of the glyph at its biggest breath, keyline included, now stays inside `reachOfTile`.
 */
export const SHARD_BOARD_FIT = Object.freeze({
  /** Outermost reach from the tile centre (peak breath + keyline), as a share of the tile: a hair inside the 0.33 floor. */
  reachOfTile: 0.31,
  /** The keyline on a board tile: this share of the tile, never thicker than the hairline nor thinner than the min. */
  keylineOfTile: 0.035,
  keylineMinCss: 0.5,
  /** The ping ring grows until its outer edge reaches this share of the tile (inside the cell), then stops. */
  pingReachOfTile: 0.47
});

export interface ShardBoardGlyph {
  readonly halfHeight: number;
  readonly halfWidth: number;
  readonly keylinePx: number;
  /** The silhouette's farthest point from the centre, per unit of half-height (1 for the gem). */
  readonly unitReach: number;
}

/** Pure: the box the glyph is drawn in on a board tile of `tile` css px, fitted so it stays inside the floor. */
export const resolveShardBoardGlyph = (
  tile: number,
  variant: ShardGlyphVariant = resolveShardGlyphVariant(),
  hairline: number = 1,
  /** Preview looks (keyLook.ts): a smaller reach (the plate). Defaults are the production fit. */
  fit: { readonly reachOfTile?: number } = {}
): ShardBoardGlyph => {
  const g = SHARD_LOOK.gem;
  const ratio = g.halfWidthOfTile / g.halfHeightOfTile;
  const size = Number.isFinite(tile) && tile > 0 ? tile : 0;
  const keylinePx = Math.min(hairline, Math.max(SHARD_BOARD_FIT.keylineMinCss, size * SHARD_BOARD_FIT.keylineOfTile));
  const unitReach = variant === 'gem' ? Math.max(1, Math.hypot(ratio, g.girdleRise)) : resolveKeyGlyphReach(variant, ratio, g.girdleRise);
  const room = (size * (fit.reachOfTile ?? SHARD_BOARD_FIT.reachOfTile)) - (keylinePx * 1.6);
  const fitted = room / (unitReach * g.breatheMax);
  const halfHeight = Math.max(0, Math.min(size * g.halfHeightOfTile, fitted));
  return { halfHeight, halfWidth: halfHeight * ratio, keylinePx, unitReach };
};

/**
 * The ping's scale on a fitted board glyph: `scale` (from `resolveShardPing`, `fromScale`..`toScale`) squeezed so the
 * ring's outer edge never leaves the tile cell. Never larger than `scale`.
 */
export const resolveShardBoardPingScale = (scale: number, tile: number, glyph: ShardBoardGlyph): number => {
  const k = SHARD_LOOK.ping;
  const reach = glyph.halfHeight * glyph.unitReach;
  if (!(reach > 0) || !(tile > 0)) return scale;
  const cap = Math.max(k.fromScale, ((tile * SHARD_BOARD_FIT.pingReachOfTile) - (k.strokeCss / 2)) / reach);
  const share = Math.min(1, (cap - k.fromScale) / (k.toScale - k.fromScale));
  return k.fromScale + ((scale - k.fromScale) * share);
};

/**
 * The next gem's mini ping at `timeMs`: a gem outline leaving at the breath's peak, growing from
 * `ping.fromScale` to `ping.toScale` of the gem and fading out over `durationShare` of the period. Null
 * between pings and under reduced motion.
 */
export const resolveShardPing = (timeMs: number, reducedMotion: boolean): { scale: number; alpha: number } | null => {
  if (reducedMotion || !Number.isFinite(timeMs)) return null;
  const k = SHARD_LOOK.ping;
  const within = wrap(timeMs - (SHARD_LOOK.gem.breathePeriodMs / 2), k.periodMs);
  const duration = k.periodMs * k.durationShare;
  if (within >= duration) return null;
  const t = within / duration;
  return {
    scale: k.fromScale + ((k.toScale - k.fromScale) * MOTION_EASING.easeOutCubic(t)),
    alpha: k.peakAlpha * (1 - t)
  };
};

/** Clockwise turn of the cage ring in radians; 0 under reduced motion. */
export const resolveShardCageRotation = (timeMs: number, reducedMotion: boolean): number => {
  if (reducedMotion || !Number.isFinite(timeMs)) return 0;
  const period = SHARD_LOOK.cage.periodMs;
  return (wrap(timeMs, period) / period) * Math.PI * 2;
};

/** The inward star ping at `timeMs`, or null between pings and under reduced motion. */
export const resolveShardInwardPing = (
  timeMs: number,
  tileSize: number,
  reducedMotion: boolean
): { radius: number; alpha: number } | null => {
  if (reducedMotion || !Number.isFinite(timeMs)) return null;
  const k = SHARD_LOOK.inwardPing;
  const within = wrap(timeMs, k.periodMs);
  if (within >= k.durationMs) return null;
  const t = within / k.durationMs;
  // The beacon's ease run backwards (slow start, fast finish): it lingers outside, then is pulled in.
  const eased = 1 - MOTION_EASING.easeOutCubic(1 - t);
  const from = tileSize * SHARD_LOOK.cage.radiusOfTile * k.startOfCage;
  const to = tileSize * k.endOfTile;
  // Fades in at the rim, holds, gone the instant it reaches the star: the pull reads as going INTO the star.
  const alpha = k.peakAlpha * Math.min(1, t * 4) * Math.min(1, (1 - t) * 8);
  return { radius: from + ((to - from) * eased), alpha: Math.max(0, alpha) };
};

export type ShardGoalPhase = 'locked' | 'gather' | 'burst' | 'open';

export interface ShardGoalVisual {
  readonly phase: ShardGoalPhase;
  /** Cage ring opacity, 0..1. */
  readonly cageAlpha: number;
  /** True while the star is drawn caged: still, dim, no beacon. */
  readonly caged: boolean;
  /** 0..1 progress of the burst, or null outside it. */
  readonly burst: number | null;
  /** Scene time the star starts turning again (its spin clock origin), or null while caged. */
  readonly spinFromMs: number | null;
  /** True once the unlock notice is due. */
  readonly noticeDue: boolean;
}

/** End of the last gem flight after the unlock instant. */
export const resolveShardGatherEndMs = (count: number): number => {
  const k = SHARD_LOOK.gather;
  const slots = Math.max(0, Math.min(Math.max(0, count - 1), k.maxStaggered - 1));
  return (slots * k.staggerMs) + k.flightMs;
};

/**
 * The end star's state for `nowMs`. `unlockAtMs` null = still locked. Full motion: gather, then burst,
 * then open. Reduced motion: a crossfade straight to open, notice at once.
 */
export const resolveShardGoalVisual = (
  unlockAtMs: number | null,
  nowMs: number,
  count: number,
  reducedMotion: boolean
): ShardGoalVisual => {
  if (unlockAtMs === null) {
    return { phase: 'locked', cageAlpha: 1, caged: true, burst: null, spinFromMs: null, noticeDue: false };
  }
  const since = Math.max(0, nowMs - unlockAtMs);
  if (reducedMotion) {
    const fade = Math.min(1, since / SHARD_LOOK.reducedCrossfadeMs);
    return { phase: fade < 1 ? 'burst' : 'open', cageAlpha: 1 - fade, caged: false, burst: null, spinFromMs: unlockAtMs, noticeDue: true };
  }
  const gatherEnd = resolveShardGatherEndMs(count);
  if (since < gatherEnd) {
    return { phase: 'gather', cageAlpha: 1, caged: true, burst: null, spinFromMs: null, noticeDue: false };
  }
  const burstMs = SHARD_LOOK.burst.ms;
  const spinFromMs = unlockAtMs + gatherEnd;
  if (since < gatherEnd + burstMs) {
    const burst = (since - gatherEnd) / burstMs;
    return { phase: 'burst', cageAlpha: Math.max(0, 1 - (burst * 2)), caged: false, burst, spinFromMs, noticeDue: false };
  }
  return { phase: 'open', cageAlpha: 0, caged: false, burst: null, spinFromMs, noticeDue: true };
};

/**
 * Where gem `index` of `count` is during the gather, launched from `from` toward `to`; null before its
 * launch or after it landed. Each flight bows to alternate sides so the gems never stack on one line.
 */
export const resolveShardGatherFlight = (
  index: number,
  count: number,
  sinceUnlockMs: number,
  from: ShardPoint,
  to: ShardPoint
): { x: number; y: number; scale: number; alpha: number } | null => {
  const k = SHARD_LOOK.gather;
  const slot = Math.min(index, k.maxStaggered - 1);
  const local = sinceUnlockMs - (slot * k.staggerMs);
  if (local < 0 || local >= k.flightMs || index >= count) return null;
  const t = MOTION_EASING.smootherstep(local / k.flightMs);
  const dx = to.x - from.x;
  const dy = to.y - from.y;
  const length = Math.hypot(dx, dy);
  const side = index % 2 === 0 ? 1 : -1;
  const bow = length * k.bow * side * (1 + Math.floor(index / 2) * 0.35) * Math.sin(Math.PI * t);
  const nx = length > 0 ? -dy / length : 0;
  const ny = length > 0 ? dx / length : 0;
  return {
    x: from.x + (dx * t) + (nx * bow),
    y: from.y + (dy * t) + (ny * bow),
    scale: 1 + ((k.landScale - 1) * t),
    alpha: 1
  };
};

/** Collect pop: the taken gem swells and fades over `popMs`; null when done. */
export const resolveShardCollectPop = (sinceCollectMs: number, reducedMotion: boolean): { scale: number; alpha: number } | null => {
  const k = SHARD_LOOK.collect;
  if (reducedMotion || sinceCollectMs < 0 || sinceCollectMs >= k.popMs) return null;
  const t = sinceCollectMs / k.popMs;
  return { scale: 1 + ((k.popScale - 1) * MOTION_EASING.easeOutCubic(t)), alpha: 1 - t };
};

/**
 * HUD pill model (2026-12-01, Zac: "needs the numbers still like 0/1"): the count is ALWAYS shown as taken/total. One
 * slot per key up to the cap (filled = taken, a solid outline while missing); past the cap, one filled slot and the count.
 */
export const SHARD_HUD_MAX_PIPS = 4;

export const resolveShardHudModel = (count: number, collected: number): { pips: boolean[] | null; label: string } => {
  const taken = Math.max(0, Math.min(collected, count));
  const pips = count > 0 && count <= SHARD_HUD_MAX_PIPS ? Array.from({ length: count }, (_, i) => i < taken) : null;
  return { pips, label: `${taken}/${count}` };
};

/**
 * Scene time after the unlock instant at which the HUD pill has finished fading out: it holds through the gather and
 * the burst (the gems "fly" to the star), then fades over `hud.fadeMs`. Reduced motion: it fades with the crossfade.
 */
export const resolveShardHudFadeEndMs = (count: number, reducedMotion: boolean): number => (
  reducedMotion ? SHARD_LOOK.reducedCrossfadeMs : resolveShardGatherEndMs(count) + SHARD_LOOK.burst.ms + SHARD_LOOK.hud.fadeMs
);

/** The HUD pill's opacity, 0..1: 1 while locked, then gone for the rest of the level once the star is open. */
export const resolveShardHudFade = (unlockAtMs: number | null, nowMs: number, count: number, reducedMotion: boolean): number => {
  if (unlockAtMs === null) return 1;
  const since = Math.max(0, nowMs - unlockAtMs);
  const end = resolveShardHudFadeEndMs(count, reducedMotion);
  const span = reducedMotion ? SHARD_LOOK.reducedCrossfadeMs : SHARD_LOOK.hud.fadeMs;
  return Math.max(0, Math.min(1, (end - since) / span));
};

/** The minimal Graphics surface the gem needs (Phaser Graphics, the Guide glyph adapter, test fakes). */
export interface ShardGemGraphics {
  fillStyle(color: number, alpha?: number): unknown;
  fillPoints(points: Array<{ x: number; y: number }>, closeShape?: boolean): unknown;
}

const SHARD_GOLD = phaserMaterialAliases['semantic.reward'];
const SHARD_WHITE = phaserMaterialAliases['text.primary'];
const SHARD_VOID = phaserMaterialAliases['bg.canvas'];

/** The shard's resting tone (the old gold, token `semantic.reward`): the tone at time 0 and under reduced motion. */
export const SHARD_TONE_REST = SHARD_GOLD;

const channelToLinear = (c: number): number => {
  const v = c / 255;
  return v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4;
};

/** WCAG relative luminance of a 0xRRGGBB colour. */
export const resolveShardRelativeLuminance = (color: number): number => (
  (0.2126 * channelToLinear((color >> 16) & 0xff))
  + (0.7152 * channelToLinear((color >> 8) & 0xff))
  + (0.0722 * channelToLinear(color & 0xff))
);

const hslToColor = (hueDeg: number, sat: number, light: number): number => {
  const h = (((hueDeg % 360) + 360) % 360) / 360;
  const q = light < 0.5 ? light * (1 + sat) : light + sat - (light * sat);
  const p = (2 * light) - q;
  const channel = (t0: number): number => {
    let t = t0;
    if (t < 0) t += 1;
    if (t > 1) t -= 1;
    let v = p;
    if (t < 1 / 6) v = p + ((q - p) * 6 * t);
    else if (t < 1 / 2) v = q;
    else if (t < 2 / 3) v = p + ((q - p) * ((2 / 3) - t) * 6);
    return Math.max(0, Math.min(255, Math.round(v * 255)));
  };
  return (channel(h + (1 / 3)) << 16) | (channel(h) << 8) | channel(h - (1 / 3));
};

const colorToHsl = (color: number): { h: number; s: number; l: number } => {
  const r = ((color >> 16) & 0xff) / 255;
  const g = ((color >> 8) & 0xff) / 255;
  const b = (color & 0xff) / 255;
  const max = Math.max(r, g, b);
  const min = Math.min(r, g, b);
  const l = (max + min) / 2;
  const d = max - min;
  if (d === 0) return { h: 0, s: 0, l };
  const s = l > 0.5 ? d / (2 - max - min) : d / (max + min);
  let h = max === r ? ((g - b) / d) + (g < b ? 6 : 0) : max === g ? ((b - r) / d) + 2 : ((r - g) / d) + 4;
  h *= 60;
  return { h, s, l };
};

const GOLD_HSL = colorToHsl(SHARD_GOLD);
const GOLD_LUMINANCE = resolveShardRelativeLuminance(SHARD_GOLD);
const toneCache = new Map<number, number>();

/**
 * The tone at hue step `step` (0..tone.steps-1): gold's hue plus step degrees, gold's saturation, and the
 * lightness that gives gold's relative luminance (binary search; luminance rises with lightness). Step 0
 * is gold itself, exactly.
 */
export const resolveShardToneAtStep = (step: number): number => {
  const steps = SHARD_LOOK.tone.steps;
  const index = ((Math.round(step) % steps) + steps) % steps;
  if (index === 0) return SHARD_GOLD;
  const cached = toneCache.get(index);
  if (cached !== undefined) return cached;
  const hue = GOLD_HSL.h + ((index / steps) * 360);
  let lo = 0;
  let hi = 1;
  for (let i = 0; i < 24; i += 1) {
    const mid = (lo + hi) / 2;
    if (resolveShardRelativeLuminance(hslToColor(hue, GOLD_HSL.s, mid)) < GOLD_LUMINANCE) lo = mid;
    else hi = mid;
  }
  const tone = hslToColor(hue, GOLD_HSL.s, (lo + hi) / 2);
  toneCache.set(index, tone);
  return tone;
};

/**
 * The shard tone at scene time `timeMs`: one trip round the hue wheel per `tone.periodMs`, starting at the
 * old gold. Gold under reduced motion. Every shard material reads this one value per frame, so the gem,
 * its ping, the cage ring, the HUD and the coach ring always match. Pure, so a menu or demo presenter can
 * call it with its own clock.
 */
export const resolveShardTone = (timeMs: number, reducedMotion: boolean): number => {
  if (reducedMotion || !Number.isFinite(timeMs)) return SHARD_GOLD;
  const k = SHARD_LOOK.tone;
  return resolveShardToneAtStep(Math.floor((wrap(timeMs, k.periodMs) / k.periodMs) * k.steps));
};

/** A tone as CSS `#rrggbb` (DOM accents: the notice icon rim). */
export const shardToneCss = (tone: number): string => `#${Math.max(0, Math.trunc(tone)).toString(16).padStart(6, '0').slice(-6)}`;

const facetCache = new Map<number, readonly number[]>();

/** Facet fills for a tone, lit to shade (same order as resolveShardGemFacets). Memoised per tone. */
export const resolveShardGemFacetColours = (tone: number): readonly number[] => {
  const cached = facetCache.get(tone);
  if (cached) return cached;
  const facets = Object.freeze([
    mixColor(tone, SHARD_WHITE, SHARD_LOOK.gem.litMix),
    mixColor(tone, SHARD_WHITE, SHARD_LOOK.gem.sideMix),
    tone,
    mixColor(tone, SHARD_VOID, SHARD_LOOK.gem.shadeMix)
  ]);
  facetCache.set(tone, facets);
  return facets;
};

/** Facet fills of the resting (gold) gem. */
export const SHARD_GEM_FACET_COLOURS: readonly number[] = resolveShardGemFacetColours(SHARD_GOLD);

export const SHARD_GEM_KEYLINE = SHARD_VOID;
export const SHARD_GEM_HIGHLIGHT = SHARD_WHITE;

/**
 * Paints one sharp gem centred on (cx, cy). The keyline is a filled, slightly larger outline underneath
 * (fill-only, so the same call works on every surface), then four flat facets and the lit sliver.
 */
export const drawShardGem = (
  graphics: ShardGemGraphics,
  cx: number,
  cy: number,
  halfHeight: number,
  halfWidth: number,
  alpha = 1,
  keylinePx = 1,
  tone: number = SHARD_GOLD
): void => {
  if (alpha <= 0 || halfHeight <= 0 || halfWidth <= 0) return;
  const variant = resolveShardGlyphVariant();
  if (variant !== 'gem') {
    drawKeyGlyph(graphics, variant, cx, cy, halfHeight, halfWidth, alpha, keylinePx, {
      keyline: SHARD_GEM_KEYLINE,
      highlight: SHARD_GEM_HIGHLIGHT,
      sliverAlpha: SHARD_LOOK.gem.sliverAlpha,
      colours: resolveShardGemFacetColours(tone),
      girdleRise: SHARD_LOOK.gem.girdleRise
    });
    return;
  }
  const key = resolveShardGemGeometry(cx, cy, halfHeight + (keylinePx * 1.6), halfWidth + (keylinePx * 1.15));
  graphics.fillStyle(SHARD_GEM_KEYLINE, alpha);
  graphics.fillPoints([key.top, key.right, key.bottom, key.left].map((p) => ({ x: p.x, y: p.y })), true);
  const gem = resolveShardGemGeometry(cx, cy, halfHeight, halfWidth);
  const colours = resolveShardGemFacetColours(tone);
  resolveShardGemFacets(gem).forEach((facet, index) => {
    graphics.fillStyle(colours[index]!, alpha);
    graphics.fillPoints(facet.map((p) => ({ x: p.x, y: p.y })), true);
  });
  graphics.fillStyle(SHARD_GEM_HIGHLIGHT, alpha * SHARD_LOOK.gem.sliverAlpha);
  graphics.fillPoints(resolveShardGemSliver(gem).map((p) => ({ x: p.x, y: p.y })), true);
};

/** The minimal Graphics surface the gem outline needs (the next-gem ping ring). */
export interface ShardGemOutlineGraphics {
  lineStyle(width: number, color: number, alpha?: number): unknown;
  strokePoints(points: Array<{ x: number; y: number }>, closeShape?: boolean, closePath?: boolean): unknown;
}

/** A thin gem-shaped outline (the next-gem ping ring). */
export const drawShardGemOutline = (
  graphics: ShardGemOutlineGraphics,
  cx: number,
  cy: number,
  halfHeight: number,
  halfWidth: number,
  strokePx: number,
  color: number,
  alpha: number
): void => {
  if (alpha <= 0 || halfHeight <= 0 || halfWidth <= 0 || strokePx <= 0) return;
  const variant = resolveShardGlyphVariant();
  if (variant !== 'gem') {
    graphics.lineStyle(strokePx, color, Math.min(1, alpha));
    graphics.strokePoints(
      resolveKeyGlyphShape(variant, cx, cy, halfHeight, halfWidth, SHARD_LOOK.gem.girdleRise).silhouette.map((p) => ({ x: p.x, y: p.y })),
      true,
      true
    );
    return;
  }
  const g = resolveShardGemGeometry(cx, cy, halfHeight, halfWidth);
  graphics.lineStyle(strokePx, color, Math.min(1, alpha));
  graphics.strokePoints([g.top, g.right, g.bottom, g.left].map((p) => ({ x: p.x, y: p.y })), true, true);
};

/** The minimal Graphics surface the cage ring needs (Phaser Graphics, the icon registry, test fakes). */
export interface ShardCageGraphics {
  fillStyle(color: number, alpha?: number): unknown;
  fillCircle(x: number, y: number, radius: number): unknown;
}

/** The cage dot radius for a tile (never under the minimum CSS size). */
export const resolveShardCageDotRadius = (tileSize: number): number => (
  Math.max(SHARD_LOOK.cage.minDotRadiusCss, tileSize * SHARD_LOOK.cage.dotRadiusOfTile)
);

/**
 * The dotted cage ring round the locked end star: `dots` dots on a circle, turned by `rotation`. The board
 * (shardSceneLayer.ts) and the locked-star icon (mechanicIcons.ts) both paint it through this one function.
 */
export const drawShardCageRing = (
  graphics: ShardCageGraphics,
  cx: number,
  cy: number,
  radius: number,
  dots: number,
  dotRadius: number,
  rotation: number,
  color: number,
  alpha: number
): void => {
  if (alpha <= 0) return;
  graphics.fillStyle(color, Math.min(1, alpha));
  for (let i = 0; i < dots; i += 1) {
    const a = rotation + ((i / dots) * Math.PI * 2);
    graphics.fillCircle(cx + (Math.cos(a) * radius), cy + (Math.sin(a) * radius), dotRadius);
  }
};
