/**
 * Shards in the play scene (H8 UI v1): the one object the scene talks to. It joins the run state
 * (legacyShardRun.ts), the board and HUD paint (shardSceneLayer.ts), the reusable coach mark
 * (coachMarkView.ts) and in-flow notice (legacyInFlowNoticeHost.ts), and the copy (legacyShardHint.ts).
 * MenuScene keeps only call sites; it builds this only while the hazard layer is on, so flag-off play
 * never constructs any of it.
 *
 * Unlock notice (2026-12-01, Zac: it "pops up in every level", the pop-ups "don't stay long enough"):
 *  - Once per device: the seen flag is injected (legacyShardNoticeStore.ts) and read from the scene's own storage,
 *    so Level Preview writes only its in-memory sandbox. It counts as seen once it has been on screen
 *    SHARD_UNLOCK_NOTICE_SEEN_MS; a first-time card that pushes it off sooner puts it back in the queue.
 *  - It stays up SHARD_UNLOCKED_NOTICE.autoDismissMs of ON-SCREEN time, counted here per frame (a pause or the Guide
 *    hides it and stops the count), not by the DOM's wall-clock timer.
 *  - After a first-time card lets go of the notice slot it waits SHARD_NOTICE_RELEASE_GAP_MS, so the card's slide-out
 *    finishes before the next card flickers in (two cards briefly stacked at the same spot before).
 */
import type Phaser from 'phaser';
import { createLegacyInFlowNoticeHost, type LegacyInFlowNoticeHost } from '../legacy-runtime/legacyInFlowNoticeHost';
import {
  createLegacyShardUnlockNoticeStore,
  type LegacyShardUnlockNoticeStore,
  type ShardNoticeStorage
} from '../legacy-runtime/legacyShardNoticeStore';
import { LEGACY_HEADER_ICON_GLYPH_SCALE, resolveLegacyHeaderControlFrame } from '../legacy-runtime/legacyHeaderControl';
import type { LegacyMazeSnapshot, LegacyPoint } from '../legacy-runtime/legacyMaze';
import {
  createLegacyShardRun,
  type LegacyShardArrival,
  type LegacyShardDiagnostics,
  type LegacyShardInstallOptions,
  type LegacyShardRun
} from '../legacy-runtime/legacyShardRun';
import {
  resolveShardFirstNotice,
  SHARD_COACH_LABEL,
  SHARD_HINT_KEYS,
  SHARD_UNLOCKED_NOTICE,
  type ShardNoticeCopy
} from '../legacy-runtime/legacyShardHint';
import { centerOfCell } from './boardTileBake';
import { CoachMarkView } from './coachMarkView';
import { MOTION_DURATION_MS } from './motionScale';
import { resolveShardTone, shardToneCss, SHARD_LOCKED_GOAL_BEACON_VISIBLE, SHARD_LOOK, type ShardPoint } from './shardLook';
import { SHARD_HUD, ShardSceneLayer, type ShardBoardLayout, type ShardHudFrame } from './shardSceneLayer';
import { designTokens } from '../theme/tokens';
import { LEGACY_GUIDE_ROWS, resolveLegacyGuideHazardRow } from '../legacy-runtime/legacyGuideContent';
import { DEFAULT_BOARD_TILE_STYLE } from './boardTileStyle';
import type { MechanicIconId } from './mechanicIcons';
import {
  estimateTextCardHeight,
  resolveTextCardCellRect,
  resolveTextCardMechanicCells,
  resolveTextCardPlacement,
  resolveTextCardWidth,
  type TextCardRect
} from './textCardPlacement';

/** How the scene should paint the end star this frame (null = the shard layer has no say: normal star). */
export interface ShardGoalMarker {
  /** Draw the goal beacon halo/ping (outward). Hidden while caged unless the toggle says otherwise. */
  readonly beacon: boolean;
  /** Multiplier on the star's opacity (dimmed while caged). */
  readonly opacity: number;
  /** The clock the star's spin reads: frozen at 0 while caged, then from the unlock (no snap). */
  readonly clockMs: number;
  /** True while caged: the star holds still (no spin, no blink pulse). */
  readonly still: boolean;
}

