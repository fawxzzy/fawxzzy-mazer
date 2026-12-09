import { EventEmitter } from 'node:events';
import { describe, expect, it } from 'vitest';

import {
  LegacyMenuFreezeClock,
  passthroughMenuFreezeFrame,
  shouldFreezeForMenuDropdown
} from '../../src/legacy-runtime/legacyMenuFreezeClock';
import { installLegacyMenuFreeze } from '../../src/legacy-runtime/legacyMenuFreezeScene';

describe('shouldFreezeForMenuDropdown', () => {
  it('freezes for either dropdown and for neither otherwise', () => {
    expect(shouldFreezeForMenuDropdown({ menuDropdownOpen: false, playMenuOpen: false })).toBe(false);
    expect(shouldFreezeForMenuDropdown({ menuDropdownOpen: true, playMenuOpen: false })).toBe(true);
    expect(shouldFreezeForMenuDropdown({ menuDropdownOpen: false, playMenuOpen: true })).toBe(true);
    expect(shouldFreezeForMenuDropdown({ menuDropdownOpen: true, playMenuOpen: true })).toBe(true);
  });
});

describe('LegacyMenuFreezeClock', () => {
  it('is a passthrough until something freezes', () => {
    const clock = new LegacyMenuFreezeClock();
    expect(clock.step(1000, 16, false)).toEqual(passthroughMenuFreezeFrame(1000, 16));
    expect(clock.step(1016, 16, false)).toEqual(passthroughMenuFreezeFrame(1016, 16));
    expect(clock.frozenTotalMs).toBe(0);
  });

  it('holds sim time and hands a zero delta while frozen, keeping the real pair', () => {
    const clock = new LegacyMenuFreezeClock();
    clock.step(1000, 16, false);
    const a = clock.step(1016, 16, true);
    const b = clock.step(5000, 16, true);
    expect(a).toEqual({ frozen: true, realDelta: 16, realNow: 1016, simDelta: 0, simNow: 1000 });
    expect(b.simNow).toBe(1000);
    expect(b.simDelta).toBe(0);
    expect(b.realNow).toBe(5000);
    expect(clock.isFrozen).toBe(true);
  });

  it('resumes from the held time with one normal frame: no jump, no catch-up', () => {
    const clock = new LegacyMenuFreezeClock();
    clock.step(1000, 16, false);
    clock.step(1016, 16, true);
    clock.step(6000, 16, true);
    const resumed = clock.step(6016, 16, false);
    expect(resumed.simNow).toBe(1000 + 16);
    expect(resumed.simDelta).toBe(16);
    expect(clock.frozenTotalMs).toBe(6016 - 1016);
    // From here sim keeps pace with real, minus the frozen span.
    expect(clock.step(6032, 16, false).simNow).toBe(1032);
  });

  it('frozen time never counts as elapsed: a timer started before the freeze reads the same after it', () => {
    const clock = new LegacyMenuFreezeClock();
    const startedAt = clock.step(1000, 16, false).simNow;
    const before = clock.step(2000, 16, false).simNow - startedAt;
    clock.step(2016, 16, true);
    clock.step(62_000, 16, true);
    const after = clock.step(62_016, 16, false).simNow - startedAt;
    expect(after - before).toBeLessThanOrEqual(32);
  });

  it('accumulates several freezes and survives a single-frame open/close', () => {
    const clock = new LegacyMenuFreezeClock();
    clock.step(0, 16, false);
    clock.step(16, 16, true);
    clock.step(32, 16, false); // sim 16 + 16
    clock.step(48, 16, true);
    clock.step(1000, 16, true);
    const out = clock.step(1016, 16, false);
    // Four running frames in total (t=0, 32 and the two resume frames): sim is at most one frame per running frame.
    expect(out.simNow).toBe(32);
    expect(clock.frozenTotalMs).toBe(1016 - 32);
  });

  it('starts frozen on the very first frame without inventing time', () => {
    const clock = new LegacyMenuFreezeClock();
    expect(clock.step(500, 16, true).simNow).toBe(500);
  });

  it('sanitises a bad delta', () => {
    const clock = new LegacyMenuFreezeClock();
    expect(clock.step(0, Number.NaN, false).simDelta).toBe(0);
    expect(clock.step(16, -5, false).realDelta).toBe(0);
  });
});

class FakeScene {
  readonly events = new EventEmitter();
  readonly updates: Array<[number, number]> = [];
  readonly time = {
    now: 0,
    update: (time: number, delta: number): void => {
      this.time.now = time;
      this.updates.push([time, delta]);
    }
  };
  readonly tweens = { paused: false, drained: 0, getDelta: (): number => { this.tweens.drained += 1; return 0; } };

  constructor() {
    this.events.on('update', this.time.update, this.time);
  }

  /** One Phaser frame: PRE_UPDATE then UPDATE, as the scene plugin emits them. */
  frame(time: number, delta: number): void {
    this.events.emit('preupdate', time, delta);
    this.events.emit('update', time, delta);
  }
}

describe('installLegacyMenuFreeze', () => {
  const install = (frozen: { value: boolean }) => {
    const scene = new FakeScene();
    const handle = installLegacyMenuFreeze(scene as never, () => frozen.value);
    return { scene, handle };
  };

  it('feeds the scene clock sim time and pauses the tween manager only while frozen', () => {
    const frozen = { value: false };
    const { scene, handle } = install(frozen);
    scene.frame(1000, 16);
    frozen.value = true;
    scene.frame(1016, 16);
    scene.frame(5000, 16);
    expect(scene.updates).toEqual([[1000, 16], [1000, 0], [1000, 0]]);
    expect(scene.time.now).toBe(1000);
    expect(scene.tweens.paused).toBe(true);
    expect(scene.tweens.drained).toBe(2);
    expect(handle.current()?.realNow).toBe(5000);
    frozen.value = false;
    scene.frame(5016, 16);
    expect(scene.updates.at(-1)).toEqual([1016, 16]);
    expect(scene.tweens.paused).toBe(false);
  });

  it('installs exactly one Clock listener (the original is replaced, not doubled)', () => {
    const { scene } = install({ value: false });
    expect(scene.events.listenerCount('update')).toBe(1);
    scene.frame(10, 16);
    expect(scene.updates).toHaveLength(1);
  });

  it('dispose on SHUTDOWN removes every listener and un-pauses tweens', () => {
    const frozen = { value: true };
    const { scene } = install(frozen);
    scene.frame(10, 16);
    expect(scene.tweens.paused).toBe(true);
    scene.events.emit('shutdown');
    expect(scene.events.listenerCount('preupdate')).toBe(0);
    expect(scene.events.listenerCount('update')).toBe(0);
    expect(scene.tweens.paused).toBe(false);
  });

  it('hands the raw time through before the first PRE_UPDATE', () => {
    const { scene, handle } = install({ value: true });
    expect(handle.current()).toBeNull();
    scene.events.emit('update', 77, 16);
    expect(scene.updates).toEqual([[77, 16]]);
  });
});
