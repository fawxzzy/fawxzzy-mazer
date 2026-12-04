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

/** The numbers one sonar ring needs (resolveKeySonar). */
export interface SonarShape {
  readonly periodMs: number;
  readonly durationMs: number;
  readonly fromScale: number;
  readonly toScale: number;
  readonly strokeCss: number;
  readonly peakAlpha: number;
}

/**
 * How strong the key look is (`?keyPower=`, 2026-12-03). Zac, after A shipped: "why doesnt the key object have a key shaped
 * ping effect like i asked for before? and its glow is weak its still hard to see". A real capture showed why: at about
 * 12 css px tall the key's 2 px ping widens only to 3x and sits on its own halo, so it reads as a smudge; the halo's outer
 * strokes are 0.11 alpha. Every strength is drawn from the key's own silhouette, never circles. A is the look shipped in
 * #759 and stays the reference; the others only change the numbers below.
 */
export interface KeyPowerPreset {
  readonly id: string;
  readonly label: string;
  readonly glow: { readonly widthsCss: readonly number[]; readonly stepAlpha: number; readonly swing: number };
  /** A bright outline hugging the key (white-mixed tone), drawn after the halo and under the key; 0 stroke = none. */
  readonly core: { readonly strokeCss: number; readonly alpha: number; readonly whiteMix: number };
  readonly sonar: SonarShape & {
    readonly rings: number;
    /** Each extra ring starts this long after the one before it. */
    readonly staggerMs: number;
    /** Alpha stays high until late (1 - t squared) instead of fading linearly. */
    readonly holdAlpha: boolean;
    /** A dark outline of the same shape under each ring so it reads over the teal walls; 0 = none. */
    readonly casingExtraCss: number;
    readonly casingAlpha: number;
  };
}

const glowStack = (from: number, to: number, steps: number): readonly number[] =>
  Object.freeze(Array.from({ length: steps }, (_, i) => Math.round((from + (((to - from) * i) / (steps - 1))) * 10) / 10));

export const KEY_POWER_PRESETS = Object.freeze({
  A: Object.freeze({
    id: 'A',
    label: 'Shipped look (PR 759)',
    glow: KEY_LOOK.glow,
    core: Object.freeze({ strokeCss: 0, alpha: 0, whiteMix: 0 }),
    sonar: Object.freeze({ ...KEY_LOOK.sonar, rings: 1, staggerMs: 0, holdAlpha: false, casingExtraCss: 0, casingAlpha: 0 })
  }),
  B: Object.freeze({
    id: 'B',
    label: 'Brighter and wider',
    glow: Object.freeze({ widthsCss: glowStack(24, 4, 8), stepAlpha: 0.2, swing: 0.4 }),
    core: Object.freeze({ strokeCss: 0, alpha: 0, whiteMix: 0 }),
    sonar: Object.freeze({
      periodMs: MOTION_LOOP_MS.blink, durationMs: 1800, fromScale: 1, toScale: 4.5, strokeCss: 3, peakAlpha: 1,
      rings: 1, staggerMs: 0, holdAlpha: true, casingExtraCss: 0, casingAlpha: 0
    })
  }),
  C: Object.freeze({
    id: 'C',
    label: 'Neon outline + big ping',
    glow: Object.freeze({ widthsCss: glowStack(24, 4, 8), stepAlpha: 0.2, swing: 0.4 }),
    core: Object.freeze({ strokeCss: 4.5, alpha: 0.95, whiteMix: 0.55 }),
    sonar: Object.freeze({
      periodMs: MOTION_LOOP_MS.blink, durationMs: 2000, fromScale: 1, toScale: 6, strokeCss: 3, peakAlpha: 1,
      rings: 1, staggerMs: 0, holdAlpha: true, casingExtraCss: 3, casingAlpha: 0.6
    })
  }),
  D: Object.freeze({
    id: 'D',
    label: 'Neon outline + three-ring sonar',
    glow: Object.freeze({ widthsCss: glowStack(28, 4, 8), stepAlpha: 0.24, swing: 0.4 }),
    core: Object.freeze({ strokeCss: 4.5, alpha: 0.95, whiteMix: 0.55 }),
    sonar: Object.freeze({
      periodMs: MOTION_LOOP_MS.blink, durationMs: 2200, fromScale: 1, toScale: 7, strokeCss: 3, peakAlpha: 1,
      rings: 3, staggerMs: 800, holdAlpha: true, casingExtraCss: 3, casingAlpha: 0.6
    })
  })
});
export type KeyPowerId = keyof typeof KEY_POWER_PRESETS;
export const KEY_POWER_QUERY_PARAM = 'keyPower';
/** The strength everyone sees. C: Zac picked between B and C on a live options page (2026-12-03) and left the choice to Claude. A, B and D stay reachable with `?keyPower=`. */
export const DEFAULT_KEY_POWER: KeyPowerId = 'C';