export interface ShardFrameInput {
  readonly nowMs: number;
  readonly reducedMotion: boolean;
  readonly layout: ShardBoardLayout;
  readonly goal: LegacyPoint | null;
  /** The player's cell, kept clear of the HUD chip with the end star. */
  readonly player?: LegacyPoint | null;
  /** The header lane; the HUD chip takes its free leading control slot. Null = no chip this frame. */
  readonly header: ShardHeaderInput | null;
  /** False while an overlay, menu or lifecycle lock owns the screen. */
  readonly hudVisible: boolean;
  readonly toScreen: (point: ShardPoint) => ShardPoint;
  readonly viewWidth: number;
  /** View height in CSS px (the notice keeps the shard and the star out of its bottom band too). */
  readonly viewHeight: number;
  /**
   * `menu` (2026-12-01): the main-menu demo maze. Only the board layer draws (gems, cage ring, pings, star unlock);
   * no HUD chip, no coach mark, no notice is ever shown and the unlock notice's seen flag is never read or written.
   * Default `play`.
   */
  readonly surface?: 'play' | 'menu';
}

/** What the header control frame needs (legacyHeaderControl.ts), minus the slot: the pill always hangs under the trailing Menu button. */
export interface ShardHeaderInput {
  readonly width: number;
  readonly height: number;
  readonly hudHeight: number;
  readonly hudTop: number;
  readonly safeArea?: { left?: number; right?: number };
  readonly sizeScale?: number;
}

/**
 * Pure: the HUD pill's frame (2026-12-01, Zac: "move the counter to be placed under the drop down menu button"). It hangs
 * under the trailing Menu button: right edges aligned with the painted glyph (the glyph overhangs its control frame), one
 * small gap below it. The top-left slot is free again.
 */
export const resolveShardHudFrame = (header: ShardHeaderInput | null): ShardHudFrame | null => {
  if (header === null) return null;
  const frame = resolveLegacyHeaderControlFrame({ ...header, placement: 'trailing' });
  const overhang = Math.ceil(frame.height * ((LEGACY_HEADER_ICON_GLYPH_SCALE - 1) / 2));
  return {
    left: frame.right + overhang,
    top: frame.bottom + overhang + designTokens.spacingPx[1]!,
    size: SHARD_HUD.height,
    alignRight: true
  };
};

export interface ShardPlayPresenterOptions {
  readonly depth: number;
  readonly crisp?: (text: Phaser.GameObjects.Text) => void;
  readonly notices?: LegacyInFlowNoticeHost;
  /**
   * The unlock notice's seen flag. Omitted = the scene's own storage (MenuScene.resolveBrowserLocalStorage: Level
   * Preview's in-memory sandbox in preview, else the device); a scene without one keeps it in memory only.
   */
  readonly unlockNoticeStore?: LegacyShardUnlockNoticeStore;
}

/** The structural slice of the scene the default seen store reads (the scene's private storage resolver). */
interface ShardPresenterSceneStorageView {
  resolveBrowserLocalStorage?: () => ShardNoticeStorage | null | undefined;
}

/** On-screen time after which the unlock notice counts as seen (the first-time cards' S5 floor). */
export const SHARD_UNLOCK_NOTICE_SEEN_MS = 800;

/** Wait after a first-time card releases the notice slot before a shard card shows (its slide-out, then a beat). */
export const SHARD_NOTICE_RELEASE_GAP_MS = MOTION_DURATION_MS.reveal;

/**
 * Most frame time one frame may add to the notice's on-screen clock. A tab coming back from the background hands the
 * next frame a gap of seconds; uncapped, that one frame would spend the whole dwell and mark the card seen unread.
 */
export const SHARD_NOTICE_MAX_FRAME_MS = 100;

