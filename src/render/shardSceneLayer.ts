/**
 * Shard scene layer (H8 UI v1): draws what src/legacy-runtime/legacyShardRun.ts decides, in the live
 * play board. Built only while the hazard layer is on; the scene keeps `null` otherwise.
 *
 *  - Board (`boardGraphics`, a child of the board zoom container under the crisp cast): the sharp gems
 *    in order (next breathes and sends out the mini ping, later ones dimmer), the collect pop, the unlock
 *    gather and the burst. Every shard material is painted in the one shard tone of the frame (resolveShardTone).
 *  - Lock (`lockGraphics`, above the end star): the padlock over the still, dimmed locked end star
 *    (lockedPadlock.ts). Its own layer because the end star is painted after `boardGraphics`.
 *  - HUD (2026-12-01 redesign, Zac: the old chip "is definitely blocking things"; 2026-12-01: numbers back, solid
 *    outlines, moved under the Menu button): a small pill hung under the trailing Menu button, right edges aligned.
 *    One slot per key, filled when taken, a solid outline in the tone while missing, then the taken/total count
 *    ("0/1") always. Past the pip cap: one slot and the count. No star, no ring. It fades out once the star is
 *    open (nothing left to count).
 *
 * The first-time coach mark is NOT drawn here: it is the reusable CoachMarkView (coachMarkView.ts), fed
 * the first gem's position and the copy from legacyShardHint.ts.
 *
 * Numbers and pure geometry live in shardLook.ts; this file only paints. The end star itself stays in
 * drawBoardMarkers (the scene dims it and holds its spin from `goalVisual`).
 */
import Phaser from 'phaser';
import { centerOfCell } from './boardTileBake';
import { mixColor } from './boardTileStyle';
import { KEY_LOOK, resolveKeyGlowPulse, resolveKeyLook, resolveKeyPower, resolveKeySonar, type KeyLookSet } from './keyLook';
import { drawLockedPadlock } from './lockedPadlock';
import { MOTION_DURATION_MS } from './motionScale';
import { resolveStarPoints } from './endpointTileSkins';
import { getTypeScaleStep, resolveTypeFaceStack } from './typeScale';
import { designTokens, phaserMaterialAliases } from '../theme/tokens';
import { resolveShardGlyphVariant } from './shardGlyphVariant';
import {
  drawShardGem,
  drawShardGemOutline,
  resolveShardBoardGlyph,
  resolveShardBoardPingScale,
  resolveShardBreathScale,
  resolveShardCollectPop,
  resolveShardGatherFlight,
  resolveShardGoalVisual,
  resolveShardHudFade,
  resolveShardHudFadeEndMs,
  resolveShardHudModel,
  resolveShardPing,
  resolveShardTone,
  SHARD_LOOK,
  type ShardGoalVisual,
  type ShardPoint
} from './shardLook';

/** What the layer reads from the run each frame (LegacyShardRun satisfies it). */
export interface ShardLayerSource {
  readonly count: number;
  readonly collected: number;
  readonly active: boolean;
  shardX(index: number): number;
  shardY(index: number): number;
}

export interface ShardBoardLayout {
  readonly originX: number;
  readonly originY: number;
  readonly tileSize: number;
  readonly backingScale: number;
  /** Build/deconstruct fade of the cast, 0..1. */
  readonly alpha: number;
  /**
   * Per-cell multiplier, 0..1 (mazeIconReveal.ts): each key, and the padlock on the end tile, appears on its OWN beam's
   * contact, never on another's. Absent: 1 everywhere.
   */
  readonly iconAlpha?: (x: number, y: number) => number;
}

export interface ShardHudFrame {
  /** Where the pill sits: its left edge, or its RIGHT edge when `alignRight` (the pill grows leftward from it). */
  readonly left: number;
  readonly top: number;
  /** The slot height the pill is centred in (the pill is never taller). */
  readonly size: number;
  /** 2026-12-01: the pill hangs under the trailing Menu button, right edges aligned. */
  readonly alignRight?: boolean;
}

