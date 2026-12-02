import { describe, expect, test } from 'vitest';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';

const loadEdgeLiveHelpers = async () => {
  // @ts-expect-error The helper module is plain .mjs without TS declarations.
  return await import('../../scripts/visual/edge-live-check.mjs');
};

describe('edge live check', () => {
  test('keeps visual proof scripts on the DOM diagnostics fallback', () => {
    const edgeLiveSource = readFileSync(resolve(process.cwd(), 'scripts/visual/edge-live-check.mjs'), 'utf8');
    const captureSource = readFileSync(resolve(process.cwd(), 'scripts/visual/capture.mjs'), 'utf8');
    const layoutMatrixSource = readFileSync(resolve(process.cwd(), 'scripts/visual/capture-layout-matrix.mjs'), 'utf8');

    for (const source of [edgeLiveSource, captureSource, layoutMatrixSource]) {
      expect(source).toContain('data-mazer-visual-diagnostics');
      expect(source).toContain('document.documentElement.getAttribute');
      expect(source).toContain('JSON.parse(serialized)');
    }

    for (const source of [edgeLiveSource, captureSource, layoutMatrixSource]) {
      expect(source).toContain('assertVisualScreenContract');
      expect(source).toContain('buildVisualScreenContract');
    }

    for (const source of [captureSource, layoutMatrixSource]) {
      expect(source).toContain('screenContract');
      expect(source).toContain('actualUrl');
    }

    expect(edgeLiveSource).toContain('screenContracts');
    expect(edgeLiveSource).toContain('buildEdgeLiveScreenContract');
  });

  test('builds edge-live experiment metadata from toggles', async () => {
    const { buildEdgeLiveExperiment } = await loadEdgeLiveHelpers();

    const experiment = buildEdgeLiveExperiment({
      label: 'surface-smoke',
      runId: 'session-17',
      toggles: {
        pacing: '0.7x',
        thoughtDensity: 'sparse',
        failCardTiming: '0.8s',
        memoryBeat: 'on',
        trapTelegraph: 'baseline'
      }
    });

    expect(experiment.variantId).toBe('p70-thought-sparse-fail-08-memory-on-trap-baseline');
    expect(experiment.toggles).toEqual({
      pacing: '0.7x',
      thoughtDensity: 'sparse',
      failCardTiming: '0.8s',
      memoryBeat: 'on',
      trapTelegraph: 'baseline'
    });
  }, 15_000);

  test('reuses the core layout matrix preset set', async () => {
    const {
      resolveEdgeLiveDefaultRoute,
      resolveEdgeLiveRunPaths,
      resolveEdgeLiveTimeoutMs,
      resolveEdgeLiveViewports
    } = await loadEdgeLiveHelpers();
    // @ts-expect-error The helper module is plain .mjs without TS declarations.
    const { resolveLayoutMatrixViewports } = await import('../../scripts/visual/layout-matrix.config.mjs');

    expect(resolveLayoutMatrixViewports('core').map((viewport: { id: string }) => viewport.id)).toEqual([
      'phone-portrait',
      'phone-tall',
      'phone-landscape',
      'tablet-portrait',
      'tablet-landscape',
      'laptop',
      'desktop',
      'desktop-wide'
    ]);
    expect(resolveEdgeLiveRunPaths('2026-04-18')).toMatchObject({
      runDir: expect.stringContaining('mazer-edge-live'),
      screenshotsDir: expect.stringContaining('screenshots'),
      videosDir: expect.stringContaining('videos')
    });
    expect(resolveEdgeLiveDefaultRoute('watch-play-shell')).toBe('/?content=core-only&mode=play&theme=aurora');
    expect(resolveEdgeLiveDefaultRoute('play-mode-smoke')).toBe('/?content=core-only&mode=play&theme=ember');
    expect(resolveEdgeLiveDefaultRoute('play-hud-trim')).toBe('/?content=core-only&mode=play&theme=aurora');
    expect(resolveEdgeLiveDefaultRoute('play-mode-interactive')).toBe('/?content=core-only&mode=play&theme=aurora');
    expect(resolveEdgeLiveDefaultRoute('mobile-touch-smoke')).toBe('/?content=core-only&mode=play&theme=aurora&mazeSeed=3749');
    expect(resolveEdgeLiveDefaultRoute('core-only-watch')).toBe('/?content=core-only&theme=aurora');
    expect(resolveEdgeLiveDefaultRoute('core-only-play')).toBe('/?content=core-only&mode=play&theme=aurora');
    expect(resolveEdgeLiveDefaultRoute('core-only-cycle')).toBe('/?content=core-only&theme=aurora');
    expect(resolveEdgeLiveDefaultRoute('core-only-watch-recovery')).toBe('/?content=core-only&theme=aurora&design=recovery');
    expect(resolveEdgeLiveDefaultRoute('core-only-play-recovery')).toBe('/?content=core-only&mode=play&theme=aurora&design=recovery');
    expect(resolveEdgeLiveDefaultRoute('legend-risk-telegraph')).toBeUndefined();
    expect(resolveEdgeLiveViewports('core', 'core-only-watch').map((viewport: { id: string }) => viewport.id)).toEqual([
      'phone-portrait',
      'desktop'
    ]);
    expect(resolveEdgeLiveViewports('core', 'core-only-play').map((viewport: { id: string }) => viewport.id)).toEqual([
      'phone-portrait',
      'desktop'
    ]);
    expect(resolveEdgeLiveViewports('core', 'core-only-cycle').map((viewport: { id: string }) => viewport.id)).toEqual([
      'phone-portrait',
      'desktop'
    ]);
    expect(resolveEdgeLiveViewports('core', 'core-only-watch-recovery').map((viewport: { id: string }) => viewport.id)).toEqual([
      'phone-portrait',
      'desktop'
    ]);
    expect(resolveEdgeLiveViewports('core', 'core-only-play-recovery').map((viewport: { id: string }) => viewport.id)).toEqual([
      'phone-portrait',
      'desktop'
    ]);
    expect(resolveEdgeLiveTimeoutMs('core-only-watch')).toBe(120_000);
    expect(resolveEdgeLiveTimeoutMs('core-only-play')).toBe(60_000);
    expect(resolveEdgeLiveTimeoutMs('core-only-cycle')).toBe(180_000);
    expect(resolveEdgeLiveTimeoutMs('core-only-watch-recovery')).toBe(120_000);
    expect(resolveEdgeLiveTimeoutMs('core-only-play-recovery')).toBe(60_000);
  }, 15_000);

  test('prefers explicit urls and derives board/hud verdicts from bounds', async () => {
    const {
      hasHostedAttemptLifecycle,
      isEdgeLiveDiagnosticsReady,
      isEdgeLiveArrivalProofCandidate,
      isEdgeLiveArrivalProofPass,
      isRetriableEdgeLiveDiagnosticsReadError,
      isResetLaneVisualDiagnostics,
      isRetriableEdgeLiveCaptureError,
      readDiagnostics,
      resolveEdgeLiveAttemptKey,
      resolveEdgeLiveArrivalProofState,
      resolveEdgeLiveTargetUrl,
      resolveEdgeLiveVerdicts,
      isEdgeLiveEndWindowRun
    } = await loadEdgeLiveHelpers();
    const viewport = { id: 'desktop', label: 'Desktop', width: 1440, height: 900 };

    expect(resolveEdgeLiveTargetUrl(viewport, {
      baseUrl: 'http://127.0.0.1:4173',
      route: '/?profile=tv&theme=noir'
    })).toBe('http://127.0.0.1:4173/?profile=tv&theme=noir&runtimeDiagnostics=1');
    expect(resolveEdgeLiveTargetUrl(viewport, {
      baseUrl: 'http://127.0.0.1:4173',
      url: 'https://preview.example.test/mazer'
    })).toBe('https://preview.example.test/mazer?runtimeDiagnostics=1');

    const runtimeDiagnosticsFromAttribute = {
      sceneInstanceId: 9,
      performance: {
        mode: 'full',
        estimatedFps: 60
      },
      resources: {
        listenerCount: 4
      }
    };
    const visualDiagnosticsFromAttribute = {
      revision: 7,
      board: {
        bounds: { left: 12, top: 20, right: 212, bottom: 220 },
        safeBounds: { left: 0, top: 0, right: 240, bottom: 260 }
      },
      runtime: {
        mode: 'play',
        trailLength: 5
      }
    };
    const originalWindow = globalThis.window;
    const originalDocument = globalThis.document;
    const diagnosticsFromDom = await readDiagnostics({
      evaluate: async (pageFunction: (arg: {
        visual: string;
        visualAttribute: string;
        runtime: string;
        runtimeAttribute: string;
      }) => unknown, arg: {
        visual: string;
        visualAttribute: string;
        runtime: string;
        runtimeAttribute: string;
      }) => {
        Object.defineProperty(globalThis, 'window', {
          configurable: true,
          value: {}
        });
        // writable: later files in a single-thread run (frame-budget-guard, trail-bloom-clip) assign globalThis.document directly.
        Object.defineProperty(globalThis, 'document', {
          configurable: true,
          writable: true,
          value: {
            documentElement: {
              getAttribute: (name: string) => (
                name === arg.runtimeAttribute
                  ? JSON.stringify(runtimeDiagnosticsFromAttribute)
                  : name === arg.visualAttribute
                    ? JSON.stringify(visualDiagnosticsFromAttribute)
                    : null
              )
            }
          }
        });

        try {
          return pageFunction(arg);
        } finally {
          Object.defineProperty(globalThis, 'window', {
            configurable: true,
            value: originalWindow
          });
          Object.defineProperty(globalThis, 'document', {
            configurable: true,
            writable: true,
            value: originalDocument
          });
        }
      },
      waitForTimeout: async () => {}
    });
    expect(diagnosticsFromDom.visual).toMatchObject({
      revision: 7,
      board: {
        bounds: { left: 12, top: 20, right: 212, bottom: 220 }
      },
      runtime: {
        mode: 'play'
      }
    });
    expect(diagnosticsFromDom.runtime).toMatchObject({
      sceneInstanceId: 9,
      performance: {
        mode: 'full'
      },
      resources: {
        listenerCount: 4
      }
    });

    const verdicts = resolveEdgeLiveVerdicts({
      viewport: { width: 1440, height: 900 },
      board: {
        bounds: { left: 220, top: 160, right: 820, bottom: 760 },
        safeBounds: { left: 200, top: 140, right: 840, bottom: 780 }
      },
      hud: {
        bounds: { left: 18, top: 18, right: 150, bottom: 44 }
      },
      intentFeed: {
        bounds: { left: 860, top: 160, right: 1240, bottom: 620 },
        visible: true
      }
    });

    expect(verdicts.boardOverflow.pass).toBe(true);
    expect(verdicts.hudOverlap.pass).toBe(true);
    expect(verdicts.hudClip.pass).toBe(true);

    const overlapVerdicts = resolveEdgeLiveVerdicts({
      viewport: { width: 1440, height: 900 },
      board: {
        bounds: { left: 220, top: 160, right: 820, bottom: 760 },
        safeBounds: { left: 200, top: 140, right: 840, bottom: 780 }
      },
      hud: {
        bounds: { left: 760, top: 240, right: 980, bottom: 700 }
      },
      intentFeed: {
        bounds: { left: 760, top: 240, right: 980, bottom: 700 },
        visible: true
      }
    });

    expect(overlapVerdicts.boardOverflow.pass).toBe(true);
    expect(overlapVerdicts.hudOverlap.pass).toBe(false);
    expect(overlapVerdicts.hudClip.pass).toBe(true);

    const resetLaneHudVerdicts = resolveEdgeLiveVerdicts({
      viewport: { width: 1280, height: 720 },
      board: {
        bounds: { left: 392, top: 52, right: 888, bottom: 548 },
        safeBounds: { left: 0, top: 0, right: 1280, bottom: 720 }
      },
      hud: {
        bounds: { left: 14, top: 14, right: 1260, bottom: 40 }
      }
    });

    expect(resetLaneHudVerdicts.hudOverlap.pass).toBe(true);
    expect(resetLaneHudVerdicts.hudClip.pass).toBe(true);

    const resetLaneDiagnostics = {
      visual: {
        board: {
          bounds: { left: 220, top: 160, right: 820, bottom: 760 },
          safeBounds: { left: 200, top: 140, right: 840, bottom: 780 }
        },
        runtime: {
          mode: 'menu',
          trailLength: 12
        }
      }
    };

    expect(isResetLaneVisualDiagnostics(resetLaneDiagnostics.visual)).toBe(true);
    expect(isEdgeLiveDiagnosticsReady(resetLaneDiagnostics)).toBe(true);
    expect(isEdgeLiveDiagnosticsReady(resetLaneDiagnostics, { requireActiveTrail: true })).toBe(true);
    expect(hasHostedAttemptLifecycle(resetLaneDiagnostics)).toBe(false);
    expect(resolveEdgeLiveVerdicts(resetLaneDiagnostics.visual)).toMatchObject({
      boardOverflow: { pass: true },
      hudOverlap: { pass: true },
      hudClip: { pass: true }
    });

    expect(isEdgeLiveEndWindowRun('core-only-watch')).toBe(true);
    expect(isEdgeLiveEndWindowRun('core-only-cycle')).toBe(true);
    expect(isEdgeLiveEndWindowRun('core-only-play')).toBe(false);
    expect(isEdgeLiveEndWindowRun('core-only-watch-recovery')).toBe(true);
    expect(isEdgeLiveEndWindowRun('core-only-play-recovery')).toBe(false);
    expect(isRetriableEdgeLiveDiagnosticsReadError(new Error('Execution context was destroyed, most likely because of a navigation'))).toBe(true);
    expect(isRetriableEdgeLiveDiagnosticsReadError(new Error('deterministic hard failure'))).toBe(false);
    expect(isRetriableEdgeLiveCaptureError(new Error('Timed out waiting for a hosted watch arrival frame before clear-hold.'))).toBe(true);
    expect(isRetriableEdgeLiveCaptureError(new Error('Timed out waiting for clear-hold after hosted watch arrival.'))).toBe(true);
    expect(isRetriableEdgeLiveCaptureError(new Error('Timed out waiting for erase-wipe after hosted watch clear-hold.'))).toBe(true);
    expect(resolveEdgeLiveAttemptKey({
      runtime: {
        projection: {
          runId: 'scene-1-attempt-4',
          mazeId: 'maze-7c5',
          attemptNo: 4
        }
      }
    })).toBe('scene-1-attempt-4|maze-7c5|4');
    expect(resolveEdgeLiveArrivalProofState({
      attempt: {
        mode: 'watch',
        sequence: 'arrival',
        lifecyclePhase: 'active-watch',
        ritualPhase: 'none',
        elapsedMs: 12_040,
        presentationElapsedMs: 12_040,
        visualArrivalLatchMs: 12_160
      },
      arrival: {
        actorVisible: true,
        goalVisible: true,
        actorInsideExitRegion: true,
        settleProgress: 0.5,
        settleRemainingMs: 120,
        readyToClear: false,
        actorCenter: { x: 640, y: 360 },
        goalCenter: { x: 648, y: 356 },
        goalTileBounds: { left: 620, top: 330, right: 676, bottom: 386, width: 56, height: 56, centerX: 648, centerY: 358 },
        exitRegionBounds: { left: 630, top: 340, right: 666, bottom: 376, width: 36, height: 36, centerX: 648, centerY: 358 }
      }
    })).toMatchObject({
      mode: 'watch',
      sequence: 'arrival',
      lifecyclePhase: 'active-watch',
      actorInsideExitRegion: true,
      readyToClear: false,
      settleRemainingMs: 120
    });
    expect(isEdgeLiveArrivalProofCandidate({
      actorVisible: true,
      goalVisible: true,
      actorInsideExitRegion: false,
      lifecyclePhase: 'clear-hold',
      sequence: 'fade',
      readyToClear: true
    })).toBe(true);
    expect(isEdgeLiveArrivalProofPass({
      attempt: {
        lifecyclePhase: 'clear-hold'
      },
      arrival: {
        readyToClear: true,
        actorInsideExitRegion: false
      }
    })).toBe(true);
    expect(isEdgeLiveArrivalProofPass({
      attempt: {
        lifecyclePhase: 'active-watch'
      },
      arrival: {
        readyToClear: true,
        actorInsideExitRegion: false
      }
    })).toBe(false);

    let readAttempts = 0;
    const fakePage = {
      evaluate: async () => {
        readAttempts += 1;
        if (readAttempts === 1) {
          throw new Error('Execution context was destroyed, most likely because of a navigation');
        }

        return {
          visual: { board: { bounds: true, safeBounds: true }, runtime: { mode: 'menu', trailLength: 2 } },
          runtime: { mode: 'menu' }
        };
      },
      waitForTimeout: async () => {}
    };
    const diagnosticsAfterRetry = await readDiagnostics(fakePage, { retries: 2, retryDelayMs: 0 });
    expect(readAttempts).toBe(2);
    expect(diagnosticsAfterRetry.visual.runtime.mode).toBe('menu');
  }, 15_000);

  test('resolves proof-surface workflows for the reduced projection routes', async () => {
    const { resolveEdgeLiveWorkflow } = await loadEdgeLiveHelpers();

    const shellWorkflow = resolveEdgeLiveWorkflow('projection-proof-shell');
    const activeWorkflow = resolveEdgeLiveWorkflow('projection-proof-active');
    const watchPassWorkflow = resolveEdgeLiveWorkflow('watch-pass-preview');
    const watchPassSetupWorkflow = resolveEdgeLiveWorkflow('watch-pass-setup');

    expect(shellWorkflow).toMatchObject({
      runId: 'projection-proof-shell',
      viewportIds: ['phone-portrait', 'desktop']
    });
    expect(shellWorkflow.routes).toHaveLength(2);
    expect(shellWorkflow.routes[0].route).toContain('/proof-surfaces.html?surface=all');
    expect(shellWorkflow.routes[0].route).toContain('mode=all');
    expect(activeWorkflow.routes.map((route: { id: string }) => route.id)).toEqual([
      'active-building',
      'active-watching',
      'active-failed'
    ]);
    expect(watchPassWorkflow.routes.map((route: { id: string }) => route.id)).toEqual([
      'watch-pass-ios-full',
      'watch-pass-android-compact',
      'watch-pass-ios-private',
      'watch-pass-paywall-yearly'
    ]);
    expect(watchPassSetupWorkflow.routes.map((route: { id: string }) => route.id)).toEqual([
      'watch-pass-setup-snapshot',
      'watch-pass-setup-active-private',
      'watch-pass-setup-ambient-compact'
    ]);
    expect(resolveEdgeLiveWorkflow('play-mode-interactive')).toBeNull();
    expect(resolveEdgeLiveWorkflow('matrix-readiness-smoke')).toBeNull();
  }, 15_000);

  test('summarizes interactive state and resolves movement keys from trail deltas', async () => {
    const {
      prioritizeMovementCandidates,
      resolvePlayMarkerStyleVerdict,
      resolvePlayModeMovementKeyFromTrail,
      resolveRestartTrailResetVerdict,
      sampleScreenshotMarkerPixels,
      summarizeEdgeLiveInteractiveState
    } = await loadEdgeLiveHelpers();

    expect(resolvePlayModeMovementKeyFromTrail({ currentIndex: 4, nextIndex: 5 }, 4)).toBe('ArrowRight');
    expect(resolvePlayModeMovementKeyFromTrail({ currentIndex: 4, nextIndex: 8 }, 4)).toBe('ArrowDown');
    expect(resolvePlayModeMovementKeyFromTrail({ currentIndex: 12, nextIndex: 62 })).toBe('ArrowDown');
    expect(resolvePlayModeMovementKeyFromTrail({ currentIndex: 62, nextIndex: 12 })).toBe('ArrowUp');
    expect(resolvePlayModeMovementKeyFromTrail({ currentIndex: 4, nextIndex: 4 }, 4)).toBeNull();
    expect(prioritizeMovementCandidates({
      trail: {
        currentIndex: 12,
        nextIndex: 13
      }
    }, {
      kind: 'keyboard'
    }, ['ArrowUp', 'ArrowRight', 'ArrowDown', 'ArrowLeft'])).toEqual([
      'ArrowRight',
      'ArrowUp',
      'ArrowDown',
      'ArrowLeft'
    ]);
    expect(prioritizeMovementCandidates({
      trail: {
        currentIndex: 12,
        nextIndex: 62
      }
    }, {
      kind: 'touch'
    }, ['move_up', 'move_right', 'move_down', 'move_left'])).toEqual([
      'move_down',
      'move_up',
      'move_right',
      'move_left'
    ]);

    expect(summarizeEdgeLiveInteractiveState({
      runtime: {
        input: {
          acceptedCount: 4,
          droppedCount: 1,
          mergedCount: 2,
          queueDepth: 0,
          maxQueueDepth: 2,
          lastDroppedReason: 'queue_merged'
        },
        telemetry: {
          summary: {
            mode: 'play',
            eventCounts: {
              control_used: 3
            },
            playMetrics: {
              controlUsedByControl: {
                keyboard: 2,
                touch: 0,
                restart: 0,
                pause: 1,
                toggle_thoughts: 0
              },
              controlUsedByAction: {
                move: 2,
                pause: 1,
                restart: 0,
                toggle_thoughts: 0
              },
              watchToPlaySwitchCount: 1
            }
          }
        },
        surface: {
          mode: 'play',
          overlay: 'pause'
        },
        resources: {
          trailSegmentCap: 16,
          trailSegmentCount: 7
        },
        projection: {
          mode: 'play',
          state: 'watching',
          progressPct: 28,
          riskLevel: 'medium',
          miniMapHash: 'abc123',
          elapsedMs: 1200
        },
        feed: {
          signature: 'intent|1',
          step: 4,
          changeCount: 2,
          visibleEntryCount: 2
        },
        play: {
          board: {
            tileSize: 7
          },
          markerStyle: {
            goalCoreColor: 0xff263f,
            goalEdgeColor: 0xd81b2a,
            playerCoreColor: 0x36ff7d,
            playerCoreRadius: 2.38,
            playerHaloColor: 0x00b84a,
            playerHaloRadius: 3.22
          },
          goal: {
            x: 44,
            y: 1,
            screenX: 332,
            screenY: 258
          }
        }
      },
      visual: {
        markerStyle: {
          goalCoreColor: 0xff263f,
          goalEdgeColor: 0xd81b2a,
          playerCoreColor: 0x36ff7d,
          playerCoreRadius: 2.38,
          playerHaloColor: 0x00b84a,
          playerHaloRadius: 3.22
        },
        intentFeed: {
          visible: true,
          compact: true,
          statusVisible: true,
          statusText: 'Gate timing ahead',
          quickThoughtCount: 1,
          onboardingVisible: false,
          onboardingLabel: null,
          riskVisible: true,
          nextRiskLabel: 'Next risk: gate timing ahead'
        },
        trail: {
          currentIndex: 9,
          nextIndex: 10,
          progress: 0.45,
          cue: 'moving'
        }
      }
    })).toMatchObject({
      mode: 'play',
      overlay: 'pause',
      controlUsedCount: 3,
      input: {
        mergedCount: 2
      },
      resources: {
        trailSegmentCap: 16,
        trailSegmentCount: 7
      },
      playBoard: {
        tileSize: 7
      },
      markerStyle: {
        goalCoreColor: 0xff263f,
        goalEdgeColor: 0xd81b2a,
        playerCoreColor: 0x36ff7d,
        playerHaloColor: 0x00b84a
      },
      goal: {
        x: 44,
        y: 1,
        screenX: 332,
        screenY: 258
      },
      hud: {
        statusText: 'Gate timing ahead'
      },
      controlUsedBreakdown: {
        keyboard: 2
      },
      watchToPlaySwitchCount: 1,
      projection: {
        state: 'watching'
      },
      trail: {
        nextIndex: 10
      }
    });
    expect(typeof sampleScreenshotMarkerPixels).toBe('function');

    expect(resolvePlayMarkerStyleVerdict(summarizeEdgeLiveInteractiveState({
      runtime: {
        surface: {
          mode: 'play',
          overlay: 'none'
        },
        play: {
          board: {
            tileSize: 7
          },
          markerStyle: {
            goalCoreColor: 0xff263f,
            goalEdgeColor: 0xd81b2a,
            playerCoreColor: 0x36ff7d,
            playerCoreRadius: 2.38,
            playerHaloColor: 0x00b84a,
            playerHaloRadius: 3.22
          }
        },
        telemetry: {
          summary: {
            eventCounts: {}
          }
        }
      }
    }))).toMatchObject({
      pass: true,
      colorMatches: true,
      radiusFitsTile: true
    });

    expect(resolvePlayMarkerStyleVerdict(summarizeEdgeLiveInteractiveState({
      runtime: {
        surface: {
          mode: 'play',
          overlay: 'none'
        },
        play: {
          board: {
            tileSize: 7
          },
          markerStyle: {
            goalCoreColor: 0xffffff,
            goalEdgeColor: 0xd81b2a,
            playerCoreColor: 0x000000,
            playerCoreRadius: 4.5,
            playerHaloColor: 0xffffff,
            playerHaloRadius: 4.1
          }
        },
        telemetry: {
          summary: {
            eventCounts: {}
          }
        }
      }
    }))).toMatchObject({
      pass: false,
      colorMatches: false,
      radiusFitsTile: false
    });

    expect(summarizeEdgeLiveInteractiveState({
      runtime: {
        surface: {
          mode: 'play',
          overlay: 'none'
        },
        telemetry: {
          summary: {
            eventCounts: {}
          }
        },
        player: {
          x: 2,
          y: 3
        }
      }
    })).toMatchObject({
      mode: 'play',
      overlay: 'none',
      projection: null,
      player: {
        x: 2,
        y: 3
      }
    });

    expect(summarizeEdgeLiveInteractiveState({
      runtime: {
        surface: {
          mode: 'play',
          overlay: 'none'
        },
        play: {
          player: {
            x: 4,
            y: 5,
            screenX: 144,
            screenY: 176
          }
        },
        telemetry: {
          summary: {
            eventCounts: {}
          }
        }
      }
    })).toMatchObject({
      mode: 'play',
      player: {
        x: 4,
        y: 5,
        screenX: 144,
        screenY: 176
      }
    });

    expect(resolveRestartTrailResetVerdict([
      {
        id: 'restart',
        before: {
          resources: {
            trailSegmentCount: 7
          }
        },
        after: {
          resources: {
            trailSegmentCount: 1
          }
        }
      }
    ])).toEqual({
      pass: true,
      applicable: true,
      beforeTrailSegmentCount: 7,
      afterTrailSegmentCount: 1
    });

    expect(resolveRestartTrailResetVerdict([
      {
        id: 'restart',
        before: {
          resources: {
            trailSegmentCount: 7
          }
        },
        after: {
          resources: {
            trailSegmentCount: 4
          }
        }
      }
    ])).toEqual({
      pass: false,
      applicable: true,
      beforeTrailSegmentCount: 7,
      afterTrailSegmentCount: 4
    });

    expect(resolveRestartTrailResetVerdict([])).toEqual({
      pass: true,
      applicable: false,
      beforeTrailSegmentCount: null,
      afterTrailSegmentCount: null
    });
  }, 15_000);

  test('proves the mobile touch chrome uses one top-right pause action, centered status, bottom D-pad, and centered compass', async () => {
    const {
      resolveInteractivePlayReadiness,
      resolvePlayTouchChromeVerdict,
      resolveTouchControlPoint
    } = await loadEdgeLiveHelpers();

    const passingVerdict = resolvePlayTouchChromeVerdict({
      visual: {
        viewport: { width: 390, height: 844 },
        board: {
          bounds: { left: 24, top: 251, right: 367, bottom: 594, width: 343, height: 343 }
        },
        hud: {
          timerBounds: { left: 139, top: 10, right: 251, bottom: 48, width: 112, height: 38, centerX: 195, centerY: 29 },
          arrowBounds: { left: 179, top: 719, right: 211, bottom: 751, width: 32, height: 32, centerX: 195, centerY: 735 }
        },
        touchControls: {
          controls: {
            pause: { left: 272, top: 8, right: 354, bottom: 46, width: 82, height: 38, centerX: 313, centerY: 27 },
            restart_attempt: { left: -10000, top: -10000, right: -10000, bottom: -10000, width: 0, height: 0, centerX: -10000, centerY: -10000 },
            toggle_thoughts: null,
            move_up: { left: 163, top: 636, right: 227, bottom: 700, width: 64, height: 64, centerX: 195, centerY: 668 },
            move_left: { left: 96, top: 703, right: 160, bottom: 767, width: 64, height: 64, centerX: 128, centerY: 735 },
            move_right: { left: 230, top: 703, right: 294, bottom: 767, width: 64, height: 64, centerX: 262, centerY: 735 },
            move_down: { left: 163, top: 770, right: 227, bottom: 834, width: 64, height: 64, centerX: 195, centerY: 802 }
          }
        }
      }
    });

    expect(passingVerdict).toMatchObject({
      pass: true,
      topActionBar: true,
      bottomDpad: true,
      compass: true
    });

    expect(resolveTouchControlPoint({
      viewport: { width: 390, height: 844 },
      diagnostics: {
        visual: {
          touchControls: {
            controls: {
              move_up: { left: 171, top: 535, right: 220, bottom: 584, width: 49, height: 49, centerX: 195.5, centerY: 559.5 }
            }
          }
        }
      },
      control: 'move_up'
    })).toEqual({ x: 195.5, y: 559.5 });

    expect(resolveInteractivePlayReadiness({
      surface: { mode: 'play' },
      play: { lifecycle: { inputLocked: true, playerVisible: false, trailVisible: false } }
    })).toBe(false);
    expect(resolveInteractivePlayReadiness({
      surface: { mode: 'play' },
      play: { lifecycle: { inputLocked: false, playerVisible: true, trailVisible: true } }
    })).toBe(true);

    const failingVerdict = resolvePlayTouchChromeVerdict({
      visual: {
        viewport: { width: 390, height: 844 },
        board: {
          bounds: { left: 24, top: 251, right: 367, bottom: 594, width: 343, height: 343 }
        },
        hud: {
          timerBounds: { left: 14, top: 14, right: 78, bottom: 36, width: 64, height: 22, centerX: 46, centerY: 25 },
          arrowBounds: { left: 250, top: 20, right: 286, bottom: 56, width: 36, height: 36 }
        },
        touchControls: {
          controls: {
            pause: { left: 14, top: 686, right: 102, bottom: 730, width: 88, height: 44, centerX: 58, centerY: 708 },
            restart_attempt: { left: -10000, top: -10000, right: -10000, bottom: -10000, width: 0, height: 0, centerX: -10000, centerY: -10000 },
            toggle_thoughts: { left: 288, top: 686, right: 376, bottom: 730, width: 88, height: 44, centerX: 332, centerY: 708 },
            move_up: { left: 151, top: 742, right: 239, bottom: 786, width: 88, height: 44, centerX: 195, centerY: 764 },
            move_left: { left: 14, top: 742, right: 102, bottom: 786, width: 88, height: 44, centerX: 58, centerY: 764 },
            move_right: { left: 288, top: 742, right: 376, bottom: 786, width: 88, height: 44, centerX: 332, centerY: 764 },
            move_down: { left: 151, top: 798, right: 239, bottom: 842, width: 88, height: 44, centerX: 195, centerY: 820 }
          }
        }
      }
    });

    expect(failingVerdict).toMatchObject({
      pass: false,
      topActionBar: false,
      compass: false
    });
  }, 15_000);

  test('aggregates business receipts from captured telemetry events', async () => {
    const { buildEdgeLiveReceiptFromCaptures } = await loadEdgeLiveHelpers();

    const receipt = buildEdgeLiveReceiptFromCaptures({
      runId: 'business-kpis-smoke',
      toggles: {
        pacing: '0.8x',
        thoughtDensity: 'richer',
        failCardTiming: '1.3s',
        memoryBeat: 'on',
        trapTelegraph: 'baseline'
      },
      captures: [
        {
          secondLoad: {
            telemetry: {
              events: [
                {
                  eventId: 'evt-1',
                  kind: 'paywall_viewed',
                  runId: 'business-kpis-smoke',
                  createdAt: '2026-04-18T12:00:00.000Z',
                  elapsedMs: 0,
                  privacyMode: 'compact',
                  mode: 'watch',
                  payload: { entryPoint: 'watch-pass-preview', ctaLabel: 'Watch Pass preview', sourceCta: 'watch-pass-preview' }
                },
                {
                  eventId: 'evt-1b',
                  kind: 'plan_selected',
                  runId: 'business-kpis-smoke',
                  createdAt: '2026-04-18T12:00:00.500Z',
                  elapsedMs: 500,
                  privacyMode: 'compact',
                  mode: 'play',
                  payload: { planId: 'yearly', sourceCta: 'watch-pass-preview', emphasis: 'emphasized' }
                },
                {
                  eventId: 'evt-2',
                  kind: 'widget_configured',
                  runId: 'business-kpis-smoke',
                  createdAt: '2026-04-18T12:00:01.000Z',
                  elapsedMs: 1000,
                  mode: 'play',
                  payload: { surface: 'android-widget', placement: 'preview-shell' }
                }
              ]
            }
          },
          lifecycle: {
            telemetry: {
              events: [
                {
                  eventId: 'evt-3',
                  kind: 'live_activity_started',
                  runId: 'business-kpis-smoke',
                  createdAt: '2026-04-18T12:00:02.000Z',
                  elapsedMs: 2000,
                  mode: 'play',
                  payload: { surface: 'ios-active-run', placement: 'preview-shell' }
                },
                {
                  eventId: 'evt-4',
                  kind: 'control_used',
                  runId: 'business-kpis-smoke',
                  createdAt: '2026-04-18T12:00:02.400Z',
                  elapsedMs: 2400,
                  mode: 'play',
                  payload: { control: 'keyboard', source: 'play-shell' }
                }
              ]
            }
          }
        }
      ]
    });

    expect(receipt.eventCount).toBe(5);
    expect(receipt.eventCounts.paywall_viewed).toBe(1);
    expect(receipt.eventCounts.plan_selected).toBe(1);
    expect(receipt.eventCounts.widget_configured).toBe(1);
    expect(receipt.eventCounts.live_activity_started).toBe(1);
    expect(receipt.eventCounts.control_used).toBe(1);
    expect(receipt.mode).toBe('play');
    expect(receipt.sourceCta).toBe('watch-pass-preview');
    expect(receipt.sourceCtas).toEqual(['watch-pass-preview']);
    expect(receipt.planIds).toEqual(['yearly']);
    expect(receipt.kpis.widgetAttachRate).toBe(1);
    expect(receipt.kpis.widget_attach_rate).toBe(1);
    expect(receipt.kpis.controlUsedCount).toBe(1);
    expect(receipt.kpis.control_used_count).toBe(1);
    expect(receipt.kpis.liveActivityStartRate).toBe(1);
    expect(receipt.kpis.live_activity_start_rate).toBe(1);
    expect(receipt.kpis.paywallViewToPlanSelectRate).toBe(1);
    expect(receipt.kpis.paywall_view_to_plan_select).toBe(1);
    expect(receipt.kpis.paywallViewToPurchaseCompletedRate).toBe(0);
    expect(receipt.kpis.paywall_view_to_purchase_completed).toBe(0);
  }, 15_000);

  test('builds a proof-shell failure artifact for a 404 capture', async () => {
    const { buildProofSurfaceFailureArtifact } = await loadEdgeLiveHelpers();

    const artifact = buildProofSurfaceFailureArtifact({
      error: Object.assign(new Error('Proof-shell 404 detected while capturing watch-pass-ios-full on phone-portrait during first-load: http://127.0.0.1:4173/favicon.ico'), {
        code: 'EDGE_LIVE_PROOF_404'
      }),
      workflowId: 'watch-pass-preview',
      routeDefinition: {
        id: 'watch-pass-ios-full',
        label: 'Watch Pass iOS full',
        route: '/watch-pass-preview.html?platform=ios&privacy=full&thoughtDensity=richer&pacingPreset=balanced'
      },
      viewport: {
        id: 'phone-portrait',
        label: 'Phone Portrait',
        width: 390,
        height: 844
      },
      url: 'http://127.0.0.1:4173/watch-pass-preview.html?platform=ios&privacy=full&thoughtDensity=richer&pacingPreset=balanced',
      stage: 'first-load',
      httpFailures: [
        {
          stage: 'first-load',
          status: 404,
          method: 'GET',
          resourceType: 'other',
          url: 'http://127.0.0.1:4173/favicon.ico'
        }
      ],
      consoleMessages: [
        {
          type: 'error',
          text: 'Failed to load resource: the server responded with a status of 404 (Not Found)'
        }
      ],
      runDir: 'tmp/captures/mazer-edge-live/watch-pass-preview',
      metadataPath: 'tmp/captures/mazer-edge-live/watch-pass-preview/metadata/watch-pass-ios-full-phone-portrait.failure.json',
      screenshotPath: 'tmp/captures/mazer-edge-live/watch-pass-preview/screenshots/watch-pass-ios-full-phone-portrait.failure.png'
    });

    expect(artifact.workflowId).toBe('watch-pass-preview');
    expect(artifact.failure.code).toBe('EDGE_LIVE_PROOF_404');
    expect(artifact.httpFailures).toHaveLength(1);
    expect(artifact.files.metadata).toBe('metadata/watch-pass-ios-full-phone-portrait.failure.json');
    expect(artifact.files.screenshot).toBe('screenshots/watch-pass-ios-full-phone-portrait.failure.png');
  }, 15_000);
});
