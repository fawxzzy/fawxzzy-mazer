import { describe, expect, test } from 'vitest';
import { KEY_GLYPH_VARIANTS, resolveKeyGlyphReach, resolveKeyGlyphShape } from '../../src/render/keyGlyph';
import {
  DEFAULT_SHARD_GLYPH_VARIANT,
  parseShardGlyphVariant,
  resolveShardGlyphVariant,
  setShardGlyphVariantOverride,
  type ShardGlyphVariant
} from '../../src/render/shardGlyphVariant';
import {
  SHARD_BOARD_FIT,
  SHARD_LOOK,
  resolveShardBoardGlyph,
  resolveShardBoardPingScale,
  resolveShardGemGeometry
} from '../../src/render/shardLook';

const VARIANTS: readonly ShardGlyphVariant[] = ['gem', ...KEY_GLYPH_VARIANTS];
const TILES = [8, 12, 14, 18, 24, 32, 48, 64];
/** The clean floor half-width (and the free disc at a dead end), measured on a real capture: rim + shadow band take 0.17 of a tile per side. */
const FREE_DISC_OF_TILE = 0.33;

const silhouette = (variant: ShardGlyphVariant, halfHeight: number, halfWidth: number): { x: number; y: number }[] => {
  if (variant !== 'gem') return [...resolveKeyGlyphShape(variant, 0, 0, halfHeight, halfWidth, SHARD_LOOK.gem.girdleRise).silhouette];
  const g = resolveShardGemGeometry(0, 0, halfHeight, halfWidth);
  return [g.top, g.right, g.bottom, g.left];
};

const reachOf = (points: readonly { x: number; y: number }[]): number => Math.max(...points.map((p) => Math.hypot(p.x, p.y)));

describe('key glyph shapes', () => {
  test.each(KEY_GLYPH_VARIANTS)('variant %s is centred on its anchor, both ways', (variant) => {
    const pts = resolveKeyGlyphShape(variant, 0, 0, 40, 27, SHARD_LOOK.gem.girdleRise).silhouette;
    const xs = pts.map((p) => p.x);
    const ys = pts.map((p) => p.y);
    // The bow is a many-sided polygon, so its widest point can sit a hair off the exact circle: allow 0.5% of the half-height.
    expect(Math.abs((Math.min(...xs) + Math.max(...xs)) / 2)).toBeLessThan(0.005 * 40);
    expect(Math.abs((Math.min(...ys) + Math.max(...ys)) / 2)).toBeLessThan(0.005 * 40);
    expect(Math.max(...ys)).toBeCloseTo(40, 5);
  });

  test.each(KEY_GLYPH_VARIANTS)('variant %s reach matches its farthest vertex', (variant) => {
    const ratio = SHARD_LOOK.gem.halfWidthOfTile / SHARD_LOOK.gem.halfHeightOfTile;
    const direct = reachOf(resolveKeyGlyphShape(variant, 0, 0, 1, ratio, SHARD_LOOK.gem.girdleRise).silhouette);
    expect(resolveKeyGlyphReach(variant, ratio, SHARD_LOOK.gem.girdleRise)).toBeCloseTo(direct, 9);
    expect(direct).toBeGreaterThanOrEqual(1 - 1e-9);
  });
});

describe('board glyph fit', () => {
  test.each(VARIANTS)('%s stays inside the free disc at its biggest breath, keyline included', (variant) => {
    for (const tile of TILES) {
      const box = resolveShardBoardGlyph(tile, variant, 1);
      const breathed = silhouette(variant, box.halfHeight * SHARD_LOOK.gem.breatheMax, box.halfWidth * SHARD_LOOK.gem.breatheMax);
      const outer = reachOf(breathed) + box.keylinePx;
      expect(outer, `${variant} @${tile}`).toBeLessThanOrEqual(tile * FREE_DISC_OF_TILE);
      expect(outer, `${variant} @${tile} reach`).toBeLessThanOrEqual((tile * SHARD_BOARD_FIT.reachOfTile) + 1e-9 + (box.keylinePx * 0.6));
    }
  });

  test.each(VARIANTS)('%s is drawn about the tile centre and keeps its proportions', (variant) => {
    const box = resolveShardBoardGlyph(24, variant, 1);
    expect(box.halfWidth / box.halfHeight).toBeCloseTo(SHARD_LOOK.gem.halfWidthOfTile / SHARD_LOOK.gem.halfHeightOfTile, 9);
    const pts = silhouette(variant, box.halfHeight, box.halfWidth);
    const xs = pts.map((p) => p.x);
    expect(Math.abs((Math.min(...xs) + Math.max(...xs)) / 2)).toBeLessThan(0.005 * box.halfHeight);
  });

  test('it scales with the tile and never grows past the old box', () => {
    let last = 0;
    for (const tile of TILES) {
      const box = resolveShardBoardGlyph(tile, 'gem', 1);
      expect(box.halfHeight).toBeGreaterThan(last);
      expect(box.halfHeight).toBeLessThanOrEqual(tile * SHARD_LOOK.gem.halfHeightOfTile);
      last = box.halfHeight;
    }
  });

  test('the keyline is never thicker than the hairline and thins on small tiles', () => {
    expect(resolveShardBoardGlyph(64, 'gem', 1).keylinePx).toBe(1);
    expect(resolveShardBoardGlyph(8, 'gem', 1).keylinePx).toBeLessThan(1);
    expect(resolveShardBoardGlyph(8, 'gem', 1).keylinePx).toBeGreaterThanOrEqual(SHARD_BOARD_FIT.keylineMinCss);
  });

  test('a zero or broken tile gives an empty box, not NaN', () => {
    for (const tile of [0, -4, Number.NaN]) {
      const box = resolveShardBoardGlyph(tile, 'gem', 1);
      expect(box.halfHeight).toBe(0);
      expect(Number.isFinite(box.halfWidth)).toBe(true);
    }
  });
});

