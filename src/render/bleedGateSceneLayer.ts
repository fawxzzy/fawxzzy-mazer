// MAZER-L10: paints a maze's bleed gates into the scene's dynamic board graphics (MenuScene calls this once
// per dynamic redraw, right after the bleed-dock glow and before the trail and player).
//
// Per gate: the Pulse ring at the gate tile (bleedGateRenderer.ts), and while its path draws in, a
// field-coloured cover over each of the path's two openings (and the dock strip past the board edge) that
// fades out under a travelling ring. The board bake already shows the opened path from the moment the gate
// is lit (legacyBleedGateState.ts, resolveLegacyBleedGateViewGrid), so the cover is what makes it draw in.
//
// MAZER-VIS-063 / MAZER-VIS-067: the gate tile's surface is in the board bake (a sleeping gate: the pale plate; a
// lit gate: the darker floor); a LIT gate's corner brackets (cyan, breathing on the ring's pulse clock) are
// stroked here, under the ring, on the redraws that already repaint the ring. A sleeping gate has no brackets and
// its ring is ink on the plate (`lit: false`); a lit gate's ring is the Pulse ring as before.
//
// Zac's picks 2026-12-09: an ASLEEP Switch also gets its breathing halo, and now and then the guide line to its two
// openings (switchAsleepLook.ts), under its chevrons; a Switch that just lit sends a beam of light in the player colour to
// each opening (switchBeamHint.ts; the caller passes `beams`, in play and in the main-menu AI demo), drawn first so the
// opening covers sit on top.

import {
  readLegacyBleedGateTriggeredAtMs,
  resolveLegacyBleedGateAnimationState,
  resolveLegacyBleedGateBorderCells,
  type LegacyBleedGate
} from '../legacy-runtime/legacyBleedGateState';
import {
  drawBleedGatePlan,
  resolveBleedGateDrawPlan,
  resolveBleedGateRevealPlan,
  BLEED_GATE_LIT,
  type BleedGateGraphics
} from './bleedGateRenderer';
import {
  drawBleedGateBrackets,
  resolveBleedGateBracketStyle,
  type BleedGateBracketPlan
} from './bleedGateTileLook';
import {
  drawSwitchAsleep,
  noteSwitchGuideHold,
  noteSwitchSeen,
  resolveSwitchGuideEnvelope,
  resolveSwitchGuideSinceSeenMs,
  SWITCH_GUIDE,
  type SwitchAsleepGraphics
} from './switchAsleepLook';
import { drawSwitchBeamHints, isSwitchBeamHintActive, type SwitchBeamGraphics } from './switchBeamHint';

/** Everything the layer paints with: the gate ring and brackets, the asleep halo and guide line, and the Switch beams. */
export type BleedGateLayerGraphics = BleedGateGraphics & SwitchAsleepGraphics & SwitchBeamGraphics;

export interface BleedGateSceneLayerInput {
  maze: {
    readonly bleedGates?: readonly LegacyBleedGate[];
    readonly width: number;
    readonly height: number;
    readonly grid: readonly (readonly boolean[])[];
  };
  mazeLeft: number;
  mazeTop: number;
  tileSize: number;
  nowMs: number;
  reducedMotion: boolean;
  fieldColor: number;
  alpha?: number;
  /**
   * Per-gate multiplier on `alpha`, asked with the gate's cell: a Switch appears on ITS OWN beam's contact
   * (mazeIconReveal.ts), so a second Switch is not drawn before its own beam lands. Absent: 1 for every gate.
   */
  alphaAt?: (x: number, y: number) => number;
  isVisible?: (point: { x: number; y: number }) => boolean;
  /**
   * MAZER-VIS-063: the bake's gate brackets (BoardTileLayer.bleedGateBrackets, keyed `x,y`, board-local css px)
   * and the layer's snapped origin they are relative to. Absent: no live brackets are drawn.
   */
  brackets?: { origin: { x: number; y: number }; plans: ReadonlyMap<string, BleedGateBracketPlan> } | null;
  /**
   * The Switch beams (play and the menu AI demo): this frame's player colour (the edge lasers' colour) and the board's
   * device pixel ratio. Absent or null: no beams.
   */
  beams?: { colour: number; devicePixelRatio: number } | null;
}

