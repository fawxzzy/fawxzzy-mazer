import { describe, expect, test, vi } from 'vitest';
import { MenuScene } from '../../src/scenes/MenuScene';
import { createLegacyGuestAuthSnapshot } from '../../src/legacy-runtime/legacyAuth';
import {
  createEmptyLegacyProgressionState,
  LEGACY_PROGRESSION_STORAGE_KEY,
  resolveLegacyMazeGenerationProfileForProgression,
  type LegacyProgressionState
} from '../../src/legacy-runtime/legacyProgression';
import {
  LegacyMazePrefetchSlot,
  LegacyMazeWorkerHost,
  resolveLegacyMazeGenerationJobKey,
  type LegacyMazeGenerationJobInput
} from '../../src/legacy-runtime/legacyMazeGenerationJob';
import type { LegacyMazeSnapshot } from '../../src/legacy-runtime/legacyMaze';
import type { MazeCycleTelemetryHistory } from '../../src/legacy-runtime/mazeCycleTelemetry';
import type { LegacyRemoteProgressionSyncResult } from '../../src/legacy-runtime/legacyRemoteProgression';

vi.mock('phaser', () => ({
  default: {
    AUTO: 'AUTO',
    Math: {
      Clamp: (value: number, min: number, max: number) => Math.max(min, Math.min(max, value)),
      Linear: (from: number, to: number, t: number) => from + ((to - from) * t)
    },
    Scale: {
      RESIZE: 'RESIZE',
      CENTER_BOTH: 'CENTER_BOTH'
    },
    Scene: class {}
  }
}));

class MemoryStorage {
  public readonly values = new Map<string, string>();

  public getItem(key: string): string | null {
    return this.values.get(key) ?? null;
  }

  public setItem(key: string, value: string): void {
    this.values.set(key, value);
  }
}

const recordMazeCycleCompletion = (
  MenuScene.prototype as unknown as {
    recordMazeCycleCompletion: (this: PlayerProgressionSceneHarness, surface: 'play') => void;
  }
).recordMazeCycleCompletion;

const publishLegacyRemoteSyncResult = (
  MenuScene.prototype as unknown as {
    publishLegacyRemoteSyncResult: (
      this: PlayerProgressionSceneHarness,
      result: LegacyRemoteProgressionSyncResult
    ) => void;
  }
).publishLegacyRemoteSyncResult;

const armLegacyMenuStaticDeconstructStage = (
  MenuScene.prototype as unknown as {
    armLegacyMenuStaticDeconstructStage: (this: PlayerProgressionSceneHarness, time: number) => void;
  }
).armLegacyMenuStaticDeconstructStage;

interface PlayerProgressionSceneHarness {
  authSnapshot: ReturnType<typeof createLegacyGuestAuthSnapshot>;
  boardDynamicDirty: boolean;
  boardPathDirty: boolean;
  maze: LegacyMazeSnapshot;
  mazeCycleTelemetryHistory: MazeCycleTelemetryHistory;
  mazeSeed: number;
  latestRemoteSyncResult: LegacyRemoteProgressionSyncResult | null;
  menuDemoCompletedAtMs: number | null;
  menuDemoCycleRecorded: boolean;
  menuDemoCycleStartedAtMs: number;
  menuDemoEpisode: null;
  menuDemoConfig: null;
  menuStaticBuildPrerollStartedAtMs: number | null;
  menuStaticDeconstructStartedAtMs: number | null;
  menuStaticDeconstructZeroHoldStartedAtMs: number | null;
  menuStaticDrawLifecyclePhase: 'idle' | 'deconstructing';
  menuStaticDrawRowsVisible: number | null;
  menuStaticDrawTileOrder: Array<{ x: number; y: number }>;
  menuStaticDrawTilesVisible: number | null;
  menuStaticDrawVisibleTileKeys: Set<string>;
  mode: 'play';
  pendingGenerationRequest: { targetComplexity?: number; reason?: string } | null;
  playCompletedAtMs: number;
  playCyclePath: LegacyMazeSnapshot['solutionPath'];
  playCycleResetUsed: boolean;
  playStartedAtMs: number;
  progressionState: LegacyProgressionState;
  publishLegacyRemoteSyncException: ReturnType<typeof vi.fn>;
  publishLegacyRemoteSyncResult: ReturnType<typeof vi.fn>;
  pushLegacyPlayerMessage: ReturnType<typeof vi.fn>;
  refreshLegacyMenuStaticDrawVisibleTileKeys: ReturnType<typeof vi.fn>;
  resolveLegacyMenuStaticDeconstructDurationMs: () => number;
  resolveLegacyBoardAspectRatioForMode: () => number;
  resolveBrowserLocalStorage: () => MemoryStorage;
  resolveLegacyMazeGenerationProfileForMode: () => object;
  resolveLegacyProgressionScaleForMode: () => number;
  resolveLegacyProgressionStorage: () => MemoryStorage;
  resolveLegacyTargetComplexityForMode: () => number;
  resolveMazeCycleTelemetryStorage: () => MemoryStorage;
  resolveRuntimeAverageFrameMs: () => number;
  runtimeDiagnosticsLastPublishedAtMs: number;
  settings: { controlMode: 'stick' };
  syncLegacyRemoteProgressionState: ReturnType<typeof vi.fn>;
  time: { now: number };
  visualDiagnosticsLastPublishedAtMs: number;
  createFreshLegacyPlayGenerationSeed: () => number;
  // Stubbed to always report "nothing precomputed" -- this harness never
  // calls precomputeLegacyDeconstructResetMaze (the goal-reached-instant
  // caller this exists for), so armLegacyMenuStaticDeconstructStage's own
  // fallback path (precompute: true + createFreshLegacyPlayGenerationSeed
  // above) is what this test exercises, same as before that fallback
  // existed.
  consumeLegacyDeconstructResetMaze: () => null;
}