export interface ShardSceneLayerOptions {
  readonly depth: number;
  readonly crisp?: (text: Phaser.GameObjects.Text) => void;
}

const COLOR = phaserMaterialAliases;
const CSS = designTokens.color;
const SPACE = designTokens.spacingPx;
const HAIRLINE = designTokens.strokePx.hairline;

export const SHARD_HUD = Object.freeze({
  /** Pill height in CSS px (never taller than the header slot); centred on the slot's centre line. */
  height: 22,
  padX: SPACE[1]!,
  /** Gap between the gems, and between the gem and the count past the cap. */
  pipGap: SPACE[0]!,
  gemHalfHeight: 7,
  /** A missing slot is a SOLID outline in the tone (2026-12-01: Zac disliked the dotted look). */
  missingStrokePx: 1.5,
  counter: getTypeScaleStep('caption'),
  /** Body alpha: lighter than the kit panel (0.92) so the maze reads through where the pill sits over the board. */
  bodyAlpha: 0.7,
  /** The chip steps back to this alpha while the end star or the player sits under it (it never hides them). */
  occludedAlpha: 0.38,
  /** How close (CSS px) to the chip a kept-clear point may come before it steps back. */
  clearMarginPx: SPACE[1]!
});

export interface ShardHudRect {
  readonly left: number;
  readonly top: number;
  readonly width: number;
  readonly height: number;
}

export interface ShardHudPillLayout {
  readonly left: number;
  readonly top: number;
  readonly width: number;
  readonly height: number;
  readonly cy: number;
  readonly gemHalfHeight: number;
  readonly gemHalfWidth: number;
  /** Gem centres left to right; `filled` = taken (past the cap: one filled gem as the count's icon). */
  readonly gems: readonly { readonly cx: number; readonly filled: boolean }[];
  /** Left edge of the taken/total count (null only for a model without a label). */
  readonly textX: number | null;
}

/** Pure: where the pill and its gems go under the Menu button. `textWidth` is the count's measured width. */
export const resolveShardHudPill = (
  model: { readonly pips: readonly boolean[] | null; readonly label: string | null },
  frame: ShardHudFrame,
  textWidth: number
): ShardHudPillLayout => {
  const height = Math.min(SHARD_HUD.height, Math.max(0, Math.round(frame.size)));
  const hh = Math.max(2, Math.min(SHARD_HUD.gemHalfHeight, Math.floor((height / 2) - 3)));
  const hw = Math.max(2, Math.round(hh * (SHARD_LOOK.gem.halfWidthOfTile / SHARD_LOOK.gem.halfHeightOfTile)));
  const pips = model.pips ?? [true];
  const gemsWidth = (pips.length * hw * 2) + (Math.max(0, pips.length - 1) * SHARD_HUD.pipGap);
  const text = model.label !== null ? Math.ceil(Math.max(0, textWidth)) : 0;
  const width = SHARD_HUD.padX + gemsWidth + (model.label !== null ? SHARD_HUD.pipGap + text : 0) + SHARD_HUD.padX;
  const left = Math.round(frame.alignRight === true ? frame.left - width : frame.left);
  const top = Math.round(frame.top + ((frame.size - height) / 2));
  const gems = pips.map((filled, i) => ({ cx: left + SHARD_HUD.padX + hw + (i * ((hw * 2) + SHARD_HUD.pipGap)), filled }));
  return {
    left,
    top,
    width,
    height,
    cy: top + (height / 2),
    gemHalfHeight: hh,
    gemHalfWidth: hw,
    gems,
    textX: model.label !== null ? left + SHARD_HUD.padX + gemsWidth + SHARD_HUD.pipGap : null
  };
};

/** Pure: the chip's alpha. Steps back when any kept-clear screen point sits on (or next to) the chip. */
export const resolveShardHudAlpha = (rect: ShardHudRect, keepClear: readonly ShardPoint[], marginPx: number = SHARD_HUD.clearMarginPx): number => {
  const hit = keepClear.some((p) => (
    p.x >= rect.left - marginPx && p.x <= rect.left + rect.width + marginPx
    && p.y >= rect.top - marginPx && p.y <= rect.top + rect.height + marginPx
  ));
  return hit ? SHARD_HUD.occludedAlpha : 1;
};