/** The coach ring round the first shard, as a share of the tile (just outside the gem's breath). */
export const SHARD_COACH_RING_OF_TILE = 0.72;

/**
 * The two shard cards wear the rich neon layout: the heading and icon are the Guide row's (no new copy), so the card,
 * the coach mark and the Guide name and draw the same thing.
 */
const SHARD_CARD_RICH: Readonly<Record<string, { heading: string; icon: MechanicIconId }>> = Object.freeze({
  [SHARD_HINT_KEYS.first]: { heading: resolveLegacyGuideHazardRow('shard').heading, icon: 'shard' },
  [SHARD_HINT_KEYS.unlocked]: { heading: LEGACY_GUIDE_ROWS.find((row) => row.icon.glyph === 'goal-star')?.heading ?? '', icon: 'goal' }
});

export class ShardPlayPresenter {
  private readonly run: LegacyShardRun = createLegacyShardRun();
  private readonly layer: ShardSceneLayer;
  private readonly coach: CoachMarkView;
  private readonly notices: LegacyInFlowNoticeHost;
  private hintRequested = false;
  private hintPending = false;
  private coachOn = false;
  private readonly unlockNoticeStore: LegacyShardUnlockNoticeStore;
  /** The unlock notice while it is up: on-screen time so far and whether it already counted as seen. */
  private unlockNotice: { visibleMs: number; marked: boolean } | null = null;
  /** True once the unlock notice was dismissed by the player or replaced this level (not shown again this level). */
  private unlockNoticeSpent = false;
  private noticesHeld = false;
  /** Set when a hold ends; the next frame turns it into `noticeGapUntilMs`. */
  private holdReleased = false;
  private noticeGapUntilMs = 0;
  private lastFrameMs: number | null = null;
  private lastCaged: boolean | null = null;
  private noticeTop = 0;
  private viewHeight = 0;
  private viewWidth = 0;
  private reducedMotion = false;
  /** Switch tiles and wrap mouths of the live maze (cards keep them in view). */
  private mechanicCells: LegacyPoint[] = [];

  constructor(scene: Phaser.Scene, options: ShardPlayPresenterOptions) {
    this.layer = new ShardSceneLayer(scene, { depth: options.depth, crisp: options.crisp });
    this.coach = new CoachMarkView(scene, { depth: options.depth, crisp: options.crisp });
    this.notices = options.notices ?? createLegacyInFlowNoticeHost();
    const view = scene as unknown as ShardPresenterSceneStorageView | null;
    this.unlockNoticeStore = options.unlockNoticeStore
      ?? createLegacyShardUnlockNoticeStore(() => (typeof view?.resolveBrowserLocalStorage === 'function' ? view.resolveBrowserLocalStorage() : undefined));
  }

  /** Board-space objects for the zoom container (under the crisp cast). */
  get boardObjects(): Phaser.GameObjects.GameObject[] {
    return [this.layer.boardGraphics, this.coach.ringGraphics];
  }

  /** Board-space objects the zoom container adds AFTER the crisp cast, so they paint over the end star (locked gate looks B and C). */
  get boardTopObjects(): Phaser.GameObjects.GameObject[] {
    return [this.layer.lockGraphics];
  }

  /** True while the end star is locked for play (the goal tile does not finish the level). */
  get goalLocked(): boolean {
    return this.run.goalLocked;
  }

  get active(): boolean {
    return this.run.active;
  }

  /**
   * The cell of an untaken shard while the star is locked: `offset` 0 is the next one to take, 1 the one after it; null
   * past the last shard or once the star is open. The first-time Shard card (legacyFirstTimeHost.ts) reads it before
   * the step's arrival is noted, to tell a pickup and to ring the shard after it.
   */
  untakenShardCell(offset = 0): LegacyPoint | null {
    const index = this.run.collected + offset;
    if (!this.run.goalLocked || offset < 0 || index >= this.run.count) {
      return null;
    }
    return { x: this.run.shardX(index), y: this.run.shardY(index) };
  }

