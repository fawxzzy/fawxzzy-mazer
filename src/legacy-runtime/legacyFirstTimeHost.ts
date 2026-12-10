/**
 * First-time cards host (spec docs/design/MAZER-FIRST-TIME-CARDS-SPEC-2026-11-26.md, slice 2): the scene glue between
 * the play loop and the slice-1 session (legacyFirstTimeSession.ts). It turns steps into touch events, shows the card
 * through the reusable in-flow notice (legacyInFlowNoticeHost.ts) and draws the dotted-ring coach mark
 * (src/render/coachMarkView.ts). Neither component holds card copy; this module passes the registry's copy through.
 *
 * - Hook: ONE call in MenuScene (Wave 5C), right after an accepted play step: `noteLegacyFirstTimeStep(this, from, to)`.
 *   On the first call it resolves the flag once. Flag off (the build default): it remembers "off" for the scene and
 *   returns; nothing is created or drawn, and no storage beyond the flag's own lab key is read.
 * - Flag on: per frame (the scene's postupdate event) it follows level changes, the auth scope, the pause/overlay
 *   state, the auto-dismiss clock (visible time only), and the coach mark lifetime (R4).
 * - Level Preview (`?previewLevel=N`): the session keeps its record in memory, so a preview run writes nothing.
 * - Placement: the shared text card rule (src/render/textCardPlacement.ts, the same one the shard cards use). The card
 *   sits under the HUD, never covers the player, the end star, the coach ring or its label pill, and keeps the wraps
 *   and Switches visible where it can (Zac 2026-11-27: cards must not cover anything important). A card with a coach
 *   mark waits one frame so the pill is drawn and can be kept clear.
 *
 * The card look (Zac 2026-11-27: E Two-line, skin B Neon edge) is the in-flow notice's rich layout: this host passes
 * the heading and the mechanic icon; the coach pill shows the same icon.
 */
import type Phaser from 'phaser';
import type { HazardUnitKind } from './legacyHazardOnboarding';
import { centerOfCell } from '../render/boardTileBake';
import { DEFAULT_BOARD_TILE_STYLE } from '../render/boardTileStyle';
import { CoachMarkView } from '../render/coachMarkView';
import { MECHANIC_ICON_ACCENT, type MechanicIconId } from '../render/mechanicIcons';
import { resolveShardTone, SHARD_LOOK, shardToneCss } from '../render/shardLook';
import {
  estimateTextCardHeight,
  resolveTextCardCellRect,
  resolveTextCardMechanicCells,
  resolveTextCardPlacement,
  resolveTextCardWidth,
  TEXT_CARD_MARKER_HALO_OF_TILE,
  type TextCardRect
} from '../render/textCardPlacement';
import { SHARD_COACH_RING_OF_TILE } from '../render/shardPlayPresenter';
import { designTokens, phaserMaterialAliases } from '../theme/tokens';
import type { TutorialStorage } from '../tutorial/tutorialAckStore';
import type { InFlowNoticeDismissReason, InFlowNoticeProps } from '../ui/notice/inFlowNotice';
import {
  bleedGateKey,
  readLegacyBleedGateTriggeredKeys,
  resolveLegacyBleedGateBorderCells,
  type LegacyBleedGate
} from './legacyBleedGateState';
import {
  FIRST_TIME_AUTO_DISMISS_MS,
  FIRST_TIME_COACH_LINGER_MS,
  LEGACY_FIRST_TIME_LIVE_CARD_IDS,
  resolveFirstTimeCard,
  type FirstTimeCard,
  type FirstTimeCardId,
  type FirstTimeCoachTarget,
  type FirstTimeTouchKind
} from './legacyFirstTimeCards';
import { resolveFirstTimeCardsEnabled } from './legacyFirstTimeFlag';
import {
  forgetLegacyFirstTimeSceneSession,
  LEGACY_FIRST_TIME_HAZARD_KIND,
  resolveLegacyFirstTimeSceneScope,
  resolveLegacyFirstTimeSceneSession
} from './legacyFirstTimeSceneSession';
import type { LegacyFirstTimeSession } from './legacyFirstTimeSession';
import { setLegacyFirstTimeHintListener } from './legacyFirstTimeHintSignal';
import { resolveLegacyHeaderControlFrame } from './legacyHeaderControl';
import { createLegacyInFlowNoticeHost, type LegacyInFlowNoticeHost } from './legacyInFlowNoticeHost';
import type { LegacyPoint } from './legacyMaze';

/** The notice host key: one first-time card on screen at a time (S2). */
export const FIRST_TIME_NOTICE_KEY = 'firsttime.card';

/** The mechanic icon (src/render/mechanicIcons.ts) each card shows in its icon well and on its coach pill. */
export const FIRST_TIME_CARD_ICON: Readonly<Partial<Record<FirstTimeCardId, MechanicIconId>>> = Object.freeze({
  'mechanic.wrap': 'wrap',
  'mechanic.switch': 'switch',
  // The Key card wears the key (2026-12-01, Zac picked A Skeleton): the same picture the board, counter and Guide row draw.
  'mechanic.locked-gate': 'shard',
  'mechanic.pulse-gate': 'pulse-gate',
  'tip.trail': 'trail',
  'level-1.goal': 'goal'
});

/**
 * Cards that wear the live key tone (2026-12-01, Zac: the key's connected colour materials shift with it): the
 * Key card's icon, accent and coach ring follow the rainbow; reduced motion holds the resting gold. Other cards keep
 * their fixed accents.
 */
const SHARD_TONE_CARDS: ReadonlySet<FirstTimeCardId> = new Set<FirstTimeCardId>(['mechanic.locked-gate']);

/** How often (ms) the open Shard card is recoloured; the icon repaint is a small canvas, so a few times a second. */
export const FIRST_TIME_SHARD_TONE_REFRESH_MS = 200;

