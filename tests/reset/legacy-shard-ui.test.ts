import { describe, expect, test, vi } from 'vitest';

// The scene classes in these modules need a canvas; the pure functions tested here do not.
vi.mock('phaser', () => ({ default: { Renderer: { Canvas: { SetTransform: () => true } } } }));

import { COACH_MARK, resolveCoachMarkPill, resolveCoachMarkPulse } from '../../src/render/coachMarkView';
import {
  resolveShardBreathScale,
  resolveShardCollectPop,
  resolveShardGatherEndMs,
  resolveShardGatherFlight,
  resolveShardGemGeometry,
  resolveShardGemOutlineDots,
  resolveShardGoalVisual,
  resolveShardHudFade,
  resolveShardHudFadeEndMs,
  resolveShardHudModel,
  resolveShardPing,
  resolveShardRelativeLuminance,
  resolveShardTone,
  resolveShardToneAtStep,
  SHARD_HUD_MAX_PIPS,
  SHARD_LOCKED_GOAL_BEACON_VISIBLE,
  SHARD_LOOK,
  SHARD_TONE_REST,
  shardToneCss
} from '../../src/render/shardLook';
import { resolveShardHudAlpha, resolveShardHudPill, SHARD_HUD } from '../../src/render/shardSceneLayer';
import { resolveShardHudFrame } from '../../src/render/shardPlayPresenter';
import { resolveLegacyHeaderControlFrame } from '../../src/legacy-runtime/legacyHeaderControl';
import { designTokens } from '../../src/theme/tokens';

/*
 * H8 shards UI v1: the pure timeline and layout functions behind the gem, the caged star, the HUD chip,
 * the coach mark and the notice placement. Pixels are checked in the PR's captures; these pin the meaning.
 */

describe('shard gem (sharper A Gem)', () => {
  test('geometry is a tall, pointed diamond around its centre', () => {
    const g = resolveShardGemGeometry(10, 20, 8, 4);
    expect(g.top.y).toBeLessThan(20);
    expect(g.bottom.y).toBeGreaterThan(20);
    expect(g.bottom.y - g.top.y).toBeGreaterThan(g.right.x - g.left.x);
  });

  test('the dotted outline puts the asked number of dots on each edge', () => {
    const dots = resolveShardGemOutlineDots(resolveShardGemGeometry(0, 0, 8, 4), 3);
    expect(dots.length).toBeGreaterThanOrEqual(4 * 3);
    expect(dots.every((p) => Number.isFinite(p.x) && Number.isFinite(p.y))).toBe(true);
  });

  test('breath and collect pop stand still under reduced motion', () => {
    expect(resolveShardBreathScale(1234, true)).toBe(1);
    const breaths = [0, 400, 800, 1200].map((t) => resolveShardBreathScale(t, false));
    expect(new Set(breaths).size).toBeGreaterThan(1);
    const pop = resolveShardCollectPop(0, false);
    expect(pop).not.toBeNull();
    expect(resolveShardCollectPop(60_000, false)).toBeNull();
  });
});