  /** A new maze went live: place its shards (play, and the menu demo maze since 2026-12-01) and drop every moment of the last one. */
  install(maze: LegacyMazeSnapshot, options: LegacyShardInstallOptions, now?: () => number): void {
    this.run.install(maze, options, now);
    this.mechanicCells = resolveTextCardMechanicCells(maze);
    this.layer.reset();
    this.hintRequested = false;
    this.hintPending = false;
    this.coachOn = false;
    this.dropUnlockNotice();
    this.lastCaged = null;
    this.notices.close();
  }

  /**
   * Drop this maze's shards (the star opens): the menu demo calls it when it cannot walk the shard legs, so the demo
   * never ends on a caged star (fail open, like a placement that throws).
   */
  clearRun(): void {
    this.run.clear();
    this.layer.reset();
    this.coachOn = false;
    this.hintPending = false;
    this.lastCaged = null;
  }

  /**
   * Pause > Reset level: a new attempt at the same maze. Every shard goes back, the star locks again, and the hint,
   * the coach mark and the unlock notice close (neither comes back once seen: the first-time hint was already shown,
   * and the unlock notice's seen flag is the device's, not the attempt's).
   */
  restartAttempt(): void {
    this.run.restart();
    this.layer.reset();
    this.hintPending = false;
    this.coachOn = false;
    this.dropUnlockNotice();
    this.lastCaged = null;
    this.notices.close();
  }

  /** Forget the unlock notice of this level (it was closed by us); a seen flag already written stays. */
  private dropUnlockNotice(): void {
    this.unlockNotice = null;
    this.unlockNoticeSpent = false;
  }

  /**
   * While a first-time card is up or about to show (legacyFirstTimeHost.ts), the shard cards step aside so two text
   * cards never stack: turning the hold on closes an open shard card, and the unlock card waits until the hold ends
   * (the star stays open, so it still shows once).
   */
  holdNotices(held: boolean): void {
    if (held === this.noticesHeld) {
      return;
    }
    this.noticesHeld = held;
    if (held) {
      // Not seen long enough = it goes back in the queue and shows again once the hold ends.
      this.unlockNotice = null;
      this.notices.close();
    } else {
      this.holdReleased = true;
    }
  }

  /** The level start met shards for the first time: show the notice and the coach mark (once; the record says so). */
  requestFirstHint(): void {
    this.hintRequested = true;
    if (!this.run.active) {
      return;
    }
    this.coachOn = true;
    // Shown on the next frame, once the header frame says where "under the HUD" is.
    this.hintPending = true;
  }

  /** After the player lands on `point`. */
  arrive(point: LegacyPoint, nowMs: number): LegacyShardArrival {
    const index = this.run.collected;
    const arrival = this.run.noteArrival(point);
    if (arrival === null) {
      return null;
    }
    this.layer.noteCollected(index, { x: point.x, y: point.y }, nowMs);
    if (this.coachOn || this.hintPending || this.notices.isOpen(SHARD_HINT_KEYS.first)) {
      this.coachOn = false;
      this.hintPending = false;
      this.notices.close(SHARD_HINT_KEYS.first);
    }
    if (arrival === 'unlocked') {
      this.layer.noteUnlocked(nowMs);
    }
    return arrival;
  }

  goalMarker(nowMs: number, reducedMotion: boolean): ShardGoalMarker | null {
    const visual = this.layer.goalVisual(this.run, nowMs, reducedMotion);
    if (visual === null) {
      return null;
    }
    if (visual.caged) {
      return { beacon: SHARD_LOCKED_GOAL_BEACON_VISIBLE, opacity: SHARD_LOOK.cage.lockedStarOpacity, clockMs: 0, still: true };
    }
    return { beacon: true, opacity: 1, clockMs: visual.spinFromMs === null ? nowMs : Math.max(0, nowMs - visual.spinFromMs), still: false };
  }

