import { describe, expect, test } from 'vitest';
import type { LegacyLeaderboardEntry } from '../../src/legacy-runtime/legacyLeaderboard';
import {
  LEGACY_LEADERBOARD_PLAN_VIEWPORTS,
  LEGACY_LEADERBOARD_SHEET_SIZES,
  buildLegacyLeaderboardOverlayPlan,
  resolveLegacyLeaderboardRowScreenRect,
  type LegacyLeaderboardOverlayPlan,
  type LegacyLeaderboardPlanRect
} from '../../src/legacy-runtime/legacyLeaderboardOverlayPlan';
import {
  buildLegacyLeaderboardViewModel,
  type LegacyLeaderboardViewState
} from '../../src/legacy-runtime/legacyLeaderboardView';
import {
  layoutLegacyLeaderboardHeaderRule,
  titleCenterShift
} from '../../src/legacy-runtime/legacyLeaderboardHeaderRule';
import {
  LEGACY_LEADERBOARD_ONLINE_WORD_GAP_PX,
  layoutLegacyLeaderboardOnlineCounter,
  resolveLegacyLeaderboardOnlineDisplay
} from '../../src/legacy-runtime/legacyLeaderboardOnlineCounter';
import { buildLegacySettingsSheetPlan, LEGACY_SETTINGS_SIZES } from '../../src/legacy-runtime/legacySettingsSheetPlan';
import { LEGACY_UI_MIN_TOUCH_TARGET } from '../../src/legacy-runtime/legacyUiStandards';

const entries = (count: number): LegacyLeaderboardEntry[] => (
  Array.from({ length: count }, (_, i) => ({
    isRequestingUser: false,
    playerLevel: String(500 - i),
    rank: String(i + 1),
    username: `player${i + 1}`
  }))
);

const baseState = (patch: Partial<LegacyLeaderboardViewState> = {}): LegacyLeaderboardViewState => ({
  entries: entries(50),
  errorMessage: null,
  online: true,
  selfRank: { hasUsername: true, playerLevel: '68', rank: '57' },
  selfUsername: 'qa-player',
  signedIn: true,
  status: 'ready',
  usernameGate: 'ok',
  ...patch
});

const SHAPES: Array<[string, Partial<LegacyLeaderboardViewState>]> = [
  ['ready, you outside top N', {}],
  ['ready, no self rank', { selfRank: null }],
  ['ready, 3 rows', { entries: entries(3) }],
  ['loading', { status: 'loading' }],
  ['empty', { entries: [], status: 'empty' }],
  ['error', { status: 'error' }],
  ['offline', { online: false, status: 'error' }],
  ['signed out', { signedIn: false }],
  ['needs username', { usernameGate: 'needs-username' }]
];

const plans = LEGACY_LEADERBOARD_PLAN_VIEWPORTS.flatMap(({ height, width }) => (
  SHAPES.map(([label, patch]) => ({
    label: `${width}x${height} ${label}`,
    plan: buildLegacyLeaderboardOverlayPlan(buildLegacyLeaderboardViewModel(baseState(patch)), width, height),
    height,
    width
  }))
));

const inside = (inner: LegacyLeaderboardPlanRect, outer: LegacyLeaderboardPlanRect): boolean => (
  inner.left >= outer.left - 0.5
  && inner.top >= outer.top - 0.5
  && inner.left + inner.width <= outer.left + outer.width + 0.5
  && inner.top + inner.height <= outer.top + outer.height + 0.5
);
const overlaps = (a: LegacyLeaderboardPlanRect, b: LegacyLeaderboardPlanRect): boolean => (
  a.left < b.left + b.width && b.left < a.left + a.width && a.top < b.top + b.height && b.top < a.top + a.height
);