export class ShardSceneLayer {
  readonly boardGraphics: Phaser.GameObjects.Graphics;
  /** Painted ABOVE the end star (the scene adds it after the crisp cast): the locked-end padlock (lockedPadlock.ts). */
  readonly lockGraphics: Phaser.GameObjects.Graphics;
  private readonly hudGraphics: Phaser.GameObjects.Graphics;
  private readonly counterText: Phaser.GameObjects.Text;
  private unlockAtMs: number | null = null;
  private collectAt: { index: number; atMs: number } | null = null;
  private lastCollectedCell: ShardPoint | null = null;

  constructor(scene: Phaser.Scene, options: ShardSceneLayerOptions) {
    this.boardGraphics = scene.add.graphics();
    this.lockGraphics = scene.add.graphics();
    this.hudGraphics = scene.add.graphics().setDepth(options.depth).setScrollFactor(0);
    this.counterText = scene.add.text(0, 0, '', {
      color: CSS['text.primary'],
      fontFamily: resolveTypeFaceStack(SHARD_HUD.counter.face),
      fontSize: `${SHARD_HUD.counter.sizePx}px`,
      fontStyle: String(SHARD_HUD.counter.weight)
    }).setOrigin(0, 0.5).setDepth(options.depth + 1).setScrollFactor(0).setVisible(false);
    options.crisp?.(this.counterText);
  }

  /** A new maze (or a reset): no unlock, no pop. */
  reset(): void {
    this.unlockAtMs = null;
    this.collectAt = null;
    this.lastCollectedCell = null;
  }

  noteCollected(index: number, cell: ShardPoint, nowMs: number): void {
    this.collectAt = { index, atMs: nowMs };
    this.lastCollectedCell = cell;
  }

  noteUnlocked(nowMs: number): void {
    this.unlockAtMs = nowMs;
  }

  get unlockedAtMs(): number | null {
    return this.unlockAtMs;
  }

  /** The star's visual state (caged, gather, burst, open). Inactive runs read as open. */
  goalVisual(source: ShardLayerSource | null, nowMs: number, reducedMotion: boolean): ShardGoalVisual | null {
    if (source === null || !source.active) return null;
    return resolveShardGoalVisual(this.unlockAtMs, nowMs, source.count, reducedMotion);
  }

  /** True while something on the board moves, so the scene keeps drawing frames. */
  isAnimating(source: ShardLayerSource | null, nowMs: number, reducedMotion: boolean): boolean {
    const visual = this.goalVisual(source, nowMs, reducedMotion);
    if (visual === null) return false;
    // The HUD pill fades out after the unlock: keep frames coming until it has (plus one short beat for the last frame).
    const fading = this.unlockAtMs !== null
      && nowMs - this.unlockAtMs < resolveShardHudFadeEndMs(source?.count ?? 0, reducedMotion) + MOTION_DURATION_MS.fast;
    if (!reducedMotion) return visual.phase !== 'open' || (source?.collected ?? 0) < (source?.count ?? 0) || fading;
    return visual.phase === 'burst' || fading || (this.collectAt !== null && nowMs - this.collectAt.atMs < SHARD_LOOK.collect.popMs);
  }

