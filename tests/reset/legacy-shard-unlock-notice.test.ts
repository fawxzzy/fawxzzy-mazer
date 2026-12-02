import { describe, expect, test, vi } from 'vitest';
import { FIRST_TIME_AUTO_DISMISS_MS } from '../../src/legacy-runtime/legacyFirstTimeCards';
import type { LegacyInFlowNoticeHost } from '../../src/legacy-runtime/legacyInFlowNoticeHost';
import type { LegacyMazeSnapshot } from '../../src/legacy-runtime/legacyMaze';
import { GEOMETRY_BUDGET_SATURATION_LEVEL } from '../../src/legacy-runtime/legacyGeometryBudget';
import { resolveLegacyHazardOverlay } from '../../src/legacy-runtime/legacyHazardOverlay';
import { runLegacyMazeGenerationJob } from '../../src/legacy-runtime/legacyMazeGenerationJob';
import { resolveShardFirstLevel, SHARD_HINT_KEYS, SHARD_UNLOCKED_NOTICE } from '../../src/legacy-runtime/legacyShardHint';
import {
  createLegacyShardUnlockNoticeStore,
  SHARD_UNLOCK_NOTICE_SEEN_KEY,
  type LegacyShardUnlockNoticeStore
} from '../../src/legacy-runtime/legacyShardNoticeStore';
import { createLegacyShardRun, type LegacyShardInstallOptions } from '../../src/legacy-runtime/legacyShardRun';
import {
  SHARD_NOTICE_MAX_FRAME_MS,
  SHARD_NOTICE_RELEASE_GAP_MS,
  SHARD_UNLOCK_NOTICE_SEEN_MS,
  ShardPlayPresenter,
  type ShardFrameInput
} from '../../src/render/shardPlayPresenter';
import type { InFlowNoticeDismissReason, InFlowNoticeProps } from '../../src/ui/notice/inFlowNotice';
import { createLadderJobInput, PHONE_ASPECT } from './legacy-hazard-gate-fixture';

vi.mock('phaser', () => ({
  default: {
    AUTO: 'AUTO',
    Math: { Clamp: (v: number, a: number, b: number) => Math.max(a, Math.min(b, v)), Linear: (a: number, b: number, t: number) => a + ((b - a) * t) },
    Scale: { RESIZE: 'RESIZE', CENTER_BOTH: 'CENTER_BOTH' },
    Scene: class {}
  }
}));

// Paint is a no-op; an open star means the unlock notice is due (the real timeline, which holds it through the gather
// and the burst, is pinned in legacy-shard-ui.test.ts).
vi.mock('../../src/render/shardSceneLayer', () => ({
  ShardSceneLayer: class {
    boardGraphics = {};
    unlockedAtMs: number | null = null;
    reset(): void { this.unlockedAtMs = null; }
    noteCollected(): void {}
    noteUnlocked(nowMs: number): void { this.unlockedAtMs = nowMs; }
    drawBoard(): void {}
    drawHud(): void {}
    goalVisual(): { caged: boolean; noticeDue: boolean; spinFromMs: null } | null {
      return this.unlockedAtMs === null ? null : { caged: false, noticeDue: true, spinFromMs: null };
    }
    isAnimating(): boolean { return false; }
    destroy(): void {}
  },
  /** The presenter reads the pill height from the real module; a partial mock keeps that one number. */
  SHARD_HUD: { height: 22 }
}));
vi.mock('../../src/render/coachMarkView', () => ({
  CoachMarkView: class {
    ringGraphics = {};
    draw(): void {}
    destroy(): void {}
  }
}));

/*
 * "The goal is open notice pops up every level, and the pop-ups are glitchy and too short" (Zac, 2026-12-01).
 * The unlock notice is a one-time lesson: it shows once per device (an injected store, so Level Preview and demo
 * contexts never write the device record), stays up for the first-time card dwell counted only while on screen, and
 * waits out the slide-out of a first-time card before it shows.
 */

const memoryStorage = () => {
  const values = new Map<string, string>();
  return { values, storage: { getItem: (k: string) => values.get(k) ?? null, setItem: (k: string, v: string) => { values.set(k, v); } } };
};

describe('unlock notice seen flag (injected store)', () => {
  test('reads and writes one device key; nothing is seen until marked', () => {
    const { values, storage } = memoryStorage();
    const store = createLegacyShardUnlockNoticeStore(() => storage);
    expect(store.isSeen()).toBe(false);
    store.markSeen();
    expect(values.get(SHARD_UNLOCK_NOTICE_SEEN_KEY)).toBe('1');
    expect(createLegacyShardUnlockNoticeStore(() => storage).isSeen()).toBe(true);
  });

  test('no storage or throwing storage falls back to memory for the session and never throws', () => {
    const none = createLegacyShardUnlockNoticeStore(() => null);
    expect(none.isSeen()).toBe(false);
    none.markSeen();
    expect(none.isSeen()).toBe(true);
    const throwing = createLegacyShardUnlockNoticeStore(() => ({
      getItem: () => { throw new Error('denied'); },
      setItem: () => { throw new Error('quota'); }
    }));
    expect(throwing.isSeen()).toBe(false);
    expect(() => throwing.markSeen()).not.toThrow();
    expect(throwing.isSeen()).toBe(true);
  });
});