describe('board ping fit', () => {
  test.each(VARIANTS)('%s ping ring ends inside the tile cell and never exceeds the unfitted scale', (variant) => {
    for (const tile of TILES) {
      const box = resolveShardBoardGlyph(tile, variant, 1);
      for (const scale of [SHARD_LOOK.ping.fromScale, 1.3, SHARD_LOOK.ping.toScale]) {
        const fitted = resolveShardBoardPingScale(scale, tile, box);
        expect(fitted).toBeLessThanOrEqual(scale + 1e-9);
        expect(fitted).toBeGreaterThanOrEqual(SHARD_LOOK.ping.fromScale - 1e-9);
        const ring = reachOf(silhouette(variant, box.halfHeight * fitted, box.halfWidth * fitted)) + (SHARD_LOOK.ping.strokeCss / 2);
        expect(ring, `${variant} @${tile} x${scale}`).toBeLessThanOrEqual((tile * SHARD_BOARD_FIT.pingReachOfTile) + 1e-6);
      }
    }
  });

  test('the ping still starts on the glyph and still grows', () => {
    const box = resolveShardBoardGlyph(24, 'gem', 1);
    expect(resolveShardBoardPingScale(SHARD_LOOK.ping.fromScale, 24, box)).toBeCloseTo(SHARD_LOOK.ping.fromScale, 9);
    expect(resolveShardBoardPingScale(SHARD_LOOK.ping.toScale, 24, box)).toBeGreaterThan(1.2);
  });
});

describe('?keyIcon= switch', () => {
  test('the default key is the owner\'s pick, A Skeleton (2026-12-01)', () => {
    expect(DEFAULT_SHARD_GLYPH_VARIANT).toBe('A');
    setShardGlyphVariantOverride(null);
    // Vitest runs without a page query, so an un-overridden page resolves to the default.
    expect(resolveShardGlyphVariant()).toBe('A');
  });

  test('no switch or a stray value is the default key; gem and A-D (any case) pick a look', () => {
    expect(parseShardGlyphVariant('')).toBe('A');
    expect(parseShardGlyphVariant(null)).toBe('A');
    expect(parseShardGlyphVariant(undefined)).toBe('A');
    expect(parseShardGlyphVariant('?previewLevel=10')).toBe('A');
    expect(parseShardGlyphVariant('?keyIcon=z')).toBe('A');
    expect(parseShardGlyphVariant('?keyIcon=')).toBe('A');
    expect(parseShardGlyphVariant('?keyIcon=gem')).toBe('gem');
    expect(parseShardGlyphVariant('?previewLevel=10&keyIcon=GEM')).toBe('gem');
    expect(parseShardGlyphVariant('gem')).toBe('gem');
    expect(parseShardGlyphVariant('?keyIcon=a')).toBe('A');
    expect(parseShardGlyphVariant('?previewLevel=10&keyIcon=b')).toBe('B');
    expect(parseShardGlyphVariant('?keyIcon=D')).toBe('D');
    expect(parseShardGlyphVariant('c')).toBe('C');
    expect(parseShardGlyphVariant('keyIcon=C')).toBe('C');
  });

  test('an override wins and null restores the default', () => {
    setShardGlyphVariantOverride('gem');
    expect(resolveShardGlyphVariant()).toBe('gem');
    setShardGlyphVariantOverride('C');
    expect(resolveShardGlyphVariant()).toBe('C');
    setShardGlyphVariantOverride(null);
    expect(resolveShardGlyphVariant()).toBe('A');
  });
});
