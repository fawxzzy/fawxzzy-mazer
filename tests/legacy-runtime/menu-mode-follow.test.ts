import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import { LEGACY_GAME_MODES } from '../../src/legacy-runtime/legacyGameModes';
import {
  LEGACY_GAME_MODE_PROGRESSION_TRACKS,
  LEGACY_LAST_PLAYED_GAME_MODE_STORAGE_KEY,
  readLegacyLastPlayedGameMode,
  resolveLegacyGameModeProgressionTrackId,
  resolveLegacyMenuFollowTrack,
  writeLegacyLastPlayedGameMode
} from '../../src/legacy-runtime/legacyMenuModeFollow';
import { createEmptyLegacyProgressionState } from '../../src/legacy-runtime/legacyProgression';

// 2026-12-01 (Zac): the main menu reflects the last-played game mode at the player's current level.
const memory = () => {
  const values = new Map<string, string>();
  const writes: string[] = [];
  return {
    values,
    writes,
    storage: {
      getItem: (key: string) => values.get(key) ?? null,
      setItem: (key: string, value: string) => { writes.push(key); values.set(key, value); }
    }
  };
};

describe('menu mode follow seam', () => {
  it('maps every registered mode to a progression track (Endless = the player ladder)', () => {
    expect(Object.keys(LEGACY_GAME_MODE_PROGRESSION_TRACKS).sort()).toEqual(LEGACY_GAME_MODES.map((mode) => mode.id).sort());
    expect(resolveLegacyGameModeProgressionTrackId('endless')).toBe('player');
    const state = createEmptyLegacyProgressionState();
    expect(resolveLegacyMenuFollowTrack(state)).toBe(state.tracks.player);
    expect(resolveLegacyMenuFollowTrack(state, 'endless')).toBe(state.tracks.player);
  });

  it('reads Endless when nothing, an unknown id, or a throwing storage is there', () => {
    expect(readLegacyLastPlayedGameMode(null)).toBe('endless');
    expect(readLegacyLastPlayedGameMode(memory().storage)).toBe('endless');
    const m = memory();
    m.values.set(LEGACY_LAST_PLAYED_GAME_MODE_STORAGE_KEY, 'hazards');
    expect(readLegacyLastPlayedGameMode(m.storage)).toBe('endless');
    expect(readLegacyLastPlayedGameMode({ getItem: () => { throw new Error('denied'); } })).toBe('endless');
  });

  it('writes the mode once and only when it changed; a throwing storage is ignored', () => {
    const m = memory();
    writeLegacyLastPlayedGameMode(m.storage, 'endless');
    writeLegacyLastPlayedGameMode(m.storage, 'endless');
    expect(m.values.get(LEGACY_LAST_PLAYED_GAME_MODE_STORAGE_KEY)).toBe('endless');
    expect(m.writes).toEqual([LEGACY_LAST_PLAYED_GAME_MODE_STORAGE_KEY]);
    expect(readLegacyLastPlayedGameMode(m.storage)).toBe('endless');
    expect(() => writeLegacyLastPlayedGameMode({
      getItem: () => null,
      setItem: () => { throw new Error('quota'); }
    }, 'endless')).not.toThrow();
    expect(() => writeLegacyLastPlayedGameMode(undefined, 'endless')).not.toThrow();
  });
});

// MenuScene wiring: a run start records its mode (never in Level Preview); the menu reads it when the demo starts.
describe('MenuScene last-played wiring', () => {
  const scene = readFileSync(resolve(process.cwd(), 'src/scenes/MenuScene.ts'), 'utf8').replace(/\r\n/g, '\n');
  const body = (signature: string, length: number): string => {
    const start = scene.indexOf(signature);
    expect(start).toBeGreaterThan(0);
    return scene.slice(start, start + length);
  };

  it('startPlayMode records the mode after the access check; Level Preview never writes', () => {
    const start = body('private startPlayMode(): void {', 400);
    expect(start.indexOf('this.recordLegacyLastPlayedGameMode();')).toBeGreaterThan(start.indexOf('if (!this.hasLegacyPlayAccess()) {'));
    const record = body('private recordLegacyLastPlayedGameMode(): void {', 400);
    expect(record).toContain('if (this.levelPreviewLevel !== null) {\n      return;\n    }');
    expect(record).toContain('writeLegacyLastPlayedGameMode(this.resolveLegacyLastPlayedGameModeStorage(), this.runGameModeId);');
  });

  it('the mode-select pick only sets the in-memory run mode (the sheet region writes nothing)', () => {
    const pick = body('private startModeSelectItem(item: LegacyModeSelectItem): void {', 600);
    expect(pick).toContain('this.runGameModeId = isLegacyGameModeId(item.id) ? item.id : LEGACY_DEFAULT_GAME_MODE_ID;');
    expect(pick).not.toContain('writeLegacyLastPlayedGameMode');
  });

  it('the demo session follows the stored last-played mode and restarts on every return to the menu', () => {
    const apply = body('private applyLegacyMenuDemoSessionTo(state: LegacyProgressionState): LegacyProgressionState {', 600);
    expect(apply).toContain('readLegacyLastPlayedGameMode(this.resolveLegacyLastPlayedGameModeStorage())');
    const enter = body('private enterMenuMode(): void {', 4000);
    expect(enter).toContain('this.menuDemoSession = null;\n    this.progressionState = this.applyLegacyMenuDemoSessionTo(this.progressionState);');
  });
});