/** The shard tone a card wears now, or null for a card with a fixed accent. */
export const resolveLegacyFirstTimeCardShardTone = (cardId: FirstTimeCardId, nowMs: number, reducedMotion: boolean): number | null => (
  SHARD_TONE_CARDS.has(cardId) ? resolveShardTone(nowMs, reducedMotion) : null
);

/** The notice props this host sends (the rich layout: heading + icon). */
export type LegacyFirstTimeNoticeProps = InFlowNoticeProps;

/** The board facts the host reads (a structural slice of LegacyMazeSnapshot). */
export interface LegacyFirstTimeMazeView {
  readonly width: number;
  readonly height: number;
  readonly goal?: LegacyPoint | null;
}

/**
 * Pure: a step that left one edge and came back on the far side (F17). A normal step moves one cell; a wrap step
 * jumps the whole board on one axis. Boards narrower than 3 cells cannot tell the two apart and never count.
 */
export const isLegacyFirstTimeWrapStep = (
  from: LegacyPoint,
  to: LegacyPoint,
  maze: Pick<LegacyFirstTimeMazeView, 'width' | 'height'>
): boolean => {
  const dx = Math.abs(to.x - from.x);
  const dy = Math.abs(to.y - from.y);
  return (dy === 0 && dx > 1 && maze.width >= 3) || (dx === 0 && dy > 1 && maze.height >= 3);
};

/** Where the card sits (the shared text card rule's answer): `bottomPx` set = anchored at the bottom band. */
export interface LegacyFirstTimeCardSpot {
  readonly topPx: number;
  readonly bottomPx?: number;
  /** Index into keepClear of the most important thing the card covers (-1 = covers nothing). */
  readonly covers: number;
}

/**
 * Pure: where the card goes (Zac 2026-11-27: cards must not cover anything important), by the shared text card rule
 * (src/render/textCardPlacement.ts): under the HUD, the top band, then the bottom band, then every scan step; the
 * first spot that covers nothing wins, else the one whose most important covered thing matters least. `keepClear`
 * is most important first: player, end star, coach target, coach pill, then the wraps and Switches.
 */
export const resolveLegacyFirstTimeCardSpot = (input: {
  readonly viewWidth: number;
  readonly viewHeight: number;
  readonly noticeTop: number;
  readonly bottomInset: number;
  readonly bodyChars: number;
  readonly action: boolean;
  readonly keepClear: readonly (TextCardRect | null)[];
}): LegacyFirstTimeCardSpot => {
  const cardWidth = resolveTextCardWidth(input.viewWidth);
  const place = resolveTextCardPlacement({
    viewWidth: input.viewWidth,
    viewHeight: input.viewHeight,
    topMin: input.noticeTop,
    bottomInset: input.bottomInset,
    cardWidth,
    cardHeight: estimateTextCardHeight({ cardWidth, bodyChars: input.bodyChars, heading: true, action: input.action }),
    keepClear: input.keepClear
  });
  return { topPx: place.topPx, bottomPx: place.bottomPx, covers: place.covers };
};

/**
 * Pure: the coach label to draw. A ring on a cell under the header (above noticeTop) keeps its ring but drops the
 * label: the coach mark would put the pill below the ring, on the header controls (seen on a real L200 board, where
 * "Open edge" sat on the menu button). The card already names the mechanic.
 * A pill-only coach (`ring` false: the Switch / wrap edge coach since 2026-12-09) keeps its label there: dropping it
 * would draw nothing at all. Its pill is held under the header instead (resolveCoachMarkPill never goes above minTop).
 */
export const resolveLegacyFirstTimeCoachLabel = (label: string, anchorScreenY: number | null, noticeTop: number, ring = true): string =>
  ring && anchorScreenY !== null && anchorScreenY < noticeTop ? '' : label;

/**
 * Pure: the border cell a just-lit Switch opened that the player will walk to: the nearer of its two by walking
 * distance on the floor grid (no wrapping), else the nearer as the crow flies when neither is reachable.
 */
export const resolveLegacyFirstTimeSwitchAnchor = (
  maze: {
    readonly grid: readonly (readonly boolean[])[];
    readonly width: number;
    readonly height: number;
    readonly bleedGates?: readonly Pick<LegacyBleedGate, 'axis' | 'line'>[];
  },
  key: string,
  from: LegacyPoint | null
): LegacyPoint | null => {
  const gate = maze.bleedGates?.find((candidate) => bleedGateKey(candidate) === key);
  if (!gate) return null;
  const cells = resolveLegacyBleedGateBorderCells(gate, maze.width, maze.height);
  if (from === null) return cells[0];
  const distance = new Map<string, number>([[`${from.x},${from.y}`, 0]]);
  const queue: LegacyPoint[] = [from];
  for (let head = 0; head < queue.length; head += 1) {
    const p = queue[head]!;
    const d = distance.get(`${p.x},${p.y}`)!;
    for (const [dx, dy] of [[1, 0], [-1, 0], [0, 1], [0, -1]] as const) {
      const n = { x: p.x + dx, y: p.y + dy };
      const id = `${n.x},${n.y}`;
      if (maze.grid[n.y]?.[n.x] !== true || distance.has(id)) continue;
      distance.set(id, d + 1);
      queue.push(n);
    }
  }
  const cost = (cell: LegacyPoint): number => distance.get(`${cell.x},${cell.y}`)
    ?? maze.width * maze.height + Math.abs(cell.x - from.x) + Math.abs(cell.y - from.y);
  return cost(cells[1]) < cost(cells[0]) ? cells[1] : cells[0];
};

const samePoint = (a: LegacyPoint | null | undefined, b: LegacyPoint | null | undefined): boolean => (
  a != null && b != null && a.x === b.x && a.y === b.y
);