describe.each(plans)('leaderboard plan: $label', ({ plan, height, width }) => {
  test('the card is centred and inside the viewport', () => {
    expect(plan.card.left).toBeGreaterThanOrEqual(0);
    expect(plan.card.left + plan.card.width).toBeLessThanOrEqual(width);
    expect(plan.card.top).toBeGreaterThanOrEqual(0);
    expect(plan.card.top + plan.card.height).toBeLessThanOrEqual(height);
    expect(Math.abs((plan.card.left + (plan.card.width / 2)) - (width / 2))).toBeLessThanOrEqual(1);
    const slackTop = plan.card.top - plan.panel.top;
    const slackBottom = (plan.panel.top + plan.panel.height) - (plan.card.top + plan.card.height);
    expect(Math.abs(slackTop - slackBottom)).toBeLessThanOrEqual(1);
  });

  test('the exit and every action are at least the touch-target floor and inside the card', () => {
    expect(plan.exit.height).toBeGreaterThanOrEqual(LEGACY_UI_MIN_TOUCH_TARGET);
    expect(plan.exit.width).toBeGreaterThanOrEqual(LEGACY_UI_MIN_TOUCH_TARGET);
    expect(inside(plan.exit, plan.card)).toBe(true);
    if (plan.stateBlock?.action) {
      const action = plan.stateBlock.action;
      expect(action.height).toBeGreaterThanOrEqual(LEGACY_UI_MIN_TOUCH_TARGET);
      expect(action.width).toBeGreaterThanOrEqual(LEGACY_UI_MIN_TOUCH_TARGET);
      expect(inside(action, plan.card)).toBe(true);
      expect(overlaps(action, plan.exit)).toBe(false);
    }
  });

  test('rows are at least 44 px; list, header, You row and exit are disjoint and inside the card', () => {
    expect(LEGACY_LEADERBOARD_SHEET_SIZES.rowHeight).toBeGreaterThanOrEqual(44);
    expect(LEGACY_LEADERBOARD_SHEET_SIZES.selfRowHeight).toBeGreaterThanOrEqual(44);
    if (plan.list !== null) {
      for (const row of plan.list.rows) {
        expect(row.rect.height).toBeGreaterThanOrEqual(44);
      }
      expect(inside(plan.list.viewport, plan.card)).toBe(true);
      expect(overlaps(plan.list.viewport, plan.exit)).toBe(false);
      if (plan.columnHeader) {
        expect(overlaps(plan.list.viewport, plan.columnHeader.rect)).toBe(false);
        expect(inside(plan.columnHeader.rect, plan.card)).toBe(true);
      }
      if (plan.selfRow) {
        expect(plan.selfRow.rect.height).toBeGreaterThanOrEqual(44);
        expect(inside(plan.selfRow.rect, plan.card)).toBe(true);
        expect(overlaps(plan.selfRow.rect, plan.list.viewport)).toBe(false);
        expect(plan.selfRow.rect.top).toBeGreaterThanOrEqual(plan.list.viewport.top + plan.list.viewport.height);
      }
    }
  });

  test('the rail exists only when the rows truly overflow the list viewport', () => {
    if (plan.list === null) {
      return;
    }
    expect(plan.list.scrollable).toBe(plan.list.contentHeight > plan.list.viewport.height);
    expect(plan.list.maxScrollOffset).toBe(Math.max(0, plan.list.contentHeight - plan.list.viewport.height));
    // The rail sits in the card padding, never over the rows.
    expect(plan.list.railViewport.left + plan.list.railViewport.width)
      .toBeLessThan(plan.card.left + plan.card.width);
    if (!plan.list.scrollable) {
      expect(plan.card.height).toBe(Math.round(plan.naturalCardHeight));
    }
  });

  test('row columns never collide and keep room for the name', () => {
    for (const row of plan.list?.rows.slice(0, 1) ?? []) {
      expect(row.nameLeft).toBeGreaterThan(row.rankCenterX + 24);
      expect(row.nameMaxWidth).toBeGreaterThanOrEqual(80);
      expect(row.nameLeft + row.nameMaxWidth).toBeLessThanOrEqual(row.levelRight - row.levelMaxWidth);
    }
  });
});