  /** Paints this frame. Returns true when the end star's look changed (the scene redraws its dynamic board). */
  frame(input: ShardFrameInput): boolean {
    const dt = this.lastFrameMs === null ? 0 : Math.min(SHARD_NOTICE_MAX_FRAME_MS, Math.max(0, input.nowMs - this.lastFrameMs));
    this.lastFrameMs = input.nowMs;
    if (this.holdReleased) {
      this.holdReleased = false;
      this.noticeGapUntilMs = input.nowMs + SHARD_NOTICE_RELEASE_GAP_MS;
    }
    this.reducedMotion = input.reducedMotion;
    this.viewHeight = input.viewHeight;
    this.viewWidth = input.viewWidth;
    if (input.surface === 'menu') {
      return this.frameMenu(input);
    }
    // The notice is DOM over the canvas: it steps aside with the chip and the coach mark while a pause, the Guide or
    // the menu owns the screen, and comes back when play does.
    this.notices.setHidden(!input.hudVisible);
    if (!this.run.active || input.goal === null) {
      this.layer.drawBoard(null, input.layout, { x: 0, y: 0 }, input.nowMs, input.reducedMotion);
      this.layer.drawHud(null, null, input.nowMs, input.reducedMotion, false);
      this.coach.draw(null);
      return false;
    }
    this.layer.drawBoard(this.run, input.layout, input.goal, input.nowMs, input.reducedMotion);
    const keepClear: ShardPoint[] = [];
    for (const cell of [input.goal, input.player ?? null]) {
      const p = cell === null ? null : this.cellScreen(input, cell.x, cell.y);
      if (p !== null) keepClear.push(p);
    }
    const hud = resolveShardHudFrame(input.header);
    this.layer.drawHud(this.run, hud, input.nowMs, input.reducedMotion, input.hudVisible, keepClear, input.toScreen);
    if (hud !== null) {
      // Below the pill actually drawn: the two-row counter (more than 4 keys) is taller than the one-row slot.
      this.noticeTop = Math.max(hud.top + hud.size, this.layer.hudBottom ?? 0) + designTokens.spacingPx[1]!;
    }
    // The coach mark first, so the card can keep clear of its pill too.
    this.drawCoach(input);
    // A card places once, when it shows; the player then walks on, so it steps aside (dims) while they are under it.
    this.notices.yieldTo?.(this.cellRect(input, input.player ?? null));
    if (this.hintPending && hud !== null && !this.noticesHeld && input.nowMs >= this.noticeGapUntilMs) {
      this.hintPending = false;
      const keepClear = [
        this.cellRect(input, input.player ?? null),
        this.cellRect(input, input.goal),
        this.cellRect(input, { x: this.run.shardX(0), y: this.run.shardY(0) }),
        this.coach.pillRect ?? null,
        ...this.mechanicCells.map((cell) => this.cellRect(input, cell))
      ];
      const tone = resolveShardTone(input.nowMs, input.reducedMotion);
      this.showNotice(SHARD_HINT_KEYS.first, resolveShardFirstNotice(this.run.count), keepClear, () => {
        this.coachOn = false;
      }, tone);
    }
    const visual = this.layer.goalVisual(this.run, input.nowMs, input.reducedMotion);
    this.tickUnlockNotice(dt, input.hudVisible);
    if (
      visual !== null && visual.noticeDue && this.unlockNotice === null && !this.unlockNoticeSpent && !this.noticesHeld
      && input.nowMs >= this.noticeGapUntilMs && !this.unlockNoticeStore.isSeen()
    ) {
      const keepClear = [
        this.cellRect(input, input.player ?? null),
        this.cellRect(input, input.goal),
        ...this.mechanicCells.map((cell) => this.cellRect(input, cell))
      ];
      const notice = { visibleMs: 0, marked: false };
      this.unlockNotice = notice;
      this.showNotice(SHARD_HINT_KEYS.unlocked, SHARD_UNLOCKED_NOTICE, keepClear, (reason) => {
        // Closed by the player (or replaced): spent for this level. Our own closes clear `unlockNotice` first.
        if (this.unlockNotice !== notice) return;
        this.unlockNotice = null;
        this.unlockNoticeSpent = true;
        if (reason === 'action') this.markUnlockNoticeSeen(notice);
      });
    }
    const caged = visual?.caged ?? false;
    const changed = this.lastCaged !== null && this.lastCaged !== caged;
    this.lastCaged = caged;
    return changed;
  }