describe('caged star timeline', () => {
  test('locked: caged, no burst, no spin clock, no notice; the beacon toggle hides it', () => {
    expect(SHARD_LOCKED_GOAL_BEACON_VISIBLE).toBe(false);
    expect(resolveShardGoalVisual(null, 5000, 1, false)).toEqual({
      phase: 'locked', cageAlpha: 1, caged: true, burst: null, spinFromMs: null, noticeDue: false
    });
  });

  test('the locked star has no ring to turn and no inward ping (Zac 2026-12-07: B padlock, no ping, no rotating)', async () => {
    const look = await import('../../src/render/shardLook');
    expect(look).not.toHaveProperty('resolveShardCageRotation');
    expect(look).not.toHaveProperty('resolveShardInwardPing');
    expect(look).not.toHaveProperty('drawShardCageRing');
    expect(SHARD_LOOK).not.toHaveProperty('inwardPing');
    expect(SHARD_LOOK.cage.lockedStarOpacity).toBeGreaterThan(0);
    expect(SHARD_LOOK.cage.lockedStarOpacity).toBeLessThan(1);
  });

  test('full motion unlock: gather, then burst, then open with the notice due and the spin clock at the burst', () => {
    const unlockAt = 10_000;
    const count = 3;
    const gatherEnd = resolveShardGatherEndMs(count);
    expect(gatherEnd).toBeGreaterThan(0);
    const gather = resolveShardGoalVisual(unlockAt, unlockAt + (gatherEnd / 2), count, false);
    expect(gather).toMatchObject({ phase: 'gather', caged: true, noticeDue: false });
    const burst = resolveShardGoalVisual(unlockAt, unlockAt + gatherEnd + (SHARD_LOOK.burst.ms / 2), count, false);
    expect(burst.phase).toBe('burst');
    expect(burst.caged).toBe(false);
    expect(burst.burst).toBeCloseTo(0.5, 5);
    expect(burst.noticeDue).toBe(false);
    expect(burst.spinFromMs).toBe(unlockAt + gatherEnd);
    const open = resolveShardGoalVisual(unlockAt, unlockAt + gatherEnd + SHARD_LOOK.burst.ms + 1, count, false);
    expect(open).toMatchObject({ phase: 'open', caged: false, cageAlpha: 0, noticeDue: true, spinFromMs: unlockAt + gatherEnd });
  });

  test('reduced motion: no gather, a crossfade to open, the notice due at once', () => {
    const v = resolveShardGoalVisual(1000, 1000, 3, true);
    expect(v.caged).toBe(false);
    expect(v.noticeDue).toBe(true);
    expect(v.burst).toBeNull();
    expect(resolveShardGoalVisual(1000, 1000 + SHARD_LOOK.reducedCrossfadeMs, 3, true).phase).toBe('open');
  });

  test('gather flights launch in turn and land on the star', () => {
    const from = { x: 0, y: 0 };
    const to = { x: 100, y: 50 };
    expect(resolveShardGatherFlight(0, 2, -1, from, to)).toBeNull();
    const mid = resolveShardGatherFlight(0, 2, SHARD_LOOK.gather.flightMs / 2, from, to);
    expect(mid).not.toBeNull();
    expect(mid!.x).toBeGreaterThan(0);
    expect(mid!.x).toBeLessThan(100);
    expect(resolveShardGatherFlight(0, 2, resolveShardGatherEndMs(2) + 1, from, to)).toBeNull();
  });
});

describe('shard tone (rainbow shift, 2026-12-01)', () => {
  const rest = resolveShardRelativeLuminance(SHARD_TONE_REST);

  test('starts at the old gold, and is the gold under reduced motion or a bad clock', () => {
    expect(SHARD_TONE_REST).toBe(0xf4c84a);
    expect(resolveShardToneAtStep(0)).toBe(SHARD_TONE_REST);
    expect(resolveShardTone(0, false)).toBe(SHARD_TONE_REST);
    expect(resolveShardTone(3000, true)).toBe(SHARD_TONE_REST);
    expect(resolveShardTone(Number.NaN, false)).toBe(SHARD_TONE_REST);
    expect(shardToneCss(SHARD_TONE_REST)).toBe('#f4c84a');
  });

  test('walks the whole hue wheel once per period at the gold\'s brightness, so it reads the same on the dark board', () => {
    const period = SHARD_LOOK.tone.periodMs;
    const seen = new Set<number>();
    for (let i = 0; i < 12; i += 1) {
      const tone = resolveShardTone((period / 12) * i, false);
      seen.add(tone);
      expect(Math.abs(resolveShardRelativeLuminance(tone) - rest)).toBeLessThan(0.02);
    }
    expect(seen.size).toBe(12);
    expect(resolveShardTone(period, false)).toBe(SHARD_TONE_REST);
    expect(resolveShardTone(period + 1234, false)).toBe(resolveShardTone(1234, false));
    expect(resolveShardTone(-1, false)).toBe(resolveShardTone(period - 1, false));
  });

  test('is a pure function of time (the menu demo can call it with its own clock)', () => {
    expect(resolveShardTone(2500, false)).toBe(resolveShardTone(2500, false));
    expect(resolveShardToneAtStep(SHARD_LOOK.tone.steps + 7)).toBe(resolveShardToneAtStep(7));
  });
});