describe('leaderboard plan: specifics', () => {
  const find = (label: string): LegacyLeaderboardOverlayPlan => plans.find((p) => p.label === label)!.plan;

  test('uses the Settings sheet card, padding, exit height and rail overhang (cannot drift)', () => {
    const lb = find('390x844 ready, you outside top N');
    const settings = buildLegacySettingsSheetPlan({ context: 'menu', height: 844, signedIn: true, width: 390 });
    expect(lb.card.width).toBe(settings.card.width);
    expect(lb.card.left).toBe(settings.card.left);
    expect(lb.cardPadding).toBe(settings.cardPadding);
    expect(lb.title.centerY - lb.card.top).toBe(settings.title.centerY - settings.card.top);
    expect(lb.exit.height).toBe(LEGACY_SETTINGS_SIZES.actionHeight);
    expect(lb.exit.width).toBe(settings.items[0]!.rect.width);
    expect(lb.list!.railViewport.width - lb.list!.viewport.width).toBe(LEGACY_SETTINGS_SIZES.scrollRailOverhang);
  });

  test('the You row is pinned under the list and present even when the player is outside the top 50', () => {
    for (const { label } of plans.filter((p) => p.label.endsWith('ready, you outside top N'))) {
      const plan = find(label);
      expect(plan.selfRow).not.toBeNull();
      expect(plan.selfRow!.model.rankText).toBe('57');
      expect(plan.selfRow!.model.inList).toBe(false);
      expect(plan.list!.scrollable).toBe(true);
    }
  });

  test('at 320x568 the list still shows several rows next to the exit, header and You row', () => {
    const plan = find('320x568 ready, you outside top N');
    expect(plan.list!.viewport.height).toBeGreaterThanOrEqual(LEGACY_LEADERBOARD_SHEET_SIZES.rowHeight * 5);
    expect(plan.card.height).toBe(plan.panel.height);
  });

  test('3 rows shrink the card to its content instead of leaving an empty full-height card', () => {
    const plan = find('390x844 ready, 3 rows');
    expect(plan.list!.scrollable).toBe(false);
    expect(plan.card.height).toBeLessThan(plan.panel.height);
  });

  test('scroll offset moves rows inside the viewport and is clamped', () => {
    const plan = find('390x844 ready, you outside top N');
    const row = plan.list!.rows[10]!;
    const at0 = resolveLegacyLeaderboardRowScreenRect(plan, row, 0);
    const at100 = resolveLegacyLeaderboardRowScreenRect(plan, row, 100);
    expect(at0.top - at100.top).toBe(100);
    const clamped = resolveLegacyLeaderboardRowScreenRect(plan, row, 1e9);
    expect(at0.top - clamped.top).toBe(plan.list!.maxScrollOffset);
  });

  test('state phases have a state block, no list, no You row and one action at most', () => {
    for (const label of ['empty', 'error', 'offline', 'signed out', 'needs username']) {
      const plan = find(`390x844 ${label}`);
      expect(plan.list).toBeNull();
      expect(plan.selfRow).toBeNull();
      expect(plan.stateBlock).not.toBeNull();
      expect(plan.card.height).toBeLessThan(plan.panel.height);
    }
    // No name editor on the leaderboard (MAZER-ACCT-047): the empty board has no action.
    expect(find('390x844 empty').stateBlock!.action).toBeNull();
    expect(find('390x844 needs username').stateBlock!.action).toBeNull();
    expect(find('390x844 error').stateBlock!.action).not.toBeNull();
  });

  test('loading keeps the header slot (for the status line) and draws skeleton rows', () => {
    const plan = find('390x844 loading');
    expect(plan.columnHeader).not.toBeNull();
    expect(plan.list!.skeletonRows.length).toBeGreaterThan(0);
    expect(plan.list!.rows).toHaveLength(0);
  });

  test('measured body lines grow the state block (so wrapped copy is never clipped)', () => {
    const view = buildLegacyLeaderboardViewModel(baseState({ status: 'error' }));
    const one = buildLegacyLeaderboardOverlayPlan(view, 390, 844, {}, { measureBodyLines: () => 1 });
    const four = buildLegacyLeaderboardOverlayPlan(view, 390, 844, {}, { measureBodyLines: () => 4 });
    expect(four.naturalCardHeight - one.naturalCardHeight).toBe(3 * LEGACY_LEADERBOARD_SHEET_SIZES.stateBodyLineHeight);
    expect((four.stateBlock!.action!.top - four.card.top) - (one.stateBlock!.action!.top - one.card.top)).toBe(3 * LEGACY_LEADERBOARD_SHEET_SIZES.stateBodyLineHeight);
  });

  test('safe-area insets shrink the panel without breaking the plan', () => {
    const view = buildLegacyLeaderboardViewModel(baseState());
    const plan = buildLegacyLeaderboardOverlayPlan(view, 390, 844, { bottom: 34, top: 47 });
    expect(plan.panel.top).toBeGreaterThanOrEqual(47);
    expect(plan.card.top + plan.card.height).toBeLessThanOrEqual(844 - 34);
  });
});