  /**
   * The menu demo's frame: the board layer only. Never touches the notice host or the seen store, so the demo can
   * neither show a card nor mark the device's one-time lesson as seen.
   */
  private frameMenu(input: ShardFrameInput): boolean {
    this.layer.drawHud(null, null, input.nowMs, input.reducedMotion, false);
    this.coach.draw(null);
    if (!this.run.active || input.goal === null) {
      this.layer.drawBoard(null, input.layout, { x: 0, y: 0 }, input.nowMs, input.reducedMotion);
      return false;
    }
    this.layer.drawBoard(this.run, input.layout, input.goal, input.nowMs, input.reducedMotion);
    const caged = this.layer.goalVisual(this.run, input.nowMs, input.reducedMotion)?.caged ?? false;
    const changed = this.lastCaged !== null && this.lastCaged !== caged;
    this.lastCaged = caged;
    return changed;
  }

  /**
   * Counts the unlock notice's on-screen time: seen after SHARD_UNLOCK_NOTICE_SEEN_MS, closed after its dwell. The
   * clock starts once the card is mounted, not while its chunk loads (a host without isShown falls back to isOpen).
   */
  private tickUnlockNotice(dt: number, onScreen: boolean): void {
    const notice = this.unlockNotice;
    const key = SHARD_HINT_KEYS.unlocked;
    const shown = this.notices.isShown ? this.notices.isShown(key) : this.notices.isOpen(key);
    if (notice === null || !onScreen || !shown) return;
    notice.visibleMs += dt;
    if (notice.visibleMs >= SHARD_UNLOCK_NOTICE_SEEN_MS) this.markUnlockNoticeSeen(notice);
    if (notice.visibleMs >= (SHARD_UNLOCKED_NOTICE.autoDismissMs ?? 0)) {
      this.unlockNotice = null;
      this.unlockNoticeSpent = true;
      this.notices.close(SHARD_HINT_KEYS.unlocked);
    }
  }

  private markUnlockNoticeSeen(notice: { marked: boolean }): void {
    if (notice.marked) return;
    notice.marked = true;
    this.unlockNoticeStore.markSeen();
  }

  private drawCoach(input: ShardFrameInput): void {
    const layout = input.layout;
    if (!this.coachOn || !input.hudVisible || this.run.collected > 0 || layout.alpha <= 0 || layout.tileSize <= 0) {
      this.coach.draw(null);
      return;
    }
    const [x, y] = centerOfCell(
      { x: this.run.shardX(0), y: this.run.shardY(0) },
      layout.tileSize,
      layout.backingScale,
      layout.originX,
      layout.originY
    );
    const tone = resolveShardTone(input.nowMs, input.reducedMotion);
    this.coach.draw({
      anchor: { x, y },
      ringRadius: layout.tileSize * SHARD_COACH_RING_OF_TILE,
      dotRadius: Math.max(SHARD_LOOK.cage.minDotRadiusCss, layout.tileSize * SHARD_LOOK.cage.dotRadiusOfTile),
      label: SHARD_COACH_LABEL,
      accent: tone,
      nowMs: input.nowMs,
      reducedMotion: input.reducedMotion,
      // The coach points at the first key: it waits for that key's own beam (mazeIconReveal.ts).
      alpha: Math.min(1, layout.alpha * (layout.iconAlpha ? layout.iconAlpha(this.run.shardX(0), this.run.shardY(0)) : 1)),
      toScreen: input.toScreen,
      minTop: this.noticeTop,
      viewWidth: input.viewWidth,
      viewHeight: input.viewHeight,
      icon: 'shard',
      iconEnv: { boardTileStyle: DEFAULT_BOARD_TILE_STYLE, devicePixelRatio: layout.backingScale, shardTone: tone },
      // The pill never sits on the player (review of #812, 2026-12-10: same clamp as the edge coach).
      avoid: this.cellRect(input, input.player ?? null)
    });
  }

