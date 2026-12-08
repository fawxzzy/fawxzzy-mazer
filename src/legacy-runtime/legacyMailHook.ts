/**
 * Mail hook for the Menu (MAZER-MSG-003 walkthrough): the ONE seam between MenuScene and the Mail layer, so the hot scene
 * file gets a handful of marked lines and nothing else. No Phaser, no scene state: the scene hands in a callback and asks
 * three questions (is Mail on, what do the row and the symbol look like, open it).
 *
 * Today this is `?lab=mail` only, with STUB data (mailStubSource.ts): no network, no Supabase, no real submit. The sheet,
 * its CSS and the kit load on demand (a dynamic import), so nothing joins the boot bundle. Later PRs swap the stub for the
 * real catalog + case sources behind the same MailDataSource and replace the lab switch with the real gate.
 *
 * Lab API for the options page: window.__MAZER_MAIL_LAB__ = { show(step), close(), unread(), isOpen() }.
 */
import { parseMailLab, type MailLab, type MailRowLook, type MailRowPosition, type MailSymbolLook } from '../ui/mail/mailLook';
import { createStubMailDataSource } from '../ui/mail/mailStubSource';
import type { MailLabStep } from '../ui/mail/mailSheet';
import type { MailMountHandle, MailMountOptions } from '../ui/mail/mailMount';
import type { MailDataSource } from '../ui/mail/mailTypes';
import { resolveMailUnread } from '../ui/mail/mailUnread';

export interface MenuMailHookDeps {
  /** The unread state or the sheet's open state changed: the scene marks its UI dirty so the Menu redraws. */
  onChanged: () => void;
  isDarkTheme?: () => boolean;
  /** Test seam: the query string (defaults to the live URL's). */
  search?: () => string;
  /** Test seam: the data source (defaults to the stub shaped by the lab params). */
  createSource?: (lab: MailLab) => MailDataSource;
  /** Test seam: replaces the dynamic import of the DOM mount. */
  loadMount?: () => Promise<{ mountMailSheet: (options: MailMountOptions) => MailMountHandle }>;
}

export interface MenuMailRowState {
  readonly position: MailRowPosition;
  readonly look: MailRowLook;
  readonly unread: boolean;
}

export interface MenuMailHook {
  isEnabled: () => boolean;
  /** What the Menu's Mail row looks like and whether it is lit; null = no Mail row. */
  row: () => MenuMailRowState | null;
  /** The symbol on the closed Menu button while unread; null = none. */
  symbol: () => MailSymbolLook | null;
  isOpen: () => boolean;
  open: () => boolean;
  destroy: () => void;
  activate: () => void;
}

interface LabWindow {
  __MAZER_MAIL_LAB__?: {
    show: (step: MailLabStep) => Promise<void>;
    close: () => void;
    unread: () => boolean;
    isOpen: () => boolean;
  };
}

export const createMenuMailHook = (deps: MenuMailHookDeps): MenuMailHook => {
  let lab: MailLab | null = null;
  let source: MailDataSource | null = null;
  let unread = false;
  let handle: MailMountHandle | null = null;
  let open = false;
  let destroyed = false;
  let loaded = false;

  const resolveLab = (): MailLab => {
    if (lab === null) {
      try {
        lab = parseMailLab(deps.search ? deps.search() : (typeof location === 'undefined' ? '' : location.search));
      } catch {
        lab = parseMailLab('');
      }
    }
    return lab;
  };

  const resolveSource = (): MailDataSource => {
    source ??= (deps.createSource ?? ((current) => createStubMailDataSource({ state: current.state, thread: current.thread })))(resolveLab());
    return source;
  };

  const recompute = async (): Promise<void> => {
    try {
      const current = resolveSource();
      const [updates, caseMessages] = await Promise.all([current.listUpdates(), current.listCaseMessages()]);
      if (destroyed) return;
      const next = resolveMailUnread({ caseMessages, seen: current.getSeen(), updates }).unread;
      loaded = true;
      unread = next;
      deps.onChanged();
    } catch {
      // No unread knowledge just means a calm row; the game is untouched.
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

  const mount = async (): Promise<MailMountHandle | null> => {
    if (handle !== null) return handle;
    if (destroyed) return null;
    open = true;
    deps.onChanged();
    try {
      const { mountMailSheet } = await loadMount();
      if (!open || destroyed) return null;
      const current = resolveLab();
      handle = mountMailSheet({
        cardLook: current.card,
        onClose: finish,
        onSeenChanged: () => { void recompute(); },
        source: resolveSource(),
        theme: deps.isDarkTheme?.() === true ? 'dark' : 'default',
        variant: current.ask
      });
      return handle;
    } catch {
      // A failed chunk load (offline) just means no sheet.
      finish();
      return null;
    }
  };

  const installLabApi = (): void => {
    if (typeof window === 'undefined' || !resolveLab().enabled) return;
    (window as unknown as LabWindow).__MAZER_MAIL_LAB__ = {
      close: () => handle?.close(),
      isOpen: () => open && handle !== null,
      show: async (step) => {
        const mounted = await mount();
        await mounted?.sheet.show(step);
      },
      unread: () => unread
    };
  };

  return {
    activate: () => {
      destroyed = false;
      if (!resolveLab().enabled) return;
      installLabApi();
      if (!loaded) void recompute();
    },
    destroy: () => {
      destroyed = true;
      const current = handle;
      open = false;
      handle = null;
      current?.close();
      if (typeof window !== 'undefined') delete (window as unknown as LabWindow).__MAZER_MAIL_LAB__;
    },
    isEnabled: () => resolveLab().enabled,
    isOpen: () => open,
    open: () => {
      if (open || destroyed || !resolveLab().enabled) return false;
      void mount();
      return true;
    },
    row: () => {
      const current = resolveLab();
      return current.enabled ? { look: current.row.look, position: current.row.position, unread } : null;
    },
    symbol: () => (resolveLab().enabled && unread ? resolveLab().symbol : null)
  };
};
