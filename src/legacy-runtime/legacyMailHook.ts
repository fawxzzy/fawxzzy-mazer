/**
 * Mail hook for the Menu (MAZER-MSG-003): the ONE seam between MenuScene and the Mail layer, so the hot scene file gets a
 * handful of marked lines and nothing else. No Phaser, no scene state: the scene hands in callbacks and asks four
 * questions (the Mail row's state, is the symbol on, when did its one-time pulse start, open Mail).
 *
 * The update catalog is loaded with a dynamic import() and a rejection is caught (offline / chunk missing = a calm row and
 * no symbol; the game is untouched). The sheet, its CSS and the kit load on demand too, so none of it joins the boot bundle.
 * Unread = the shared marker (mail.seen.v1) minus what this device cleared (mail.cleared.v1); never a count.
 */
import { isMailUnreadVisible } from '../ui/mail/mailInbox';
import { createMailSource, loadBundledUpdateCatalog, type MailSource } from '../ui/mail/mailSource';
import type { MailMountHandle, MailMountOptions } from '../ui/mail/mailMount';
import type { MailUpdateEntry } from '../ui/mail/mailTypes';
import { markUpdatePulsed, pendingPulseEntry } from '../ui/mail/mailUnread';

export interface MenuMailHookDeps {
  /** The unread state or the sheet's open state changed: the scene marks its UI dirty so the Menu redraws. */
  onChanged: () => void;
  /** Account id for a signed-in player, null for a guest (read on every access). */
  getScope: () => string | null;
  isDarkTheme?: () => boolean;
  prefersReducedMotion?: () => boolean;
  /** Test seam: replaces the catalog dynamic import. */
  loadCatalog?: () => Promise<readonly MailUpdateEntry[]>;
  /** Test seam: replaces the dynamic import of the DOM mount. */
  loadMount?: () => Promise<{ mountMailSheet: (options: MailMountOptions) => MailMountHandle }>;
}

export interface MenuMailRowState {
  readonly unread: boolean;
}

export interface MenuMailHook {
  /** The Mail row on the bare main dropdown (always present; lit while unread). */
  row: () => MenuMailRowState;
  /** Is the cyan envelope on the closed Menu button? (unread only) */
  symbol: () => boolean;
  /** Frame-time start of the one-time pulse, or null (none pending / reduced motion). Asked only while the symbol shows. */
  pulseStart: (timeMs: number) => number | null;
  isOpen: () => boolean;
  open: () => boolean;
  activate: () => void;
  destroy: () => void;
}

export const createMenuMailHook = (deps: MenuMailHookDeps): MenuMailHook => {
  const source: MailSource = createMailSource({
    getScope: deps.getScope,
    loadCatalog: deps.loadCatalog ?? loadBundledUpdateCatalog
  });
  let unread = false;
  let catalog: readonly MailUpdateEntry[] = [];
  let handle: MailMountHandle | null = null;
  let open = false;
  let destroyed = false;
  let pulseStartMs: number | null = null;
  let pulseDecided = false;
  // Whose marker the cached `unread` was computed from (undefined = not computed yet). Sign in/out changes getScope().
  let computedScope: string | null | undefined;
  const currentScope = (): string | null => {
    try {
      return deps.getScope();
    } catch {
      return null;
    }
  };
  // The scope can change after the scene is created (the auth snapshot resolves late): recompute for the new account.
  const syncScope = (): void => {
    if (computedScope !== undefined && computedScope !== currentScope() && !destroyed) {
      pulseDecided = false;
      pulseStartMs = null;
      void recompute();
    }
  };

  const recompute = async (): Promise<void> => {
    computedScope = currentScope();
    try {
      const [updates, caseMessages] = await Promise.all([source.listUpdates(), source.listCaseMessages()]);
      if (destroyed) return;
      catalog = updates;
      const next = isMailUnreadVisible({ caseMessages, catalog: updates, cleared: source.getCleared(), seen: source.getSeen() });
      const changed = next !== unread;
      unread = next;
      if (!next) {
        pulseDecided = false;
        pulseStartMs = null;
      }
      if (changed) deps.onChanged();
    } catch {
      // No catalog (offline, chunk missing) just means a calm row and no symbol.
    }
  };

  const loadMount = deps.loadMount ?? (() => import('../ui/mail/mailMount'));

  const finish = (): void => {
    if (!open) return;
    open = false;
    handle = null;
    if (!destroyed) {
      void recompute();
      deps.onChanged();
    }
  };

  const mount = async (): Promise<void> => {
    open = true;
    deps.onChanged();
    try {
      const { mountMailSheet } = await loadMount();
      if (!open || destroyed) return;
      handle = mountMailSheet({
        onClose: finish,
        onSeenChanged: () => { void recompute(); },
        source,
        theme: deps.isDarkTheme?.() === true ? 'dark' : 'default'
      });
    } catch {
      // A failed chunk load (offline) just means no sheet.
      finish();
    }
  };

  return {
    activate: () => {
      destroyed = false;
      void recompute();
    },
    destroy: () => {
      destroyed = true;
      const current = handle;
      open = false;
      handle = null;
      current?.close();
    },
    isOpen: () => open,
    open: () => {
      if (open || destroyed) return false;
      void mount();
      return true;
    },
    pulseStart: (timeMs) => {
      if (!unread) return null;
      if (!pulseDecided) {
        pulseDecided = true;
        const seen = source.getSeen();
        const cleared = source.getCleared();
        const entry = pendingPulseEntry(catalog.filter((candidate) => !cleared.has(candidate.id)), seen, deps.prefersReducedMotion?.() === true);
        if (entry !== null) {
          pulseStartMs = timeMs;
          // Once per entry, ever: remember it before the first frame is drawn.
          source.saveSeen(markUpdatePulsed(seen, entry.id));
        }
      }
      return pulseStartMs;
    },
    row: () => { syncScope(); return { unread }; },
    symbol: () => { syncScope(); return unread; }
  };
};
