// The key glyph (2026-12-01, Zac: "a key image or icon would be better for the shards.. just 'keys' maybe?").
//
// Pure geometry plus one painter. Every place that paints the old gem (board, HUD pill, Guide row, intro card) goes
// through `drawShardGem` / `drawShardGemOutline` in shardLook.ts, which hand off here when a key variant is active, so
// a key can replace the gem everywhere with one switch (shardGlyphVariant.ts). Four candidates for the owner's pick:
//   A  Skeleton   round bow with a hole, long shaft, two teeth: the classic key
//   B  Chip       square chamfered bow, chunky bit with a notch: the Chip tile style
//   C  Gem bow    the board gem as the bow of the key: keeps the rainbow gem identity
//   D  Star bow   a four-point star bow, the shape of what it opens
// Every shape is parametrised by the same box the gem fills (half-height, half-width about the centre), so spacing in
// the HUD pill, the ping ring and the gather flight stay as they are. The painter needs only fills (like the gem), so it
// works on Phaser Graphics, the Guide glyph adapter and the icon registry alike; circles are polygons.

export const KEY_GLYPH_VARIANTS = ['A', 'B', 'C', 'D'] as const;
export type KeyGlyphVariant = (typeof KEY_GLYPH_VARIANTS)[number];

export interface KeyGlyphPoint { readonly x: number; readonly y: number }

/**
 * One filled piece. `colour` indexes the four facet colours (0 lit, 1 side, 2 tone, 3 shade); -1 is the keyline colour
 * (a hole punched through the key).
 */
export interface KeyGlyphFill {
  readonly points: readonly KeyGlyphPoint[];
  readonly colour: -1 | 0 | 1 | 2 | 3;
}

export interface KeyGlyphShape {
  /** One closed simple polygon around the whole key: the keyline and the "missing" outline use it. */
  readonly silhouette: readonly KeyGlyphPoint[];
  /** Drawn in order over the keyline. */
  readonly fills: readonly KeyGlyphFill[];
  /** The bright sliver on the lit edge (the highlight colour at the gem's sliver alpha), or null. */
  readonly sliver: readonly KeyGlyphPoint[] | null;
}

const TAU = Math.PI * 2;
const DEG = Math.PI / 180;

const pt = (x: number, y: number): KeyGlyphPoint => ({ x, y });
const rect = (x0: number, y0: number, x1: number, y1: number): KeyGlyphPoint[] => [pt(x0, y0), pt(x1, y0), pt(x1, y1), pt(x0, y1)];
const arc = (cx: number, cy: number, r: number, from: number, to: number, steps: number): KeyGlyphPoint[] => (
  Array.from({ length: steps + 1 }, (_, i) => {
    const a = from + ((to - from) * (i / steps));
    return pt(cx + (Math.cos(a) * r), cy + (Math.sin(a) * r));
  })
);
const circle = (cx: number, cy: number, r: number, sides: number): KeyGlyphPoint[] => arc(cx, cy, r, 0, TAU * ((sides - 1) / sides), sides - 1);
const along = (a: KeyGlyphPoint, b: KeyGlyphPoint, t: number): KeyGlyphPoint => pt(a.x + ((b.x - a.x) * t), a.y + ((b.y - a.y) * t));

interface Bit {
  /** Silhouette points walking DOWN the shaft's right side, ending on the bottom edge. */
  readonly path: KeyGlyphPoint[];
  /** The bit's area outside the shaft, painted in the shade tone. */
  readonly shade: KeyGlyphPoint[][];
}

/** Two teeth on the right of the shaft: a short one up the shaft and a longer one on the tip. */
const twoTeeth = (cx: number, s: number, y0: number, yb: number, tw: number): Bit => {
  const len = yb - y0;
  const th = len * 0.24;
  const t1a = y0 + (len * 0.16);
  const t1b = t1a + th;
  const t2a = yb - (th * 1.12);
  const x0 = cx + s;
  const w1 = tw * 0.76;
  return {
    path: [pt(x0, t1a), pt(x0 + w1, t1a), pt(x0 + w1, t1b), pt(x0, t1b), pt(x0, t2a), pt(x0 + tw, t2a), pt(x0 + tw, yb)],
    shade: [rect(x0, t1a, x0 + w1, t1b), rect(x0, t2a, x0 + tw, yb)]
  };
};

/** One chunky bit with a square notch cut from its bottom. */
const notchedBit = (cx: number, s: number, y0: number, yb: number, tw: number): Bit => {
  const len = yb - y0;
  const top = y0 + (len * 0.36);
  const notchTop = yb - ((yb - top) * 0.5);
  const x0 = cx + s;
  return {
    path: [pt(x0, top), pt(x0 + tw, top), pt(x0 + tw, yb), pt(x0 + (tw * 0.68), yb), pt(x0 + (tw * 0.68), notchTop), pt(x0 + (tw * 0.34), notchTop), pt(x0 + (tw * 0.34), yb)],
    shade: [rect(x0, top, x0 + tw, notchTop), rect(x0, notchTop, x0 + (tw * 0.34), yb), rect(x0 + (tw * 0.68), notchTop, x0 + tw, yb)]
  };
};