const createProgressionMaze = (): LegacyMazeSnapshot => ({
  source: 'play-generated',
  width: 5,
  height: 5,
  grid: [
    [false, false, false, false, false],
    [false, true, true, true, false],
    [false, false, false, true, false],
    [false, true, true, true, false],
    [false, false, false, false, false]
  ],
  start: { x: 1, y: 1 },
  goal: { x: 3, y: 3 },
  solutionPath: [
    { x: 1, y: 1 },
    { x: 2, y: 1 },
    { x: 3, y: 1 },
    { x: 3, y: 2 },
    { x: 3, y: 3 }
  ],
  seed: 741,
  routeQualityStats: {
    bypassableRouteBands: 1,
    bypassableSolutionEdges: 1,
    meaningfulBypassableRouteBands: 1,
    meaningfulBypassableSolutionEdges: 1,
    minimumMeaningfulDetour: 2,
    routeQuality: 'multi-route',
    sampledSolutionEdges: 4
  },
  shortcutStats: {
    requested: 1,
    attempts: 1,
    created: 1,
    wallArrayEntries: 1,
    uniqueWallCandidates: 1,
    exhaustedWallArray: false
  },
  shortcutsCreated: 1,
  pathBuilderStats: {
    acceptedCheckpoints: 3,
    backtracks: 0,
    deterministicSafetyStart: false,
    exhaustedCheckpoints: false,
    longestPathLength: 5,
    pathTiles: 5,
    requestedCheckpoints: 3,
    topology: 'legacy-checkpoint-path-builder',
    wallArrayEntries: 1
  }
});

const createScene = (): { scene: PlayerProgressionSceneHarness; storage: MemoryStorage } => {
  const storage = new MemoryStorage();
  const maze = createProgressionMaze();
  const progressionState = createEmptyLegacyProgressionState();
  const scene: PlayerProgressionSceneHarness = {
    authSnapshot: createLegacyGuestAuthSnapshot(),
    boardDynamicDirty: false,
    boardPathDirty: false,
    maze,
    mazeCycleTelemetryHistory: { receipts: [], version: 1 },
    mazeSeed: maze.seed,
    latestRemoteSyncResult: null,
    menuDemoCompletedAtMs: null,
    menuDemoCycleRecorded: false,
    menuDemoCycleStartedAtMs: 0,
    menuDemoEpisode: null,
    menuDemoConfig: null,
    menuStaticBuildPrerollStartedAtMs: null,
    menuStaticDeconstructStartedAtMs: null,
    menuStaticDeconstructZeroHoldStartedAtMs: null,
    menuStaticDrawLifecyclePhase: 'idle',
    menuStaticDrawRowsVisible: null,
    menuStaticDrawTileOrder: [{ x: 1, y: 1 }],
    menuStaticDrawTilesVisible: null,
    menuStaticDrawVisibleTileKeys: new Set(),
    mode: 'play',
    pendingGenerationRequest: null,
    playCompletedAtMs: 8_000,
    playCyclePath: maze.solutionPath,
    playCycleResetUsed: false,
    playStartedAtMs: 0,
    progressionState,
    publishLegacyRemoteSyncException: vi.fn(),
    publishLegacyRemoteSyncResult: vi.fn(),
    pushLegacyPlayerMessage: vi.fn(),
    refreshLegacyMenuStaticDrawVisibleTileKeys: vi.fn(),
    resolveLegacyMenuStaticDeconstructDurationMs: () => 120,
    resolveLegacyBoardAspectRatioForMode: () => 1,
    resolveBrowserLocalStorage: () => storage,
    resolveLegacyMazeGenerationProfileForMode: () => ({}),
    resolveLegacyProgressionScaleForMode: () => 37,
    resolveLegacyProgressionStorage: () => storage,
    resolveLegacyTargetComplexityForMode: () => scene.progressionState.tracks.player.targetComplexity,
    resolveMazeCycleTelemetryStorage: () => storage,
    resolveRuntimeAverageFrameMs: () => 16,
    runtimeDiagnosticsLastPublishedAtMs: 1,
    settings: { controlMode: 'stick' },
    syncLegacyRemoteProgressionState: vi.fn(),
    time: { now: 8_000 },
    visualDiagnosticsLastPublishedAtMs: 1,
    createFreshLegacyPlayGenerationSeed: () => 742,
    consumeLegacyDeconstructResetMaze: () => null
  };

  return { scene, storage };
};