/**
 * Pure (slice 9, the trail tip): a step that undoes the step just before it on the same level, i.e. the player walked
 * back onto the cell they came from. It only picks the moment for the card: since 2026-12-03 a step back is written to the
 * trail like any other step (legacyStepsTrail.ts), nothing is wiped.
 */
export const isLegacyFirstTimeBackstep = (
  previous: { readonly from: LegacyPoint; readonly to: LegacyPoint } | null,
  from: LegacyPoint,
  to: LegacyPoint
): boolean => previous !== null && samePoint(previous.to, from) && samePoint(previous.from, to);

/* ------------------------------------------------------------------ */
/* Hazard cards (slices 7 and 8): shards and Pulse Gates               */
/* ------------------------------------------------------------------ */

// The card -> hazard kind map and the R5 seen rule live with the shared scene session (legacyFirstTimeSceneSession.ts),
// which feeds the rule to the one session the card host and the Guide share.
export { LEGACY_FIRST_TIME_HAZARD_KIND, isLegacyFirstTimeCardSeenByHazardRecord } from './legacyFirstTimeSceneSession';

/**
 * Pure: the hazard kinds whose intro card hazard onboarding must not show (R5): the live registry cards' kinds while
 * both the hazard layer and first-time cards are on, else none (so hazard onboarding behaves exactly as before).
 * The first-time flag is only read when the hazard layer is on.
 */
export const resolveLegacyFirstTimeOwnedHazardKinds = (
  hazardsOn: boolean,
  cardsOn: () => boolean = resolveFirstTimeCardsEnabled,
  liveCardIds: readonly FirstTimeCardId[] = LEGACY_FIRST_TIME_LIVE_CARD_IDS
): readonly HazardUnitKind[] => {
  if (!hazardsOn || !cardsOn()) return [];
  return liveCardIds.flatMap((id) => {
    const kind = LEGACY_FIRST_TIME_HAZARD_KIND[id];
    return kind === undefined ? [] : [kind];
  });
};

/** The shard run facts the host reads (a structural slice of src/render/shardPlayPresenter.ts). */
export interface LegacyFirstTimeShardView {
  readonly goalLocked: boolean;
  untakenShardCell(offset?: number): LegacyPoint | null;
  /** The shard cards step aside while a first-time card is up or pending (two text cards never stack). */
  holdNotices?(held: boolean): void;
}

/** The Pulse Gate facts the host reads (a structural slice of LegacyHazardGateController). */
export interface LegacyFirstTimeGateView {
  readonly gateCount: number;
  readonly mode: string | null;
  gateX(index: number): number;
  gateY(index: number): number;
}

/** What else the board holds on this step (absent while the hazard layer is off). */
export interface LegacyFirstTimeStepContext {
  /** Read BEFORE the step's shard arrival is noted (MenuScene calls the hook first). */
  readonly shards?: LegacyFirstTimeShardView | null;
  readonly gates?: LegacyFirstTimeGateView | null;
}

/**
 * Pure (slice 7): the Shard card's touch on a step to `to`, read before the arrival is noted. Landing on the next
 * shard is a pickup (the coach rings the shard after it, none after the last); landing on the still-locked star is a
 * locked-star step (the coach rings the next shard). Null when the star is open or the step touched neither.
 */
export const resolveLegacyFirstTimeShardTouch = (
  shards: LegacyFirstTimeShardView,
  to: LegacyPoint,
  goal: LegacyPoint | null | undefined
): { readonly touch: 'shard-pickup' | 'locked-star-step'; readonly next: LegacyPoint | null } | null => {
  if (!shards.goalLocked) return null;
  const next = shards.untakenShardCell(0);
  if (samePoint(to, next)) return { touch: 'shard-pickup', next: shards.untakenShardCell(1) };
  if (samePoint(to, goal)) return { touch: 'locked-star-step', next };
  return null;
};

/**
 * Pure (2026-12-01): the cell the Shard card rings when a level opens with keys to take, or null when this level has
 * none (no hazard layer, a failed placement, the star open). The card then fires at the level start instead of waiting
 * for the first pickup (Zac: "not seeing the guide cards or tutorials if this is suppose to be first time appearence").
 */
export const resolveLegacyFirstTimeShardLevelStart = (shards: LegacyFirstTimeShardView | null | undefined): LegacyPoint | null => (
  shards?.goalLocked === true ? shards.untakenShardCell(0) : null
);

/**
 * Pure (slice 8): the Pulse Gate the player just moved next to (one cell away on a row or column, or onto it), the
 * nearest when there are several; null off play or when none is that close. A move next to a gate is the touch, so
 * the card fires before the gate can block the player.
 */
export const resolveLegacyFirstTimeAdjacentGate = (gates: LegacyFirstTimeGateView, to: LegacyPoint): LegacyPoint | null => {
  if (gates.mode !== 'play') return null;
  let best: LegacyPoint | null = null;
  let bestDistance = 2;
  for (let index = 0; index < gates.gateCount; index += 1) {
    const x = gates.gateX(index);
    const y = gates.gateY(index);
    const distance = Math.abs(x - to.x) + Math.abs(y - to.y);
    if (distance < bestDistance) {
      best = { x, y };
      bestDistance = distance;
    }
  }
  return best;
};

/* ------------------------------------------------------------------ */
/* Controller: no Phaser, no DOM (the scene binding below feeds it)    */
/* ------------------------------------------------------------------ */