const shapeSkeleton = (cx: number, cy: number, hh: number, hw: number): KeyGlyphShape => {
  const r = hw * 0.86;
  const bcy = cy - hh + r;
  const s = r * 0.32;
  const drop = Math.sqrt((r * r) - (s * s));
  const jy = bcy + drop;
  const yb = cy + hh;
  const right = Math.atan2(drop, s);
  const bit = twoTeeth(cx, s, jy, yb, r - s);
  const silhouette = [...arc(cx, bcy, r, Math.PI - right, right + TAU, 22), ...bit.path, pt(cx - s, yb)];
  return {
    silhouette,
    fills: [
      { points: silhouette, colour: 2 },
      ...bit.shade.map((points) => ({ points, colour: 3 as const })),
      { points: circle(cx, bcy, r * 0.42, 12), colour: -1 }
    ],
    sliver: [...arc(cx, bcy, r * 0.92, 200 * DEG, 262 * DEG, 5), ...arc(cx, bcy, r * 0.7, 262 * DEG, 200 * DEG, 5)]
  };
};

const shapeChip = (cx: number, cy: number, hh: number, hw: number): KeyGlyphShape => {
  const r = hw * 0.9;
  const k = r * 0.36;
  const bcy = cy - hh + r;
  const s = r * 0.36;
  const jy = bcy + r;
  const yb = cy + hh;
  const bit = notchedBit(cx, s, jy, yb, r - s);
  const silhouette = [
    pt(cx - r + k, bcy - r), pt(cx + r - k, bcy - r), pt(cx + r, bcy - r + k), pt(cx + r, bcy + r - k), pt(cx + r - k, jy), pt(cx + s, jy),
    ...bit.path,
    pt(cx - s, yb), pt(cx - s, jy), pt(cx - r + k, jy), pt(cx - r, bcy + r - k), pt(cx - r, bcy - r + k)
  ];
  const hole = r * 0.4;
  return {
    silhouette,
    fills: [
      { points: silhouette, colour: 2 },
      ...bit.shade.map((points) => ({ points, colour: 3 as const })),
      { points: rect(cx - hole, bcy - hole, cx + hole, bcy + hole), colour: -1 }
    ],
    sliver: [
      pt(cx - r + (k * 0.8), bcy - r + (r * 0.12)), pt(cx + r - (k * 1.2), bcy - r + (r * 0.12)), pt(cx + r - (k * 1.2), bcy - r + (r * 0.3)),
      pt(cx - r + (r * 0.3), bcy - r + (r * 0.3)), pt(cx - r + (r * 0.3), bcy + r - (k * 1.2)), pt(cx - r + (r * 0.12), bcy + r - (k * 1.2)),
      pt(cx - r + (r * 0.12), bcy - r + (k * 0.8))
    ]
  };
};

const shapeGemBow = (cx: number, cy: number, hh: number, hw: number, girdleRise: number): KeyGlyphShape => {
  const gw = hw * 0.92;
  const gh = hw * 1.02;
  const bcy = cy - hh + gh;
  const gy = bcy - (gh * girdleRise);
  const top = pt(cx, bcy - gh);
  const rightV = pt(cx + gw, gy);
  const bottom = pt(cx, bcy + gh);
  const leftV = pt(cx - gw, gy);
  const centre = pt(cx, gy);
  const s = gw * 0.28;
  const yb = cy + hh;
  const f = (gw - s) / gw;
  const jy = gy + ((bottom.y - gy) * f);
  const bit = twoTeeth(cx, s, jy, yb, gw - s);
  const silhouette = [top, rightV, pt(cx + s, jy), ...bit.path, pt(cx - s, yb), pt(cx - s, jy), leftV];
  const inner = along(top, centre, 0.3);
  return {
    silhouette,
    fills: [
      { points: rect(cx - s, bottom.y - (gh * 0.5), cx + s, yb), colour: 2 },
      ...bit.shade.map((points) => ({ points, colour: 3 as const })),
      { points: [top, centre, leftV], colour: 0 },
      { points: [top, rightV, centre], colour: 1 },
      { points: [leftV, centre, bottom], colour: 2 },
      { points: [centre, rightV, bottom], colour: 3 }
    ],
    sliver: [along(top, leftV, 0.08), along(top, leftV, 0.78), along(inner, leftV, 0.5)]
  };
};

