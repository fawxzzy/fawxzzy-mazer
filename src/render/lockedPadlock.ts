// The locked end tile (2026-12-07, Zac: "i want to redesign the way the locked gate looks", then "lets do B and no ping affect
// when locked and no rotating"). "Locked gate" is the owner's word (2026-11-26) for the locked END tile of a shard level: the star
// stays dim and still until every key is taken.
//
// Why a redesign: the old look was the end star in a ring of 12 round dots (radius 0.6 of a tile) that turned, with a star-shaped
// ping travelling inward. The clear floor of a corridor is one tile wide, so the ring was wider than the corridor and its dots
// landed on the walls; at phone size it read as sparkle round the star, not as "locked".
//
// The look is a padlock over the dimmed star. It fits inside 0.46 of a tile from the star's centre (the corridor's clear floor),
// is drawn in the shard tone of the frame with a dark casing so it separates from the light teal walls, and does not turn. There
// is no ping while locked. On unlock the shackle lifts and the lock fades through the board's shared cage alpha. The one motion
// while locked is a short glint that crosses the body now and then; reduced motion draws everything still.
// Pure: no Phaser, DOM, randomness or wall clock.
import { MOTION_EASING, MOTION_LOOP_MS } from './motionScale';

export const LOCKED_PADLOCK = Object.freeze({
  /** The padlock reaches no further than this from the star's centre, as a share of the tile (the clear floor is 0.5 each side). */
  maxReachOfTile: 0.46,
  /** Dark casing under every stroke: extra css px of width and its alpha, so the lock reads over light teal. */
  casingExtraCss: 2.2,
  casingAlpha: 0.6,
  bodyHalfWidthOfTile: 0.23,
  bodyTopOfTile: -0.02,
  bodyBottomOfTile: 0.3,
  bodyChamferOfTile: 0.05,
  shackleHalfWidthOfTile: 0.13,
  shackleLegOfTile: 0.15,
  shackleSegments: 10,
  strokeCss: 1.7,
  plateAlpha: 0.9,
  /** The shackle rises this far (share of the tile) while the lock opens. */
  liftOfTile: 0.2,
  /** A glint crosses the body every `glintPeriodMs`, taking `glintMs` to cross. */
  glintPeriodMs: MOTION_LOOP_MS.blink * 2,
  glintMs: 700
});

export interface PadlockPoint { readonly x: number; readonly y: number }

/** The Graphics subset the padlock needs (Phaser Graphics, the icon painters and the recording fake in tests satisfy it). */
export interface PadlockGraphics {
  fillStyle(color: number, alpha?: number): unknown;
  fillCircle(x: number, y: number, radius: number): unknown;
  fillPoints(points: PadlockPoint[], closeShape?: boolean): unknown;
  lineStyle(width: number, color: number, alpha?: number): unknown;
  beginPath(): unknown;
  moveTo(x: number, y: number): unknown;
  lineTo(x: number, y: number): unknown;
  closePath(): unknown;
  strokePath(): unknown;
}

export interface PadlockPalette {
  /** The shard tone of the frame. */
  readonly tone: number;
  /** The board void: plate and casing. */
  readonly dark: number;
  /** The bright highlight (glint). */
  readonly light: number;
}

export interface PadlockFrame {
  readonly cx: number;
  readonly cy: number;
  readonly tile: number;
  readonly palette: PadlockPalette;
  /** Board fade times the cage opacity of the unlock phase, 0..1. Nothing is drawn at 0. */
  readonly alpha: number;
  readonly timeMs: number;
  readonly reducedMotion: boolean;
  /** 0..1 progress of the unlock burst, or null while locked. */
  readonly burst: number | null;
}

const wrap = (value: number, period: number): number => ((value % period) + period) % period;

export interface PadlockGeometry {
  readonly body: PadlockPoint[];
  readonly shackle: PadlockPoint[];
  readonly keyholeDot: PadlockPoint & { readonly radius: number };
  readonly keyholeSlot: PadlockPoint[];
  readonly bodyLeft: number;
  readonly bodyRight: number;
  readonly bodyTop: number;
  readonly bodyBottom: number;
}