export interface LegacyFirstTimeFrameInput {
  readonly nowMs: number;
  /** The current maze object; a new object is a new level. */
  readonly level: object | null;
  /** True while the player is in a run (mode `play`). */
  readonly playing: boolean;
  /** True while the play view is unobstructed (no overlay, no open menu). The card hides otherwise. */
  readonly visible: boolean;
  readonly reducedMotion: boolean;
  /** Screen y (CSS px) just under the header controls: a top card sits here. */
  readonly noticeTop: number;
  readonly viewWidth: number;
  readonly viewHeight: number;
  readonly player: LegacyPoint | null;
  readonly goal: LegacyPoint | null;
  /**
   * A board cell's keep-clear rect on screen (CSS px), grown by `haloOfTile` of a tile on every side; null when the
   * board is not laid out.
   */
  readonly cellRect: (cell: LegacyPoint, haloOfTile?: number) => TextCardRect | null;
  /** The wraps and Switches on this board the card should leave visible (resolveTextCardMechanicCells). */
  readonly mechanicCells?: readonly LegacyPoint[];
  /** The coach label pill as drawn last frame (CoachMarkView.pillRect), so the card keeps clear of it. */
  readonly coachPillRect?: TextCardRect | null;
  /** Keys of the Switches lit on this board right now (absent on a board without Switches). */
  readonly litSwitchKeys?: ReadonlySet<string>;
  /** The opened border cell to ring for a Switch that just lit (the nearer of its two). */
  readonly resolveSwitchAnchor?: (key: string) => LegacyPoint | null;
  /** The shard run on this board (absent while the hazard layer is off): a level with keys to take opens the Shard card. */
  readonly shards?: LegacyFirstTimeShardView | null;
}

/**
 * What the scene draws this frame: the dotted ring on `anchor`, with `label` (empty = ring only). A card whose coach ring is
 * 'none' (the Switch and wrap cards) draws the label pill alone.
 */
export interface LegacyFirstTimeCoachDraw {
  readonly cardId: FirstTimeCardId;
  readonly anchor: LegacyPoint;
  readonly label: string;
}

export interface LegacyFirstTimeCardControllerDeps {
  /** Current auth scope (`user:<id>` or `guest`). A change starts a fresh session for that account. */
  readonly resolveScope: () => string;
  readonly createSession: (scope: string) => LegacyFirstTimeSession;
  readonly notices: LegacyInFlowNoticeHost;
}

export interface LegacyFirstTimeCardController {
  /** An accepted play step from `from` to `to` on `level` (the maze object); `context` = its shards and Pulse Gates. */
  step(
    from: LegacyPoint,
    to: LegacyPoint,
    level: object & LegacyFirstTimeMazeView,
    nowMs: number,
    context?: LegacyFirstTimeStepContext
  ): void;
  /** Once per frame. Returns the coach mark to draw, or null. */
  frame(input: LegacyFirstTimeFrameInput): LegacyFirstTimeCoachDraw | null;
  /**
   * A touch from outside the play loop (slice 9: the level-1 control hint card was dismissed). It is handled on the next
   * frame, where the goal cell is known.
   */
  queueTouch(kind: FirstTimeTouchKind): void;
  describe(): { activeCardId: FirstTimeCardId | null; pendingCardId: FirstTimeCardId | null; coach: LegacyFirstTimeCoachDraw | null };
  /** True while a card is on screen or waiting to show (other text cards hold off meanwhile). */
  busy(): boolean;
  destroy(): void;
}

interface CoachState {
  readonly cardId: FirstTimeCardId;
  readonly anchor: LegacyPoint;
  readonly label: string;
  /** Null while the card is up; then the linger deadline (R4). */
  until: number | null;
  /** True once a frame has returned this mark to draw (its pill rect is known from then on). */
  drawn: boolean;
}