describe('player progression completion flow', () => {
  test('advances one visible level for a completed maze, without a completion message', () => {
    const { scene, storage } = createScene();

    recordMazeCycleCompletion.call(scene, 'play');

    expect(scene.progressionState.tracks.player).toMatchObject({
      completedCycles: '1',
      lastSignal: 'challenge',
      level: '2',
      targetComplexity: 12
    });
    expect(JSON.parse(storage.getItem(LEGACY_PROGRESSION_STORAGE_KEY) ?? '{}').tracks.player.completedCycles).toBe('1');
    expect(scene.pushLegacyPlayerMessage).not.toHaveBeenCalled();
    expect(scene.syncLegacyRemoteProgressionState).not.toHaveBeenCalled();
    armLegacyMenuStaticDeconstructStage.call(scene, scene.time.now);

    expect(scene.pendingGenerationRequest).toMatchObject({
      reason: 'play-goal-reset',
      targetComplexity: 12
    });
    expect(scene.boardDynamicDirty).toBe(true);
    expect(scene.boardPathDirty).toBe(true);
  });

  test('advances exactly one player ordinal for every accepted completion without regression', () => {
    const { scene } = createScene();

    vi.useFakeTimers();
    try {
      for (let completion = 0; completion < 4; completion += 1) {
        // Each accepted completion is a distinct run receipt in production.
        // Make that identity boundary deterministic here instead of depending
        // on how many wall-clock milliseconds the surrounding suite consumes.
        vi.setSystemTime(new Date(Date.UTC(2026, 7, 24, 12, 0, 0, completion)));
        recordMazeCycleCompletion.call(scene, 'play');
        expect(scene.progressionState.tracks.player.level).toBe(String(completion + 2));
        expect(scene.progressionState.tracks.player.completedCycles).toBe(String(completion + 1));
        expect(scene.progressionState.tracks['ai-runner']).toMatchObject({
          completedCycles: '0',
          level: '1'
        });
      }
    } finally {
      vi.useRealTimers();
    }
  });


  test('keeps a completed maze visible even when the route contains an extreme detour', () => {
    const { scene } = createScene();
    scene.playCyclePath = [
      ...scene.maze.solutionPath,
      ...scene.maze.solutionPath,
      ...scene.maze.solutionPath
    ];

    recordMazeCycleCompletion.call(scene, 'play');

    expect(scene.progressionState.tracks.player).toMatchObject({
      completedCycles: '1',
      lastSignal: 'challenge',
      level: '2',
      targetComplexity: 12
    });
    expect(scene.pushLegacyPlayerMessage).not.toHaveBeenCalled();
  });

  test('keeps a completed maze visible after a slow restart', () => {
    const { scene } = createScene();
    scene.playCompletedAtMs = 100_000;
    scene.time.now = 100_000;
    scene.playCycleResetUsed = true;

    recordMazeCycleCompletion.call(scene, 'play');

    expect(scene.progressionState.tracks.player).toMatchObject({
      completedCycles: '1',
      lastSignal: 'challenge',
      level: '2',
      targetComplexity: 12
    });
    expect(scene.pushLegacyPlayerMessage).not.toHaveBeenCalled();
  });

  test('keeps local and cloud persistence outcomes out of player messaging while retaining diagnostics', () => {
    const { scene } = createScene();
    const result: LegacyRemoteProgressionSyncResult = {
      completionSyncState: 'pending',
      error: 'network unavailable',
      pendingCompletionCount: 1,
      playerMessage: {
        copy: 'Progress saved locally. Cloud sync will retry later.',
        durationMs: 2_400,
        id: 'remote.progression.error',
        source: 'progression',
        technicalDetail: 'network unavailable',
        tone: 'warning'
      },
      skippedReason: null,
      recoveredCompletionCount: 0,
      synced: false
    };

    publishLegacyRemoteSyncResult.call(scene, result);

    expect(scene.latestRemoteSyncResult).toBe(result);
    expect(scene.pushLegacyPlayerMessage).not.toHaveBeenCalled();
    expect(scene.visualDiagnosticsLastPublishedAtMs).toBe(Number.NEGATIVE_INFINITY);
  });
});

