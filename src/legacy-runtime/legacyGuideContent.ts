/**
 * How to play: the ONE data module for the Guide sheet.
 *
 * Standing rule (Zac, 2026-11-06): when the game or UI changes, the guide's
 * UI reflections change in the same PR. This module is the single place the
 * guide's rows, icon specs and copy live; the Guide row of both Menu
 * dropdowns (legacyMenuRows.ts, MAZER-UI-095/096: main menu and in-game)
 * opens the same sheet, so they cannot disagree.
 *
 * Truthfulness: every row names only mechanics that exist today. The drift
 * test (tests/reset/legacy-guide-content-drift.test.ts) asserts each claim
 * against live exports and constants, so renaming a setting, removing a key
 * binding, dropping wrap, or deleting a marker draw function fails CI until
 * this module is updated.
 *
 * Icons: each row declares which draw function paints its icon. The aim is
 * that the guide icon is drawn by the SAME function as the board marker or
 * tile, so a later tile-style change (Chip) updates the guide automatically.
 * `shared-with-board` means that is true today; `todo-wiring` means it is not
 * yet and names the lane that must close it. No behavior here: pure data.
 */
import { REDUCED_MOTION_SETTING_LABEL } from '../render/reducedMotion';

export type LegacyGuideContext = 'menu' | 'pause';

export type LegacyGuideGlyph =
  | 'goal-star'
  | 'start-marker'
  | 'player-block'
  | 'touch-stick'
  | 'trail-swatch'
  | 'wrap-dock'
  | 'bleed-gate'
  | 'locked-star'
  | 'level-numeral'
  | 'online-count'
  | 'menu-burger'
  | 'menu-pause'
  | 'sound-speaker'
  | 'help-lifebuoy'
  | 'update-refresh'
  | 'mail-envelope'
  | 'hazard-gate'
  | 'hazard-sentry'
  | 'hazard-hunter'
  | 'hazard-shard';

export type LegacyGuideIconStatus = 'shared-with-board' | 'guide-local' | 'todo-wiring';

export interface LegacyGuideDrawRef {
  /** Repo-relative module that owns the draw function. */
  module: string;
  /** Exported function or scene method name; the drift test checks it still exists. */
  symbol: string;
}

export interface LegacyGuideIconSpec {
  glyph: LegacyGuideGlyph;
  /** Badge outline: circle for round things, square for the trail (as today). */
  badge: 'circle' | 'square';
  status: LegacyGuideIconStatus;
  /** The draw function the BOARD uses for this thing today. Null when the thing has no board counterpart. */
  boardDraw: LegacyGuideDrawRef | null;
  /** The Chip (Option B) equivalent in src/render/boardTileBake.ts, once the style is wired. */
  chipDraw: (LegacyGuideDrawRef & { marker: 'start' | 'goal' | 'player' }) | null;
  /** For todo-wiring: which lane closes it. Null otherwise. */
  lane: 'guide-wiring' | 'chip-wiring' | null;
  /**
   * Short kebab id naming why it is (not) shared yet; the prose lives in
   * docs/ui/MAZER-SETTINGS-SHEET-SPEC-2026-11-06.md ("Guide icon reasons").
   * Kept as an id so developer prose is never a player-facing literal.
   */
  reasonId: string;
}

export interface LegacyGuideRow {
  id: 'goal' | 'start' | 'you' | 'move' | 'trail' | 'wrap' | 'bleed-gate' | 'locked-gate' | 'modes' | 'online' | 'menu' | 'update' | 'mail' | 'menu-play' | 'sound' | 'help' | LegacyGuideHazardRowId;
  heading: string;
  text: string;
  icon: LegacyGuideIconSpec;
}

/** A guide row that must exist once its blocker lands. Never shown until then. */
export interface LegacyGuidePendingRow {
  id: string;
  blockedOn: 'guide-icon-construction';
  /** Kebab id; prose in the spec doc ("Guide icon reasons"). */
  reasonId: string;
}

export interface LegacyGuideKeyBinding {
  /** Text shown in the keyboard line. */
  label: string;
  /** Meaning shown in the keyboard line. */
  does: string;
  /** KeyboardEvent.key values the drift test resolves against the live input maps. */
  keys: readonly string[];
  /** What the live input map must resolve each key to ('move_*' kinds or 'pause'); 'quit' and Escape are scene-level keys (null for Escape). */
  expectedAction: 'move' | 'pause' | 'quit' | null;
}


