// Key pick-up flight (Zac's pick 2026-12-09, "curved fly + ghosts"). When a key that is NOT the last one is picked up, a
// small copy of it flies from its board tile to its own slot in the key counter on a gentle curve, with a short fading
// trail of ghost copies, and the slot fills on arrival with a small pop and a soft ring. The last key keeps the existing
// flow (pop, then every key gathers into the end star). Game state is never delayed: only the drawn fill of the slot waits
// for the flight. Reduced Motion: no flight, no trail, no pulse; the slot fills at once.
// Pure: no Phaser, DOM or wall clock (keyFlyPainter.ts paints it).

export const KEY_FLY = Object.freeze({
  /** Most flights tracked at once; past it the oldest lands at once. */
  maxFlights: 8,
  /** HUD alpha floor while a flight is out (the pill steps back to 0.38 when the player is under it). */
  hudMinAlpha: 0.75,
  durationMs: 550,
  /** The slot's arrival pop. */
  pulseMs: 240,
  pulseScale: 0.3,
  /** How far the control point leans from the chord midpoint toward the corner (end.x, start.y): 0 = straight. */
  arcLean: 0.7,
  /** Ghost copies trailing the key, each this much earlier on the path, at these alphas (nearest first). */
  tailSpacingMs: 36,
  tailAlpha: Object.freeze([0.42, 0.24, 0.12]),
  /** The soft ring on arrival: grows from the slot and fades. */
  ringMs: 320,
  ringGrow: 1.4,
  ringAlpha: 0.7,
  ringStrokeCss: 1.5
});

/** The span a flight stays listed: the flight plus its arrival pulse and ring. */
export const KEY_FLY_LIFE_MS = KEY_FLY.durationMs + Math.max(KEY_FLY.pulseMs, KEY_FLY.ringMs);

/** True while the key is still in the air (its slot must stay empty). Reduced Motion never flies. */
export const isKeyFlyPending = (elapsedMs: number, reducedMotion: boolean): boolean => (
  !reducedMotion && elapsedMs >= 0 && elapsedMs < KEY_FLY.durationMs
);

export interface KeyFlyPoint {
  readonly x: number;
  readonly y: number;
  /** Key half height at this end (board size at the start, counter size at the slot). */
  readonly halfHeight: number;
}

export interface KeyFlyGhost { x: number; y: number; halfHeight: number; alpha: number }

export interface KeyFlyState {
  x: number;
  y: number;
  halfHeight: number;
  alpha: number;
  /** 0..1 along the flight (time share; the eased progress is internal). */
  progress: number;
  arrived: boolean;
  /** Live ghosts, nearest first; `tailCount` of `tail` are valid (the array is reused). */
  tail: KeyFlyGhost[];
  tailCount: number;
}

export const createKeyFlyState = (): KeyFlyState => ({
  x: 0,
  y: 0,
  halfHeight: 0,
  alpha: 1,
  progress: 1,
  arrived: true,
  tail: KEY_FLY.tailAlpha.map(() => ({ x: 0, y: 0, halfHeight: 0, alpha: 0 })),
  tailCount: 0
});

export const easeInOutCubic = (t: number): number => (t < 0.5 ? 4 * t * t * t : 1 - (((-2 * t) + 2) ** 3) / 2);

const clamp01 = (v: number): number => (v <= 0 ? 0 : v >= 1 ? 1 : v);

/**
 * Writes the point at eased path progress `e` (0..1) into `out`: a quadratic curve whose control leans from the chord
 * midpoint toward the corner (end.x, start.y), so the key glides sideways first and then rises into its slot. The control
 * sits inside the endpoints' box, so the curve never leaves it (no clipping at a screen edge both ends are inside).
 */
export const resolveKeyFlyPathPoint = (start: KeyFlyPoint, end: KeyFlyPoint, e: number, out: { x: number; y: number }): void => {
  const lean = KEY_FLY.arcLean;
  const midX = (start.x + end.x) / 2;
  const midY = (start.y + end.y) / 2;
  const cx = midX + ((end.x - midX) * lean);
  const cy = midY + ((start.y - midY) * lean);
  const u = 1 - e;
  out.x = (u * u * start.x) + (2 * u * e * cx) + (e * e * end.x);
  out.y = (u * u * start.y) + (2 * u * e * cy) + (e * e * end.y);
};

/** Pure: the flying key `elapsedMs` after pickup, written into `out` (reused, no allocation). Reduced Motion: already landed. */
export const resolveKeyFlyInto = (
  out: KeyFlyState,
  start: KeyFlyPoint,
  end: KeyFlyPoint,
  elapsedMs: number,
  reducedMotion: boolean
): KeyFlyState => {
  out.tailCount = 0;
  if (reducedMotion || !(elapsedMs < KEY_FLY.durationMs)) {
    out.x = end.x;
    out.y = end.y;
    out.halfHeight = end.halfHeight;
    out.alpha = 1;
    out.progress = 1;
    out.arrived = true;
    return out;
  }
  const t = clamp01(elapsedMs / KEY_FLY.durationMs);
  const e = easeInOutCubic(t);
  resolveKeyFlyPathPoint(start, end, e, out);
  out.halfHeight = start.halfHeight + ((end.halfHeight - start.halfHeight) * e);
  out.alpha = 1;
  out.progress = t;
  out.arrived = false;
  for (let i = 0; i < KEY_FLY.tailAlpha.length; i += 1) {
    const ghostMs = elapsedMs - ((i + 1) * KEY_FLY.tailSpacingMs);
    if (ghostMs <= 0) break;
    const ge = easeInOutCubic(clamp01(ghostMs / KEY_FLY.durationMs));
    const ghost = out.tail[i]!;
    resolveKeyFlyPathPoint(start, end, ge, ghost);
    ghost.halfHeight = start.halfHeight + ((end.halfHeight - start.halfHeight) * ge);
    ghost.alpha = KEY_FLY.tailAlpha[i]! * out.alpha;
    out.tailCount = i + 1;
  }
  return out;
};

export interface KeyFlyArrival {
  /** Multiplier on the slot key (1 = rest). */
  readonly slotScale: number;
  /** The soft ring outline's size (times the key half height) and alpha; 0 alpha = no ring. */
  readonly ringScale: number;
  readonly ringAlpha: number;
}

/** Pure: the slot's arrival pulse `sinceArrivalMs` after the key landed; null outside the pulse and under Reduced Motion. */
export const resolveKeyFlyArrival = (sinceArrivalMs: number, reducedMotion: boolean): KeyFlyArrival | null => {
  if (reducedMotion || sinceArrivalMs < 0) return null;
  const k = KEY_FLY;
  if (sinceArrivalMs >= Math.max(k.pulseMs, k.ringMs)) return null;
  const p = sinceArrivalMs < k.pulseMs ? Math.sin(Math.PI * (sinceArrivalMs / k.pulseMs)) : 0;
  let ringScale = 1;
  let ringAlpha = 0;
  if (sinceArrivalMs < k.ringMs) {
    const r = sinceArrivalMs / k.ringMs;
    ringScale = 1 + (k.ringGrow * (1 - ((1 - r) ** 3)));
    ringAlpha = k.ringAlpha * (1 - r);
  }
  return { slotScale: 1 + (k.pulseScale * p), ringScale, ringAlpha };
};
