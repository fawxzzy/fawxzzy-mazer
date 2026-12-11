/**
 * Front-door Start gate (Zac 2026-12-11: "when the drop down menu or any sub menus are open, turn off the trigger box for
 * tap to play on the main menu").
 *
 * One pure question, asked by every way a run can start from the front door (the TAP TO PLAY / Login hit zone, the
 * tap-anywhere start, Enter, and the post-rebuild tap recovery): is something sitting over the front door right now?
 * If so the tap belongs to that surface and TAP TO PLAY stays off.
 *
 * Root cause it closes (reproduced 2026-12-11 with a phone-emulated probe):
 *  - The header dropdown's scrim and rows are interactive only while the panel is OPEN. During its close animation they
 *    are not, so a tap in that window fell through to the Start hit zone and opened the mode selector.
 *  - The Mail and Help sheets are DOM surfaces; Phaser still sees the same tap. Mail's "Clear all" bar and bottom cards
 *    sit over the Start zone, and Help leaves TAP TO PLAY visible under it, so tapping them (or tapping outside Help to
 *    close it) also started a run. A DOM sheet closes inside the browser event, BEFORE Phaser processes that same tap, so
 *    reading "is it open?" alone is too late: the gate also stays shut for a short window after a DOM surface closes.
 *
 * Pure: no Phaser, no DOM, no clock of its own (the caller passes `nowMs`).
 */

/** How long Start stays off after a DOM surface (Mail, Help, rating popup) closes: covers the tap that closed it. */
export const FRONT_DOOR_START_RELEASE_GUARD_MS = 400;

export interface FrontDoorStartGateFacts {
  /** The header dropdown is open or still animating closed (scene-owned panel). */
  dropdownShown: boolean;
  /** A DOM surface is up over the canvas: Mail, Help, the rating popup or the mode selector. */
  domSurfaceOpen: boolean;
  /** Same clock as `nowMs`: when a DOM surface last closed, or null if none has. */
  domSurfaceClosedAtMs: number | null;
  nowMs: number;
  /** The scene overlay ('none' on the bare front door). */
  overlay: string;
}

/**
 * Remembers whether a surface was open and answers true exactly once per open -> closed change. A surface's change
 * callback can also fire while it stays closed (Mail's unread dot flips, its async catalog refresh lands); only the
 * real close may start the post-close release window, or a tap at boot would be dropped for nothing.
 */
export const createSurfaceCloseEdge = (): ((isOpen: boolean) => boolean) => {
  let wasOpen = false;
  return (isOpen) => {
    const justClosed = wasOpen && !isOpen;
    wasOpen = isOpen;
    return justClosed;
  };
};

export const isFrontDoorStartBlocked = (facts: FrontDoorStartGateFacts): boolean => {
  if (facts.overlay !== 'none' || facts.dropdownShown || facts.domSurfaceOpen) {
    return true;
  }
  if (facts.domSurfaceClosedAtMs === null) {
    return false;
  }
  const sinceClose = facts.nowMs - facts.domSurfaceClosedAtMs;
  return sinceClose >= 0 && sinceClose < FRONT_DOOR_START_RELEASE_GUARD_MS;
};