export const createLegacyFirstTimeCardController = (deps: LegacyFirstTimeCardControllerDeps): LegacyFirstTimeCardController => {
  let scope: string | null = null;
  let session: LegacyFirstTimeSession | null = null;
  let level: object | null = null;
  let pending: { card: FirstTimeCard; anchor: LegacyPoint | null } | null = null;
  let shownCardId: FirstTimeCardId | null = null;
  let coach: CoachState | null = null;
  let visibleMs = 0;
  let lastNowMs = 0;
  /** When the open card was last recoloured to the shard tone (shard-tone cards only). */
  let lastToneMs = 0;
  let destroyed = false;
  /** Switches already lit when last looked at; null = not looked at on this level yet (sync without firing). */
  let knownLitSwitches: Set<string> | null = null;
  /** The last accepted step on this level (the trail tip's step-back test). */
  let lastStep: { from: LegacyPoint; to: LegacyPoint } | null = null;
  let queuedTouches: FirstTimeTouchKind[] = [];
  /** The level whose start already offered the Shard card (once per level object; a retry of the same maze does not re-offer). */
  let shardIntroLevel: object | null = null;

  const closeNotice = (): void => {
    pending = null;
    shownCardId = null;
    deps.notices.close(FIRST_TIME_NOTICE_KEY);
  };

  const ensureSession = (): LegacyFirstTimeSession => {
    const next = deps.resolveScope();
    if (session === null || next !== scope) {
      if (session !== null) closeNotice();
      coach = null;
      scope = next;
      session = deps.createSession(next);
    }
    return session;
  };

  /** The card went away (acked or not): the coach lingers 4 s, unless it already went (R4). */
  const lingerCoach = (nowMs: number): void => {
    if (coach !== null && coach.until === null) coach.until = nowMs + FIRST_TIME_COACH_LINGER_MS;
  };

  const syncLevel = (current: object | null, nowMs: number): void => {
    if (current === level) return;
    const previous = level;
    level = current;
    knownLitSwitches = null;
    lastStep = null;
    if (previous === null) return;
    // A new level: a card still up ends as a level end (acked only if it was up 800 ms, S5); the coach goes too.
    ensureSession().startLevel(nowMs);
    closeNotice();
    coach = null;
    visibleMs = 0;
  };

  const onNoticeDismiss = (reason: InFlowNoticeDismissReason): void => {
    if (destroyed || session === null) return;
    if (shownCardId !== null) shownCardId = null;
    // 'closed' after this host closed it is a no-op (the session has no active card any more).
    const event = session.dismiss(reason, lastNowMs);
    if (event !== null) lingerCoach(lastNowMs);
  };

  const showPending = (input: LegacyFirstTimeFrameInput): void => {
    if (pending === null) return;
    const { card, anchor } = pending;
    const notice = card.notice;
    pending = null;
    if (notice === null) {
      // A coach-only card (slice 9: the "Reach these" ring on the twin stars) has nothing to read or dismiss: it counts
      // as seen once its ring is drawn, and the ring stays for the card time plus the linger (R4), or until reached.
      // With nothing to point at (no goal known) it closes unseen, so a later level can still offer it.
      session?.dismiss(anchor !== null ? 'action' : 'closed', input.nowMs);
      if (anchor !== null && coach !== null && coach.cardId === card.id) {
        coach.until = input.nowMs + FIRST_TIME_AUTO_DISMISS_MS + FIRST_TIME_COACH_LINGER_MS;
      }
      return;
    }
    // The coach on screen now (this card's, or a goal ring still lingering) stays clear too.
    const keepClear: (TextCardRect | null)[] = [
      input.player ? input.cellRect(input.player, TEXT_CARD_MARKER_HALO_OF_TILE) : null,
      input.goal ? input.cellRect(input.goal, TEXT_CARD_MARKER_HALO_OF_TILE) : null,
      coach !== null ? input.cellRect(coach.anchor) : null,
      coach !== null ? input.coachPillRect ?? null : null,
      ...(input.mechanicCells ?? []).map((cell) => input.cellRect(cell))
    ];
    const spot = resolveLegacyFirstTimeCardSpot({
      viewWidth: input.viewWidth,
      viewHeight: input.viewHeight,
      noticeTop: input.noticeTop,
      bottomInset: designTokens.spacingPx[3]!,
      bodyChars: notice.body.length,
      action: notice.actionLabel !== undefined,
      keepClear
    });
    const shardTone = resolveLegacyFirstTimeCardShardTone(card.id, input.nowMs, input.reducedMotion);
    const props: LegacyFirstTimeNoticeProps = {
      title: notice.marker,
      heading: notice.heading,
      icon: FIRST_TIME_CARD_ICON[card.id],
      body: notice.body,
      tone: 'info',
      actionLabel: notice.actionLabel,
      topPx: spot.topPx,
      bottomPx: spot.bottomPx,
      reducedMotion: input.reducedMotion,
      onDismiss: onNoticeDismiss,
      ...(shardTone === null ? {} : { accent: shardToneCss(shardTone), iconShardTone: shardTone })
    };
    shownCardId = card.id;
    visibleMs = 0;
    lastToneMs = input.nowMs;
    deps.notices.show(FIRST_TIME_NOTICE_KEY, props);
  };

  const fire = (
    s: LegacyFirstTimeSession,
    touches: readonly FirstTimeTouchKind[],
    nowMs: number,
    resolveAnchor: (target: string) => LegacyPoint | null
  ): void => {
    const card = s.touch(touches, nowMs);
    if (card === null) return;
    const anchor = card.coach === null ? null : resolveAnchor(card.coach.target);
    pending = { card, anchor };
    // A card without a ring (the trail tip) leaves a ring already on screen alone (the goal ring keeps lingering).
    if (card.coach !== null) {
      coach = anchor !== null ? { cardId: card.id, anchor, label: card.coach.label, until: null, drawn: false } : null;
    }
  };

  /** A Switch went from unlit to lit since the last frame (lighting happens in the scene's frame, not on the step). */
  const pollSwitches = (s: LegacyFirstTimeSession, input: LegacyFirstTimeFrameInput): void => {
    const lit = input.litSwitchKeys;
    if (lit === undefined) return;
    // A level first seen starts from "none lit": lit state is per attempt and in memory only (legacyBleedGateState), so
    // anything lit at the first look was lit by the step that installed this host (the scene's first step), and that
    // step counts. A new attempt darkens every Switch: the set shrinks, and relighting one is a fresh touch (seen
    // cards stay seen).
    const known = knownLitSwitches ?? new Set<string>();
    knownLitSwitches = new Set(lit);
    if (!input.playing) return;
    const fresh = [...lit].find((key) => !known.has(key));
    if (fresh === undefined) return;
    fire(s, ['switch-trigger'], input.nowMs, (target) => (
      target === 'opened-border-cell' ? input.resolveSwitchAnchor?.(fresh) ?? null : null
    ));
  };

  return {
    step: (from, to, current, nowMs, context) => {
      if (destroyed) return;
      lastNowMs = nowMs;
      const s = ensureSession();
      syncLevel(current, nowMs);
      if (coach !== null && samePoint(to, coach.anchor)) coach = null; // R4: the anchor was reached.
      if (s.activeCard() !== null) {
        // R3: the first move at least 800 ms after the card showed acks it; an earlier move leaves it up.
        const event = s.dismiss('move', nowMs);
        if (event !== null && event.outcome !== 'kept') {
          closeNotice();
          lingerCoach(nowMs);
        }
      }
      // Every mechanic this one step touched, with the cell its coach mark rings; the session picks by priority (S1).
      const touches: FirstTimeTouchKind[] = [];
      const anchors = new Map<FirstTimeCoachTarget, LegacyPoint | null>();
      if (isLegacyFirstTimeWrapStep(from, to, current)) {
        // The wrap card rings the open edge cell the player walked off.
        touches.push('wrap-step');
        anchors.set('wrapped-edge-cell', { x: from.x, y: from.y });
      }
      // The trail tip has no ring.
      if (isLegacyFirstTimeBackstep(lastStep, from, to)) touches.push('trail-backstep');
      lastStep = { from: { x: from.x, y: from.y }, to: { x: to.x, y: to.y } };
      const shard = context?.shards ? resolveLegacyFirstTimeShardTouch(context.shards, to, current.goal) : null;
      if (shard !== null) {
        // The Shard card (absorbing the shards-lane hint, R5) rings the next untaken shard.
        touches.push(shard.touch);
        anchors.set('next-untaken-shard', shard.next);
      }
      const gate = context?.gates ? resolveLegacyFirstTimeAdjacentGate(context.gates, to) : null;
      if (gate !== null) {
        touches.push('pulse-gate-adjacent');
        anchors.set('touched-pulse-gate', gate);
      }
      if (touches.length === 0) return;
      fire(s, touches, nowMs, (target) => anchors.get(target as FirstTimeCoachTarget) ?? null);
    },
    queueTouch: (kind) => {
      if (!destroyed) queuedTouches.push(kind);
    },
    frame: (input) => {
      if (destroyed) return null;
      const dt = Math.max(0, input.nowMs - lastNowMs);
      lastNowMs = input.nowMs;
      const s = ensureSession();
      syncLevel(input.level, input.nowMs);
      pollSwitches(s, input);
      if (input.playing && input.level !== null && shardIntroLevel !== input.level) {
        // A level that opens with keys to take offers the Shard card right away (the session's caps and seen record decide).
        const start = resolveLegacyFirstTimeShardLevelStart(input.shards);
        if (start !== null) {
          shardIntroLevel = input.level;
          fire(s, ['shard-level-start'], input.nowMs, (target) => (target === 'next-untaken-shard' ? start : null));
        }
      }
      if (queuedTouches.length > 0 && input.playing && input.level !== null) {
        const touches = queuedTouches;
        queuedTouches = [];
        fire(s, touches, input.nowMs, (target) => (target === 'goal-stars' ? input.goal : null));
      }
      const visible = input.playing && input.visible;
      deps.notices.setHidden(!visible);
      // The card places once, when it shows; it dims while the player walks under it (the host owns the state).
      if (visible) deps.notices.yieldTo?.(input.player ? input.cellRect(input.player) : null);
      // A card with a coach mark waits until the mark has been drawn once, so its label pill can be kept clear.
      if (visible && (coach === null || coach.drawn)) showPending(input);
      if (shownCardId !== null && s.activeCard() !== null && visible) {
        visibleMs += dt;
        if (!input.reducedMotion && input.nowMs - lastToneMs >= FIRST_TIME_SHARD_TONE_REFRESH_MS) {
          const tone = resolveLegacyFirstTimeCardShardTone(shownCardId, input.nowMs, false);
          if (tone !== null) {
            lastToneMs = input.nowMs;
            deps.notices.setShardTone?.(FIRST_TIME_NOTICE_KEY, tone);
          }
        }
        // R3: 4500 ms of the card on screen (a pause does not count), then it goes and counts as seen.
        if (visibleMs >= FIRST_TIME_AUTO_DISMISS_MS) {
          s.dismiss('timeout', input.nowMs);
          closeNotice();
          lingerCoach(input.nowMs);
        }
      }
      if (coach !== null && coach.until !== null && input.nowMs >= coach.until) coach = null;
      if (coach === null || !visible) return null;
      coach.drawn = true;
      return { cardId: coach.cardId, anchor: coach.anchor, label: coach.label };
    },
    describe: () => ({
      activeCardId: session?.activeCard()?.id ?? null,
      pendingCardId: pending?.card.id ?? null,
      coach: coach === null ? null : { cardId: coach.cardId, anchor: coach.anchor, label: coach.label }
    }),
    busy: () => !destroyed && (pending !== null || shownCardId !== null),
    destroy: () => {
      destroyed = true;
      pending = null;
      coach = null;
      queuedTouches = [];
      deps.notices.destroy();
    }
  };
};