export const LEGACY_GUIDE_TITLE = 'How to play';
export const LEGACY_GUIDE_CLOSE_LABEL = 'Got it';

export const LEGACY_GUIDE_ROWS: readonly LegacyGuideRow[] = Object.freeze([
  {
    heading: 'Goal',
    icon: {
      badge: 'circle',
      boardDraw: { module: 'src/render/boardTileBake.ts', symbol: 'drawBoardMarkers' },
      chipDraw: { marker: 'goal', module: 'src/render/boardTileBake.ts', symbol: 'drawBoardMarkers' },
      glyph: 'goal-star',
      lane: null,
      reasonId: 'goal-legend-calls-chip-marker-draw',
      status: 'shared-with-board'
    },
    id: 'goal',
    text: 'Reach the spinning twin stars to clear the maze.'
  },
  {
    heading: 'Start',
    icon: {
      badge: 'circle',
      boardDraw: { module: 'src/render/boardTileBake.ts', symbol: 'drawBoardMarkers' },
      chipDraw: { marker: 'start', module: 'src/render/boardTileBake.ts', symbol: 'drawBoardMarkers' },
      glyph: 'start-marker',
      lane: null,
      reasonId: 'start-legend-calls-chip-marker-draw',
      status: 'shared-with-board'
    },
    id: 'start',
    text: 'The spinning pinwheel on the first tile is where you set off.'
  },
  {
    heading: 'You',
    icon: {
      badge: 'square',
      boardDraw: { module: 'src/render/sparkPlayerSkin.ts', symbol: 'drawSparkPlayer' },
      chipDraw: { marker: 'player', module: 'src/render/boardTileBake.ts', symbol: 'drawBoardMarkers' },
      glyph: 'player-block',
      lane: null,
      reasonId: 'player-legend-calls-shared-marker-draw',
      status: 'shared-with-board'
    },
    id: 'you',
    text: 'You are the colour-shifting spark. It points the way you move.'
  },
  {
    heading: 'Move',
    icon: {
      badge: 'circle',
      boardDraw: { module: 'src/scenes/MenuScene.ts', symbol: 'drawLegacyPlayTouchStick' },
      chipDraw: null,
      glyph: 'touch-stick',
      lane: null,
      reasonId: 'stick-mirrors-play-stick-style-independent',
      status: 'guide-local'
    },
    id: 'move',
    text: 'Touch and drag anywhere to move. With a mouse, click and drag. Let go to stop.'
  },
  {
    heading: 'Your trail',
    icon: {
      badge: 'square',
      boardDraw: { module: 'src/render/boardTileBake.ts', symbol: 'computeChipGeometry' },
      chipDraw: null,
      glyph: 'trail-swatch',
      lane: null,
      reasonId: 'trail-legend-uses-chip-tile-geometry',
      status: 'shared-with-board'
    },
    id: 'trail',
    text: `Star dust marks your last steps, back-steps too. ${REDUCED_MOTION_SETTING_LABEL} in Settings calms it.`
  },
  {
    heading: 'Wrap',
    icon: {
      badge: 'circle',
      boardDraw: { module: 'src/render/boardTileStyle.ts', symbol: 'planBoardDockSlices' },
      chipDraw: null,
      glyph: 'wrap-dock',
      lane: null,
      reasonId: 'wrap-legend-draws-the-board-dock',
      status: 'shared-with-board'
    },
    id: 'wrap',
    // First-time cards (spec R2): this row is also the wrap card's body, so it reads right just after a wrap.
    text: 'Open edges wrap: walk off one to come back on the far side.'
  },
  {
    // MAZER-L10: the bleed gate (Gate D "Pulse ring"). MAZER-VIS-067: the icon is the board's own SLEEPING gate: the pale plate and the ink ring, still.
    // 2026-12-09 Switch picks: plus the board's asleep halo (switchAsleepLook drawSwitchHalo, still), via the icon registry.
    // The text still holds (the tile is still pale with two arrows; the glow is extra), so the card body is unchanged.
    // First-time cards (spec D1, slice 3): the tile is called "Switch" on screen; this row is also the Switch card's body.
    heading: 'Switch',
    icon: {
      badge: 'circle',
      boardDraw: { module: 'src/render/bleedGateRenderer.ts', symbol: 'drawBleedGatePlan' },
      chipDraw: null,
      glyph: 'bleed-gate',
      lane: null,
      reasonId: 'bleed-gate-legend-calls-board-gate-draw',
      status: 'shared-with-board'
    },
    id: 'bleed-gate',
    // Keys engine (manifest v4, 2026-12-09): on Switch levels a key can sit behind the hidden wrap. The heading names the tile.
    text: 'The pale tile with two arrows. Walk onto it to open a hidden wrap. A key may wait past it.'
  },
  {
    // The locked gate: the twin-star end tile under a padlock until every key is taken. The icon is the board's own dimmed
    // goal under its padlock (mechanic icon 'locked-star', src/render/lockedPadlock.ts). Same claim as the Key row and the
    // `mechanic.locked-gate` first-time card (R5), hidden until that card is met like Wrap and Switch.
    heading: 'Locked star',
    icon: {
      badge: 'circle',
      boardDraw: { module: 'src/render/lockedPadlock.ts', symbol: 'drawLockedPadlock' },
      chipDraw: null,
      glyph: 'locked-star',
      lane: null,
      reasonId: 'locked-star-legend-calls-board-padlock-draw',
      status: 'shared-with-board'
    },
    id: 'locked-gate',
    text: 'A padlock sits on the twin stars until you take every key. Then they open.'
  },
  {
    heading: 'Modes',
    icon: {
      badge: 'circle',
      boardDraw: { module: 'src/scenes/MenuScene.ts', symbol: 'drawLegacyGlyphWordTileBlock' },
      chipDraw: null,
      glyph: 'level-numeral',
      lane: null,
      reasonId: 'level-numeral-calls-wordmark-chip-draw',
      status: 'shared-with-board'
    },
    // The maze picker (Play opens it). Only what is true today: Endless is the one playable mode, the rest are locked; no dates.
    id: 'modes',
    text: 'Play opens the maze picker. Endless is ready to enter; the rest are coming soon.'
  },
  {
    heading: 'Online',
    icon: {
      badge: 'circle',
      boardDraw: { module: 'src/render/presenceCounterView.ts', symbol: 'drawPresenceDot' },
      chipDraw: null,
      glyph: 'online-count',
      lane: null,
      reasonId: 'online-count-calls-leaderboard-header-presence-dot-draw',
      status: 'shared-with-board'
    },
    id: 'online',
    text: 'The glowing dot on the Leaderboard shows how many players are online right now.'
  },
  {
    heading: 'Menu',
    icon: {
      badge: 'circle',
      boardDraw: { module: 'src/render/menuDropdownArt.ts', symbol: 'drawMenuBurgerGlyph' },
      chipDraw: null,
      glyph: 'menu-burger',
      lane: null,
      reasonId: 'menu-legend-calls-header-burger-draw',
      status: 'shared-with-board'
    },
    id: 'menu',
    text: 'Top right: Guide and Sound icons, Profile, Leaderboard, Settings (Dark mode) last.'
  },
  {
    // MAZER-PWA-009: the main menu's "Update ready" notice row (legacyMenuRows.ts row id 'update') and the Menu button's
    // "!" badge, shown only once a newer build has finished downloading, never during a run. The icon is the row's own
    // refresh glyph painter (src/render/updateReadyArt.ts), so the Guide and the Menu row cannot drift.
    heading: 'Update',
    icon: {
      badge: 'circle',
      boardDraw: { module: 'src/render/updateReadyArt.ts', symbol: 'paintUpdateReadyRefreshGlyph' },
      chipDraw: null,
      glyph: 'update-refresh',
      lane: null,
      reasonId: 'update-legend-calls-menu-row-refresh-draw',
      status: 'shared-with-board'
    },
    id: 'update',
    text: 'New version? Update ready tops the Menu and a ! marks it. Tap to restart. Never mid-run.'
  },
  {
    // MAZER-MSG-003: the main menu's Mail row (legacyMenuRows.ts row id 'mail') and the envelope on the Menu button while
    // something is unread. The icon is the in-game envelope painter (src/render/mailArt.ts), so the Guide, the row and the
    // symbol cannot drift.
    heading: 'Mail',
    icon: {
      badge: 'circle',
      boardDraw: { module: 'src/render/mailArt.ts', symbol: 'paintMailEnvelopeGlyph' },
      chipDraw: null,
      glyph: 'mail-envelope',
      lane: null,
      reasonId: 'mail-legend-calls-menu-row-envelope-draw',
      status: 'shared-with-board'
    },
    id: 'mail',
    text: 'News from us lands in Mail, near the top of the Menu. An envelope marks it.'
  },
  {
    heading: 'In a maze',
    icon: {
      badge: 'circle',
      boardDraw: null,
      chipDraw: null,
      glyph: 'menu-pause',
      lane: null,
      reasonId: 'in-maze-pause-icon-guide-local-no-board-counterpart',
      status: 'guide-local'
    },
    id: 'menu-play',
    text: 'The same menu pauses the run. Reset level restarts the maze, Main menu leaves it.'
  },
  {
    heading: 'Sound',
    icon: {
      badge: 'circle',
      boardDraw: null,
      chipDraw: null,
      glyph: 'sound-speaker',
      lane: null,
      reasonId: 'sound-speaker-guide-local-no-board-counterpart',
      status: 'guide-local'
    },
    id: 'sound',
    text: 'Sound is on by default: soft ticks on steps, bumps and wins. Turn it off from the Menu.'
  }
]);