/** What the scene knows about who owns the screen this frame (syncSwitchLayerFrameGate). */
export interface SwitchLayerFrameState {
  /** An overlay (pause sheet, options, win, ...) is open. */
  readonly overlayOpen: boolean;
  /** The main-menu or play-menu dropdown is open. */
  readonly menuOpen: boolean;
  /** A key pick-up fly is running (keyFlyPainter.ts). */
  readonly keyFlying: boolean;
}

/**
 * Per frame, before the Switch redraw checks (review of #812, 2026-12-10): holds the guide clock while an overlay or a menu
 * is open or a key fly runs (no showing starts and no 45 s slot passes there), and returns whether the Switch layer's own
 * motion (lit pulse, asleep halo, guide line, beams) may ask for a repaint: only with no overlay and no menu open, like the
 * trail colour redraw. The lit Switch's draw-in (isLegacyBleedGateAnimating) is not gated here.
 */
export const syncSwitchLayerFrameGate = (
  maze: BleedGateSceneLayerInput['maze'],
  nowMs: number,
  state: SwitchLayerFrameState
): boolean => {
  const live = !state.overlayOpen && !state.menuOpen;
  const gates = maze.bleedGates;
  if (gates && gates.length > 0) noteSwitchGuideHold(gates, nowMs, !live || state.keyFlying);
  return live;
};

/** After a guide showing ends, keep repainting this long so the frame without the line is drawn (over one 45 ms cadence step). */
const SWITCH_GUIDE_CLEAR_TAIL_MS = 120;

/**
 * True while the Switch looks drawn here change over time, so the scene should repaint on its shared colour-redraw cadence:
 * an asleep Switch's halo breathes (full motion), its guide line is showing (any motion; plus a short tail so the frame that
 * clears it is drawn), or a lit Switch's beams / Reduce Motion ring are running. The lit Switch's own draw-in (every frame)
 * is isLegacyBleedGateAnimating's job.
 */
export const hasLegacyBleedGateLayerMotion = (
  maze: BleedGateSceneLayerInput['maze'],
  nowMs: number,
  reducedMotion: boolean
): boolean => {
  const gates = maze.bleedGates;
  if (!gates || gates.length === 0) return false;
  if (isSwitchBeamHintActive(maze, nowMs)) return true;
  for (const gate of gates) {
    if (readLegacyBleedGateTriggeredAtMs(maze, gate) !== null) continue;
    if (!reducedMotion) return true;
    const sinceSeen = resolveSwitchGuideSinceSeenMs(gates, gate, nowMs);
    if (sinceSeen === null) continue;
    const local = sinceSeen - SWITCH_GUIDE.firstDelayMs;
    if (local >= 0 && (local % SWITCH_GUIDE.periodMs) < SWITCH_GUIDE.showMs + SWITCH_GUIDE_CLEAR_TAIL_MS) return true;
  }
  return false;
};

// Cell rect, rounded the same way MenuScene.resolveLegacyPixelTileRect rounds.
const cellRect = (left: number, top: number, tile: number, x: number, y: number) => {
  const x0 = Math.round(left + (x * tile));
  const y0 = Math.round(top + (y * tile));
  return {
    x: x0,
    y: y0,
    width: Math.max(1, Math.round(left + ((x + 1) * tile)) - x0),
    height: Math.max(1, Math.round(top + ((y + 1) * tile)) - y0)
  };
};