/* ------------------------------------------------------------------ */
/* Scene binding (MenuScene's one-line hook)                            */
/* ------------------------------------------------------------------ */

/**
 * The MenuScene members this host reads. They are private there, so the binding reads them structurally;
 * tests/tutorial/first-time-host.test.ts pins that MenuScene still declares every one.
 */
export const LEGACY_FIRST_TIME_SCENE_MEMBERS = Object.freeze([
  'maze', 'player', 'mode', 'overlay', 'menuDropdown', 'authSnapshot', 'layout', 'boardZoomContainer', 'boardTileLayer',
  'boardDynamicGraphics', 'resolveBrowserLocalStorage', 'prefersLegacyReducedMotion', 'applyLegacyUiTextCrispness',
  'shards', 'hazardGates', 'hazardOnboarding'
] as const);

interface FirstTimeSceneView {
  readonly maze?: (LegacyFirstTimeMazeView & {
    readonly grid: boolean[][];
    readonly bleedGates?: LegacyBleedGate[];
  }) | null;
  readonly player?: LegacyPoint | null;
  readonly mode?: string;
  readonly overlay?: string;
  readonly menuDropdown?: { isOpen(): boolean } | null;
  readonly authSnapshot?: { userId?: string | null } | null;
  readonly layout?: {
    readonly width: number;
    readonly height: number;
    readonly lanes: { readonly hud?: { readonly top: number; readonly height: number } | null };
    readonly headerSafeInset?: { readonly left: number; readonly right: number };
    readonly headerIconScale?: number;
  } | null;
  readonly boardZoomContainer?: Phaser.GameObjects.Container | null;
  readonly boardTileLayer?: {
    readonly currentBake: { readonly scale: number; readonly boardWidth: number } | null;
    readonly snappedOrigin: { x: number; y: number } | null;
  } | null;
  readonly boardDynamicGraphics?: Phaser.GameObjects.GameObject | null;
  /** Hazard layer only (null while it is off): the shard run, the Pulse Gates and the exposure record (R5). */
  readonly shards?: LegacyFirstTimeShardView | null;
  readonly hazardGates?: LegacyFirstTimeGateView | null;
  readonly hazardOnboarding?: { record(): { readonly introsShown: readonly HazardUnitKind[] } } | null;
  resolveBrowserLocalStorage?(): TutorialStorage | undefined;
  prefersLegacyReducedMotion?(): boolean;
  applyLegacyUiTextCrispness?(text: Phaser.GameObjects.Text): Phaser.GameObjects.Text;
}