/**
 * Help screen (MAZER-ONB-001 family; only while the Help flag is on, legacyHelpFlag.ts). With the flag on the Menu row
 * names the Help row too, and a Help row follows "In a maze". With the flag off neither is used and the sheet is
 * exactly LEGACY_GUIDE_ROWS.
 */
export const LEGACY_GUIDE_HELP_MENU_ROW: LegacyGuideRow = Object.freeze({
  ...LEGACY_GUIDE_ROWS.find((row) => row.id === 'menu')!,
  text: 'Top right: Guide and Sound icons, Profile, Leaderboard, Settings (Dark mode), Help.'
});

export const LEGACY_GUIDE_HELP_ROW: LegacyGuideRow = Object.freeze<LegacyGuideRow>({
  heading: 'Help',
  icon: {
    badge: 'circle',
    boardDraw: null,
    chipDraw: null,
    glyph: 'help-lifebuoy',
    lane: null,
    reasonId: 'help-lifebuoy-guide-local-shares-menu-row-icon',
    status: 'guide-local'
  },
  id: 'help',
  text: 'Help in the Menu: tap a topic to write to us, or open Quick fixes for short answers.'
});

/** The Guide rows while the Help flag is on: the Menu row names Help, and the Help row follows "In a maze". */
export const LEGACY_GUIDE_ROWS_WITH_HELP: readonly LegacyGuideRow[] = Object.freeze(
  LEGACY_GUIDE_ROWS.flatMap((row): LegacyGuideRow[] => {
    if (row.id === 'menu') return [LEGACY_GUIDE_HELP_MENU_ROW];
    if (row.id === 'menu-play') return [row, LEGACY_GUIDE_HELP_ROW];
    return [row];
  })
);

