/**
 * Host for the reusable in-flow notice (src/ui/notice/inFlowNotice.ts): loads the DOM module on first use, keeps at
 * most one notice up (a new one replaces the old), and closes it on scene shutdown. Pure glue, no copy; the scene
 * passes the props. Never in the boot bundle: the import is dynamic.
 */
import type { InFlowNoticeHandle, InFlowNoticeProps } from '../ui/notice/inFlowNotice';
import { resolveTextCardYield, type TextCardRect } from '../render/textCardPlacement';

export interface LegacyInFlowNoticeHostDeps {
  readonly loadMount?: () => Promise<{ mountInFlowNotice: (props: InFlowNoticeProps) => InFlowNoticeHandle }>;
}

export interface LegacyInFlowNoticeHost {
  /** Shows `props` (replacing any open notice). `key` names it so `close(key)` only closes that one. */
  show(key: string, props: InFlowNoticeProps): void;
  /** Closes the open notice; with a key, only if it is that one. */
  close(key?: string): void;
  /** Open or still loading its chunk. */
  isOpen(key?: string): boolean;
  /** Mounted (on the page), not just asked for; optional so a test double may leave it out (then isOpen stands in). */
  isShown?(key?: string): boolean;
  /** Recolours the open notice with this key to a shard tone (cards shown with iconShardTone; others ignore it). */
  setShardTone?(key: string, tone: number): void;
  /** Hides the open notice (and any shown while hidden) without closing it, e.g. while a pause or the Guide is up. */
  setHidden(hidden: boolean): void;
  /**
   * Once per frame with the player's screen rect (null = unknown): the open notice dims while the player is under it or
   * about to be, and returns when the player leaves (resolveTextCardYield). Optional so a test double may leave it out.
   */
  yieldTo?(player: TextCardRect | null): void;
  destroy(): void;
}

export const createLegacyInFlowNoticeHost = (deps: LegacyInFlowNoticeHostDeps = {}): LegacyInFlowNoticeHost => {
  const loadMount = deps.loadMount ?? (() => import('../ui/notice/inFlowNotice'));
  let current: { key: string; handle: InFlowNoticeHandle } | null = null;
  let pendingKey: string | null = null;
  let token = 0;
  let destroyed = false;
  let hidden = false;
  /** True while the open notice is dimmed because the player is under it (reset whenever the notice changes). */
  let yielding = false;

  const close = (key?: string): void => {
    // A keyless close drops a pending show too (2026-12-01): the shard unlock card, asked for in the same frame a
    // first-time card took the screen, otherwise mounted after the hold closed "everything" and the two stacked.
    if (pendingKey !== null && (key === undefined || pendingKey === key)) {
      pendingKey = null;
      token += 1;
    }
    if (current === null || (key !== undefined && current.key !== key)) return;
    const open = current;
    current = null;
    yielding = false;
    open.handle.close('closed');
  };

  return {
    show: (key, props) => {
      if (destroyed) return;
      const mine = ++token;
      pendingKey = key;
      void loadMount().then(({ mountInFlowNotice }) => {
        if (destroyed || mine !== token) return;
        pendingKey = null;
        if (current !== null) {
          const old = current;
          current = null;
          old.handle.close('replaced');
        }
        yielding = false;
        const handle = mountInFlowNotice({
          ...props,
          onDismiss: (reason) => {
            if (current?.handle === handle) {
              current = null;
              yielding = false;
            }
            props.onDismiss?.(reason);
          }
        });
        current = { key, handle };
        if (hidden) handle.setHidden(true);
      }).catch(() => {
        // A chunk that fails to load drops the notice; the game never depends on it.
        if (mine === token) pendingKey = null;
      });
    },
    close,
    isOpen: (key) => (current !== null && (key === undefined || current.key === key)) || (pendingKey !== null && (key === undefined || pendingKey === key)),
    isShown: (key) => current !== null && (key === undefined || current.key === key),
    setShardTone: (key, tone) => {
      if (current !== null && current.key === key) current.handle.setShardTone?.(tone);
    },
    setHidden: (next) => {
      if (next === hidden) return;
      hidden = next;
      current?.handle.setHidden(next);
    },
    yieldTo: (player) => {
      if (current === null || hidden) return;
      const { handle } = current;
      const next = resolveTextCardYield(handle.rect?.() ?? null, player, yielding);
      if (next === yielding) return;
      yielding = next;
      handle.setYielding?.(next);
    },
    destroy: () => {
      destroyed = true;
      token += 1;
      pendingKey = null;
      close();
    }
  };
};
