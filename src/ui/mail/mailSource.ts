import type { MailCaseMessage, MailSeenState, MailUpdateEntry } from './mailTypes';
import { addMailCleared, readMailCleared } from './mailClearedStorage';
import { markUpdateSeen } from './mailUnread';
import { readMailSeen, writeMailSeen } from './mailSeenStorage';

/**
 * The ONE thing the Menu hook and the Mail sheet talk to (MAZER-MSG-003): the update catalog (loaded lazily, never
 * imported statically), the seen marker and the cleared set, both per account (guests: per device) and both read through
 * try/catch storage with an in-memory fallback. Cases (Help) plug in later through `listCaseMessages`; today it is empty.
 *
 * `getScope` is asked on every read, so signing in or out changes whose marker is used without rebuilding the source.
 */
export interface MailSource {
  /** The whole catalog compiled into this build, newest first. Rejects when the catalog chunk cannot load (offline). */
  listUpdates(): Promise<readonly MailUpdateEntry[]>;
  /** Case messages (Help). Empty until MAZER-MSG-005. */
  listCaseMessages(): Promise<readonly MailCaseMessage[]>;
  getSeen(): MailSeenState;
  saveSeen(next: MailSeenState): MailSeenState;
  getCleared(): ReadonlySet<string>;
  /** Hides these updates on this device for good, and counts them seen. Returns the new cleared set. */
  clearUpdates(ids: readonly string[]): ReadonlySet<string>;
}

export interface MailSourceOptions {
  /** Account id for a signed-in player, null for a guest. */
  readonly getScope: () => string | null;
  /** Loads the catalog; the real one is a dynamic import of bundledUpdateCatalog (a test passes a fake). */
  readonly loadCatalog: () => Promise<readonly MailUpdateEntry[]>;
  readonly listCaseMessages?: () => Promise<readonly MailCaseMessage[]>;
}

export const createMailSource = (options: MailSourceOptions): MailSource => {
  let catalog: readonly MailUpdateEntry[] | null = null;
  let pending: Promise<readonly MailUpdateEntry[]> | null = null;
  const scope = (): string | null => {
    try {
      return options.getScope();
    } catch {
      return null;
    }
  };
  return {
    clearUpdates: (ids) => {
      const cleared = addMailCleared(scope(), ids);
      // A cleared update also counts as seen, so it can never come back as unread.
      let seen = readMailSeen(scope());
      for (const id of ids) {
        seen = markUpdateSeen(seen, id);
      }
      writeMailSeen(scope(), seen);
      return cleared;
    },
    getCleared: () => readMailCleared(scope()),
    getSeen: () => readMailSeen(scope()),
    listCaseMessages: () => (options.listCaseMessages ? options.listCaseMessages() : Promise.resolve([])),
    listUpdates: () => {
      if (catalog !== null) {
        return Promise.resolve(catalog);
      }
      // One load at a time; a rejection is NOT cached, so reopening Mail tries again.
      pending ??= options.loadCatalog().then((loaded) => {
        catalog = loaded;
        return loaded;
      }).finally(() => { pending = null; });
      return pending;
    },
    saveSeen: (next) => writeMailSeen(scope(), next)
  };
};

/** The real catalog loader: a dynamic import, so the entry text is its own chunk and never part of the boot bundle. */
export const loadBundledUpdateCatalog = async (): Promise<readonly MailUpdateEntry[]> => (
  (await import('./bundledUpdateCatalog')).BUNDLED_UPDATE_CATALOG
);
