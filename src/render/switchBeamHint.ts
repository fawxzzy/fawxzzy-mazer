// Switch light beams (Zac's pick 2026-12-09, decisions 5 C + F2 B): when a Switch lights, a beam of light runs from the
// Switch to each of the two board-edge openings it makes and ripples there, then nothing stays. The travel is what tells
// the player WHICH wrap this Switch opened.
//
// Colour: the beams and their ripples are THE player colour (playerColour.ts), the same colour family as the warp edge
// star lasers (edgeBeamArt.ts draws both, and mixes the head toward white itself). The caller passes this frame's colour,
// read at the trail head like the lasers.
//
// Several Switches: with one colour for every Switch the pairs can no longer be told apart by colour, so a Switch that
// lights while an earlier Switch's beams are still running starts its own beams a little later (resolveSwitchBeamStagger):
// the runs go one after another, never from two Switches at the same instant.
//
// Reduce Motion: no travel. A still ring in the same colour at each opening, fading over the same window.
//
// Cost: nothing at all outside a lit Switch's window (one Map read per Switch). Inside it, one beam (a fixed group of
// strokes, edgeBeamArt.drawBeamPulse) plus one ripple per opening. The scene redraws every frame in that window anyway
// (the lit path's draw-in, BLEED_GATE_ANIMATION_MS, outlasts the longest staggered window).
//
// Pure: no Phaser, DOM, randomness or wall clock; the painter takes the Graphics through a narrow interface.

import {
  readLegacyBleedGateTriggeredAtMs,
  resolveLegacyBleedGateBorderCells,
  type LegacyBleedGate
} from '../legacy-runtime/legacyBleedGateState';
import { drawBeamPulse, drawContactRipple, type ArtGraphics } from './edgeBeamArt';

type GateMaze = Parameters<typeof readLegacyBleedGateTriggeredAtMs>[0];

/** Beam flight from the Switch to the opening (ms after it lights, before any stagger). */
export const SWITCH_BEAM_FLIGHT_MS = 520;
/** Flight, then the ripple at the opening: the whole one-shot window. */
export const SWITCH_BEAM_WINDOW_MS = 1150;
/** The beam body's length as a share of the whole run. */
export const SWITCH_BEAM_BODY_SHARE = 0.32;
/** After landing, the tail catches up with the head over this long. */
export const SWITCH_BEAM_CATCH_UP_MS = 220;
/** How long a later Switch's beams wait behind each earlier Switch whose beams are still running (ms). */
export const SWITCH_BEAM_STAGGER_STEP_MS = 260;
/** A Switch lit this close after an earlier one (or less) counts as "while its beams are still running". */
export const SWITCH_BEAM_STAGGER_OVERLAP_MS = 900;
/** The most any beam can be held back (4 Switches: 3 steps). */
export const SWITCH_BEAM_STAGGER_MAX_MS = SWITCH_BEAM_STAGGER_STEP_MS * 3;
/** The longest a Switch's beams can be on screen after it lit (window + the largest stagger). */
export const SWITCH_BEAM_MAX_SPAN_MS = SWITCH_BEAM_WINDOW_MS + SWITCH_BEAM_STAGGER_MAX_MS;

const easeOut = (t: number): number => 1 - ((1 - t) ** 3);
const clamp01 = (value: number): number => Math.max(0, Math.min(1, value));

export interface SwitchBeamFrame {
  /** Head and tail of the beam as shares (0..1) of the run Switch -> opening. */
  head: number;
  tail: number;
  /** 0..1 progress of the ripple at the opening (0 = not started, 1 = gone). */
  ripple: number;
}

/** The beam `sinceMs` after it started (after the stagger). Writes into `out` when given. */
export const resolveSwitchBeamFrame = (
  sinceMs: number,
  out: SwitchBeamFrame = { head: 0, tail: 0, ripple: 0 }
): SwitchBeamFrame => {
  const flight = clamp01(sinceMs / SWITCH_BEAM_FLIGHT_MS);
  const head = easeOut(flight);
  // The tail trails by the body length, then catches up once the head has landed.
  const catchUp = clamp01((sinceMs - SWITCH_BEAM_FLIGHT_MS) / SWITCH_BEAM_CATCH_UP_MS);
  const tail = flight < 1
    ? Math.max(0, head - SWITCH_BEAM_BODY_SHARE)
    : (head - SWITCH_BEAM_BODY_SHARE) + (SWITCH_BEAM_BODY_SHARE * easeOut(catchUp));
  out.head = head;
  out.tail = Math.min(head, Math.max(0, tail));
  out.ripple = clamp01((sinceMs - SWITCH_BEAM_FLIGHT_MS) / (SWITCH_BEAM_WINDOW_MS - SWITCH_BEAM_FLIGHT_MS));
  return out;
};

/**
 * How long (ms) the beams of Switch `index` are held back behind earlier-lit Switches. `litAts[i]` is when Switch i lit
 * (null = asleep). Each earlier Switch (lit before it, or at the same instant with a lower index) that lit no more than
 * SWITCH_BEAM_STAGGER_OVERLAP_MS before it adds one step. A lone Switch, or one lit long after the others, never waits.
 */
