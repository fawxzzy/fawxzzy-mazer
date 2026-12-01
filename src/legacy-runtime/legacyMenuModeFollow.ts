/**
 * The main menu follows the last-played game mode at its current level (Zac, 2026-12-01: "the main menu [should be]
 * reflective of the current or last selected game mode loading up at the player's current level on app boot then
 * progressing from there. When we add other game modes the main menu will reflect this based on last played").
 *
 * One seam, two parts:
 * - which progression track a mode's ladder lives on (`resolveLegacyGameModeProgressionTrackId`): the menu demo starts
 *   on that track's level each app open (legacyMenuDemoSession.ts) and climbs from there in memory only;
 * - the last-played mode id, kept per account scope through an injected storage (`read`/`writeLegacyLastPlayedGameMode`).
 *   Only the start of a player's run writes it (the mode picked in the mode-select sheet); the demo never does, and
 *   the scene skips the write in Level Preview, so a preview never writes the device.
 *
 * Today there is one mode (`endless`, the player track), so the menu shows the player's own level. A new mode adds a
 * row to `LEGACY_GAME_MODE_PROGRESSION_TRACKS` (the type makes it required) and nothing else here changes. Unknown,
 * missing or unreadable stored values are Endless (legacyGameModes.ts `resolveLegacyGameMode`). Pure apart from the
 * injected storage: no Phaser, no DOM, no network.
 */
import { LEGACY_DEFAULT_GAME_MODE_ID, resolveLegacyGameMode, type LegacyGameModeId } from './legacyGameModes';
import type { LegacyProgressionState, LegacyProgressionTrack, LegacyProgressionTrackId } from './legacyProgression';

/**
 * Storage key of the last-played mode id: the global (not mode-scoped) key reserved in the game-modes contract
 * section 12. Auth-scoped by the scene like the other per-account keys.
 */
export const LEGACY_LAST_PLAYED_GAME_MODE_STORAGE_KEY = 'mazer.last-mode.v1';

/** The progression track each registered mode's ladder lives on. Endless is today's player ladder. */
export const LEGACY_GAME_MODE_PROGRESSION_TRACKS: Readonly<Record<LegacyGameModeId, LegacyProgressionTrackId>> = Object.freeze({
  endless: 'player'
});

export const resolveLegacyGameModeProgressionTrackId = (modeId: LegacyGameModeId): LegacyProgressionTrackId => (
  LEGACY_GAME_MODE_PROGRESSION_TRACKS[resolveLegacyGameMode(modeId).id]
);

/** The track the menu demo follows for this mode (its current level, rank and colour tier). */
export const resolveLegacyMenuFollowTrack = (
  state: Pick<LegacyProgressionState, 'tracks'>,
  modeId: LegacyGameModeId = LEGACY_DEFAULT_GAME_MODE_ID
): LegacyProgressionTrack => state.tracks[resolveLegacyGameModeProgressionTrackId(modeId)];

type LastPlayedReader = Pick<Storage, 'getItem'>;
type LastPlayedWriter = Pick<Storage, 'getItem' | 'setItem'>;

/** The last-played mode; Endless when nothing (or nothing registered) is stored, or storage throws. */
export const readLegacyLastPlayedGameMode = (storage: LastPlayedReader | null | undefined): LegacyGameModeId => {
  try {
    return resolveLegacyGameMode(storage?.getItem(LEGACY_LAST_PLAYED_GAME_MODE_STORAGE_KEY) ?? null).id;
  } catch {
    return LEGACY_DEFAULT_GAME_MODE_ID;
  }
};

/** Records the mode a run was started in. Writes only when it changed; a throwing storage is ignored. */
export const writeLegacyLastPlayedGameMode = (
  storage: LastPlayedWriter | null | undefined,
  modeId: LegacyGameModeId
): void => {
  const id = resolveLegacyGameMode(modeId).id;
  try {
    if (!storage || storage.getItem(LEGACY_LAST_PLAYED_GAME_MODE_STORAGE_KEY) === id) {
      return;
    }
    storage.setItem(LEGACY_LAST_PLAYED_GAME_MODE_STORAGE_KEY, id);
  } catch {
    // Private mode or a full quota: the menu falls back to Endless next open.
  }
};