/** The padlock for a star at (cx, cy); `lift` (px) raises the shackle while it opens. */
export const resolvePadlockGeometry = (cx: number, cy: number, tile: number, lift: number): PadlockGeometry => {
  const k = LOCKED_PADLOCK;
  const left = cx - (k.bodyHalfWidthOfTile * tile);
  const right = cx + (k.bodyHalfWidthOfTile * tile);
  const top = cy + (k.bodyTopOfTile * tile);
  const bottom = cy + (k.bodyBottomOfTile * tile);
  const c = k.bodyChamferOfTile * tile;
  const body: PadlockPoint[] = [
    { x: left + c, y: top }, { x: right - c, y: top }, { x: right, y: top + c }, { x: right, y: bottom - c },
    { x: right - c, y: bottom }, { x: left + c, y: bottom }, { x: left, y: bottom - c }, { x: left, y: top + c }
  ];
  const r = k.shackleHalfWidthOfTile * tile;
  const legTop = top - (k.shackleLegOfTile * tile) - lift;
  const shackle: PadlockPoint[] = [{ x: cx - r, y: top - lift }, { x: cx - r, y: legTop }];
  for (let i = 1; i < k.shackleSegments; i += 1) {
    const a = Math.PI + ((i / k.shackleSegments) * Math.PI);
    shackle.push({ x: cx + (Math.cos(a) * r), y: legTop + (Math.sin(a) * r) });
  }
  shackle.push({ x: cx + r, y: legTop }, { x: cx + r, y: top - lift });
  const holeY = top + ((bottom - top) * 0.38);
  const slotHalf = Math.max(0.6, tile * 0.03);
  return {
    body,
    shackle,
    keyholeDot: { x: cx, y: holeY, radius: Math.max(1, tile * 0.05) },
    keyholeSlot: [{ x: cx - slotHalf, y: holeY }, { x: cx + slotHalf, y: holeY }, { x: cx + (slotHalf * 1.6), y: bottom - (tile * 0.05) }, { x: cx - (slotHalf * 1.6), y: bottom - (tile * 0.05) }],
    bodyLeft: left,
    bodyRight: right,
    bodyTop: top,
    bodyBottom: bottom
  };
};

/** The glint's progress across the body (0..1) at `timeMs`, or null between glints and under reduced motion. */
export const resolvePadlockGlint = (timeMs: number, reducedMotion: boolean): number | null => {
  if (reducedMotion || !Number.isFinite(timeMs)) return null;
  const k = LOCKED_PADLOCK;
  const within = wrap(timeMs, k.glintPeriodMs);
  if (within >= k.glintMs) return null;
  return within / k.glintMs;
};

const strokeLine = (g: PadlockGraphics, a: PadlockPoint, b: PadlockPoint): void => {
  g.beginPath();
  g.moveTo(a.x, a.y);
  g.lineTo(b.x, b.y);
  g.strokePath();
};

const strokePolyline = (g: PadlockGraphics, points: readonly PadlockPoint[], close: boolean): void => {
  if (points.length < 2) return;
  g.beginPath();
  g.moveTo(points[0]!.x, points[0]!.y);
  for (let i = 1; i < points.length; i += 1) g.lineTo(points[i]!.x, points[i]!.y);
  if (close) g.closePath();
  g.strokePath();
};

const easeOut = (t: number): number => MOTION_EASING.easeOutCubic(Math.max(0, Math.min(1, t)));

/** Paints the padlock over the locked end star. Nothing at alpha 0. */
export const drawLockedPadlock = (g: PadlockGraphics, f: PadlockFrame): void => {
  if (f.alpha <= 0 || f.tile <= 0) return;
  const k = LOCKED_PADLOCK;
  const open = f.burst === null ? 0 : easeOut(f.burst * 2);
  const geo = resolvePadlockGeometry(f.cx, f.cy, f.tile, open * k.liftOfTile * f.tile);
  const { tone, dark, light } = f.palette;
  const casing = k.strokeCss + k.casingExtraCss;
  // Casing first (dark, wider), so the lock separates from the light walls it sits over.
  g.lineStyle(casing, dark, f.alpha * k.casingAlpha);
  strokePolyline(g, geo.shackle, false);
  strokePolyline(g, geo.body, true);
  // Plate, shackle, rim.
  g.fillStyle(dark, f.alpha * k.plateAlpha);
  g.fillPoints(geo.body.map((p) => ({ x: p.x, y: p.y })), true);
  g.lineStyle(k.strokeCss, tone, f.alpha);
  strokePolyline(g, geo.shackle, false);
  strokePolyline(g, geo.body, true);
  // Keyhole.
  g.fillStyle(tone, f.alpha);
  g.fillCircle(geo.keyholeDot.x, geo.keyholeDot.y, geo.keyholeDot.radius);
  g.fillPoints(geo.keyholeSlot.map((p) => ({ x: p.x, y: p.y })), true);
  // Glint: a thin bright line crossing the body now and then (never while opening, never under reduced motion).
  const glint = f.burst === null ? resolvePadlockGlint(f.timeMs, f.reducedMotion) : null;
  if (glint !== null) {
    const x = geo.bodyLeft + ((geo.bodyRight - geo.bodyLeft) * glint);
    const edge = Math.sin(glint * Math.PI);
    g.lineStyle(1.4, light, f.alpha * 0.85 * edge);
    strokeLine(g, { x, y: geo.bodyTop + 1 }, { x: x - (f.tile * 0.08), y: geo.bodyBottom - 1 });
  }
};