/** Same depth as the shard coach pill (MenuScene LEGACY_HAZARD_MOMENT_DEPTH): over the board, under the overlays. */
const FIRST_TIME_COACH_DEPTH = 40;

const COACH_ACCENT: Readonly<Partial<Record<FirstTimeCardId, number>>> = Object.freeze({
  'mechanic.wrap': phaserMaterialAliases['semantic.info'],
  'mechanic.switch': phaserMaterialAliases['semantic.info'],
  // The goal ring takes the end star's own colour (the goal icon's accent), so it reads as "these stars".
  'level-1.goal': MECHANIC_ICON_ACCENT.goal,
  // The hazard cards ring in their icon's accent: the shard gold (the reduced-motion rest; with motion the Shard ring
  // follows the live shard tone, see resolveLegacyFirstTimeCardShardTone), the Pulse Gate colour.
  'mechanic.locked-gate': MECHANIC_ICON_ACCENT.shard,
  'mechanic.pulse-gate': MECHANIC_ICON_ACCENT['pulse-gate']
});

interface SceneHost {
  step(from: LegacyPoint, to: LegacyPoint): void;
  queueTouch(kind: FirstTimeTouchKind): void;
}

const sceneHosts = new WeakMap<object, SceneHost | 'off'>();
/** Board cell (0,0)-relative layout px -> the board container's local space, from the current tile bake. */
const resolveCellLocal = (view: FirstTimeSceneView, cell: LegacyPoint): { x: number; y: number; tile: number } | null => {
  const bake = view.boardTileLayer?.currentBake ?? null;
  const origin = view.boardTileLayer?.snappedOrigin ?? null;
  const width = view.maze?.width ?? 0;
  if (bake === null || origin === null || width <= 0 || !(bake.boardWidth > 0)) return null;
  // The bake snaps grid lines to device pixels; boardWidth / width is the tile within a device pixel.
  const tile = bake.boardWidth / width;
  const [x, y] = centerOfCell(cell, tile, bake.scale, origin.x, origin.y);
  return { x, y, tile };
};