const shapeStarBow = (cx: number, cy: number, hh: number, hw: number): KeyGlyphShape => {
  const big = hw * 0.95;
  const bcy = cy - hh + big;
  const q = big * 0.46 * Math.SQRT1_2;
  const jy = bcy + q;
  const yb = cy + hh;
  const bit = twoTeeth(cx, q, jy, yb, big - q);
  const silhouette = [
    pt(cx, bcy - big), pt(cx + q, bcy - q), pt(cx + big, bcy), pt(cx + q, jy),
    ...bit.path,
    pt(cx - q, yb), pt(cx - q, jy), pt(cx - big, bcy), pt(cx - q, bcy - q)
  ];
  return {
    silhouette,
    fills: [
      { points: silhouette, colour: 2 },
      ...bit.shade.map((points) => ({ points, colour: 3 as const })),
      { points: circle(cx, bcy, big * 0.2, 8), colour: -1 }
    ],
    sliver: [pt(cx, bcy - (big * 0.82)), pt(cx - (q * 0.85), bcy - (q * 0.85)), pt(cx - (big * 0.82), bcy), pt(cx - (q * 0.45), bcy - (q * 0.45))]
  };
};

/** The key's shape about (cx, cy), filling the same box as the gem: `halfHeight` tall, `halfWidth` wide. */
export const resolveKeyGlyphShape = (
  variant: KeyGlyphVariant,
  cx: number,
  cy: number,
  halfHeight: number,
  halfWidth: number,
  girdleRise = 0.22
): KeyGlyphShape => {
  switch (variant) {
    case 'A': return shapeSkeleton(cx, cy, halfHeight, halfWidth);
    case 'B': return shapeChip(cx, cy, halfHeight, halfWidth);
    case 'C': return shapeGemBow(cx, cy, halfHeight, halfWidth, girdleRise);
    case 'D': return shapeStarBow(cx, cy, halfHeight, halfWidth);
  }
};

const reachMemo = new Map<string, number>();

/**
 * How far the key's silhouette reaches from its centre, per unit of half-height (the box is `halfHeight` 1 tall and
 * `halfWidthRatio` wide). Board fit (shardLook.ts `resolveShardBoardGlyph`) divides the room a tile has by this, so a
 * key always sits inside the corridor floor whatever its shape.
 */
export const resolveKeyGlyphReach = (variant: KeyGlyphVariant, halfWidthRatio: number, girdleRise = 0.22): number => {
  const memoKey = `${variant}:${halfWidthRatio}:${girdleRise}`;
  const known = reachMemo.get(memoKey);
  if (known !== undefined) return known;
  let reach = 0;
  for (const p of resolveKeyGlyphShape(variant, 0, 0, 1, halfWidthRatio, girdleRise).silhouette) reach = Math.max(reach, Math.hypot(p.x, p.y));
  reachMemo.set(memoKey, reach);
  return reach;
};

/** The minimal Graphics surface the key needs: the same fills-only surface the gem uses. */
export interface KeyGlyphGraphics {
  fillStyle(color: number, alpha?: number): unknown;
  fillPoints(points: Array<{ x: number; y: number }>, closeShape?: boolean): unknown;
}

export interface KeyGlyphPalette {
  /** The dark keyline colour (also the colour of the holes). */
  readonly keyline: number;
  readonly highlight: number;
  readonly sliverAlpha: number;
  /** Lit, side, tone, shade: the gem's four facet colours for the current tone. */
  readonly colours: readonly number[];
  readonly girdleRise: number;
}

const KEYLINE_DIRECTIONS: readonly (readonly [number, number])[] = Object.freeze([
  [1, 0], [-1, 0], [0, 1], [0, -1], [0.7, 0.7], [-0.7, 0.7], [0.7, -0.7], [-0.7, -0.7]
]);

const open = (points: readonly KeyGlyphPoint[], dx = 0, dy = 0): Array<{ x: number; y: number }> => (
  points.map((p) => ({ x: p.x + dx, y: p.y + dy }))
);

/**
 * Paints one key centred on (cx, cy). The keyline is the silhouette drawn once per direction, `keylinePx` away, in the
 * keyline colour (fill-only, so it works on every surface); then the body, teeth and holes; then the lit sliver.
 */
export const drawKeyGlyph = (
  graphics: KeyGlyphGraphics,
  variant: KeyGlyphVariant,
  cx: number,
  cy: number,
  halfHeight: number,
  halfWidth: number,
  alpha: number,
  keylinePx: number,
  palette: KeyGlyphPalette
): void => {
  if (alpha <= 0 || halfHeight <= 0 || halfWidth <= 0) return;
  const shape = resolveKeyGlyphShape(variant, cx, cy, halfHeight, halfWidth, palette.girdleRise);
  graphics.fillStyle(palette.keyline, alpha);
  for (const [dx, dy] of KEYLINE_DIRECTIONS) graphics.fillPoints(open(shape.silhouette, dx * keylinePx, dy * keylinePx), true);
  for (const fill of shape.fills) {
    if (fill.colour === -1) graphics.fillStyle(palette.keyline, Math.min(1, alpha + 0.35));
    else graphics.fillStyle(palette.colours[fill.colour]!, alpha);
    graphics.fillPoints(open(fill.points), true);
  }
  if (shape.sliver !== null) {
    graphics.fillStyle(palette.highlight, alpha * palette.sliverAlpha);
    graphics.fillPoints(open(shape.sliver), true);
  }
};