// Wrap ladder (MAZER-GEN-032 review): from level 100 the next play maze starts in the worker when the current one goes
// live, and the goal-reset adopts it only when the real post-goal inputs match. Driven through the real
// recordMazeCycleCompletion, so the prediction is checked against what a completion actually records.
describe('early next-level maze build (wrap ladder)', () => {
  type EarlyScene = PlayerProgressionSceneHarness & {
    deconstructResetMazeSlot: LegacyMazePrefetchSlot;
    deconstructResetMazeSlotInstance: LegacyMazePrefetchSlot;
    resolveLegacyHazardJob: () => undefined;
  };
  const proto = MenuScene.prototype as unknown as {
    primeLegacyEarlyNextPlayMaze: (this: EarlyScene) => void;
    adoptLegacyEarlyNextPlayMaze: (this: EarlyScene) => boolean;
    createLegacyDeconstructResetJobInput: (this: EarlyScene, mode: 'play', seed: number) => LegacyMazeGenerationJobInput;
  };
  const silentWorker = { onerror: null, onmessage: null, postMessage: () => undefined, terminate: () => undefined };
  const createEarlyScene = (level: number, scale = 37): EarlyScene => {
    const { scene } = createScene();
    const slot = new LegacyMazePrefetchSlot(new LegacyMazeWorkerHost(() => ({ ...silentWorker })));
    const early = Object.assign(scene, {
      deconstructResetMazeSlot: slot,
      deconstructResetMazeSlotInstance: slot,
      resolveLegacyHazardJob: () => undefined,
      createLegacyDeconstructResetJobInput: proto.createLegacyDeconstructResetJobInput,
      resolveLegacyProgressionScaleForMode: () => scale,
      resolveLegacyMazeGenerationProfileForMode: () => resolveLegacyMazeGenerationProfileForProgression(early.progressionState.tracks.player)
    }) as EarlyScene;
    early.progressionState.tracks.player = { ...early.progressionState.tracks.player, completedCycles: level - 1, level, targetComplexity: 200, peakComplexity: 200 };
    return early;
  };

  test('a play maze from level 99 starts the level-100 maze early, and the goal-reset adopts it with its seed', () => {
    const scene = createEarlyScene(99);
    proto.primeLegacyEarlyNextPlayMaze.call(scene);
    const early = scene.deconstructResetMazeSlot.peekInput('play-next');
    expect(early?.seed).toBe(742);
    recordMazeCycleCompletion.call(scene, 'play');
    expect(String(scene.progressionState.tracks.player.level)).toBe('100');
    expect(resolveLegacyMazeGenerationJobKey(proto.createLegacyDeconstructResetJobInput.call(scene, 'play', 742)))
      .toBe(resolveLegacyMazeGenerationJobKey(early!));
    expect(proto.adoptLegacyEarlyNextPlayMaze.call(scene)).toBe(true);
    expect(scene.deconstructResetMazeSlot.peekSeed('play')).toBe(742);
  });

  test('below level 100 nothing starts early', () => {
    const scene = createEarlyScene(98);
    proto.primeLegacyEarlyNextPlayMaze.call(scene);
    expect(scene.deconstructResetMazeSlot.occupied).toBe(false);
    expect(proto.adoptLegacyEarlyNextPlayMaze.call(scene)).toBe(false);
  });

  test('an input that changed during the level (here the board scale) or a stale seed drops the early build', () => {
    const scene = createEarlyScene(150);
    proto.primeLegacyEarlyNextPlayMaze.call(scene);
    recordMazeCycleCompletion.call(scene, 'play');
    scene.resolveLegacyProgressionScaleForMode = () => 38;
    expect(proto.adoptLegacyEarlyNextPlayMaze.call(scene)).toBe(false);
    expect(scene.deconstructResetMazeSlot.occupied).toBe(false);

    const stale = createEarlyScene(150);
    proto.primeLegacyEarlyNextPlayMaze.call(stale);
    recordMazeCycleCompletion.call(stale, 'play');
    stale.mazeSeed = 742;
    expect(proto.adoptLegacyEarlyNextPlayMaze.call(stale)).toBe(false);
    expect(stale.deconstructResetMazeSlot.peekSeed('play')).toBeNull();
  });
});
