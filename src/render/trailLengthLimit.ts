// Trail length limit (Zac 2026-12-03, picked 25 after trying Off/30/20/10 live on his phone): the play trail is always
// drawn as the newest TRAIL_LIMIT.defaultTiles tiles of the route, and its old end undraws smoothly as the player moves.
//
// How it differs from the retired Trail Fade (reducedMotion.ts TRAIL_TAIL_FADE, MenuScene TRAIL_FADE_TAIL = 16): Trail Fade
// cut the MOVE HISTORY to its newest 16 moves, so the tail dropped a whole tile at each move and stepping back past the oldest
// kept move wrote instead of unwriting; its fade was an opacity ramp over the whole kept route. This limit leaves the history
// and the steps trail alone and trims only what is DRAWN, BY DISTANCE behind the head (whose position is the glide's
// interpolated point), so the tail retracts continuously, sub-tile, as the head advances. A step back is a step like any
// other (legacyStepsTrail.ts, Zac 2026-12-03 "last 25 steps"), so the far end only ever moves forward.
//
// Look of what stays drawn: the trimmed vertices keep their ABSOLUTE distances along the whole route, so the colour sweep,
// each sparkle's index (position, size hash, twinkle phase) and the age taper are exactly what the unbounded trail would
// draw there. Only the last `featherTiles` at the cut fade and shrink, so sparkles dissolve instead of popping; the
// feather's strength grows with how much is trimmed, so it never appears all at once when trimming starts. A route not
// longer than the limit is not touched at all (pixel-identical to the unbounded trail).
//
// `?trailLimit=off|<tiles>` is a QA / cost-probe override only (no switch = the default). Pure: no Phaser, DOM, randomness
// or wall clock (the page's search string is read once, like keyLook.ts).
import type { TrailVertex } from './navigationCoreTrail';

export const TRAIL_LIMIT_QUERY_PARAM = 'trailLimit';

export const TRAIL_LIMIT = Object.freeze({
  /** Tiles of route drawn behind the head (Zac's pick, 2026-12-03). The Guide's trail row says "your last steps" (no number: 90-char row cap). */
  defaultTiles: 25,
  /** Length (tiles) of the fade at the cut; inside the drawn length, not added to it. */
  featherTiles: 1.5,
  /** Override values accepted from the query; anything else keeps the default. */
  minTiles: 2,
  maxTiles: 200
});

/** `?trailLimit=` value (or a whole search string) to tiles; null means off (`off` only). No switch or junk = default. */
export const parseTrailLimit = (search: string | null | undefined): number | null => {
  if (typeof search !== 'string' || search.length === 0) return TRAIL_LIMIT.defaultTiles;
  let raw: string | null = null;
  try {
    raw = new URLSearchParams(search.startsWith('?') || search.includes('=') ? search : `${TRAIL_LIMIT_QUERY_PARAM}=${search}`)
      .get(TRAIL_LIMIT_QUERY_PARAM);
  } catch {
    return TRAIL_LIMIT.defaultTiles;
  }
  if (raw === null) return TRAIL_LIMIT.defaultTiles;
  const trimmed = raw.trim().toLowerCase();
  if (trimmed === 'off') return null;
  if (!/^\d{1,3}$/.test(trimmed)) return TRAIL_LIMIT.defaultTiles;
  const tiles = Number(trimmed);
  return tiles >= TRAIL_LIMIT.minTiles && tiles <= TRAIL_LIMIT.maxTiles ? tiles : TRAIL_LIMIT.defaultTiles;
};

let cached: number | null | undefined;
let override: number | null | undefined;

/** The active limit in tiles, or null (off): a test override, else the page's `?trailLimit=` (read once), else 25. */
export const resolveTrailLimitTiles = (): number | null => {
  if (override !== undefined) return override;
  if (cached === undefined) {
    let search = '';
    try {
      search = typeof globalThis.location === 'undefined' ? '' : globalThis.location.search;
    } catch {
      search = '';
    }
    cached = parseTrailLimit(search);
  }
  return cached;
};

