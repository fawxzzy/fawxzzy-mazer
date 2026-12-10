// HUD keep-out (2026-12-10): the board cells the in-game HUD covers (the header icons and the key counter pill), as a
// short list of cell rectangles. ONE footprint, defined once from the real layout px (legacyHudKeepOutPlan.ts) and read
// by every rule that must keep a marked tile out from under it: the start, the end star (legacyMaze.ts), the keys
// (shardPlacementRules.ts) and the Switch. Before this the footprint was defined twice: a corner rectangle sized from
// the grid for keys only (resolveShardPlayHudKeepOut) and the real px frames the HUD is drawn at; nothing tied them
// together, so the start and the star never saw it and the key rectangle missed the real pill from L400 and at 320 px.
// Pure: no Phaser, DOM, clock or randomness.

/** A rectangle of board cells: `cols` x `rows` starting at (`left`, `top`). */
export interface LegacyHudCellRect {
  readonly left: number;
  readonly top: number;
  readonly cols: number;
  readonly rows: number;
}

/** Most rectangles a footprint carries (three header icons and the pill; headroom for one more). */
export const LEGACY_HUD_KEEP_OUT_MAX_RECTS = 6;

/**
 * The footprint as a clean list (whole non-negative cells, at least one cell each), or null when there is nothing to
 * keep clear. Anything that is not a list of rectangles reads as null, so a profile without the field and a profile with
 * a malformed one build the same maze.
 */
export const normalizeLegacyHudKeepOut = (value: unknown): readonly LegacyHudCellRect[] | null => {
  if (!Array.isArray(value)) return null;
  const rects: LegacyHudCellRect[] = [];
  for (const raw of value.slice(0, LEGACY_HUD_KEEP_OUT_MAX_RECTS)) {
    const rect = raw as Partial<LegacyHudCellRect> | null;
    if (rect === null || typeof rect !== 'object') continue;
    const { left, top, cols, rows } = rect;
    if (![left, top, cols, rows].every((n) => typeof n === 'number' && Number.isFinite(n))) continue;
    const l = Math.max(0, Math.floor(left!));
    const t = Math.max(0, Math.floor(top!));
    const c = Math.floor(cols!);
    const r = Math.floor(rows!);
    if (c >= 1 && r >= 1) rects.push({ left: l, top: t, cols: c, rows: r });
  }
  return rects.length > 0 ? rects : null;
};

/** True when cell (x, y) lies inside any rectangle of the footprint (null / empty = nowhere). */
export const isCellInHudKeepOut = (rects: readonly LegacyHudCellRect[] | null | undefined, x: number, y: number): boolean => {
  if (rects === null || rects === undefined) return false;
  for (const rect of rects) {
    if (x >= rect.left && x < rect.left + rect.cols && y >= rect.top && y < rect.top + rect.rows) return true;
  }
  return false;
};
