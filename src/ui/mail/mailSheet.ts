import { createMazerButton, createMazerSegmentedControl, createStatusBanner } from '../dom';
import { MAIL_COPY } from './mailCopy';
import { buildUpdateRows, formatMailDay, type MailListId, type MailUpdateRow } from './mailInbox';
import type { MailSource } from './mailSource';
import type { MailSeenState, MailUpdateEntry } from './mailTypes';
import { markUpdateSeen } from './mailUnread';

/**
 * The Mail sheet (MAZER-MSG-003): one DOM panel. It only talks to a MailSource, so the real catalog and the later Help
 * cases plug in without touching a view. Everything visual is the kit (createMazerButton / createMazerSegmentedControl /
 * createStatusBanner) plus mail.css in the neon edge skin; every word is in mailCopy.ts; what shows comes from the pure
 * model in mailInbox.ts. A problem is a calm in-flow notice, never red text.
 *
 * TWO lists, Updates and Help, switchable with a segmented control. This PR ships the Updates list; the Help list needs
 * `showHelpList` (set when cases exist, MAZER-MSG-005) and until then the control is not drawn at all (no dead tab).
 * Each list has its own "Clear all" (one in-flow confirm, no red) and an opened message has a "Clear" button. Clear hides
 * an update on this device only; it is never called Delete.
 *
 * Views: the inbox (neon two-line cards, dotted ring + dot + the word New while unread) and the update card (a themed
 * "What's new": headline + 1-3 spark-bullet lines; Back returns to the inbox).
 */
export type MailView = 'inbox' | 'update';

export interface MailSheetOptions {
  readonly source: MailSource;
  /** Close pressed (the mount removes the sheet). */
  readonly onClose?: () => void;
  /** The seen or cleared record changed (the Menu symbol and row refresh from it). */
  readonly onSeenChanged?: () => void;
  /** Draw the Help list too (cases exist). Off in this PR. */
  readonly showHelpList?: boolean;
  readonly idPrefix?: string;
}

export interface MailSheetHandle {
  readonly root: HTMLElement;
  /** Resolves once the first load has painted (test/QA). */
  ready: () => Promise<void>;
  getView: () => MailView;
  getList: () => MailListId;
  destroy: () => void;
}

const el = <K extends keyof HTMLElementTagNameMap>(doc: Document, tag: K, className?: string, text?: string): HTMLElementTagNameMap[K] => {
  const node = doc.createElement(tag);
  if (className) node.className = className;
  if (text !== undefined) node.textContent = text;
  return node;
};