describe('"Star unlocked" notice: once per device, counted on screen', () => {
  const level = resolveShardFirstLevel() ?? 60;
  let fixture: { maze: LegacyMazeSnapshot; options: LegacyShardInstallOptions } | null = null;
  const placed = () => {
    if (fixture !== null) return fixture;
    for (let seed = 1; seed < 60; seed += 1) {
      const maze = runLegacyMazeGenerationJob(createLadderJobInput(level, PHONE_ASPECT, seed));
      const overlay = resolveLegacyHazardOverlay(maze, { enabled: true, level });
      const options: LegacyShardInstallOptions = {
        mode: 'play',
        level,
        saturationLevel: GEOMETRY_BUDGET_SATURATION_LEVEL,
        specs: overlay?.specs.filter((spec) => spec.kind === 'timedGate') ?? []
      };
      if (createLegacyShardRun().install(maze, options).status === 'placed') {
        fixture = { maze, options };
        return fixture;
      }
    }
    throw new Error('no placed shard fixture');
  };

  /** `loading` = the card is asked for but its chunk has not mounted it yet (open, not shown). */
  const host = (loading = { value: false }) => {
    let open: { key: string; props: InFlowNoticeProps } | null = null;
    const shown: { key: string; props: InFlowNoticeProps }[] = [];
    const notices: LegacyInFlowNoticeHost = {
      show: (key, props) => { open = { key, props }; shown.push({ key, props }); },
      close: (key) => { if (key === undefined || key === open?.key) open = null; },
      isOpen: (key) => open !== null && (key === undefined || key === open.key),
      isShown: (key) => !loading.value && open !== null && (key === undefined || key === open.key),
      setHidden: () => undefined,
      destroy: () => { open = null; }
    };
    /** Closes the open card the way the real host does: forget it, then call its onDismiss. */
    const dismiss = (reason: InFlowNoticeDismissReason): void => {
      const card = open;
      open = null;
      card?.props.onDismiss?.(reason);
    };
    const unlockShows = (): number => shown.filter((entry) => entry.key === SHARD_HINT_KEYS.unlocked).length;
    return { notices, shown, dismiss, unlockShows };
  };

  const frameAt = (maze: LegacyMazeSnapshot, nowMs: number, hudVisible: boolean): ShardFrameInput => ({
    nowMs,
    reducedMotion: true,
    layout: { originX: 0, originY: 0, tileSize: 10, backingScale: 1, alpha: 1 },
    goal: maze.goal,
    player: maze.start,
    header: { width: 390, height: 844, hudHeight: 64, hudTop: 0 },
    hudVisible,
    toScreen: (pt) => pt,
    viewWidth: 390,
    viewHeight: 844
  });

  const rig = (
    store: LegacyShardUnlockNoticeStore = createLegacyShardUnlockNoticeStore(() => memoryStorage().storage),
    loading = { value: false }
  ) => {
    const { maze, options } = placed();
    const h = host(loading);
    const p = new ShardPlayPresenter({} as never, { depth: 0, notices: h.notices, unlockNoticeStore: store });
    let now = 0;
    const frame = (visible = true): void => { p.frame(frameAt(maze, now, visible)); };
    /** Plays `ms` of frames at about 60 fps (one frame may add at most SHARD_NOTICE_MAX_FRAME_MS to the clock). */
    const advance = (ms: number, visible = true): void => {
      let left = ms;
      while (left > 0) {
        const step = Math.min(16, left);
        now += step;
        left -= step;
        frame(visible);
      }
    };
    /** One frame after a gap of `ms` (a tab coming back from the background). */
    const jump = (ms: number): void => { now += ms; frame(); };
    const unlock = (): void => {
      for (const cell of p.describe().cells) p.arrive(cell, now);
      frame();
    };
    const newLevel = (): void => { p.install(maze, options); frame(); };
    p.install(maze, options);
    frame();
    return { p, h, store, frame, advance, jump, unlock, newLevel, isUp: () => h.notices.isOpen(SHARD_HINT_KEYS.unlocked) };
  };

  test('the dwell is the first-time card dwell, and the card sets no DOM timer of its own', () => {
    expect(SHARD_UNLOCKED_NOTICE.autoDismissMs).toBe(FIRST_TIME_AUTO_DISMISS_MS);
    const r = rig();
    r.unlock();
    expect(r.isUp()).toBe(true);
    expect(r.h.shown[r.h.shown.length - 1]!.props.autoDismissMs).toBeUndefined();
  });

  test('up for its full on-screen dwell, seen after 800 ms, never again: not on Reset level, not next level', () => {
    const r = rig();
    r.unlock();
    r.advance(SHARD_UNLOCK_NOTICE_SEEN_MS - 1);
    expect(r.store.isSeen()).toBe(false);
    r.advance(1);
    expect(r.store.isSeen()).toBe(true);
    r.advance(FIRST_TIME_AUTO_DISMISS_MS - SHARD_UNLOCK_NOTICE_SEEN_MS - 1);
    expect(r.isUp()).toBe(true);
    r.advance(1);
    expect(r.isUp()).toBe(false);
    r.p.restartAttempt();
    r.frame();
    r.unlock();
    r.advance(100);
    r.newLevel();
    r.unlock();
    r.advance(100);
    expect(r.h.unlockShows()).toBe(1);
  });

  test('hidden time (pause, Guide, menu) counts toward neither the dwell nor the seen mark', () => {
    const r = rig();
    r.unlock();
    r.advance(10_000, false);
    expect(r.store.isSeen()).toBe(false);
    expect(r.isUp()).toBe(true);
    r.advance(FIRST_TIME_AUTO_DISMISS_MS - 1);
    expect(r.isUp()).toBe(true);
    r.advance(1);
    expect(r.isUp()).toBe(false);
  });

  test('a first-time card taking the screen before 800 ms re-queues it; it comes back after the release gap', () => {
    const r = rig();
    r.unlock();
    r.advance(SHARD_UNLOCK_NOTICE_SEEN_MS / 2);
    r.p.holdNotices(true);
    r.advance(16);
    expect(r.isUp()).toBe(false);
    expect(r.store.isSeen()).toBe(false);
    r.p.holdNotices(false);
    r.advance(16);
    expect(r.isUp()).toBe(false);
    r.advance(SHARD_NOTICE_RELEASE_GAP_MS);
    expect(r.isUp()).toBe(true);
    expect(r.h.unlockShows()).toBe(2);
  });

  test('a tab back from the background adds at most one capped frame: the card is neither spent nor marked seen unread', () => {
    const r = rig();
    r.unlock();
    r.advance(100);
    r.jump(60_000);
    expect(r.store.isSeen()).toBe(false);
    expect(r.isUp()).toBe(true);
    // 100 ms played + one capped frame; the rest of the 800 ms still has to be on screen.
    r.advance(SHARD_UNLOCK_NOTICE_SEEN_MS - 100 - SHARD_NOTICE_MAX_FRAME_MS - 16);
    expect(r.store.isSeen()).toBe(false);
    r.advance(16);
    expect(r.store.isSeen()).toBe(true);
  });

  test('the clock starts when the card is mounted, not while its chunk loads', () => {
    const loading = { value: true };
    const r = rig(undefined, loading);
    r.unlock();
    expect(r.isUp()).toBe(true);
    r.advance(FIRST_TIME_AUTO_DISMISS_MS + 1000);
    expect(r.store.isSeen()).toBe(false);
    expect(r.isUp()).toBe(true);
    loading.value = false;
    r.advance(SHARD_UNLOCK_NOTICE_SEEN_MS - 16);
    expect(r.store.isSeen()).toBe(false);
    r.advance(16);
    expect(r.store.isSeen()).toBe(true);
  });

  test('closed early by something else: spent for this level only; the player\'s Got it marks it seen', () => {
    const r = rig();
    r.unlock();
    r.h.dismiss('replaced');
    r.advance(100);
    expect(r.isUp()).toBe(false);
    expect(r.store.isSeen()).toBe(false);
    r.newLevel();
    r.unlock();
    expect(r.isUp()).toBe(true);
    r.h.dismiss('action');
    expect(r.store.isSeen()).toBe(true);
  });

  test('the default store is the scene storage (the Level Preview sandbox there); a scene without one still runs', () => {
    const preview = memoryStorage();
    const { maze, options } = placed();
    const h = host();
    const p = new ShardPlayPresenter({ resolveBrowserLocalStorage: () => preview.storage } as never, { depth: 0, notices: h.notices });
    p.install(maze, options);
    for (const cell of p.describe().cells) p.arrive(cell, 0);
    p.frame(frameAt(maze, 0, true));
    expect(h.notices.isOpen(SHARD_HINT_KEYS.unlocked)).toBe(true);
    for (let t = 16; t <= SHARD_UNLOCK_NOTICE_SEEN_MS + 16; t += 16) p.frame(frameAt(maze, t, true));
    expect(preview.values.get(SHARD_UNLOCK_NOTICE_SEEN_KEY)).toBe('1');

    const bareHost = host();
    const bare = new ShardPlayPresenter({} as never, { depth: 0, notices: bareHost.notices });
    bare.install(maze, options);
    for (const cell of bare.describe().cells) bare.arrive(cell, 0);
    expect(() => {
      for (let t = 0; t <= SHARD_UNLOCK_NOTICE_SEEN_MS + 16; t += 16) bare.frame(frameAt(maze, t, true));
    }).not.toThrow();
    expect(bareHost.unlockShows()).toBe(1);
  });
});