/**
 * The hazard kinds, spelled locally so the Guide data stays free of the hazard core (the source boundary
 * test pins which legacy files may import it). tests/reset/legacy-hazard-onboarding.test.ts pins this list
 * to the signed schedule's units, in order.
 */
export type LegacyGuideHazardKind = 'pulseGate' | 'sentry' | 'hunter' | 'shard';

export type LegacyGuideHazardRowId = 'hazard-gate' | 'hazard-sentry' | 'hazard-hunter' | 'hazard-shard';

/** A Guide row for one hazard kind (slice H6). Its heading and text are also the kind's intro card (or first-time card). */
export interface LegacyGuideHazardRow extends LegacyGuideRow {
  id: LegacyGuideHazardRowId;
  kind: LegacyGuideHazardKind;
}

const hazardGlyphIcon = (glyph: LegacyGuideGlyph, reasonId: string): LegacyGuideIconSpec => ({
  badge: 'circle',
  boardDraw: null,
  chipDraw: null,
  glyph,
  lane: null,
  reasonId,
  status: 'guide-local'
});

/**
 * A hazard whose board layer exists: the Guide row shows the board art through the mechanic icon registry
 * (src/render/mechanicIcons.ts via legacyGuideIconRoute.ts), drawn by `boardDraw` itself.
 */
const hazardBoardIcon = (glyph: LegacyGuideGlyph, boardDraw: LegacyGuideDrawRef, reasonId: string): LegacyGuideIconSpec => ({
  badge: 'circle',
  boardDraw,
  chipDraw: null,
  glyph,
  lane: null,
  reasonId,
  status: 'shared-with-board'
});

