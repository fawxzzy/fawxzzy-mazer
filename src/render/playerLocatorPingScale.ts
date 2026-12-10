// Find-me ping scaled to the board (Zac's pick 2026-12-09, F4 C): on a big board the player is a speck, so while the player
// is idle the ping repeats more often and travels a bit further as the board grows. "Not crazy": small boards keep today's
// timing, and the scale stops growing at 65 tiles on the board's short side.
//
//   short side <= 21 tiles (17x39 today):  every 6.5 s, today's reach
//   short side 43 (e.g. 43x95):            every ~4.8 s, +30% reach
//   short side >= 65:                       every 3.0 s, +60% reach
// Linear between. Under board size rule 3 (#809) a 390x844 phone gets 17x39 at L24 (6.5 s), 27x59 at L200 (~6.0 s),
// 37x81 at L300 (~5.2 s), 55x121 at L450 (~3.8 s) and 65x145 at L600 (3.0 s).
//
// The first ping after the player stops still waits PLAYER_LOCATOR.idleMs (5 s); only the repeats speed up. The input is the
// board's real tile count (maze.width/height), so it follows whatever size rule builds the board. Pure: no Date, no randomness.

import { PLAYER_LOCATOR } from './playerLocator';

export const PLAYER_LOCATOR_PING_SCALE = Object.freeze({
  /** At or under this many tiles on the short side the ping is today's. */
  smallBoardTiles: 21,
  /** At or over this many tiles on the short side the ping is at its strongest. */
  bigBoardTiles: 65,
  /** Repeat period at the biggest boards (ms). */
  bigRepeatMs: 3000,
  /** Extra reach at the biggest boards (0.6 = +60%). */
  bigTravelGain: 0.6
});

export interface PlayerLocatorPingScale {
  /** Gap between idle repeats (ms). */
  repeatMs: number;
  /** Multiplier on the ping's travel past the marker (1 = today). */
  travelScale: number;
}

/** 0..1: where a board of `widthTiles` x `heightTiles` sits between small (0) and big (1), by its short side. */
export const resolveBoardGrowth = (widthTiles: number, heightTiles: number): number => {
  const k = PLAYER_LOCATOR_PING_SCALE;
  const short = Math.min(widthTiles, heightTiles);
  if (!Number.isFinite(short)) return 0;
  return Math.max(0, Math.min(1, (short - k.smallBoardTiles) / (k.bigBoardTiles - k.smallBoardTiles)));
};

let lastWidth = Number.NaN;
let lastHeight = Number.NaN;
let lastScale: Readonly<PlayerLocatorPingScale> = Object.freeze({ repeatMs: PLAYER_LOCATOR.idleRepeatMs, travelScale: 1 });

/**
 * The find-me ping's repeat period and reach scale for a board of this size. The scene asks every frame, so the last answer
 * is kept and handed back (frozen) while the board size is unchanged: no allocation per frame.
 */
export const resolvePlayerLocatorPingScale = (widthTiles: number, heightTiles: number): Readonly<PlayerLocatorPingScale> => {
  if (widthTiles === lastWidth && heightTiles === lastHeight) return lastScale;
  const k = PLAYER_LOCATOR_PING_SCALE;
  const t = resolveBoardGrowth(widthTiles, heightTiles);
  lastWidth = widthTiles;
  lastHeight = heightTiles;
  lastScale = Object.freeze({
    repeatMs: Math.round(PLAYER_LOCATOR.idleRepeatMs + ((k.bigRepeatMs - PLAYER_LOCATOR.idleRepeatMs) * t)),
    travelScale: 1 + (k.bigTravelGain * t)
  });
  return lastScale;
};
