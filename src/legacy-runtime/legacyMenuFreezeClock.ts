/**
 * Freeze the game behind an open dropdown menu (Zac 2026-12-09: "pause all game stuff while menu is open too").
 *
 * One pausable "sim clock" for the whole scene. While the main-menu dropdown or the in-game pause dropdown is open the
 * scene hands every world consumer (star field, demo walker, trail/glow/pulse animations, run/idle timers, tweens,
 * delayed calls) a held time and a zero delta. When the menu closes the held time simply carries on from where it
 * stopped: the paused span is absorbed into a growing offset, so nothing sees a jump and nothing catches up.
 *
 * Two clocks therefore exist and every state must be written AND read with the same one:
 * - sim (`simNow` / `simDelta`): the world. Holds while frozen.
 * - real (`realNow` / `realDelta`): the dropdown's own slide and fade, the press flash, quit/reset confirm windows, the
 *   UI transition cover, the UI entrance and the frame statistics. Never held.
 *
 * Pure and Phaser-free; the scene wiring lives in legacyMenuFreezeScene.ts.
 */

export interface LegacyMenuFreezeFacts {
  /** The main-menu dropdown (`menuDropdown`) is open. */
  readonly menuDropdownOpen: boolean;
  /** The in-game pause dropdown (`playMenu`) is open. */
  readonly playMenuOpen: boolean;
}

/** The policy: either dropdown being open freezes the world behind it. */
export function shouldFreezeForMenuDropdown(facts: LegacyMenuFreezeFacts): boolean {
  return facts.menuDropdownOpen || facts.playMenuOpen;
}

export interface LegacyMenuFreezeFrame {
  readonly frozen: boolean;
  /** Wall-clock scene time of this frame (the scene update `time`). */
  readonly realNow: number;
  /** Wall-clock frame delta (the scene update `delta`). */
  readonly realDelta: number;
  /** World time: equals realNow minus every span spent frozen. Holds while frozen. */
  readonly simNow: number;
  /** World delta: 0 while frozen, the real delta otherwise. */
  readonly simDelta: number;
}

/** Used when no freeze is installed (tests, a scene that has not created yet): both clocks are the same. */
export function passthroughMenuFreezeFrame(time: number, delta: number): LegacyMenuFreezeFrame {
  return { frozen: false, realDelta: delta, realNow: time, simDelta: delta, simNow: time };
}

export class LegacyMenuFreezeClock {
  /** realNow minus simNow, accumulated over every closed freeze. */
  private offsetMs = 0;
  /** The sim time the current freeze holds; null while running. */
  private heldSimMs: number | null = null;
  /** The sim time handed out last, which a freeze starting this frame holds at. */
  private lastSimMs: number | null = null;

  /** Total real milliseconds the world has spent frozen (finished freezes only). */
  get frozenTotalMs(): number {
    return this.offsetMs;
  }

  get isFrozen(): boolean {
    return this.heldSimMs !== null;
  }

  step(realNow: number, realDelta: number, frozen: boolean): LegacyMenuFreezeFrame {
    const delta = Number.isFinite(realDelta) && realDelta > 0 ? realDelta : 0;
    if (frozen) {
      // The first frozen frame holds exactly where the previous frame left the world.
      this.heldSimMs ??= this.lastSimMs ?? (realNow - this.offsetMs);
      this.lastSimMs = this.heldSimMs;
      return { frozen: true, realDelta: delta, realNow, simDelta: 0, simNow: this.heldSimMs };
    }
    let simNow: number;
    if (this.heldSimMs !== null) {
      // First running frame after a freeze: the world advances by one normal frame from the held time, and the whole
      // frozen span goes into the offset (never into elapsed play time).
      simNow = this.heldSimMs + delta;
      this.offsetMs = realNow - simNow;
      this.heldSimMs = null;
    } else {
      simNow = realNow - this.offsetMs;
    }
    this.lastSimMs = simNow;
    return { frozen: false, realDelta: delta, realNow, simDelta: delta, simNow };
  }
}