// Zac's picks 1B + 2B (2026-12-08), position corrected 2026-12-09 ("title and description centred, a line on either side
// of the title, the online counter above that"): the header block under the exit row.
describe('leaderboard plan: header block and online counter', () => {
  const planFor = (patch: Partial<LegacyLeaderboardViewState>, width = 390, height = 844) => (
    buildLegacyLeaderboardOverlayPlan(buildLegacyLeaderboardViewModel(baseState(patch)), width, height)
  );

  test('view model: the header is on every board body; the counter only on a loaded board', () => {
    for (const [label, patch] of SHAPES) {
      const view = buildLegacyLeaderboardViewModel(baseState(patch));
      const board = label !== 'signed out' && label !== 'needs username';
      expect(view.modeHeader !== null, label).toBe(board);
      expect(view.showsOnlineCount, label).toBe(label.startsWith('ready'));
    }
    expect(buildLegacyLeaderboardViewModel(baseState()).modeHeader).toEqual({
      accessibilityLabel: 'Endless leaderboard: highest level reached',
      caption: 'Highest level reached',
      eyebrow: 'ENDLESS'
    });
  });

  test('sizes: bold 12 px eyebrow with letter-spacing 2 and a 12 px meaning line under it', () => {
    const z = LEGACY_LEADERBOARD_SHEET_SIZES;
    expect([z.modeEyebrowFontSize, z.modeEyebrowLetterSpacing, z.modeCaptionFontSize, z.onlineFontSize]).toEqual([12, 2, 12, 12]);
    const header = planFor({}).modeHeader!;
    expect(header.eyebrow).toMatchObject({ fontSize: 12, letterSpacing: 2, text: 'ENDLESS' });
    expect(header.caption).toMatchObject({ fontSize: 12, text: 'Highest level reached' });
    expect(header.rect.height).toBe(z.onlineRowHeight + z.modeEyebrowHeight + z.modeCaptionHeight);
    // No counter on a body that cannot show one: the block is just the two lines (no gap where it would be).
    expect(planFor({ status: 'loading' }).modeHeader!.rect.height).toBe(z.modeEyebrowHeight + z.modeCaptionHeight);
  });

  test.each(LEGACY_LEADERBOARD_PLAN_VIEWPORTS)('$width x $height: title and description are centred on the card; counter centred in its own row above the title', ({ width, height }) => {
    const plan = planFor({}, width, height);
    const header = plan.modeHeader!;
    const online = plan.online!;
    const z = LEGACY_LEADERBOARD_SHEET_SIZES;
    const innerCenter = plan.exit.left + (plan.exit.width / 2);
    expect(header.eyebrow.centerX).toBe(innerCenter);
    expect(header.caption.centerX).toBe(innerCenter);
    expect(online.centerX).toBe(innerCenter);
    // Card centre == sheet centre (the card is centred on the panel; rounding of the left edge is at most 0.5 px).
    expect(Math.abs(innerCenter - (plan.card.left + (plan.card.width / 2)))).toBeLessThanOrEqual(0.5);
    // Order top to bottom: counter row, eyebrow, caption; the counter is ABOVE the title, not on its line.
    expect(online.centerY).toBeLessThan(header.eyebrow.centerY);
    expect(header.eyebrow.centerY).toBeLessThan(header.caption.centerY);
    expect(header.eyebrow.centerY - online.centerY).toBeGreaterThanOrEqual(z.onlineRowHeight / 2);
    expect(online.centerY).toBeGreaterThanOrEqual(header.rect.top);
    expect(header.caption.centerY).toBeLessThanOrEqual(header.rect.top + header.rect.height);
    expect(header.caption.maxWidth).toBe(header.rect.width);
    expect(online.maxWidth).toBe(header.rect.width);
    // The rule runs the full inner width on the eyebrow's centre line.
    expect(header.rule).toEqual({
      centerY: header.eyebrow.centerY, gap: z.modeRuleGap, left: header.rect.left, minLength: z.modeRuleMinLength,
      right: header.rect.left + header.rect.width
    });
    expect(Number.isInteger(online.centerY) && Number.isInteger(header.eyebrow.centerY)).toBe(true);
    expect(overlaps(header.rect, plan.exit)).toBe(false);
    // The eyebrow's room leaves a minimum rule plus its gap on each side.
    expect(header.eyebrow.maxWidth).toBeLessThanOrEqual(header.rect.width - (2 * (z.modeRuleGap + z.modeRuleMinLength)));
  });

  test('no counter slot on loading, empty, error, offline, signed-out or username-gate bodies; the rows below do not move for a count', () => {
    for (const [label, patch] of SHAPES.filter(([l]) => !l.startsWith('ready'))) {
      expect(planFor(patch).online, label).toBeNull();
    }
    // Without a counter the block is two lines and the title is the first of them (no empty row above it).
    const loading = planFor({ status: 'loading' }).modeHeader!;
    expect(loading.eyebrow.centerY).toBe(loading.rect.top + Math.round(LEGACY_LEADERBOARD_SHEET_SIZES.modeEyebrowHeight / 2));
    expect(loading.rect.height).toBe(LEGACY_LEADERBOARD_SHEET_SIZES.modeEyebrowHeight + LEGACY_LEADERBOARD_SHEET_SIZES.modeCaptionHeight);
  });

  test('the counter is identical for every mode tab: its slot depends on no mode field', () => {
    const plan = planFor({});
    expect(Object.keys(plan.online!).sort()).toEqual(['centerX', 'centerY', 'fontSize', 'maxWidth']);
  });
});