/**
 * Hazard rows (slice H6), in schedule order. NEVER part of LEGACY_GUIDE_ROWS: the sheet shows a
 * hazard row only while the hazard layer is on (build flag or `?lab=hazards`) AND the player has
 * met that kind AND the kind is live in play (legacyHazardOnboarding.ts decides which), so the
 * flag-off Guide is unchanged. The same heading and text are the kind's one-line intro card, so
 * the card and the Guide cannot disagree. With first-time cards on too (`?lab=firsttime`), the
 * Pulse Gate and Shard rows are instead the body of the first-time `mechanic.pulse-gate` and
 * `mechanic.locked-gate` cards (legacyFirstTimeCards.ts reads them; R2/R5 of
 * docs/design/MAZER-FIRST-TIME-CARDS-SPEC-2026-11-26.md), pinned by
 * tests/reset/legacy-guide-content-drift.test.ts. Each claim is pinned to the signed schedule manifest by
 * tests/reset/legacy-hazard-onboarding.test.ts.
 */
export const LEGACY_GUIDE_HAZARD_ROWS: readonly LegacyGuideHazardRow[] = Object.freeze([
  {
    heading: 'Pulse Gate',
    icon: hazardBoardIcon('hazard-gate', { module: 'src/render/hazardGateLayer.ts', symbol: 'drawHazardGatesToCanvasContext' }, 'hazard-gate-icon-calls-board-gate-draw'),
    id: 'hazard-gate',
    kind: 'pulseGate',
    text: 'Gates open and shut on a beat. Wait for the gap, then go through.'
  },
  {
    heading: 'Sentry',
    icon: hazardGlyphIcon('hazard-sentry', 'hazard-sentry-glyph-guide-local-until-board-layer'),
    id: 'hazard-sentry',
    kind: 'sentry',
    text: 'Sentries pace a short route. A touch sends you back to your last junction.'
  },
  {
    heading: 'Hunter',
    icon: hazardGlyphIcon('hazard-hunter', 'hazard-hunter-glyph-guide-local-until-board-layer'),
    id: 'hazard-hunter',
    kind: 'hunter',
    text: 'A Hunter chases you, slower than you move. It gives up after three catches.'
  },
  {
    heading: 'Key',
    icon: hazardBoardIcon('hazard-shard', { module: 'src/render/shardLook.ts', symbol: 'drawShardGem' }, 'hazard-shard-icon-calls-board-gem-draw'),
    id: 'hazard-shard',
    kind: 'shard',
    text: 'Take the keys in order. The star stays locked until you do.'
  }
]);

export const resolveLegacyGuideHazardRow = (kind: LegacyGuideHazardKind): LegacyGuideHazardRow => (
  LEGACY_GUIDE_HAZARD_ROWS.find((row) => row.kind === kind)!
);

/**
 * Rows deliberately NOT shown yet. Each names what must land first; the
 * drift test pins that none of them is in LEGACY_GUIDE_ROWS. (The Start row
 * left this list when Chip landed: the start marker is now on the board. The level-1 first-run coach left it with
 * first-time cards slice 9: the "Reach these" goal coach on the twin stars, behind ?lab=firsttime.)
 */
export const LEGACY_GUIDE_PENDING_ROWS: readonly LegacyGuidePendingRow[] = Object.freeze([
  {
    // Gameplay pauses itself when the tab is hidden, the app is backgrounded or
    // the window loses focus, and only Resume continues it. The Pause card is
    // unchanged and no existing row says anything the behaviour contradicts;
    // the row below needs a guide icon, and icon construction is an open
    // owner pick, so the row waits for it instead of borrowing a wrong glyph.
    blockedOn: 'guide-icon-construction',
    id: 'auto-pause',
    reasonId: 'auto-pause-row-needs-owner-icon-pick'
  }
]);

/**
 * Keyboard line, shown only on devices with a keyboard / fine pointer. Built
 * from structured bindings so the drift test can resolve every key against
 * the live input maps.
 */
export const LEGACY_GUIDE_KEY_BINDINGS: readonly LegacyGuideKeyBinding[] = Object.freeze([
  { does: 'to move', expectedAction: 'move', keys: ['ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight'], label: 'Arrow keys' },
  { does: 'to move', expectedAction: 'move', keys: ['w', 'a', 's', 'd'], label: 'WASD' },
  { does: 'pauses', expectedAction: 'pause', keys: ['p'], label: 'P' },
  { does: 'goes back', expectedAction: null, keys: ['Escape'], label: 'Esc' },
  { does: 'twice quits while paused', expectedAction: 'quit', keys: ['q'], label: 'Q' }
]);