// Returns true when anything was drawn.
export const drawLegacyBleedGateLayer = (graphics: BleedGateLayerGraphics, input: BleedGateSceneLayerInput): boolean => {
  const gates = input.maze.bleedGates;
  if (!gates || gates.length === 0) {
    return false;
  }
  const { maze, mazeLeft, mazeTop, tileSize, nowMs, reducedMotion } = input;
  const baseAlpha = input.alpha ?? 1;
  let drew = false;
  if (input.beams) {
    drew = drawSwitchBeamHints(graphics, {
      maze,
      cellCenter: (x, y) => {
        const rect = cellRect(mazeLeft, mazeTop, tileSize, x, y);
        return { x: rect.x + (rect.width / 2), y: rect.y + (rect.height / 2) };
      },
      tileSize,
      nowMs,
      reducedMotion,
      devicePixelRatio: input.beams.devicePixelRatio,
      colour: input.beams.colour,
      alphaAt: (x, y) => baseAlpha * (input.alphaAt ? input.alphaAt(x, y) : 1)
    });
  }
  for (const gate of gates) {
    const alpha = baseAlpha * (input.alphaAt ? input.alphaAt(gate.x, gate.y) : 1);
    if (alpha <= 0) {
      continue;
    }
    const state = resolveLegacyBleedGateAnimationState(readLegacyBleedGateTriggeredAtMs(maze, gate), nowMs, reducedMotion);
    const lit = readLegacyBleedGateTriggeredAtMs(maze, gate) !== null;
    if (lit && state.reveal < 1) {
      const reveal = resolveBleedGateRevealPlan(state.reveal, tileSize);
      for (const cell of resolveLegacyBleedGateBorderCells(gate, maze.width, maze.height)) {
        const rect = cellRect(mazeLeft, mazeTop, tileSize, cell.x, cell.y);
        // Extend one tile outward: the dock strip past the board edge draws in with the opening.
        const outX = cell.x === 0 ? -1 : cell.x === maze.width - 1 ? 1 : 0;
        const outY = cell.y === 0 ? -1 : cell.y === maze.height - 1 ? 1 : 0;
        const cover = {
          x: rect.x + Math.min(0, outX * rect.width),
          y: rect.y + Math.min(0, outY * rect.height),
          width: rect.width * (outX !== 0 ? 2 : 1),
          height: rect.height * (outY !== 0 ? 2 : 1)
        };
        if (reveal.coverAlpha > 0.01) {
          graphics.fillStyle(input.fieldColor, reveal.coverAlpha * alpha);
          graphics.fillRect(cover.x, cover.y, cover.width, cover.height);
        }
        if (reveal.ring) {
          graphics.lineStyle(Math.max(1, tileSize / 18), BLEED_GATE_LIT, reveal.ring.alpha * alpha);
          graphics.strokeCircle(rect.x + (rect.width / 2), rect.y + (rect.height / 2), reveal.ring.radius);
        }
        drew = true;
      }
    }
    if (input.isVisible && !input.isVisible({ x: gate.x, y: gate.y })) {
      continue;
    }
    const bracketPlan = lit ? input.brackets?.plans.get(`${gate.x},${gate.y}`) : undefined;
    if (bracketPlan && input.brackets) {
      const look = resolveBleedGateBracketStyle({ activation: state.activation, timeSec: nowMs / 1000, reducedMotion });
      drawBleedGateBrackets(graphics, bracketPlan, look.color, look.alpha * alpha, input.brackets.origin.x, input.brackets.origin.y);
    }
    const rect = cellRect(mazeLeft, mazeTop, tileSize, gate.x, gate.y);
    if (!lit) {
      // The guide line's clock starts once this Switch is fully on screen (its icon-reveal fade done) and counts play time
      // only (it holds behind overlays, menus and a key fly: noteSwitchGuideHold).
      let guide = 0;
      if (alpha >= SWITCH_GUIDE.seenAlpha) {
        noteSwitchSeen(gates, gate, nowMs);
        guide = resolveSwitchGuideEnvelope(resolveSwitchGuideSinceSeenMs(gates, gate, nowMs) ?? 0);
      }
      drawSwitchAsleep(graphics, {
        rect,
        axis: gate.axis,
        line: gate.line,
        tileSize,
        nowMs,
        reducedMotion,
        alpha,
        board: { left: mazeLeft, top: mazeTop, right: mazeLeft + (maze.width * tileSize), bottom: mazeTop + (maze.height * tileSize) },
        guide
      });
    }
    drawBleedGatePlan(graphics, resolveBleedGateDrawPlan({
      axis: gate.axis,
      centerX: rect.x + (rect.width / 2),
      centerY: rect.y + (rect.height / 2),
      tileSize,
      activation: state.activation,
      timeSec: nowMs / 1000,
      reducedMotion,
      lit
    }), alpha);
    drew = true;
  }
  return drew;
};