export const resolveSwitchBeamStagger = (litAts: readonly (number | null)[], index: number): number => {
  const mine = litAts[index];
  if (mine === null || mine === undefined) return 0;
  let steps = 0;
  for (let j = 0; j < litAts.length; j += 1) {
    if (j === index) continue;
    const other = litAts[j];
    if (other === null || other === undefined) continue;
    const earlier = other < mine || (other === mine && j < index);
    if (earlier && mine - other <= SWITCH_BEAM_STAGGER_OVERLAP_MS) steps += 1;
  }
  return Math.min(SWITCH_BEAM_STAGGER_MAX_MS, steps * SWITCH_BEAM_STAGGER_STEP_MS);
};

/** True while any lit Switch on this maze still has beams (or the Reduce Motion ring) to show. */
export const isSwitchBeamHintActive = (maze: GateMaze, nowMs: number): boolean => {
  const gates = maze.bleedGates;
  if (!gates) return false;
  for (const gate of gates) {
    const at = readLegacyBleedGateTriggeredAtMs(maze, gate);
    if (at !== null && nowMs - at >= 0 && nowMs - at < SWITCH_BEAM_MAX_SPAN_MS) return true;
  }
  return false;
};

/** The slice of Phaser.GameObjects.Graphics the beams use (edgeBeamArt's plus a circle stroke). */
export interface SwitchBeamGraphics extends ArtGraphics {
  strokeCircle(x: number, y: number, radius: number): unknown;
}

export interface SwitchBeamHintInput {
  readonly maze: GateMaze & { readonly width: number; readonly height: number };
  /** Centre (css px) of a board cell, the same rounding the Switch ring uses. */
  readonly cellCenter: (x: number, y: number) => { x: number; y: number };
  readonly tileSize: number;
  readonly nowMs: number;
  readonly reducedMotion: boolean;
  readonly devicePixelRatio: number;
  /** This frame's player colour (the edge lasers' colour). */
  readonly colour: number;
  /** Per-Switch fade (the icon-reveal beam contact), 0..1. Absent: 1. */
  readonly alphaAt?: (x: number, y: number) => number;
}

const LIT_SCRATCH: (number | null)[] = [];
const FRAME_SCRATCH: SwitchBeamFrame = { head: 0, tail: 0, ripple: 0 };

/** Paints every running Switch beam. Returns true when it drew. */
export const drawSwitchBeamHints = (g: SwitchBeamGraphics, input: SwitchBeamHintInput): boolean => {
  const gates: readonly LegacyBleedGate[] = input.maze.bleedGates ?? [];
  if (gates.length === 0) return false;
  const { maze, nowMs } = input;
  LIT_SCRATCH.length = gates.length;
  let any = false;
  for (let i = 0; i < gates.length; i += 1) {
    const at = readLegacyBleedGateTriggeredAtMs(maze, gates[i]!);
    LIT_SCRATCH[i] = at;
    if (at !== null && nowMs - at >= 0 && nowMs - at < SWITCH_BEAM_MAX_SPAN_MS) any = true;
  }
  if (!any) return false;
  let drew = false;
  for (let i = 0; i < gates.length; i += 1) {
    const gate = gates[i]!;
    const at = LIT_SCRATCH[i];
    if (at === null || at === undefined) continue;
    const since = nowMs - at - resolveSwitchBeamStagger(LIT_SCRATCH, i);
    if (since < 0 || since >= SWITCH_BEAM_WINDOW_MS) continue;
    if (input.alphaAt && input.alphaAt(gate.x, gate.y) <= 0) continue;
    const from = input.cellCenter(gate.x, gate.y);
    for (const mouth of resolveLegacyBleedGateBorderCells(gate, maze.width, maze.height)) {
      const to = input.cellCenter(mouth.x, mouth.y);
      if (input.reducedMotion) {
        const fade = 1 - clamp01(since / SWITCH_BEAM_WINDOW_MS);
        g.lineStyle(Math.max(1, input.tileSize * 0.2), input.colour, 0.85 * fade);
        g.strokeCircle(to.x, to.y, Math.max(3, input.tileSize * 0.7));
        drew = true;
        continue;
      }
      const frame = resolveSwitchBeamFrame(since, FRAME_SCRATCH);
      if (frame.tail < frame.head) {
        drawBeamPulse(g, {
          tailPoint: { x: from.x + ((to.x - from.x) * frame.tail), y: from.y + ((to.y - from.y) * frame.tail) },
          headPoint: { x: from.x + ((to.x - from.x) * frame.head), y: from.y + ((to.y - from.y) * frame.head) },
          clockMs: nowMs,
          devicePixelRatio: input.devicePixelRatio,
          colour: input.colour
        });
      }
      drawContactRipple(g, to, frame.ripple, input.devicePixelRatio, input.colour);
      drew = true;
    }
  }
  return drew;
};