describe('leaderboard header rule (legacyLeaderboardHeaderRule.ts)', () => {
  test('both rules have the same length and the title sits exactly between them', () => {
    for (const [left, right, glyph] of [[16, 288, 56], [16.5, 373.5, 62.5], [8, 352, 70.25]] as const) {
      const layout = layoutLegacyLeaderboardHeaderRule({ glyphWidth: glyph, gap: 12, left, minLength: 16, right });
      expect(layout.centerX).toBe((left + right) / 2);
      const l = layout.leftRule!;
      const r = layout.rightRule!;
      expect(l.x1).toBe(left);
      expect(r.x2).toBe(right);
      expect(Math.abs((l.x2 - l.x1) - (r.x2 - r.x1))).toBeLessThanOrEqual(1e-9);
      // Gap to the glyphs is the same on both sides.
      expect(Math.abs((layout.centerX - (glyph / 2) - l.x2) - (r.x1 - (layout.centerX + (glyph / 2))))).toBeLessThanOrEqual(1e-9);
      expect(layout.centerX - (glyph / 2) - l.x2).toBe(12);
    }
  });

  test('a title too wide for a minimum rule drops BOTH rules, never one', () => {
    const layout = layoutLegacyLeaderboardHeaderRule({ glyphWidth: 240, gap: 12, left: 0, minLength: 16, right: 272 });
    expect(layout.leftRule).toBeNull();
    expect(layout.rightRule).toBeNull();
  });

  test('letter-spacing compensation is half a step to the right (the trailing step sits right of the glyphs)', () => {
    expect(titleCenterShift(2)).toBe(1);
    expect(titleCenterShift(0)).toBe(0);
    expect(titleCenterShift(-3)).toBe(0);
  });
});

describe('leaderboard online counter (legacyLeaderboardOnlineCounter.ts)', () => {
  test('shows nothing unless the presence frame is visible with a count of at least 1 (never 0, never unknown)', () => {
    expect(resolveLegacyLeaderboardOnlineDisplay({ alpha: 1, value: 7, visible: true })).toEqual({ alpha: 1, countText: '7', visible: true });
    expect(resolveLegacyLeaderboardOnlineDisplay({ alpha: 1, value: 1234, visible: true }).countText).toBe('1.2k');
    expect(resolveLegacyLeaderboardOnlineDisplay({ alpha: 1, value: 9999, visible: true }).countText).toBe('9.9k');
    expect(resolveLegacyLeaderboardOnlineDisplay({ alpha: 0.4, value: 7, visible: true }).alpha).toBe(0.4);
    for (const frame of [
      { alpha: 1, value: 0, visible: true },
      { alpha: 1, value: null, visible: true },
      { alpha: 1, value: 7, visible: false },
      { alpha: 0, value: 7, visible: true }
    ]) {
      expect(resolveLegacyLeaderboardOnlineDisplay(frame), JSON.stringify(frame)).toEqual({ alpha: 0, countText: null, visible: false });
    }
  });

  test('layout: dot, number, word are one group centred on centerX on whole px', () => {
    const layout = layoutLegacyLeaderboardOnlineCounter({ centerY: 120, maxWidth: 96, numberWidth: 7.4, centerX: 200, wordWidth: 36.2 });
    expect(Math.abs(((layout.left + layout.right) / 2) - 200)).toBeLessThanOrEqual(1);
    expect(Number.isInteger(layout.left) && Number.isInteger(layout.numberLeft) && Number.isInteger(layout.wordLeft!)).toBe(true);
    expect(layout.dot.centerX).toBe(layout.left + 4);
    expect(layout.numberLeft).toBe(layout.left + 8 + 7);
    expect(layout.wordLeft).toBe(Math.round(layout.numberLeft + 7.4 + LEGACY_LEADERBOARD_ONLINE_WORD_GAP_PX));
    expect(Math.abs((layout.wordLeft! + 36.2) - layout.right)).toBeLessThanOrEqual(1);
    expect(layout.dot.centerY).toBe(120);
  });

  test('layout: a group wider than its row drops the word and stays centred', () => {
    const layout = layoutLegacyLeaderboardOnlineCounter({ centerY: 0, maxWidth: 60, numberWidth: 30, centerX: 150, wordWidth: 36 });
    expect(layout.wordLeft).toBeNull();
    expect(layout.right - layout.left).toBeLessThanOrEqual(60);
    expect(Math.abs(((layout.left + layout.right) / 2) - 150)).toBeLessThanOrEqual(1);
  });
});
