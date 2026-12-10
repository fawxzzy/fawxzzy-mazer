// Paints the key pick-up flights (keyFlyToHud.ts decides where). One screen-space Graphics above the counter pill and its
// count. Every frame re-reads the live board layout and the live counter slot, so a resize or a rebuild mid-flight retargets
// instead of flying to a stale position. The last key (index count-1) never flies: it keeps the pop and the gather into the
// end star. Idle frames (no flight listed) touch nothing.
//
// The slot a flight lands in is OWNED by the flight for its whole life (flight, pop, ring): the counter leaves that slot an
// outline while the key is in the air and skips it during the pop, and this painter draws the landed key there, easing from
// full strength to the counter's taken strength (KEY_COUNTER_TAKEN_ALPHA), so the slot settles without a snap.
import type Phaser from 'phaser';
import { centerOfCell } from './boardTileBake';
import { KEY_COUNTER_TAKEN_ALPHA } from './keyCounterLook';
import {
  createKeyFlyState,
  isKeyFlyPending,
  KEY_FLY,
  KEY_FLY_LIFE_MS,
  resolveKeyFlyArrival,
  resolveKeyFlyInto
} from './keyFlyToHud';
import { drawShardGem, drawShardGemOutline, type ShardPoint } from './shardLook';
import { designTokens } from '../theme/tokens';

const HAIRLINE = designTokens.strokePx.hairline;

/** Where a flight lands (written by the counter each frame). */
export interface KeyFlyTarget { x: number; y: number; halfHeight: number; halfWidth: number }

interface Flight { readonly index: number; readonly cellX: number; readonly cellY: number; readonly atMs: number }

interface BoardLayoutView {
  readonly originX: number;
  readonly originY: number;
  readonly tileSize: number;
  readonly backingScale: number;
}

export class KeyFlyPainter {
  readonly hudMinAlpha = KEY_FLY.hudMinAlpha;
  private readonly g: Phaser.GameObjects.Graphics;
  private readonly flights: Flight[] = [];
  private layout: BoardLayoutView | null = null;
  private boardHalfH = 0;
  private boardHalfW = 0;
  private boardKeyline = HAIRLINE;
  private readonly state = createKeyFlyState();
  private readonly target: KeyFlyTarget = { x: 0, y: 0, halfHeight: 0, halfWidth: 0 };
  private readonly startPt = { x: 0, y: 0, halfHeight: 0 };
  private readonly endPt = { x: 0, y: 0, halfHeight: 0 };
  private painted = false;

  constructor(scene: Phaser.Scene, depth: number) {
    this.g = scene.add.graphics().setDepth(depth).setScrollFactor(0).setVisible(false);
  }

  reset(): void {
    this.flights.length = 0;
    this.clear();
  }

  noteCollected(index: number, cell: ShardPoint, nowMs: number): void {
    this.prune(nowMs);
    // Cap: past it the oldest lands at once (its slot fills, no pop).
    if (this.flights.length >= KEY_FLY.maxFlights) this.flights.shift();
    this.flights.push({ index, cellX: cell.x, cellY: cell.y, atMs: nowMs });
  }

  /** The live board layout and the board key size of this frame (drawBoard). */
  noteBoard(layout: BoardLayoutView, halfHeight: number, halfWidth: number, keylinePx: number): void {
    this.layout = layout;
    this.boardHalfH = halfHeight;
    this.boardHalfW = halfWidth;
    this.boardKeyline = keylinePx;
  }

  /** True while any flight, pop or ring is still running (never under Reduced Motion). */
  isActive(nowMs: number, reducedMotion: boolean): boolean {
    if (reducedMotion || this.flights.length === 0) return false;
    for (const f of this.flights) if (nowMs - f.atMs < KEY_FLY_LIFE_MS) return true;
    return false;
  }

  /** True while key `index` is in the air: its slot stays an outline and the count does not include it yet. */
  isPending(index: number, count: number, nowMs: number, reducedMotion: boolean): boolean {
    if (reducedMotion || index >= count - 1) return false;
    for (const f of this.flights) if (f.index === index && isKeyFlyPending(nowMs - f.atMs, reducedMotion)) return true;
    return false;
  }

  /** True while this painter draws slot `index` (its flight, pop or ring is alive): the counter skips that filled slot. */
  ownsSlot(index: number, count: number, nowMs: number, reducedMotion: boolean): boolean {
    if (reducedMotion || index >= count - 1) return false;
    for (const f of this.flights) {
      const age = nowMs - f.atMs;
      if (f.index === index && age >= 0 && age < KEY_FLY_LIFE_MS) return true;
    }
    return false;
  }

  /** Keys still in the air (the count shows taken minus these). */
  pendingCount(count: number, nowMs: number, reducedMotion: boolean): number {
    if (reducedMotion) return 0;
    let n = 0;
    for (const f of this.flights) if (f.index < count - 1 && isKeyFlyPending(nowMs - f.atMs, reducedMotion)) n += 1;
    return n;
  }