  drawBoard(source: ShardLayerSource | null, layout: ShardBoardLayout, goal: ShardPoint, nowMs: number, reducedMotion: boolean): void {
    const g = this.boardGraphics;
    g.clear();
    this.lockGraphics.clear();
    if (source === null || !source.active || layout.alpha <= 0 || layout.tileSize <= 0) {
      g.setVisible(false);
      this.lockGraphics.setVisible(false);
      return;
    }
    g.setVisible(true);
    this.lockGraphics.setVisible(true);
    const tile = layout.tileSize;
    const centre = (x: number, y: number): ShardPoint => {
      const [cx, cy] = centerOfCell({ x, y }, tile, layout.backingScale, layout.originX, layout.originY);
      return { x: cx, y: cy };
    };
    const fade = Math.min(1, layout.alpha);
    const iconAlpha = layout.iconAlpha;
    // Key looks (keyLook.ts, `?keyLook=`): the key-shaped glow and sonar by default, `none` for the plain key.
    const looks = resolveKeyLook();
    // Fitted to the floor (shardLook.ts SHARD_BOARD_FIT): centred, and clear of the walls at the biggest breath.
    const glyph = resolveShardBoardGlyph(tile, resolveShardGlyphVariant(), HAIRLINE, looks.has('plate') ? { reachOfTile: KEY_LOOK.plate.keyReachOfTile } : {});
    const hh = glyph.halfHeight;
    const hw = glyph.halfWidth;
    const keyline = glyph.keylinePx;
    const tone = resolveShardTone(nowMs, reducedMotion);
    if (looks.size > 0 && this.unlockAtMs === null) this.drawKeyLooks(looks, source, centre, tile, hh, hw, tone, fade, nowMs, reducedMotion, iconAlpha);
    // The next gem's mini ping, under the gems: a gem outline in the tone that grows out and fades.
    if (this.unlockAtMs === null && source.collected < source.count) {
      const ping = resolveShardPing(nowMs, reducedMotion);
      if (ping !== null) {
        const p = centre(source.shardX(source.collected), source.shardY(source.collected));
        const pingScale = resolveShardBoardPingScale(ping.scale, tile, glyph);
        const own = iconAlpha ? iconAlpha(source.shardX(source.collected), source.shardY(source.collected)) : 1;
        drawShardGemOutline(g, p.x, p.y, hh * pingScale, hw * pingScale, SHARD_LOOK.ping.strokeCss, tone, fade * ping.alpha * own);
      }
    }
    // Gems still on the board, in order: the next one breathes, later ones sit back.
    for (let index = source.collected; index < source.count; index += 1) {
      const p = centre(source.shardX(index), source.shardY(index));
      const next = index === source.collected;
      const scale = next ? resolveShardBreathScale(nowMs, reducedMotion) : 1;
      const own = iconAlpha ? iconAlpha(source.shardX(index), source.shardY(index)) : 1;
      drawShardGem(g, p.x, p.y, hh * scale, hw * scale, fade * own * (next ? 1 : SHARD_LOOK.gem.laterAlpha), keyline, tone);
    }
    // Collect pop on the gem just taken.
    if (this.collectAt !== null && this.unlockAtMs === null) {
      const pop = resolveShardCollectPop(nowMs - this.collectAt.atMs, reducedMotion);
      if (pop !== null) {
        const p = centre(source.shardX(this.collectAt.index), source.shardY(this.collectAt.index));
        drawShardGem(g, p.x, p.y, hh * pop.scale, hw * pop.scale, fade * pop.alpha, keyline, tone);
      }
    }
    const star = centre(goal.x, goal.y);
    const visual = resolveShardGoalVisual(this.unlockAtMs, nowMs, source.count, reducedMotion);
    // The locked end tile is a padlock over the dimmed star (lockedPadlock.ts): no ring, no turn, no inward ping. It sits OVER
    // the star, which is painted after boardGraphics, so it has its own layer (lockGraphics).
    drawLockedPadlock(this.lockGraphics, {
      cx: star.x,
      cy: star.y,
      tile,
      palette: { tone, dark: COLOR['bg.canvas'], light: COLOR['text.primary'] },
      alpha: fade * (iconAlpha ? iconAlpha(goal.x, goal.y) : 1) * visual.cageAlpha,
      timeMs: nowMs,
      reducedMotion,
      burst: visual.phase === 'burst' ? visual.burst : null
    });
    if (this.unlockAtMs !== null && !reducedMotion) {
      const since = nowMs - this.unlockAtMs;
      const from = this.lastCollectedCell ? centre(this.lastCollectedCell.x, this.lastCollectedCell.y) : star;
      for (let index = 0; index < source.count; index += 1) {
        const flight = resolveShardGatherFlight(index, source.count, since, from, star);
        if (flight !== null) drawShardGem(g, flight.x, flight.y, hh * flight.scale, hw * flight.scale, fade * flight.alpha, keyline, tone);
      }
      if (visual.burst !== null) this.drawBurst(star, tile, visual.burst, fade, tone);
    }
  }