/** `?keyPower=` value (or a whole search string) to a preset id; no switch or anything unknown is the default. */
export const parseKeyPower = (search: string | null | undefined): KeyPowerId => {
  if (typeof search !== 'string' || search.length === 0) return DEFAULT_KEY_POWER;
  let raw: string | null = null;
  try {
    raw = new URLSearchParams(search.startsWith('?') || search.includes('=') ? search : `${KEY_POWER_QUERY_PARAM}=${search}`).get(KEY_POWER_QUERY_PARAM);
  } catch {
    return DEFAULT_KEY_POWER;
  }
  const id = raw === null ? '' : raw.trim().toUpperCase();
  return Object.prototype.hasOwnProperty.call(KEY_POWER_PRESETS, id) ? (id as KeyPowerId) : DEFAULT_KEY_POWER;
};

let cachedPower: KeyPowerId | null = null;
let powerOverride: KeyPowerId | null = null;

/** The active strength: a test override, else the page's `?keyPower=` (read once), else the default. */
export const resolveKeyPower = (): KeyPowerPreset => {
  if (powerOverride !== null) return KEY_POWER_PRESETS[powerOverride];
  if (cachedPower === null) {
    let search = '';
    try {
      search = typeof globalThis.location === 'undefined' ? '' : globalThis.location.search;
    } catch {
      search = '';
    }
    cachedPower = parseKeyPower(search);
  }
  return KEY_POWER_PRESETS[cachedPower];
};

/** Tests and demo pages: force a strength (null restores the page's own). */
export const setKeyPowerOverride = (id: KeyPowerId | null): void => {
  powerOverride = id;
};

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
export const resolveKeySonar = (
  timeMs: number,
  reducedMotion: boolean,
  k: SonarShape = KEY_LOOK.sonar,
  holdAlpha = false
): { scale: number; alpha: number } | null => {
  if (reducedMotion || !Number.isFinite(timeMs)) return null;
  const within = wrap(timeMs, k.periodMs);
  if (within >= k.durationMs) return null;
  const t = within / k.durationMs;
  return {
    scale: k.fromScale + ((k.toScale - k.fromScale) * MOTION_EASING.easeOutCubic(t)),
    // Linear fade (the shipped ping), or held bright then dropping (a ping that is still readable at its widest).
    alpha: k.peakAlpha * (holdAlpha ? 1 - (t * t) : 1 - t)
  };
};

/** The halo's alpha multiplier for a breath `scale` between `breatheMin` and `breatheMax` (0.8 at the key's resting size, so a still frame under reduced motion is steady). */
export const resolveKeyGlowPulse = (breathScale: number, breatheMin: number, breatheMax: number): number => {
  const span = breatheMax - breatheMin;
  if (!(span > 0) || !Number.isFinite(breathScale)) return 1;
  const wave = Math.max(0, Math.min(1, (breathScale - breatheMin) / span));
  return (1 - KEY_LOOK.glow.swing) + (KEY_LOOK.glow.swing * wave);
};