describe('next-gem mini ping', () => {
  test('none under reduced motion', () => {
    for (let t = 0; t < SHARD_LOOK.ping.periodMs; t += 50) expect(resolveShardPing(t, true)).toBeNull();
  });

  test('leaves at the breath peak, grows from the gem outward and fades out, then rests until the next one', () => {
    const start = SHARD_LOOK.gem.breathePeriodMs / 2;
    const first = resolveShardPing(start, false)!;
    expect(first.scale).toBeCloseTo(SHARD_LOOK.ping.fromScale);
    expect(first.alpha).toBeCloseTo(SHARD_LOOK.ping.peakAlpha);
    const later = resolveShardPing(start + 300, false)!;
    expect(later.scale).toBeGreaterThan(first.scale);
    expect(later.alpha).toBeLessThan(first.alpha);
    expect(later.scale).toBeLessThanOrEqual(SHARD_LOOK.ping.toScale);
    expect(resolveShardPing(start + (SHARD_LOOK.ping.periodMs * SHARD_LOOK.ping.durationShare) + 1, false)).toBeNull();
    expect(resolveShardPing(start + SHARD_LOOK.ping.periodMs, false)).toEqual(first);
  });
});

describe('HUD chip', () => {
  test('one slot per key at every count, filled as collected; the taken/total count is always there', () => {
    expect(resolveShardHudModel(1, 0)).toEqual({ pips: [false], label: '0/1' });
    expect(resolveShardHudModel(3, 1)).toEqual({ pips: [true, false, false], label: '1/3' });
    expect(resolveShardHudModel(3, 9)).toEqual({ pips: [true, true, true], label: '3/3' });
    // Above the one-row cap every key still has its own slot (the two-row counter, keyCounterLook.ts).
    expect(resolveShardHudModel(SHARD_HUD_MAX_PIPS + 1, 2)).toEqual({ pips: [true, true, false, false, false], label: `2/${SHARD_HUD_MAX_PIPS + 1}` });
    expect(resolveShardHudModel(7, 3).pips).toHaveLength(7);
  });

  test('a missing slot is a solid outline, never dots', () => {
    expect(SHARD_HUD.missingStrokePx).toBeGreaterThan(0);
    expect(Object.keys(SHARD_HUD)).not.toContain('missingDotsPerEdge');
    expect(Object.keys(SHARD_HUD)).not.toContain('missingDotRadius');
  });

  test('the pill is a slim strip under the Menu button: never taller than its slot, slots and count inside it', () => {
    const frame = resolveShardHudFrame({ width: 390, height: 844, hudHeight: 64, hudTop: 0 })!;
    const three = resolveShardHudPill(resolveShardHudModel(3, 1), frame, 40);
    expect(three.height).toBe(Math.min(SHARD_HUD.height, Math.round(frame.size)));
    expect(three.height).toBeLessThan(frame.size + 1);
    expect(three.top).toBeGreaterThanOrEqual(frame.top);
    expect(three.top + three.height).toBeLessThanOrEqual(frame.top + frame.size + 1);
    // Right-aligned: the pill's right edge is the frame's anchor x, and it grows leftward.
    expect(frame.alignRight).toBe(true);
    expect(three.left + three.width).toBe(Math.round(frame.left));
    expect(three.left).toBeLessThan(frame.left);
    expect(three.textX).not.toBeNull();
    expect(three.textX! + 40).toBeLessThanOrEqual(three.left + three.width);
    expect(three.gems.map((gem) => gem.filled)).toEqual([true, false, false]);
    for (const gem of three.gems) {
      expect(gem.cx - three.gemHalfWidth).toBeGreaterThanOrEqual(three.left);
      expect(gem.cx + three.gemHalfWidth).toBeLessThanOrEqual(three.left + three.width);
    }
    expect((three.gemHalfHeight * 2)).toBeLessThan(three.height);
    // The count's width counts: a wider count makes a wider pill.
    expect(resolveShardHudPill(resolveShardHudModel(3, 1), frame, 80).width).toBe(three.width + 40);
    // The default (left-aligned) frame still starts at its left edge.
    expect(resolveShardHudPill(resolveShardHudModel(3, 1), { left: 20, top: 8, size: 22 }, 40).left).toBe(20);
    const four = resolveShardHudPill(resolveShardHudModel(SHARD_HUD_MAX_PIPS, 2), frame, 30);
    expect(four.gems).toHaveLength(SHARD_HUD_MAX_PIPS);
    expect(four.textX).not.toBeNull();
    expect(four.textX! + 30).toBeLessThanOrEqual(four.left + four.width);
    // A cramped slot shrinks the pill and the gems, never past the slot.
    const tight = resolveShardHudPill(resolveShardHudModel(2, 0), { left: 4, top: 4, size: 12 }, 0);
    expect(tight.height).toBe(12);
    expect(tight.gemHalfHeight).toBeGreaterThanOrEqual(2);
  });

  test('the pill holds while locked, then fades out after the burst and stays gone', () => {
    expect(resolveShardHudFade(null, 99_999, 3, false)).toBe(1);
    const end = resolveShardHudFadeEndMs(3, false);
    expect(end).toBe(resolveShardGatherEndMs(3) + SHARD_LOOK.burst.ms + SHARD_LOOK.hud.fadeMs);
    expect(resolveShardHudFade(1000, 1000, 3, false)).toBe(1);
    expect(resolveShardHudFade(1000, 1000 + end - SHARD_LOOK.hud.fadeMs, 3, false)).toBe(1);
    const mid = resolveShardHudFade(1000, 1000 + end - (SHARD_LOOK.hud.fadeMs / 2), 3, false);
    expect(mid).toBeGreaterThan(0);
    expect(mid).toBeLessThan(1);
    expect(resolveShardHudFade(1000, 1000 + end, 3, false)).toBe(0);
    expect(resolveShardHudFade(1000, 1000 + end + 60_000, 3, false)).toBe(0);
    expect(resolveShardHudFadeEndMs(3, true)).toBe(SHARD_LOOK.reducedCrossfadeMs);
    expect(resolveShardHudFade(1000, 1000 + SHARD_LOOK.reducedCrossfadeMs, 3, true)).toBe(0);
  });

  test('steps back when the end star or the player is under it', () => {
    const rect = { left: 16, top: 40, width: 80, height: 32 };
    expect(resolveShardHudAlpha(rect, [])).toBe(1);
    expect(resolveShardHudAlpha(rect, [{ x: 300, y: 300 }])).toBe(1);
    expect(resolveShardHudAlpha(rect, [{ x: 50, y: 50 }])).toBe(SHARD_HUD.occludedAlpha);
    expect(resolveShardHudAlpha(rect, [{ x: 16 - SHARD_HUD.clearMarginPx, y: 40 }])).toBe(SHARD_HUD.occludedAlpha);
    expect(SHARD_HUD.occludedAlpha).toBeGreaterThan(0);
    expect(SHARD_HUD.occludedAlpha).toBeLessThan(1);
  });
});