  /** The key looks that sit UNDER the keys (keyLook.ts): the key-shaped halo, the preview plate, then the key-shaped sonar outline. */
  private drawKeyLooks(
    looks: KeyLookSet,
    source: ShardLayerSource,
    centre: (x: number, y: number) => ShardPoint,
    tile: number,
    halfHeight: number,
    halfWidth: number,
    tone: number,
    fade: number,
    nowMs: number,
    reducedMotion: boolean,
    iconAlpha?: (x: number, y: number) => number
  ): void {
    const g = this.boardGraphics;
    const power = resolveKeyPower();
    const breath = resolveShardBreathScale(nowMs, reducedMotion);
    for (let index = source.collected; index < source.count; index += 1) {
      const p = centre(source.shardX(index), source.shardY(index));
      const next = index === source.collected;
      const keyAlpha = fade * (iconAlpha ? iconAlpha(source.shardX(index), source.shardY(index)) : 1) * (next ? 1 : SHARD_LOOK.gem.laterAlpha);
      if (looks.has('glow')) {
        const k = power.glow;
        const pulse = next ? resolveKeyGlowPulse(breath, SHARD_LOOK.gem.breatheMin, SHARD_LOOK.gem.breatheMax) : 1;
        // Hugs the key: its own silhouette stroked wide to narrow, at the key's current breath size.
        const size = next ? resolveShardBreathScale(nowMs, reducedMotion) : 1;
        for (const width of k.widthsCss) drawShardGemOutline(g, p.x, p.y, halfHeight * size, halfWidth * size, width, tone, keyAlpha * k.stepAlpha * pulse);
        // A bright rim right at the key's edge (stronger strengths only), so the key separates from the floor it sits on.
        if (power.core.strokeCss > 0) {
          drawShardGemOutline(g, p.x, p.y, halfHeight * size, halfWidth * size, power.core.strokeCss, mixColor(tone, COLOR['text.primary'], power.core.whiteMix), keyAlpha * power.core.alpha * pulse);
        }
      }
      if (looks.has('plate')) {
        const k = KEY_LOOK.plate;
        g.fillStyle(COLOR['bg.canvas'], keyAlpha * k.fillAlpha);
        g.fillCircle(p.x, p.y, tile * k.radiusOfTile);
        g.lineStyle(k.ringStrokeCss, tone, keyAlpha * k.ringAlpha);
        g.strokeCircle(p.x, p.y, tile * k.radiusOfTile);
      }
      // The sonar belongs to the next key, so it waits for that key's own beam like the glow does (keyAlpha carries it).
      if (looks.has('sonar') && next) {
        const s = power.sonar;
        for (let ringIndex = 0; ringIndex < s.rings; ringIndex += 1) {
          const ring = resolveKeySonar(nowMs - (ringIndex * s.staggerMs), reducedMotion, s, s.holdAlpha);
          if (ring === null) continue;
          // A dark outline under the ring so it still reads where it crosses the light teal walls.
          if (s.casingExtraCss > 0) drawShardGemOutline(g, p.x, p.y, halfHeight * ring.scale, halfWidth * ring.scale, s.strokeCss + s.casingExtraCss, COLOR['bg.canvas'], keyAlpha * ring.alpha * s.casingAlpha);
          drawShardGemOutline(g, p.x, p.y, halfHeight * ring.scale, halfWidth * ring.scale, s.strokeCss, tone, keyAlpha * ring.alpha);
        }
      }
    }
  }

