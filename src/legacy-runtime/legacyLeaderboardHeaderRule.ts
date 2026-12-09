/**
 * Pure geometry for the Leaderboard sheet's mode title sitting in the middle of a rule (owner correction 2026-12-09):
 *
 *   ------------ ENDLESS ------------
 *
 * The title's glyphs are centred on `centerX`; a rule runs from each side of the title (leaving `gap`) out to the
 * card's inner edges. Both rules have the SAME length by construction (the span is symmetric about `centerX`), and
 * both are dropped together when either would be shorter than `minLength`, so the line is never lopsided.
 *
 * Pure: no Phaser, no DOM. The caller measures the glyph width (letter-spacing adds one trailing step after the last
 * glyph; pass the width without it and compensate the text's x with `letterSpacing / 2`, see `titleCenterShift`).
 */
export interface LegacyLeaderboardHeaderRuleInput {
  /** Card inner left and right edges (the title is centred between them). */
  readonly left: number;
  readonly right: number;
  /** Visible glyph width of the title, excluding the trailing letter-spacing step. */
  readonly glyphWidth: number;
  readonly gap: number;
  readonly minLength: number;
}

export interface LegacyLeaderboardHeaderRuleLayout {
  readonly centerX: number;
  /** Null when the rules would be shorter than `minLength` (both sides are then null). */
  readonly leftRule: { readonly x1: number; readonly x2: number } | null;
  readonly rightRule: { readonly x1: number; readonly x2: number } | null;
}

export const layoutLegacyLeaderboardHeaderRule = (input: LegacyLeaderboardHeaderRuleInput): LegacyLeaderboardHeaderRuleLayout => {
  const centerX = (input.left + input.right) / 2;
  const half = Math.max(0, input.glyphWidth) / 2;
  const leftEnd = centerX - half - input.gap;
  const rightStart = centerX + half + input.gap;
  const length = leftEnd - input.left;
  if (!(length >= input.minLength)) {
    return { centerX, leftRule: null, rightRule: null };
  }
  return {
    centerX,
    leftRule: { x1: input.left, x2: leftEnd },
    rightRule: { x1: rightStart, x2: input.right }
  };
};

/**
 * Phaser adds one letter-spacing step AFTER the last glyph too, so a text centred by its box has its glyphs `letterSpacing / 2`
 * LEFT of the box centre (measured: box centre 159, glyph centre 158 at spacing 2). Shift the text's x by this (a positive
 * number) to centre the glyphs.
 */
export const titleCenterShift = (letterSpacing: number): number => Math.max(0, letterSpacing) / 2;
