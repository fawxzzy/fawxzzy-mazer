// Queued keys on the board (Zac's pick 2026-12-09, "grey and still"). Keys are taken in order, so only the NEXT key is
// alive: coloured in the shard tone, breathing, with its glow, sonar and mini ping. Every key after it waits its turn in
// grey and completely still: no halo, no sonar, no ping, no breath. When the next key is taken, the key after it comes
// alive (no wake animation). Pure: no Phaser, DOM, randomness or wall clock.
import { palette } from './palette';

export const KEY_QUEUED_LOOK = Object.freeze({
  /** The grey of a queued key (cool, so it never reads as the gold tone at low alpha). */
  greyColor: palette.ui.textDim,
  /** Alpha of a queued key (times the board fade and the key's own reveal alpha). */
  greyAlpha: 0.92
});

/** `next`: the key to take now (alive). `queued`: a later key (grey and still). */
export type BoardKeyRole = 'next' | 'queued';

/** The role of key `index` when `collected` keys are already taken (keys below `collected` are no longer on the board). */
export const resolveBoardKeyRole = (index: number, collected: number): BoardKeyRole => (index === collected ? 'next' : 'queued');