describe('HUD chip frame', () => {
  test('hangs under the trailing Menu button: right of centre, right edges aligned, below the button and clear of it', () => {
    expect(resolveShardHudFrame(null)).toBeNull();
    const header = { width: 390, height: 844, hudHeight: 64, hudTop: 0 };
    const frame = resolveShardHudFrame(header)!;
    const menu = resolveLegacyHeaderControlFrame({ ...header, placement: 'trailing' });
    expect(frame.alignRight).toBe(true);
    expect(frame.left).toBeGreaterThan(390 / 2);
    expect(frame.left).toBeLessThanOrEqual(390);
    // Right edge sits on the painted glyph's right edge (the glyph overhangs its control frame by 7.5% a side).
    expect(frame.left).toBeGreaterThanOrEqual(menu.right);
    expect(frame.left - menu.right).toBeLessThanOrEqual(Math.ceil(menu.height * 0.075));
    // Below the button's frame and its overhang, with a gap.
    expect(frame.top).toBeGreaterThan(menu.bottom + Math.floor(menu.height * 0.075));
    expect(frame.size).toBe(SHARD_HUD.height);
  });

  test('the top-left header slot is free again', () => {
    const header = { width: 390, height: 844, hudHeight: 64, hudTop: 0 };
    const frame = resolveShardHudFrame(header)!;
    const leading = resolveLegacyHeaderControlFrame({ ...header, placement: 'leading' });
    const pill = resolveShardHudPill(resolveShardHudModel(3, 0), frame, 24);
    expect(pill.left).toBeGreaterThan(leading.right);
  });
});

