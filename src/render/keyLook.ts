// Key visibility (2026-12-02, Zac: "the key icon is really hard to spot / see in the maze"; then "glow and sonar ring in the
// shape of the object, so a key" and "get it deployed").
//
// The board key is held inside the clear floor of its tile (shardLook.ts SHARD_BOARD_FIT: 0.31 of a tile from the centre,
// the owner's "centred in the tiles and not overlapping any edges"), so it cannot simply grow. Two things that need no more
// size are ON for everyone, both drawn in the KEY'S OWN SHAPE (the silhouette the glyph is painted from), never as circles:
//   glow    a soft halo hugging the key in the shard tone, breathing with the key (the end star's beacon language)
//   sonar   the key's outline in the shard tone that leaves the key, widens over the walls and fades (the end star's outward ping)
// `?keyLook=` stays as the switch (the skin registry, like `?keyIcon=`): a comma list of `glow,sonar,plate`, or `none` for the
// pre-2026-12-02 look. `plate` (a dark disc and ring under the key, a smaller key inside) was previewed and not picked.
// Pure: no Phaser, DOM, randomness or wall clock.
import { MOTION_EASING, MOTION_LOOP_MS } from './motionScale';

export const KEY_LOOK_QUERY_PARAM = 'keyLook';
export const KEY_LOOK_IDS = ['glow', 'sonar', 'plate'] as const;
export type KeyLookId = (typeof KEY_LOOK_IDS)[number];
export type KeyLookSet = ReadonlySet<KeyLookId>;

export const KEY_LOOK = Object.freeze({
  glow: Object.freeze({
    /** Key-shaped halo: the silhouette stroked at these widths (css px, widest first), each at `stepAlpha`, so it falls off outward. */
    widthsCss: Object.freeze([16, 14.2, 12.4, 10.6, 8.8, 7, 5.2, 3.4]),
    /** Alpha of each stroke at the breath's peak; the stack adds up toward the key. */
    stepAlpha: 0.11,
    /** The halo swings between this share of its peak and all of it, with the key's breath. */
    swing: 0.4
  }),
  sonar: Object.freeze({
    periodMs: MOTION_LOOP_MS.blink,
    durationMs: 1500,
    /** The outline grows from the key's own size to this multiple of it. */
    fromScale: 1,
    toScale: 3,
    strokeCss: 2,
    peakAlpha: 0.85
  }),
  plate: Object.freeze({
    /** Disc radius as a share of the tile (the ring stays inside the clear floor, about 0.31 incl. its stroke), and the key's reach inside it. */
    radiusOfTile: 0.285,
    keyReachOfTile: 0.235,
    fillAlpha: 0.9,
    ringStrokeCss: 1.5,
    ringAlpha: 0.95
  })
});

/** What everyone sees: the key-shaped glow and sonar. */
export const DEFAULT_KEY_LOOKS: KeyLookSet = new Set<KeyLookId>(['glow', 'sonar']);
const NONE: KeyLookSet = new Set<KeyLookId>();

/** `?keyLook=` value (or a whole search string) to a set of looks; no switch or anything unknown is the default, `none` is the plain key. */
export const parseKeyLook = (search: string | null | undefined): KeyLookSet => {
  if (typeof search !== 'string' || search.length === 0) return DEFAULT_KEY_LOOKS;
  let raw: string | null = null;
  try {
    raw = new URLSearchParams(search.startsWith('?') || search.includes('=') ? search : `${KEY_LOOK_QUERY_PARAM}=${search}`).get(KEY_LOOK_QUERY_PARAM);
  } catch {
    return DEFAULT_KEY_LOOKS;
  }
  if (raw === null) return DEFAULT_KEY_LOOKS;
  const picked = new Set<KeyLookId>();
  for (const part of raw.split(',')) {
    const id = part.trim().toLowerCase();
    if (id === 'none' || id === 'off') return NONE;
    if ((KEY_LOOK_IDS as readonly string[]).includes(id)) picked.add(id as KeyLookId);
  }
  return picked.size === 0 ? DEFAULT_KEY_LOOKS : picked;
};

let cached: KeyLookSet | null = null;
let override: KeyLookSet | null = null;

/** The active looks: a test override, else the page's `?keyLook=` (read once), else the defaults. */
export const resolveKeyLook = (): KeyLookSet => {
  if (override !== null) return override;
  if (cached === null) {
    let search = '';
    try {
      search = typeof globalThis.location === 'undefined' ? '' : globalThis.location.search;
    } catch {
      search = '';
    }
    cached = parseKeyLook(search);
  }
  return cached;
};

/** Tests and demo pages: force a set (null restores the page's own). */
export const setKeyLookOverride = (looks: KeyLookSet | null): void => {
  override = looks;
};

const wrap = (value: number, period: number): number => ((value % period) + period) % period;

/**
 * The sonar outline at `timeMs`: its scale on the key (1 = the key's own size) and alpha. It leaves the key, widens over the
 * walls and fades. Null between rings and under reduced motion (no moving rings there, like every other ping).
 */
export const resolveKeySonar = (timeMs: number, reducedMotion: boolean): { scale: number; alpha: number } | null => {
  if (reducedMotion || !Number.isFinite(timeMs)) return null;
  const k = KEY_LOOK.sonar;
  const within = wrap(timeMs, k.periodMs);
  if (within >= k.durationMs) return null;
  const t = within / k.durationMs;
  return {
    scale: k.fromScale + ((k.toScale - k.fromScale) * MOTION_EASING.easeOutCubic(t)),
    alpha: k.peakAlpha * (1 - t)
  };
};

/** The halo's alpha multiplier for a breath `scale` between `breatheMin` and `breatheMax` (0.8 at the key's resting size, so a still frame under reduced motion is steady). */
export const resolveKeyGlowPulse = (breathScale: number, breatheMin: number, breatheMax: number): number => {
  const span = breatheMax - breatheMin;
  if (!(span > 0) || !Number.isFinite(breathScale)) return 1;
  const wave = Math.max(0, Math.min(1, (breathScale - breatheMin) / span));
  return (1 - KEY_LOOK.glow.swing) + (KEY_LOOK.glow.swing * wave);
};