/** Tests: force a limit (null = off); undefined restores the page's own value. */
export const setTrailLimitOverride = (tiles: number | null | undefined): void => {
  override = tiles;
};

export interface TrailTailTrim {
  /** The kept vertices, newest part of the route; distances are still measured from the route's real start. */
  vertices: TrailVertex[];
  /** Distance (px, along the whole route) where the drawn trail now begins. */
  cutDistance: number;
  /** Drawn length (px): total minus the cut. */
  visibleLength: number;
  /** How strong the feather is (0..1): grows over the first `featherPx` of trimming. */
  featherStrength: number;
  featherPx: number;
}

/**
 * Keeps the newest `maxLengthPx` of `vertices` (cumulative `distance`, last one at `totalLength`). Null when nothing needs
 * trimming, so callers draw exactly what they drew before. The first kept vertex is interpolated at the cut (sub-tile).
 */
export const trimTrailVerticesToTail = (
  vertices: readonly TrailVertex[],
  totalLength: number,
  maxLengthPx: number,
  featherPx: number
): TrailTailTrim | null => {
  if (vertices.length < 2 || !(maxLengthPx > 0) || !(totalLength > maxLengthPx)) return null;
  const cut = totalLength - maxLengthPx;
  let k = 1;
  while (k < vertices.length && vertices[k]!.distance <= cut) k += 1;
  if (k >= vertices.length) return null;
  const a = vertices[k - 1]!;
  const b = vertices[k]!;
  const kept: TrailVertex[] = [];
  if (!b.newSubpath) {
    const span = b.distance - a.distance;
    const t = span > 0 ? (cut - a.distance) / span : 0;
    kept.push({ x: a.x + ((b.x - a.x) * t), y: a.y + ((b.y - a.y) * t), distance: cut, newSubpath: false });
  }
  for (let i = k; i < vertices.length; i += 1) kept.push(vertices[i]!);
  // A one-point subpath (a wrap crossing stepped across again and again) has no segment and draws nothing, but kept whole
  // it grows with the history: ping-ponging over a wrap edge 4000 times kept 4093 vertices. Drop the interior ones; the
  // newest vertex stays, so the last distance is still the route's total. The painter's segment loop skips a vertex that
  // starts a subpath, so what is drawn is identical.
  const drawable = kept.filter((v, i) => !(v.newSubpath && i < kept.length - 1 && kept[i + 1]!.newSubpath));
  if (drawable.length < 2) return null;
  const feather = Math.max(0, featherPx);
  return {
    vertices: drawable,
    cutDistance: cut,
    visibleLength: totalLength - cut,
    featherStrength: feather > 0 ? Math.min(1, cut / feather) : 0,
    featherPx: feather
  };
};

/** Alpha multiplier at route distance `distance` for a trim: 0 at the cut, 1 from `featherPx` past it (scaled by strength). */
export const resolveTrailTailFeather = (trim: TrailTailTrim, distance: number): number => {
  if (!(trim.featherPx > 0) || trim.featherStrength <= 0) return 1;
  const into = Math.max(0, Math.min(1, (distance - trim.cutDistance) / trim.featherPx));
  // Smoothstep, so the ramp has no visible knee where it meets full alpha.
  const eased = into * into * (3 - (2 * into));
  return 1 - (trim.featherStrength * (1 - eased));
};

/** The scene's one call: the trim for this frame's resampled route, or null when the route is within the limit (or off). */
export const resolveTrailTailTrim = (
  vertices: readonly TrailVertex[],
  totalLength: number,
  tileSize: number
): TrailTailTrim | null => {
  const tiles = resolveTrailLimitTiles();
  if (tiles === null || !(tileSize > 0)) return null;
  return trimTrailVerticesToTail(vertices, totalLength, tiles * tileSize, TRAIL_LIMIT.featherTiles * tileSize);
};