  get hasFlights(): boolean {
    return this.flights.length > 0;
  }

  /** Clears the layer; a no-op when nothing is painted, so idle frames touch nothing. */
  clear(): void {
    if (!this.painted) return;
    this.g.clear();
    this.g.setVisible(false);
    this.painted = false;
  }

  /** Paints every live flight and landing. `resolveTarget(index, out)` writes the slot's live centre and key size. */
  draw(
    count: number,
    nowMs: number,
    reducedMotion: boolean,
    toScreen: (p: ShardPoint) => ShardPoint,
    tone: number,
    hudFade: number,
    resolveTarget: (index: number, out: KeyFlyTarget) => boolean
  ): void {
    this.prune(nowMs);
    this.clear();
    const layout = this.layout;
    if (reducedMotion || this.flights.length === 0 || layout === null || layout.tileSize <= 0 || hudFade <= 0) return;
    const g = this.g;
    // Board-to-screen scale of this frame (the board zoom container), from one tile step.
    const [ax, ay] = centerOfCell({ x: 0, y: 0 }, layout.tileSize, layout.backingScale, layout.originX, layout.originY);
    const [bx, by] = centerOfCell({ x: 1, y: 0 }, layout.tileSize, layout.backingScale, layout.originX, layout.originY);
    const a = toScreen({ x: ax, y: ay });
    const b = toScreen({ x: bx, y: by });
    const boardStep = Math.hypot(bx - ax, by - ay);
    const screenScale = boardStep > 0 ? Math.hypot(b.x - a.x, b.y - a.y) / boardStep : 1;
    let drew = false;
    for (const f of this.flights) {
      if (f.index >= count - 1) continue;
      if (!resolveTarget(f.index, this.target)) continue;
      const t = this.target;
      const elapsed = nowMs - f.atMs;
      if (elapsed < 0) continue;
      if (elapsed < KEY_FLY.durationMs) {
        const [cx, cy] = centerOfCell({ x: f.cellX, y: f.cellY }, layout.tileSize, layout.backingScale, layout.originX, layout.originY);
        const s = toScreen({ x: cx, y: cy });
        this.startPt.x = s.x;
        this.startPt.y = s.y;
        this.startPt.halfHeight = this.boardHalfH * screenScale;
        this.endPt.x = t.x;
        this.endPt.y = t.y;
        this.endPt.halfHeight = t.halfHeight;
        const st = resolveKeyFlyInto(this.state, this.startPt, this.endPt, elapsed, false);
        const startHW = this.boardHalfW * screenScale;
        const span = this.endPt.halfHeight - this.startPt.halfHeight;
        const share = (hh: number): number => (span !== 0 ? (hh - this.startPt.halfHeight) / span : 1);
        const keyline = (this.boardKeyline * screenScale) + ((HAIRLINE - (this.boardKeyline * screenScale)) * share(st.halfHeight));
        const hwOf = (hh: number): number => startHW + ((t.halfWidth - startHW) * share(hh));
        // Ghosts first (furthest back first), then the key over them.
        for (let i = st.tailCount - 1; i >= 0; i -= 1) {
          const ghost = st.tail[i]!;
          drawShardGem(g, ghost.x, ghost.y, ghost.halfHeight, hwOf(ghost.halfHeight), ghost.alpha * hudFade, keyline, tone);
        }
        drawShardGem(g, st.x, st.y, st.halfHeight, hwOf(st.halfHeight), st.alpha * hudFade, keyline, tone);
        drew = true;
        continue;
      }
      // Landed: the slot key pops and settles from full strength to the taken strength; the ring grows out and fades.
      const since = elapsed - KEY_FLY.durationMs;
      const pulse = resolveKeyFlyArrival(since, false);
      const settle = Math.min(1, since / KEY_FLY.pulseMs);
      const slotAlpha = 1 + ((KEY_COUNTER_TAKEN_ALPHA - 1) * settle);
      const scale = pulse?.slotScale ?? 1;
      drawShardGem(g, t.x, t.y, t.halfHeight * scale, t.halfWidth * scale, slotAlpha * hudFade, HAIRLINE, tone);
      drew = true;
      if (pulse !== null && pulse.ringAlpha > 0) {
        drawShardGemOutline(g, t.x, t.y, t.halfHeight * pulse.ringScale, t.halfWidth * pulse.ringScale, KEY_FLY.ringStrokeCss, tone, pulse.ringAlpha * hudFade);
      }
    }
    if (drew) {
      g.setVisible(true);
      this.painted = true;
    }
  }

  destroy(): void {
    this.flights.length = 0;
    this.g.destroy();
  }

  private prune(nowMs: number): void {
    for (let i = this.flights.length - 1; i >= 0; i -= 1) {
      const age = nowMs - this.flights[i]!.atMs;
      if (age >= KEY_FLY_LIFE_MS || age < -1000) this.flights.splice(i, 1);
    }
  }
}
