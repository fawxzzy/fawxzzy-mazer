/**
 * Phaser wiring for the menu freeze (policy: legacyMenuFreezeClock.ts).
 *
 * One install per scene create. Each frame, on PRE_UPDATE (before the scene Clock and the tween manager run), it steps the
 * sim clock, then:
 * - feeds the scene Clock the sim time and sim delta (so `scene.time.now` and every delayed call / timer event hold while
 *   frozen and continue without catch-up afterwards);
 * - pauses the tween manager while frozen (and drains its wall-clock delta each frozen frame, so a short freeze cannot
 *   come back as one big tween step on resume).
 * The scene's own `update` reads `frame` for the real/sim pair. Input, rendering and the dropdown's own animation keep
 * running because nothing here stops the scene loop itself.
 */
import type Phaser from 'phaser';
import {
  LegacyMenuFreezeClock,
  passthroughMenuFreezeFrame,
  type LegacyMenuFreezeFrame
} from './legacyMenuFreezeClock';

export interface LegacyMenuFreezeHandle {
  /** The frame stepped by this frame's PRE_UPDATE; a passthrough until the first one. */
  current(): LegacyMenuFreezeFrame | null;
  dispose(): void;
}

type FreezeTweens = { paused: boolean; getDelta?: (tick: boolean) => number };
type FreezeClock = { update: (time: number, delta: number) => void };

// Phaser's scene event names, spelled out so this module stays importable without the Phaser runtime.
const PRE_UPDATE = 'preupdate';
const UPDATE = 'update';
const SHUTDOWN = 'shutdown';

export function installLegacyMenuFreeze(scene: Phaser.Scene, isFrozen: () => boolean): LegacyMenuFreezeHandle {
  const clock = new LegacyMenuFreezeClock();
  const events = scene.events;
  const sceneClock = scene.time as unknown as FreezeClock;
  const tweens = scene.tweens as unknown as FreezeTweens;
  let frame: LegacyMenuFreezeFrame | null = null;
  let disposed = false;

  const onPreUpdate = (time: number, delta: number): void => {
    frame = clock.step(time, delta, isFrozen());
    tweens.paused = frame.frozen;
    if (frame.frozen) {
      tweens.getDelta?.(false);
    }
  };
  // Replaces the Clock's own UPDATE listener: same call, sim time and sim delta.
  const onUpdate = (time: number, delta: number): void => {
    sceneClock.update(frame?.simNow ?? time, frame?.simDelta ?? delta);
  };

  events.off(UPDATE, sceneClock.update, sceneClock);
  events.on(PRE_UPDATE, onPreUpdate);
  events.on(UPDATE, onUpdate);

  const dispose = (): void => {
    if (disposed) {
      return;
    }
    disposed = true;
    events.off(PRE_UPDATE, onPreUpdate);
    events.off(UPDATE, onUpdate);
    tweens.paused = false;
  };
  events.once(SHUTDOWN, dispose);
  return { current: () => frame, dispose };
}

export { passthroughMenuFreezeFrame };
