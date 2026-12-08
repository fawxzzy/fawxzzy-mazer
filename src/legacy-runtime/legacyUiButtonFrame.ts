/**
 * Bug fix (2026-12-08, measured): a freshly built menu button shows its CURRENT frame on the frame it is built.
 *
 * The menu UI is torn down and rebuilt several times a minute (a maze cycle completing, a layout refresh, a player
 * message expiring). MenuScene's frame runs every button's `updateFrame(time)` BEFORE `rebuildUi()`, so a button built
 * in that frame was first rendered from its construction draw: the TAP TO PLAY word at time 0, scale 1 instead of its
 * breath, its glow at 0, its colours at their start and no sweep (39 of 39 rebuilds measured at four phone sizes). Running
 * the new button's own `updateFrame` once at build time makes the first frame match its neighbours. It changes nothing
 * else: the same per-frame code runs one frame earlier, and the letter-by-letter reveal is read from the menu state as before.
 */
export interface LegacyUiFrameButton {
  updateFrame?(time: number): void;
}

/** Runs the button's per-frame draw once at `now` and returns the button (call it where the button is built). */
export const primeLegacyUiButtonFrame = <T extends LegacyUiFrameButton>(button: T, now: number): T => {
  if (Number.isFinite(now)) button.updateFrame?.(now);
  return button;
};