export const createMailSheet = (options: MailSheetOptions, doc: Document = document): MailSheetHandle => {
  const { source } = options;
  const prefix = options.idPrefix ?? 'mazer-mail';
  let destroyed = false;
  let view: MailView = 'inbox';
  let list: MailListId = 'updates';
  let catalog: readonly MailUpdateEntry[] = [];
  let loadFailed = false;
  let seen: MailSeenState = source.getSeen();
  let cleared: ReadonlySet<string> = source.getCleared();
  let openUpdateId: string | null = null;
  let confirming = false;
  let notice: { message: string; tone: 'info' | 'success' } | null = null;

  const root = el(doc, 'section', 'mazer-mail');
  root.dataset.mazerComponent = 'MailSheet';
  root.setAttribute('role', 'dialog');
  root.setAttribute('aria-modal', 'true');
  root.setAttribute('aria-labelledby', `${prefix}-title`);
  // Focusable by script only: it is where focus lands whenever a view swap removes the control that had it.
  root.tabIndex = -1;

  const head = el(doc, 'header', 'mazer-mail__head');
  const heading = el(doc, 'div', 'mazer-mail__heading');
  const kicker = el(doc, 'span', 'mazer-mail__kicker', MAIL_COPY.kicker);
  const title = el(doc, 'h2', 'mazer-mail__title mazer-sheet-title');
  title.id = `${prefix}-title`;
  heading.append(kicker, title);
  const closeButton = createMazerButton({ className: 'mazer-mail__close', label: MAIL_COPY.close, onPress: () => options.onClose?.(), tone: 'quiet' }, doc);
  head.append(heading, closeButton);

  const tabs = options.showHelpList === true
    ? createMazerSegmentedControl<MailListId>({
      className: 'mazer-mail__tabs',
      id: `${prefix}-lists`,
      label: MAIL_COPY.listsLabel,
      onChange: (value) => { list = value; confirming = false; notice = null; render(); },
      options: [{ label: MAIL_COPY.listUpdates, value: 'updates' }, { label: MAIL_COPY.listHelp, value: 'help' }],
      selectedValue: 'updates'
    }, doc)
    : null;

  const body = el(doc, 'div', 'mazer-mail__body');
  const noticeSlot = el(doc, 'div', 'mazer-mail__notice-slot');
  noticeSlot.setAttribute('aria-live', 'polite');
  // The action row lives OUTSIDE the scrolling body, so the controls never depend on scroll position.
  const footer = el(doc, 'div', 'mazer-mail__footer');
  root.append(head);
  if (tabs !== null) root.append(tabs.root);
  root.append(body, footer, noticeSlot);

  const updateMore = (): void => {
    root.dataset.more = body.scrollHeight - body.scrollTop - body.clientHeight > 4 ? '1' : '0';
  };
  body.addEventListener('scroll', updateMore, { passive: true });

  const button = (label: string, tone: 'primary' | 'secondary' | 'quiet', className: string, onPress: () => void): HTMLButtonElement => (
    createMazerButton({ className, label, onPress, tone }, doc)
  );

  const rows = (): MailUpdateRow[] => buildUpdateRows(catalog, seen, cleared);

  const changed = (): void => { options.onSeenChanged?.(); };

  const renderNotice = (): void => {
    noticeSlot.replaceChildren();
    if (notice !== null) {
      noticeSlot.append(createStatusBanner({ className: 'mazer-mail__banner', message: notice.message, tone: notice.tone }, doc));
    }
  };

  const renderItem = (row: MailUpdateRow): HTMLElement => {
    const node = el(doc, 'button', 'mazer-mail__item');
    node.type = 'button';
    node.dataset.kind = 'update';
    node.dataset.unread = row.unread ? 'true' : 'false';
    node.dataset.id = row.id;
    const mark = el(doc, 'span', 'mazer-mail__mark');
    mark.setAttribute('aria-hidden', 'true');
    const top = el(doc, 'span', 'mazer-mail__item-top');
    top.append(el(doc, 'span', 'mazer-mail__chip', MAIL_COPY.updateChip), el(doc, 'span', 'mazer-mail__day', row.dayLabel));
    if (row.unread) top.append(el(doc, 'span', 'mazer-mail__new', MAIL_COPY.newTag));
    node.append(mark, top, el(doc, 'span', 'mazer-mail__item-heading', row.heading), el(doc, 'span', 'mazer-mail__preview', row.preview));
    node.addEventListener('click', () => openUpdate(row.id));
    return node;
  };

  const renderInboxBody = (): HTMLElement[] => {
    if (list === 'help') {
      return [el(doc, 'p', 'mazer-mail__empty', MAIL_COPY.emptyHelp)];
    }
    const items = rows();
    if (items.length === 0) {
      return [el(doc, 'p', 'mazer-mail__empty', loadFailed ? MAIL_COPY.loadFailed : MAIL_COPY.emptyUpdates)];
    }
    const wrap = el(doc, 'div', 'mazer-mail__list');
    items.forEach((row) => wrap.append(renderItem(row)));
    return [wrap];
  };

  const renderInboxFooter = (): HTMLElement[] => {
    const hasItems = list === 'updates' && rows().length > 0;
    if (!hasItems) return [];
    if (confirming) {
      const box = el(doc, 'div', 'mazer-mail__confirm');
      box.dataset.mazerComponent = 'MailClearConfirm';
      const actions = el(doc, 'div', 'mazer-mail__actions mazer-mail__actions--row');
      actions.append(
        button(MAIL_COPY.clearAll, 'primary', 'mazer-mail__confirm-yes', clearAll),
        button(MAIL_COPY.keep, 'quiet', 'mazer-mail__confirm-no', () => { confirming = false; render(); })
      );
      box.append(el(doc, 'p', 'mazer-mail__confirm-text', MAIL_COPY.confirmUpdates), actions);
      return [box];
    }
    return [button(MAIL_COPY.clearAll, 'quiet', 'mazer-mail__clear-all', () => { confirming = true; render(); })];
  };

  const renderUpdateCard = (): { body: HTMLElement[]; footer: HTMLElement[] } => {
    const entry = catalog.find((candidate) => candidate.id === openUpdateId);
    if (entry === undefined) {
      return { body: [el(doc, 'p', 'mazer-mail__empty', MAIL_COPY.emptyUpdates)], footer: [button(MAIL_COPY.back, 'quiet', 'mazer-mail__back', goInbox)] };
    }
    const card = el(doc, 'article', 'mazer-mail__news');
    card.dataset.mazerComponent = 'MailUpdateCard';
    const headline = el(doc, 'h3', 'mazer-mail__news-title', entry.headline);
    const lines = el(doc, 'ul', 'mazer-mail__news-lines');
    entry.lines.forEach((line) => lines.append(el(doc, 'li', 'mazer-mail__news-line', line)));
    card.append(
      el(doc, 'span', 'mazer-mail__news-kicker', MAIL_COPY.updateKicker),
      el(doc, 'span', 'mazer-mail__day', formatMailDay(entry.releasedOn)),
      headline,
      lines
    );
    const actions = el(doc, 'div', 'mazer-mail__actions mazer-mail__actions--row');
    actions.append(
      button(MAIL_COPY.back, 'secondary', 'mazer-mail__back', goInbox),
      button(MAIL_COPY.clear, 'quiet', 'mazer-mail__clear', () => clearOne(entry.id))
    );
    return { body: [card], footer: [actions] };
  };

  function render(): void {
    if (destroyed) return;
    root.dataset.view = view;
    root.dataset.list = list;
    // The segmented control is controlled: it only shows what it is told, so every render pushes the list back into it.
    tabs?.setSelectedValue(list);
    tabs?.root.toggleAttribute('hidden', view !== 'inbox');
    title.textContent = view === 'update' ? MAIL_COPY.updateTitle : MAIL_COPY.inboxTitle;
    const content = view === 'update' ? renderUpdateCard() : { body: renderInboxBody(), footer: renderInboxFooter() };
    body.replaceChildren(...content.body);
    footer.replaceChildren(...content.footer);
    footer.hidden = content.footer.length === 0;
    body.scrollTop = 0;
    renderNotice();
    updateMore();
    keepFocusInside();
  }

  /**
   * Swapping the view removes the button that was focused, and the browser then parks focus on <body>: Escape and the
   * Tab trap (both live on the scrim) would stop working and keys would reach the game. So when focus is not inside the
   * sheet any more, the sheet itself takes it. A sheet not on the page yet (first paint) is left alone; the mount focuses it.
   */
  function keepFocusInside(): void {
    if (!root.isConnected) return;
    const active = doc.activeElement;
    if (active !== null && root.contains(active)) return;
    root.focus({ preventScroll: true });
  }

  function goInbox(): void {
    view = 'inbox';
    openUpdateId = null;
    confirming = false;
    render();
  }

  /**
   * A fresh device has no marker and shows only the newest entry as unread (flood guard). Opening an OLDER card first
   * must not move the marker back to that card, or the entries between it and the newest would light up again: pin the
   * marker at the flood-guard boundary (the second newest) first, then mark the opened one.
   */
  function withFloodBaseline(current: MailSeenState): MailSeenState {
    if (current.updatesSeenThrough !== null) return current;
    const ids = catalog.map((entry) => entry.id).sort().reverse();
    const boundary = ids[1];
    return boundary === undefined ? current : markUpdateSeen(current, boundary);
  }

  function openUpdate(id: string): void {
    view = 'update';
    openUpdateId = id;
    notice = null;
    const next = markUpdateSeen(withFloodBaseline(seen), id);
    if (next !== seen) {
      seen = source.saveSeen(next);
      changed();
    }
    render();
  }

  function clearOne(id: string): void {
    cleared = source.clearUpdates([id]);
    seen = source.getSeen();
    notice = { message: MAIL_COPY.clearedOne, tone: 'success' };
    changed();
    view = 'inbox';
    openUpdateId = null;
    render();
  }

  function clearAll(): void {
    cleared = source.clearUpdates(catalog.map((entry) => entry.id));
    seen = source.getSeen();
    confirming = false;
    notice = { message: MAIL_COPY.clearedAll, tone: 'success' };
    changed();
    render();
  }

  const loaded = (async (): Promise<void> => {
    try {
      catalog = await source.listUpdates();
    } catch {
      loadFailed = true;
    }
    seen = source.getSeen();
    cleared = source.getCleared();
    render();
  })();
  render();

  return {
    destroy: () => { destroyed = true; },
    getList: () => list,
    getView: () => view,
    ready: () => loaded,
    root
  };
};