export const buildLegacyGuideKeyboardLine = (): string => {
  const [arrows, wasd, pause, back, quit] = LEGACY_GUIDE_KEY_BINDINGS;
  return `${arrows!.label} or ${wasd!.label} ${wasd!.does}. ${pause!.label} ${pause!.does}. ${back!.label} ${back!.does}. ${quit!.label} ${quit!.does}.`;
};

export interface LegacyGuideSheetModel {
  context: LegacyGuideContext;
  title: typeof LEGACY_GUIDE_TITLE;
  rows: readonly LegacyGuideRow[];
  /** Null when the device has no keyboard. */
  keyboardLine: string | null;
  /** Labelled footer button; closing returns to the Menu it was opened from. */
  closeLabel: typeof LEGACY_GUIDE_CLOSE_LABEL;
  /** First-time cards only (`?lab=firsttime`): rows that carry the small "New" pill. Absent while the flag is off. */
  newRowIds?: ReadonlySet<string>;
  /** First-time cards only: the pill's label. */
  newPillLabel?: string;
  /** First-time cards only: the actions at the Guide foot ("All tips", "Show tips again"), in order. */
  footActions?: readonly LegacyGuideFootAction[];
}

export type LegacyGuideFootActionId = 'all-tips' | 'show-tips-again';

export interface LegacyGuideFootAction {
  id: LegacyGuideFootActionId;
  label: string;
}

/**
 * First-time cards (spec D9 and section 8, Guide pick E): what the read module (legacyFirstTimeGuideHost.ts) hands the
 * model while `?lab=firsttime` is on. Omitted = the flag is off and the model is exactly today's.
 */
export interface LegacyGuideFirstTimeSheetOptions {
  /** Rows to leave out (the Wrap and Switch rows until met; empty under "All tips"). */
  hiddenRowIds: ReadonlySet<string>;
  newRowIds: ReadonlySet<string>;
  newPillLabel: string;
  footActions: readonly LegacyGuideFootAction[];
}

/**
 * Same rows for both contexts: only the sheet the Guide returns to differs (the caller's overlay stack).
 * `hazardKinds` (slice H6) appends the hazard rows for those kinds, in schedule order; empty or omitted
 * (the hazard layer off) returns LEGACY_GUIDE_ROWS itself, so the flag-off sheet is unchanged.
 * `firstTime` (first-time cards slice 4, `?lab=firsttime` only) leaves out the hidden rows and adds the "New" pills and
 * the foot actions; omitted, nothing about the model changes (same rows object, no extra keys).
 * `help` (the Help flag, legacyHelpFlag.ts) swaps in LEGACY_GUIDE_ROWS_WITH_HELP; false or omitted, the rows are
 * LEGACY_GUIDE_ROWS itself.
 */
export const buildLegacyGuideSheetModel = (
  context: LegacyGuideContext,
  options: {
    hasKeyboard?: boolean;
    hazardKinds?: readonly LegacyGuideHazardKind[];
    firstTime?: LegacyGuideFirstTimeSheetOptions;
    help?: boolean;
  } = {}
): LegacyGuideSheetModel => {
  const hazardKinds = options.hazardKinds ?? [];
  const hazardRows = LEGACY_GUIDE_HAZARD_ROWS.filter((row) => hazardKinds.includes(row.kind));
  const baseRows = options.help === true ? LEGACY_GUIDE_ROWS_WITH_HELP : LEGACY_GUIDE_ROWS;
  const rows: readonly LegacyGuideRow[] = hazardRows.length === 0 ? baseRows : [...baseRows, ...hazardRows];
  const model: LegacyGuideSheetModel = {
    closeLabel: LEGACY_GUIDE_CLOSE_LABEL,
    context,
    keyboardLine: options.hasKeyboard === true ? buildLegacyGuideKeyboardLine() : null,
    rows,
    title: LEGACY_GUIDE_TITLE
  };
  const firstTime = options.firstTime;
  if (firstTime === undefined) return model;
  const shown = firstTime.hiddenRowIds.size === 0 ? rows : rows.filter((row) => !firstTime.hiddenRowIds.has(row.id));
  const shownIds = new Set<string>(shown.map((row) => row.id));
  return {
    ...model,
    rows: shown,
    newRowIds: new Set([...firstTime.newRowIds].filter((id) => shownIds.has(id))),
    newPillLabel: firstTime.newPillLabel,
    footActions: firstTime.footActions
  };
};
