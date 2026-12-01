/**
 * "Star unlocked" notice seen flag (2026-12-01, Zac: "the goal is open notice pops up in every level").
 *
 * The unlock notice is a one-time lesson: once a player has seen it, the burst and the open star say the rest. The
 * flag is device-local (one key, no auth scope): `mazer.shard.unlock-notice.seen.v1` = "1".
 *
 * - Storage is injected and must be the scene's storage, so Level Preview (its in-memory sandbox) never writes the
 *   real device record, and a menu or demo context that passes no storage writes nothing at all.
 * - Missing, corrupt or throwing storage falls back to an in-memory flag and never throws: the notice then shows once
 *   per session instead of once per device.
 * - Reset level and new levels do not clear it; nothing in play does.
 */
export const SHARD_UNLOCK_NOTICE_SEEN_KEY = 'mazer.shard.unlock-notice.seen.v1';

export type ShardNoticeStorage = Pick<Storage, 'getItem' | 'setItem'>;

export interface LegacyShardUnlockNoticeStore {
  isSeen(): boolean;
  markSeen(): void;
}

export const createLegacyShardUnlockNoticeStore = (
  storage: () => ShardNoticeStorage | null | undefined
): LegacyShardUnlockNoticeStore => {
  let memorySeen = false;
  return {
    isSeen(): boolean {
      if (memorySeen) return true;
      try {
        return storage()?.getItem(SHARD_UNLOCK_NOTICE_SEEN_KEY) === '1';
      } catch {
        return false;
      }
    },
    markSeen(): void {
      memorySeen = true;
      try {
        storage()?.setItem(SHARD_UNLOCK_NOTICE_SEEN_KEY, '1');
      } catch {
        // Memory keeps it for this session.
      }
    }
  };
};