// Notice placement moved to the shared text card rule (src/render/textCardPlacement.ts), pinned by
// tests/render/text-card-placement.test.ts (rich-text skin, 2026-11-27).

describe('coach mark (reusable)', () => {
  test('pulse is still under reduced motion and breathes otherwise', () => {
    expect(resolveCoachMarkPulse(500, true)).toEqual({ scale: 1, alpha: 0.9 });
    expect(resolveCoachMarkPulse(0, false).scale).toBe(1);
    expect(resolveCoachMarkPulse(COACH_MARK.pulsePeriodMs / 2, false).scale).toBeCloseTo(1 + COACH_MARK.pulseScale, 5);
  });

  test('pill sits above the ring when there is room, else below, clamped inside the view', () => {
    const base = { ringBelow: 20, width: 100, height: 24, minTop: 80, viewWidth: 390 };
    const above = resolveCoachMarkPill({ ...base, centre: { x: 200, y: 300 } });
    expect(above.side).toBe('above');
    expect(above.top + 24).toBeLessThanOrEqual(300 - 20);
    const below = resolveCoachMarkPill({ ...base, centre: { x: 200, y: 100 } });
    expect(below.side).toBe('below');
    expect(below.top).toBeGreaterThanOrEqual(100 + 20);
    const clamped = resolveCoachMarkPill({ ...base, centre: { x: 5, y: 300 } });
    expect(clamped.left).toBe(COACH_MARK.edge);
  });

  test('a spot deep under the header puts the pill just under the header, never on the header controls', () => {
    // 2026-12-09: the pill-only edge coach keeps its "Open edge" label when the opening sits under the header; the pill
    // must land at minTop (the top of the clear board), not at the spot (seen as nothing drawn / a pill on the menu button).
    const base = { ringBelow: 6, width: 100, height: 24, minTop: 80, viewWidth: 390 };
    for (const y of [-40, 0, 20, 49]) {
      const place = resolveCoachMarkPill({ ...base, centre: { x: 200, y } });
      expect(place.side, String(y)).toBe('below');
      expect(place.top, String(y)).toBe(80);
    }
    // A spot just under the header is unchanged: the pill goes below it as before.
    expect(resolveCoachMarkPill({ ...base, centre: { x: 200, y: 90 } }).top).toBe(90 + 6 + COACH_MARK.gap);
  });

  test('pill never covers the avoid box (the player) when the other side of the ring is clear', () => {
    const base = { ringBelow: 20, width: 100, height: 24, minTop: 80, viewWidth: 390 };
    // Player one cell above the ring (a Pulse Gate approached from above): the pill goes under the ring.
    const playerAbove = { x: 180, y: 240, width: 40, height: 40 };
    const under = resolveCoachMarkPill({ ...base, centre: { x: 200, y: 300 }, avoid: playerAbove });
    expect(under.side).toBe('below');
    expect(under.top).toBeGreaterThanOrEqual(300 + 20);
    // Player below the ring: above is clear, unchanged.
    expect(resolveCoachMarkPill({ ...base, centre: { x: 200, y: 300 }, avoid: { x: 180, y: 330, width: 40, height: 40 } }).side).toBe('above');
    // No room above (header) and the player just below the ring: the pill goes below the player, not over them.
    const pastPlayer = resolveCoachMarkPill({ ...base, centre: { x: 200, y: 100 }, avoid: { x: 180, y: 130, width: 40, height: 40 } });
    expect(pastPlayer.side).toBe('below');
    expect(pastPlayer.top).toBe(170 + COACH_MARK.gap);
    // A box that fills the view: nothing is clear, the default rule.
    expect(resolveCoachMarkPill({ ...base, viewHeight: 844, centre: { x: 200, y: 300 }, avoid: { x: 0, y: 0, width: 390, height: 844 } }).side).toBe('above');
    // No avoid box: identical to before.
    expect(resolveCoachMarkPill({ ...base, centre: { x: 200, y: 300 }, avoid: null })).toEqual(resolveCoachMarkPill({ ...base, centre: { x: 200, y: 300 } }));
  });

  test('the pill held under the header never covers the player (review of #812, L100 seed 4)', () => {
    // The reviewer's case: the edge cell centre at y 37 under a header ending at 65, the player box 66-82. Before the
    // fix the clamped pill sat at 65-89, right on the player.
    const exact = resolveCoachMarkPill({
      centre: { x: 76, y: 37 }, ringBelow: 6, width: 96, height: 24, minTop: 65, viewWidth: 390, viewHeight: 844,
      avoid: { x: 64, y: 66, width: 24, height: 16 }
    });
    expect(exact.top).toBeGreaterThanOrEqual(82);
    // Sweep the player over every cell near the clamped edge, for openings across the row (left edge, middle, right
    // edge): the pill is never above the header line, never over the player and always inside the view.
    const tile = 16;
    const originX = 19;
    const rowTop = (row: number): number => 29 + (row * tile);
    const width = 96;
    const height = 24;
    for (const edgeCol of [0, 3, 10, 21]) {
      for (let row = 0; row <= 6; row += 1) {
        for (let col = 0; col <= 21; col += 1) {
          const halo = 4;
          const avoid = { x: originX + (col * tile) - halo, y: rowTop(row) - halo, width: tile + (halo * 2), height: tile + (halo * 2) };
          const place = resolveCoachMarkPill({
            centre: { x: originX + (edgeCol * tile) + (tile / 2), y: rowTop(0) + (tile / 2) },
            ringBelow: 6, width, height, minTop: 65, viewWidth: 390, viewHeight: 844, avoid
          });
          const where = `edge ${edgeCol} player ${col},${row}`;
          expect(place.top, where).toBeGreaterThanOrEqual(65);
          expect(place.left, where).toBeGreaterThanOrEqual(COACH_MARK.edge);
          expect(place.left + width, where).toBeLessThanOrEqual(390 - COACH_MARK.edge);
          const overlap = place.left < avoid.x + avoid.width && avoid.x < place.left + width
            && place.top < avoid.y + avoid.height && avoid.y < place.top + height;
          expect(overlap, where).toBe(false);
        }
      }
    }
  });

  test('sizes come from the token scale', () => {
    const scale = designTokens.spacingPx as readonly number[];
    for (const value of [COACH_MARK.padX, COACH_MARK.padY, COACH_MARK.gap, COACH_MARK.edge, SHARD_HUD.clearMarginPx]) {
      expect(scale).toContain(value);
    }
  });
});