const installSceneHost = (scene: Phaser.Scene): SceneHost | null => {
  const view = scene as unknown as FirstTimeSceneView;
  // The flag is read once, here. Off: nothing else is created, read or drawn for this scene.
  if (!resolveLegacyFirstTimeSceneSession(scene).enabled) return null;

  const notices = createLegacyInFlowNoticeHost();
  const controller = createLegacyFirstTimeCardController({
    resolveScope: () => resolveLegacyFirstTimeSceneScope(scene),
    // The scope the controller asks for is the scene's current one, so this is the shared session for it.
    createSession: () => resolveLegacyFirstTimeSceneSession(scene),
    notices
  });
  const coachView = new CoachMarkView(scene, {
    depth: FIRST_TIME_COACH_DEPTH,
    crisp: (text) => { view.applyLegacyUiTextCrispness?.(text); }
  });
  const container = view.boardZoomContainer ?? null;
  if (container) {
    // Under the crisp cast (player, start/goal), like the shard coach ring.
    const below = view.boardDynamicGraphics ? container.getIndex(view.boardDynamicGraphics) : -1;
    if (below >= 0) container.addAt(coachView.ringGraphics, below);
    else container.add(coachView.ringGraphics);
  }

  const cellScreen = (cell: LegacyPoint): { x: number; y: number } | null => {
    const local = resolveCellLocal(view, cell);
    if (local === null || !container) return null;
    const out = container.getWorldTransformMatrix().transformPoint(local.x, local.y);
    return { x: out.x, y: out.y };
  };
  const cellRect = (cell: LegacyPoint, haloOfTile = 0): TextCardRect | null => {
    const centre = cellScreen(cell);
    const next = cellScreen({ x: cell.x + 1, y: cell.y });
    if (centre === null || next === null) return null;
    const cellPx = Math.abs(next.x - centre.x);
    return resolveTextCardCellRect(centre, cellPx, 4 + (cellPx * haloOfTile));
  };
  // The wraps and Switches of the current board, worked out once per level.
  let mechanicMaze: object | null = null;
  let mechanicCells: readonly LegacyPoint[] = [];
  const readMechanicCells = (maze: NonNullable<FirstTimeSceneView['maze']>): readonly LegacyPoint[] => {
    if (maze !== mechanicMaze) {
      mechanicMaze = maze;
      mechanicCells = resolveTextCardMechanicCells(maze);
    }
    return mechanicCells;
  };

  const onPostUpdate = (time: number): void => {
    const layout = view.layout ?? null;
    const playing = view.mode === 'play';
    const visible = playing && view.overlay === 'none' && view.menuDropdown?.isOpen() !== true;
    const header = layout
      ? resolveLegacyHeaderControlFrame({
        height: layout.height,
        hudHeight: layout.lanes.hud?.height ?? 64,
        hudTop: layout.lanes.hud?.top ?? 0,
        safeArea: layout.headerSafeInset,
        sizeScale: layout.headerIconScale,
        width: layout.width,
        placement: 'leading'
      })
      : null;
    const noticeTop = header ? header.top + header.height + designTokens.spacingPx[1]! : 0;
    const reducedMotion = view.prefersLegacyReducedMotion?.() ?? false;
    const maze = view.maze ?? null;
    const hasSwitches = maze !== null && (maze.bleedGates?.length ?? 0) > 0;
    const draw = controller.frame({
      litSwitchKeys: hasSwitches ? readLegacyBleedGateTriggeredKeys(maze) : undefined,
      resolveSwitchAnchor: (key) => (maze === null ? null : resolveLegacyFirstTimeSwitchAnchor(maze, key, view.player ?? null)),
      shards: view.shards ?? null,
      nowMs: time,
      level: view.maze ?? null,
      playing,
      visible,
      reducedMotion,
      noticeTop,
      viewWidth: layout?.width ?? 0,
      viewHeight: layout?.height ?? 0,
      player: view.player ?? null,
      goal: view.maze?.goal ?? null,
      cellRect,
      mechanicCells: maze === null ? [] : readMechanicCells(maze),
      coachPillRect: coachView.pillRect
    });
    // One text card at a time: the shard cards (unlock notice) wait while a first-time card is up or pending.
    view.shards?.holdNotices?.(controller.busy());
    const local = draw === null ? null : resolveCellLocal(view, draw.anchor);
    if (draw === null || local === null || !container) {
      coachView.draw(null);
      return;
    }
    const coachTone = resolveLegacyFirstTimeCardShardTone(draw.cardId, time, reducedMotion);
    // The Switch and wrap cards: the pill only, no dotted ring (FirstTimeCoachMark.ring).
    const ring = resolveFirstTimeCard(draw.cardId).coach?.ring !== 'none';
    coachView.draw({
      anchor: { x: local.x, y: local.y },
      ringRadius: local.tile * SHARD_COACH_RING_OF_TILE,
      dotRadius: Math.max(SHARD_LOOK.cage.minDotRadiusCss, local.tile * SHARD_LOOK.cage.dotRadiusOfTile),
      label: resolveLegacyFirstTimeCoachLabel(draw.label, cellScreen(draw.anchor)?.y ?? null, noticeTop, ring),
      ring,
      accent: coachTone ?? COACH_ACCENT[draw.cardId] ?? phaserMaterialAliases['semantic.info'],
      nowMs: time,
      reducedMotion,
      alpha: 1,
      toScreen: (p) => {
        const out = container.getWorldTransformMatrix().transformPoint(p.x, p.y);
        return { x: out.x, y: out.y };
      },
      minTop: noticeTop,
      viewWidth: layout?.width ?? 0,
      viewHeight: layout?.height ?? 0,
      icon: FIRST_TIME_CARD_ICON[draw.cardId],
      iconEnv: {
        boardTileStyle: DEFAULT_BOARD_TILE_STYLE,
        devicePixelRatio: view.boardTileLayer?.currentBake?.scale ?? 1,
        ...(coachTone === null ? {} : { shardTone: coachTone })
      },
      // The pill never sits on the player (a Pulse Gate ring is always one cell from them).
      avoid: view.player ? cellRect(view.player, TEXT_CARD_MARKER_HALO_OF_TILE) : null
    });
  };

  // Phaser scene events by name ('postupdate' = Phaser.Scenes.Events.POST_UPDATE, 'shutdown' = SHUTDOWN).
  scene.events.on('postupdate', onPostUpdate);
  scene.events.once('shutdown', () => {
    scene.events.off('postupdate', onPostUpdate);
    controller.destroy();
    coachView.destroy();
    sceneHosts.delete(scene);
    forgetLegacyFirstTimeSceneSession(scene);
  });

  return {
    step: (from, to) => {
      const maze = view.maze;
      if (!maze || view.mode !== 'play') return;
      controller.step(from, to, maze, scene.time.now, { shards: view.shards ?? null, gates: view.hazardGates ?? null });
    },
    queueTouch: (kind) => controller.queueTouch(kind)
  };
};

const resolveSceneHost = (scene: Phaser.Scene): SceneHost | null => {
  const host = sceneHosts.get(scene);
  if (host === 'off') return null;
  if (host !== undefined) return host;
  const installed = installSceneHost(scene);
  sceneHosts.set(scene, installed ?? 'off');
  return installed;
};

/**
 * MenuScene's one-line hook: call right after an accepted play step (the player moved from `from` to `to`).
 * Flag off: one flag read on the first call, then a WeakMap lookup per step; nothing is drawn.
 */
export const noteLegacyFirstTimeStep = (scene: Phaser.Scene, from: LegacyPoint, to: LegacyPoint): void => {
  resolveSceneHost(scene)?.step(from, to);
};

/**
 * MenuScene's create-time hook (2026-12-01): install the host when the scene is built, not on the first accepted step.
 * The level-start Shard card is offered by the host's frame poll (`resolveLegacyFirstTimeShardLevelStart`), so a host that
 * only existed after the first move meant a level that opens with a key to take showed no card until the player moved
 * (Zac: "still not seeing any guides tutorials or cards"). Flag off: one flag read, nothing created or registered.
 * Call after the board container and `boardDynamicGraphics` exist (the coach ring is slotted under the crisp cast).
 */
export const armLegacyFirstTimeHost = (scene: Phaser.Scene): void => {
  resolveSceneHost(scene);
};

/**
 * Slice 9: the level-1 control hint card went away (Got it, the first move, or its own timeout). The goal coach
 * ("Reach these" on the twin stars) is offered on the next frame. Called by the DOM hint presenter
 * (src/render/legacyControlHintOverlay.ts) through legacyFirstTimeHintSignal.ts, only while `?lab=firsttime` is on; flag
 * off it installs nothing.
 */
export const noteLegacyFirstTimeControlHintDismissed = (scene: Phaser.Scene): void => {
  resolveSceneHost(scene)?.queueTouch('control-hint-dismissed');
};

// The hint presenter signals through a dependency-free module (it must not load Phaser); this host answers it.
setLegacyFirstTimeHintListener((scene) => noteLegacyFirstTimeControlHintDismissed(scene as Phaser.Scene));