  private drawBurst(c: ShardPoint, tile: number, t: number, fade: number, tone: number): void {
    const g = this.boardGraphics;
    const k = SHARD_LOOK.burst;
    const travel = tile * k.travelOfTile * (1 - ((1 - t) ** 3));
    const alpha = fade * (1 - t);
    const r = tile * k.sparkRadiusOfTile * (1 - (t * 0.5));
    for (let i = 0; i < k.sparks; i += 1) {
      const a = (-Math.PI / 2) + ((i / k.sparks) * Math.PI * 2);
      const sx = c.x + (Math.cos(a) * travel);
      const sy = c.y + (Math.sin(a) * travel);
      const pts = resolveStarPoints(sx, sy, r, r * 0.26, 4, 0);
      g.fillStyle(i % 2 === 0 ? tone : COLOR['text.primary'], alpha);
      g.fillPoints(Array.from({ length: pts.length / 2 }, (_, j) => ({ x: pts[j * 2]!, y: pts[(j * 2) + 1]! })), true);
    }
    // One flash ring in the shard tone at the star, gone by half-way.
    if (t < 0.5) {
      g.lineStyle(k.flashStrokeCss, tone, alpha * (1 - (t * 2)));
      g.strokeCircle(c.x, c.y, tile * (0.4 + (t * 0.8)));
    }
  }

  /**
   * The top-left pill. Hidden when `visible` is false (overlays, menus, lifecycle locks). Steps back (alpha) while
   * any `keepClear` screen point (the end star, the player) sits under it, and fades out once the star is open.
   */
  drawHud(
    source: ShardLayerSource | null,
    frame: ShardHudFrame | null,
    nowMs: number,
    reducedMotion: boolean,
    visible: boolean,
    keepClear: readonly ShardPoint[] = []
  ): void {
    const g = this.hudGraphics;
    g.clear();
    const show = visible && source !== null && source.active && frame !== null;
    this.counterText.setVisible(false);
    if (!show || source === null || frame === null) return;
    const fade = resolveShardHudFade(this.unlockAtMs, nowMs, source.count, reducedMotion);
    if (fade <= 0) return;
    const model = resolveShardHudModel(source.count, source.collected);
    if (model.label !== null) this.counterText.setText(model.label);
    const pill = resolveShardHudPill(model, frame, model.label !== null ? this.counterText.width : 0);
    if (pill.height <= 0) return;
    const tone = resolveShardTone(nowMs, reducedMotion);
    const alpha = resolveShardHudAlpha({ left: pill.left, top: pill.top, width: pill.width, height: pill.height }, keepClear) * fade;
    g.setAlpha(alpha);
    // Pill body: the kit's panel, see-through enough that the maze reads under it; hairline line.normal, fully round.
    g.fillStyle(COLOR['bg.panel'], SHARD_HUD.bodyAlpha);
    g.fillRoundedRect(pill.left, pill.top, pill.width, pill.height, pill.height / 2);
    g.lineStyle(HAIRLINE, COLOR['line.normal'], 1);
    g.strokeRoundedRect(pill.left + 0.5, pill.top + 0.5, pill.width - 1, pill.height - 1, (pill.height - 1) / 2);
    // Slots: a full gem per taken one, a solid outline in the tone per missing one.
    for (const gem of pill.gems) {
      if (gem.filled) {
        drawShardGem(g, gem.cx, pill.cy, pill.gemHalfHeight, pill.gemHalfWidth, 1, HAIRLINE, tone);
      } else {
        drawShardGemOutline(g, gem.cx, pill.cy, pill.gemHalfHeight, pill.gemHalfWidth, SHARD_HUD.missingStrokePx, tone, 1);
      }
    }
    if (pill.textX !== null) {
      this.counterText.setAlpha(alpha).setPosition(Math.round(pill.textX), Math.round(pill.cy)).setVisible(true);
    }
  }

  setHudHidden(): void {
    this.hudGraphics.clear();
    this.counterText.setVisible(false);
  }

  destroy(): void {
    this.boardGraphics.destroy();
    this.lockGraphics.destroy();
    this.hudGraphics.destroy();
    this.counterText.destroy();
  }
}