  private cellScreen(input: ShardFrameInput, cellX: number, cellY: number): ShardPoint | null {
    const layout = input.layout;
    if (layout.tileSize <= 0) {
      return null;
    }
    const [x, y] = centerOfCell({ x: cellX, y: cellY }, layout.tileSize, layout.backingScale, layout.originX, layout.originY);
    return input.toScreen({ x, y });
  }

  /** A cell's keep-clear rect on screen (null = off screen or no layout). */
  private cellRect(input: ShardFrameInput, cell: LegacyPoint | null): TextCardRect | null {
    if (cell === null) return null;
    const centre = this.cellScreen(input, cell.x, cell.y);
    const next = this.cellScreen(input, cell.x + 1, cell.y);
    if (centre === null || next === null) return null;
    return resolveTextCardCellRect(centre, Math.abs(next.x - centre.x));
  }

  private showNotice(
    key: string,
    copy: ShardNoticeCopy,
    keepClear: readonly (TextCardRect | null)[],
    onDismiss?: (reason: string) => void,
    shardTone?: number
  ): void {
    const rich = SHARD_CARD_RICH[key];
    const cardWidth = resolveTextCardWidth(this.viewWidth);
    const place = resolveTextCardPlacement({
      viewWidth: this.viewWidth,
      viewHeight: this.viewHeight,
      topMin: this.noticeTop,
      bottomInset: designTokens.spacingPx[3]!,
      cardWidth,
      cardHeight: estimateTextCardHeight({ cardWidth, bodyChars: copy.body.length, heading: rich !== undefined, action: copy.actionLabel !== undefined }),
      keepClear
    });
    this.notices.show(key, {
      title: copy.title,
      body: copy.body,
      heading: rich?.heading,
      icon: rich?.icon,
      tone: copy.tone,
      // A shard card wears the frame's shard tone; the unlock card keeps the end star's own colour.
      accent: shardTone !== undefined && rich?.icon === 'shard' ? shardToneCss(shardTone) : undefined,
      iconShardTone: rich?.icon === 'shard' ? shardTone : undefined,
      actionLabel: copy.actionLabel,
      // No DOM timer: a timed card's on-screen time is counted per frame here (tickUnlockNotice).
      topPx: place.topPx,
      bottomPx: place.bottomPx,
      reducedMotion: this.reducedMotion,
      onDismiss: onDismiss ? (reason) => onDismiss(reason) : undefined
    });
  }

  /** True while something moves, so the scene keeps its frame loop busy. */
  /** True while a key pick-up fly runs (ShardSceneLayer.isKeyFlying). */
  isKeyFlying(nowMs: number, reducedMotion: boolean): boolean {
    return this.layer.isKeyFlying(nowMs, reducedMotion);
  }

  needsFrame(nowMs: number, reducedMotion: boolean): boolean {
    return this.run.active && (this.coachOn || this.unlockNotice !== null || this.layer.isAnimating(this.run, nowMs, reducedMotion));
  }

  /** The level ended (goal reached, reset, mode change): close the hint and the coach. */
  levelEnded(): void {
    this.coachOn = false;
    this.hintPending = false;
    this.notices.close(SHARD_HINT_KEYS.first);
  }

  describe(): LegacyShardDiagnostics & { hintRequested: boolean; coach: boolean; unlockedAtMs: number | null } {
    return { ...this.run.describe(), hintRequested: this.hintRequested, coach: this.coachOn, unlockedAtMs: this.layer.unlockedAtMs };
  }

  destroy(): void {
    this.notices.destroy();
    this.layer.destroy();
    this.coach.destroy();
  }
}
