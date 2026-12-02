// Which glyph stands for the "key" on every surface (board, HUD pill, ping ring, Guide row, intro card).
// 2026-12-01: Zac asked for a key image instead of the gem and picked A, the Skeleton key (round bow, straight shaft,
// two teeth), from the options page. A is the default now. The `?keyIcon=` switch stays as a preview override
// (`gem|A|B|C|D`, case-insensitive) so the old gem and the unpicked designs B Chip, C Gem bow and D Star bow stay
// reachable for the skin registry (docs/playbook-notes/2026-12-01-mazer-key-counter-and-icon.md).
import { KEY_GLYPH_VARIANTS, type KeyGlyphVariant } from './keyGlyph';

export type ShardGlyphVariant = 'gem' | KeyGlyphVariant;

export const SHARD_GLYPH_QUERY_PARAM = 'keyIcon';

/** The key everyone sees: the owner's pick (2026-12-01), A Skeleton. */
export const DEFAULT_SHARD_GLYPH_VARIANT: ShardGlyphVariant = 'A';

/** `?keyIcon=` value (or a whole search string) to a variant; no switch or anything unknown is the default key. */
export const parseShardGlyphVariant = (search: string | null | undefined): ShardGlyphVariant => {
  if (typeof search !== 'string' || search.length === 0) return DEFAULT_SHARD_GLYPH_VARIANT;
  let raw: string | null = null;
  try {
    raw = new URLSearchParams(search.startsWith('?') || search.includes('=') ? search : `${SHARD_GLYPH_QUERY_PARAM}=${search}`).get(SHARD_GLYPH_QUERY_PARAM);
  } catch {
    return DEFAULT_SHARD_GLYPH_VARIANT;
  }
  const trimmed = raw === null ? '' : raw.trim();
  if (trimmed.toLowerCase() === 'gem') return 'gem';
  const upper = trimmed.toUpperCase();
  return (KEY_GLYPH_VARIANTS as readonly string[]).includes(upper) ? (upper as KeyGlyphVariant) : DEFAULT_SHARD_GLYPH_VARIANT;
};

let cached: ShardGlyphVariant | null = null;
let override: ShardGlyphVariant | null = null;

/** The active variant: a test override, else the page's `?keyIcon=` (read once), else the default key. */
export const resolveShardGlyphVariant = (): ShardGlyphVariant => {
  if (override !== null) return override;
  if (cached === null) {
    let search = '';
    try {
      search = typeof globalThis.location === 'undefined' ? '' : globalThis.location.search;
    } catch {
      search = '';
    }
    cached = parseShardGlyphVariant(search);
  }
  return cached;
};

/** Tests and demo pages: force a variant (null restores the page's own). */
export const setShardGlyphVariantOverride = (variant: ShardGlyphVariant | null): void => {
  override = variant;
};
