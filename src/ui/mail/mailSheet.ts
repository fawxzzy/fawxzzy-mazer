import { createMazerButton, createMazerField, createStatusBanner } from '../dom';
import { MAIL_COPY, MAIL_MESSAGE_MAX, MAIL_SUGGEST_PAUSE_MS } from './mailCopy';
import type { MailCardLook } from './mailLook';
import { resolveMailSuggestion, type MailSuggestion } from './mailSuggest';
import type { MailCaseMessage, MailComposeVariant, MailDataSource, MailSeenState, MailUpdateEntry } from './mailTypes';
import { markMailCaseSeen, markMailUpdateSeen, resolveMailUnread } from './mailUnread';
import {
  buildMailInboxItems,
  clampMailMessage,
  formatMailDay,
  groupMailCases,
  resolveMailComposeModel,
  resolveMailThreadSteps,
  type MailInboxItem
} from './mailViewModel';

/**
 * The Mail sheet (MAZER-MSG-003 walkthrough): one DOM panel with six views. It only talks to a MailDataSource, so the
 * stub source (this lane) and the real ones (later PRs) swap without touching it. Everything visual is the kit
 * (createMazerButton / createMazerField / createStatusBanner) plus mail.css in the neon edge skin; every word is in
 * mailCopy.ts; what shows comes from the pure view model. A problem is a calm in-flow notice, never red text.
 *
 * Views: inbox, update (a themed "What's new" card), compose (signed-in, or can't-sign-in with one email), suggest (one
 * answer after a typing pause), receipt (case id, shown once) and thread (Received, Replied, Resolved + reply/reopen).
 */
export type MailView = 'inbox' | 'update' | 'compose' | 'suggest' | 'receipt' | 'thread';

export interface MailSheetOptions {
  readonly source: MailDataSource;
  readonly variant?: MailComposeVariant;
  readonly cardLook?: MailCardLook;
  /** Close pressed (the mount removes the sheet). */
  readonly onClose?: () => void;
  /** The seen record changed (the Menu symbol and row refresh from it). */
  readonly onSeenChanged?: () => void;
  readonly suggestPauseMs?: number;
  readonly idPrefix?: string;
}

export interface MailSheetHandle {
  readonly root: HTMLElement;
  /** Lab/test: jump straight to a screen. Resolves when it is on screen. */
  show: (step: MailLabStep) => Promise<void>;
  getView: () => MailView;
  /** True while the player has typed something that Close or a tap outside would throw away. */
  hasDraft: () => boolean;
  destroy: () => void;
}

export type MailLabStep = 'inbox' | 'update' | 'compose' | 'compose-cant' | 'suggest' | 'receipt' | 'thread';

/** The inbox shows the newest few rows; older ones come with the real catalog source (the body scrolls either way). */
const MAIL_INBOX_VISIBLE = 3;

const el = <K extends keyof HTMLElementTagNameMap>(doc: Document, tag: K, className?: string, text?: string): HTMLElementTagNameMap[K] => {
  const node = doc.createElement(tag);
  if (className) node.className = className;
  if (text !== undefined) node.textContent = text;
  return node;
};

const SAMPLE_SUGGEST_MESSAGE = "I can't sign in to my account since this morning.";

export const createMailSheet = (options: MailSheetOptions, doc: Document = document): MailSheetHandle => {
  const { source } = options;
  const prefix = options.idPrefix ?? 'mazer-mail';
  const pauseMs = options.suggestPauseMs ?? MAIL_SUGGEST_PAUSE_MS;
  let destroyed = false;
  let view: MailView = 'inbox';
  let variant: MailComposeVariant = options.variant ?? 'signed-in';
  let updates: readonly MailUpdateEntry[] = [];
  let caseMessages: readonly MailCaseMessage[] = [];
  let seen: MailSeenState = source.getSeen();
  let message = '';
  let email = '';
  let suggestion: MailSuggestion | null = null;
  let suggestionDeclined = false;
  let triedRuleId: string | undefined;
  let sending = false;
  let receiptId = '';
  let openUpdateId: string | null = null;
  let openThreadId: string | null = null;
  let notice: { message: string; tone: 'info' | 'success' } | null = null;
  let suggestTimer: ReturnType<typeof setTimeout> | null = null;
  let copyTimer: ReturnType<typeof setTimeout> | null = null;

  const root = el(doc, 'section', 'mazer-mail');
  root.dataset.mazerComponent = 'MailSheet';
  root.dataset.cardLook = options.cardLook ?? 'card';
  root.setAttribute('role', 'dialog');
  root.setAttribute('aria-modal', 'true');
  root.setAttribute('aria-labelledby', `${prefix}-title`);

  const head = el(doc, 'header', 'mazer-mail__head');
  const heading = el(doc, 'div', 'mazer-mail__heading');
  const kicker = el(doc, 'span', 'mazer-mail__kicker', MAIL_COPY.kicker);
  const title = el(doc, 'h2', 'mazer-mail__title mazer-sheet-title');
  title.id = `${prefix}-title`;
  heading.append(kicker, title);
  const closeButton = createMazerButton({
    className: 'mazer-mail__close',
    label: MAIL_COPY.close,
    onPress: () => options.onClose?.(),
    tone: 'quiet'
  }, doc);
  head.append(heading, closeButton);

  const body = el(doc, 'div', 'mazer-mail__body');
  const noticeSlot = el(doc, 'div', 'mazer-mail__notice-slot');
  noticeSlot.setAttribute('aria-live', 'polite');
  // The action row (primary + Back) lives OUTSIDE the scrolling body, so the controls never depend on scroll position.
  const footer = el(doc, 'div', 'mazer-mail__footer');
  root.append(head, body, footer, noticeSlot);
  const updateMore = (): void => {
    root.dataset.more = body.scrollHeight - body.scrollTop - body.clientHeight > 4 ? '1' : '0';
  };
  body.addEventListener('scroll', updateMore, { passive: true });

  // Compose is built once and only shown/hidden, so typing never loses focus or text when a suggestion comes and goes.
  const compose = el(doc, 'form', 'mazer-mail__compose');
  compose.id = `${prefix}-compose`;
  compose.noValidate = true;
  const composeLede = el(doc, 'p', 'mazer-mail__lede');
  const emailField = createMazerField({
    autoComplete: 'off',
    className: 'mazer-mail__email',
    description: MAIL_COPY.emailHint,
    id: `${prefix}-email`,
    inputMode: 'email',
    label: MAIL_COPY.emailLabel,
    onInput: () => { email = emailField.input.value; clearNotice(); },
    placeholder: MAIL_COPY.emailPlaceholder,
    type: 'email'
  }, doc);
  emailField.input.name = 'mail-contact';
  const messageField = el(doc, 'div', 'mazer-field mazer-mail__message');
  const messageLabel = el(doc, 'label', 'mazer-field__label', MAIL_COPY.messageLabel);
  const textarea = el(doc, 'textarea', 'mazer-field__input mazer-mail__textarea');
  textarea.id = `${prefix}-message`;
  textarea.rows = 4;
  textarea.maxLength = MAIL_MESSAGE_MAX;
  textarea.placeholder = MAIL_COPY.messagePlaceholder;
  textarea.autocomplete = 'off';
  messageLabel.htmlFor = textarea.id;
  const privacy = el(doc, 'p', 'mazer-mail__privacy', MAIL_COPY.privacyHint);
  messageField.append(messageLabel, textarea);
  const sendButton = createMazerButton({ className: 'mazer-mail__send', label: MAIL_COPY.send, tone: 'primary' }, doc);
  sendButton.type = 'submit';
  sendButton.setAttribute('form', `${prefix}-compose`);
  const composeBack = createMazerButton({
    className: 'mazer-mail__back',
    label: MAIL_COPY.back,
    onPress: () => { void goInbox(); },
    tone: 'quiet'
  }, doc);
  const composeActions = el(doc, 'div', 'mazer-mail__actions');
  composeActions.append(sendButton, composeBack);
  compose.append(composeLede, emailField.root, messageField);
  compose.addEventListener('submit', (event) => {
    event.preventDefault();
    void sendMessage();
  });
  textarea.addEventListener('input', () => {
    message = clampMailMessage(textarea.value);
    clearNotice();
    scheduleSuggestion();
  });

  function clearNotice(): void {
    if (notice !== null) {
      notice = null;
      renderNotice();
    }
  }

  function renderNotice(): void {
    noticeSlot.replaceChildren();
    if (notice !== null) {
      noticeSlot.append(createStatusBanner({ className: 'mazer-mail__banner', message: notice.message, tone: notice.tone }, doc));
    }
  }

  function say(next: { message: string; tone: 'info' | 'success' } | null): void {
    notice = next;
    renderNotice();
  }

  function cancelSuggestion(): void {
    if (suggestTimer !== null) {
      clearTimeout(suggestTimer);
      suggestTimer = null;
    }
  }

  function scheduleSuggestion(): void {
    cancelSuggestion();
    if (suggestionDeclined || sending) {
      return;
    }
    suggestTimer = setTimeout(() => {
      suggestTimer = null;
      if (destroyed || view !== 'compose') return;
      const found = resolveMailSuggestion(message);
      if (found !== null) {
        suggestion = found;
        go('suggest');
      }
    }, pauseMs);
  }

  const persistSeen = (next: MailSeenState): void => {
    if (next === seen) return;
    seen = next;
    source.saveSeen(next);
    options.onSeenChanged?.();
  };

  const refreshData = async (): Promise<void> => {
    try {
      [updates, caseMessages] = await Promise.all([source.listUpdates(), source.listCaseMessages()]);
      seen = source.getSeen();
    } catch {
      say({ message: MAIL_COPY.loadFailed, tone: 'info' });
    }
  };

  // ---- views

  const button = (label: string, tone: 'primary' | 'secondary' | 'quiet', className: string, onPress: () => void, disabled = false): HTMLButtonElement => (
    createMazerButton({ className, disabled, label, onPress, tone }, doc)
  );

  const renderItem = (item: MailInboxItem): HTMLElement => {
    const node = el(doc, 'button', 'mazer-mail__item');
    node.type = 'button';
    node.dataset.kind = item.kind;
    node.dataset.unread = item.unread ? 'true' : 'false';
    node.dataset.id = item.id;
    const mark = el(doc, 'span', 'mazer-mail__mark');
    mark.setAttribute('aria-hidden', 'true');
    const top = el(doc, 'span', 'mazer-mail__item-top');
    top.append(
      el(doc, 'span', 'mazer-mail__chip', item.kind === 'update' ? MAIL_COPY.updateChip : MAIL_COPY.caseChip),
      el(doc, 'span', 'mazer-mail__day', item.dayLabel)
    );
    if (item.unread) top.append(el(doc, 'span', 'mazer-mail__new', MAIL_COPY.newTag));
    const heading2 = el(doc, 'span', 'mazer-mail__item-heading', item.heading);
    const preview = el(doc, 'span', 'mazer-mail__preview', item.preview);
    node.append(mark, top, heading2, preview);
    if (item.kind === 'case') node.append(el(doc, 'span', 'mazer-mail__status', item.statusLabel));
    node.addEventListener('click', () => { void (item.kind === 'update' ? openUpdate(item.id) : openThread(item.id)); });
    return node;
  };

  const renderInbox = (): HTMLElement[] => {
    const unread = resolveMailUnread({ caseMessages, seen, updates });
    const items = buildMailInboxItems({ caseMessages, unread, updates });
    const list = el(doc, 'div', 'mazer-mail__list');
    if (items.length === 0) {
      list.append(el(doc, 'p', 'mazer-mail__empty', MAIL_COPY.emptyInbox));
    } else {
      items.slice(0, MAIL_INBOX_VISIBLE).forEach((item) => list.append(renderItem(item)));
    }
    const ask = button(MAIL_COPY.askHelp, 'primary', 'mazer-mail__ask', () => { openCompose(variant); });
    return [list, ask];
  };

  const renderUpdate = (): HTMLElement[] => {
    const entry = updates.find((candidate) => candidate.id === openUpdateId);
    if (entry === undefined) return [el(doc, 'p', 'mazer-mail__empty', MAIL_COPY.emptyInbox)];
    const card = el(doc, 'article', 'mazer-mail__news');
    const day = el(doc, 'span', 'mazer-mail__day', formatMailDay(entry.releasedOn));
    const headline = el(doc, 'h3', 'mazer-mail__news-title', entry.headline);
    const lines = el(doc, 'ul', 'mazer-mail__news-lines');
    entry.lines.forEach((line) => lines.append(el(doc, 'li', 'mazer-mail__news-line', line)));
    card.append(day, headline, lines);
    return [card, button(MAIL_COPY.back, 'quiet', 'mazer-mail__back', () => { void goInbox(); })];
  };

  const renderSuggest = (): HTMLElement[] => {
    const wrap = el(doc, 'div', 'mazer-mail__suggest');
    if (suggestion === null) return [wrap];
    const card = el(doc, 'article', 'mazer-mail__tip');
    card.append(
      el(doc, 'span', 'mazer-mail__tip-kicker', MAIL_COPY.suggestKicker),
      el(doc, 'h3', 'mazer-mail__tip-title', suggestion.title),
      el(doc, 'p', 'mazer-mail__tip-answer', suggestion.answer)
    );
    const mine = el(doc, 'div', 'mazer-mail__mine');
    mine.append(
      el(doc, 'span', 'mazer-mail__mine-label', MAIL_COPY.yourMessage),
      el(doc, 'p', 'mazer-mail__mine-text', message),
      button(MAIL_COPY.editMessage, 'quiet', 'mazer-mail__edit', () => { suggestionDeclined = true; go('compose'); textarea.focus({ preventScroll: true }); })
    );
    const actions = el(doc, 'div', 'mazer-mail__actions');
    actions.append(
      button(MAIL_COPY.suggestFixed, 'primary', 'mazer-mail__fixed', () => {
        message = ''; textarea.value = ''; suggestion = null; suggestionDeclined = false;
        void goInbox().then(() => say({ message: MAIL_COPY.suggestGlad, tone: 'success' }));
      }),
      button(MAIL_COPY.suggestStill, 'secondary', 'mazer-mail__still', () => {
        triedRuleId = suggestion?.ruleId; suggestionDeclined = true; go('compose'); textarea.focus({ preventScroll: true });
      }),
      button(MAIL_COPY.sendAnyway, 'quiet', 'mazer-mail__anyway', () => { void sendMessage(); })
    );
    wrap.append(card, mine, actions);
    return [wrap];
  };

  const renderReceipt = (): HTMLElement[] => {
    const card = el(doc, 'article', 'mazer-mail__receipt');
    const code = el(doc, 'output', 'mazer-mail__case-id', receiptId);
    code.setAttribute('aria-label', `${MAIL_COPY.receiptLabel} ${receiptId}`);
    const copy = button(MAIL_COPY.copy, 'secondary', 'mazer-mail__copy', () => {
      let done = false;
      try {
        const clip = (doc.defaultView?.navigator ?? navigator).clipboard;
        if (clip) { void clip.writeText(receiptId); done = true; }
      } catch { /* fall through to the calm notice */ }
      say({ message: done ? MAIL_COPY.copied : MAIL_COPY.copyFailed, tone: done ? 'success' : 'info' });
      if (copyTimer !== null) clearTimeout(copyTimer);
      copyTimer = setTimeout(() => { if (!destroyed) clearNotice(); }, 2400);
    });
    const row = el(doc, 'div', 'mazer-mail__case-row');
    row.append(code, copy);
    card.append(
      el(doc, 'span', 'mazer-mail__receipt-label', MAIL_COPY.receiptLabel),
      row,
      el(doc, 'p', 'mazer-mail__receipt-once', MAIL_COPY.receiptOnce),
      el(doc, 'p', 'mazer-mail__receipt-note', variant === 'cant-sign-in' ? MAIL_COPY.receiptCantSignIn : MAIL_COPY.receiptSignedIn)
    );
    const actions = el(doc, 'div', 'mazer-mail__actions');
    actions.append(
      button(MAIL_COPY.openThread, 'primary', 'mazer-mail__open-thread', () => { void openThread(receiptId); }),
      button(MAIL_COPY.done, 'quiet', 'mazer-mail__done', () => { void goInbox(); })
    );
    return [card, actions];
  };

  let replyText = '';
  const renderThread = (): HTMLElement[] => {
    const thread = groupMailCases(caseMessages).find((candidate) => candidate.caseId === openThreadId);
    if (thread === undefined) return [el(doc, 'p', 'mazer-mail__empty', MAIL_COPY.emptyInbox)];
    const steps = resolveMailThreadSteps(thread);
    const list = el(doc, 'ol', 'mazer-mail__steps');
    list.dataset.collapsed = '1';
    const newestKey = [...steps].reverse().find((candidate) => candidate.state !== 'pending')?.key;
    steps.forEach((step) => {
      const item = el(doc, 'li', 'mazer-mail__step');
      item.dataset.state = step.state;
      item.dataset.key = step.key;
      if (step.key === newestKey) item.dataset.newest = '1';
      const label = el(doc, 'span', 'mazer-mail__step-label', step.label);
      const meta = el(doc, 'span', 'mazer-mail__step-meta',
        step.state === 'pending'
          ? MAIL_COPY.stepWaiting
          : [step.from === 'team' ? MAIL_COPY.stepFromTeam : step.from === 'you' ? MAIL_COPY.stepFromYou : '', formatMailDay(step.at ?? '')].filter(Boolean).join(' · '));
      item.append(label, meta);
      if (step.body !== null && step.key !== 'received') item.append(el(doc, 'p', 'mazer-mail__step-body', step.body));
      list.append(item);
    });
    const resolved = thread.status === 'resolved';
    const form = el(doc, 'form', 'mazer-mail__reply');
    form.noValidate = true;
    const field = el(doc, 'div', 'mazer-field mazer-mail__reply-field');
    const label = el(doc, 'label', 'mazer-field__label', resolved ? MAIL_COPY.replyLabelResolved : MAIL_COPY.replyLabel);
    const area = el(doc, 'textarea', 'mazer-field__input mazer-mail__textarea mazer-mail__reply-text');
    area.id = `${prefix}-reply`;
    area.rows = 2;
    area.maxLength = MAIL_MESSAGE_MAX;
    area.placeholder = MAIL_COPY.replyPlaceholder;
    area.value = replyText;
    label.htmlFor = area.id;
    area.addEventListener('input', () => { replyText = clampMailMessage(area.value); clearNotice(); });
    field.append(label, area);
    const actions = el(doc, 'div', 'mazer-mail__actions');
    const send = button(resolved ? MAIL_COPY.replyReopen : MAIL_COPY.replySend, 'primary', 'mazer-mail__reply-send', () => { void sendReply(thread.caseId); });
    send.type = 'submit';
    form.id = `${prefix}-reply-form`;
    send.setAttribute('form', form.id);
    actions.append(send, button(MAIL_COPY.back, 'quiet', 'mazer-mail__back', () => { void goInbox(); }));
    form.append(field);
    if (resolved) form.append(el(doc, 'p', 'mazer-mail__privacy', MAIL_COPY.replyHintResolved));
    form.append(actions);
    form.addEventListener('submit', (event) => { event.preventDefault(); void sendReply(thread.caseId); });
    const earlier = button(MAIL_COPY.showEarlier, 'quiet', 'mazer-mail__earlier', () => {
      const open = list.dataset.collapsed !== '1';
      list.dataset.collapsed = open ? '1' : '0';
      earlier.textContent = open ? MAIL_COPY.showEarlier : MAIL_COPY.showLess;
      earlier.setAttribute('aria-expanded', open ? 'false' : 'true');
      doc.defaultView?.requestAnimationFrame(updateMore);
    });
    earlier.setAttribute('aria-expanded', 'false');
    const hasEarlierBody = steps.some((candidate) => candidate.key !== newestKey && candidate.key !== 'received' && candidate.body !== null);
    return hasEarlierBody ? [list, earlier, form] : [list, form];
  };

  const TITLES: Readonly<Record<MailView, { kicker: string; title: string }>> = {
    compose: { kicker: MAIL_COPY.kicker, title: MAIL_COPY.composeTitle },
    inbox: { kicker: MAIL_COPY.kicker, title: MAIL_COPY.inboxTitle },
    receipt: { kicker: MAIL_COPY.receiptKicker, title: MAIL_COPY.receiptTitle },
    suggest: { kicker: MAIL_COPY.suggestKicker, title: MAIL_COPY.composeTitle },
    thread: { kicker: MAIL_COPY.threadKicker, title: MAIL_COPY.threadTitle },
    update: { kicker: MAIL_COPY.updateKicker, title: MAIL_COPY.updateTitle }
  };

  function render(): void {
    root.dataset.view = view;
    kicker.textContent = TITLES[view].kicker;
    title.textContent = TITLES[view].title;
    body.replaceChildren();
    footer.replaceChildren();
    if (view === 'compose') {
      const model = resolveMailComposeModel({ email, message, variant });
      composeLede.textContent = model.lede;
      emailField.root.hidden = !model.showEmail;
      privacy.textContent = model.privacyHint;
      sendButton.disabled = sending;
      sendButton.textContent = sending ? MAIL_COPY.sending : MAIL_COPY.send;
      emailField.input.disabled = sending;
      textarea.disabled = sending;
      if (textarea.value !== message) textarea.value = message;
      if (emailField.input.value !== email) emailField.input.value = email;
      body.append(compose);
      // The required privacy hint stays pinned right above the actions, never scrolled away.
      footer.append(privacy, composeActions);
    } else if (view === 'inbox') {
      body.append(...renderInbox());
    } else if (view === 'update') {
      body.append(...renderUpdate());
    } else if (view === 'suggest') {
      body.append(...renderSuggest());
    } else if (view === 'receipt') {
      body.append(...renderReceipt());
    } else {
      body.append(...renderThread());
    }
    // Pull the action row (or the inbox's Ask button) out of the scrolling body into the fixed footer.
    if (view !== 'compose') {
      const fixed = body.querySelector(view === 'thread' ? '.mazer-mail__reply' : '.mazer-mail__actions, .mazer-mail__ask');
      if (fixed !== null) footer.append(fixed);
    }
    footer.hidden = footer.childElementCount === 0;
    body.scrollTop = 0;
    updateMore();
    doc.defaultView?.requestAnimationFrame(updateMore);
  }

  function go(next: MailView): void {
    cancelSuggestion();
    view = next;
    render();
  }

  async function goInbox(): Promise<void> {
    cancelSuggestion();
    await refreshData();
    if (destroyed) return;
    openUpdateId = null;
    openThreadId = null;
    say(null);
    go('inbox');
  }

  async function openUpdate(id: string): Promise<void> {
    openUpdateId = id;
    persistSeen(markMailUpdateSeen(seen, id));
    say(null);
    go('update');
  }

  async function openThread(caseId: string): Promise<void> {
    await refreshData();
    if (destroyed) return;
    openThreadId = caseId;
    const newest = caseMessages.filter((m) => m.caseId === caseId).map((m) => m.at).sort().pop();
    if (newest !== undefined) persistSeen(markMailCaseSeen(seen, newest));
    replyText = '';
    say(null);
    go('thread');
  }

  function openCompose(next: MailComposeVariant): void {
    variant = next;
    suggestionDeclined = false;
    triedRuleId = undefined;
    suggestion = null;
    message = '';
    email = '';
    textarea.value = '';
    emailField.input.value = '';
    say(null);
    go('compose');
  }

  async function sendMessage(): Promise<void> {
    if (sending) return;
    cancelSuggestion();
    const model = resolveMailComposeModel({ email, message, variant });
    if (model.blocker !== null) {
      if (view !== 'compose') go('compose');
      say({ message: model.blocker, tone: 'info' });
      return;
    }
    sending = true;
    go('compose');
    let result: Awaited<ReturnType<MailDataSource['submitCase']>>;
    try {
      result = await source.submitCase({
        contactEmail: variant === 'cant-sign-in' ? email.trim() : undefined,
        message: message.trim(),
        triedRuleId,
        variant
      });
    } catch {
      result = { status: 'failed' };
    }
    sending = false;
    if (destroyed) return;
    if (result.status === 'failed') {
      render();
      say({ message: MAIL_COPY.sendFailed, tone: 'info' });
      return;
    }
    receiptId = result.caseId;
    message = '';
    email = '';
    textarea.value = '';
    emailField.input.value = '';
    await refreshData();
    say(null);
    go('receipt');
  }

  async function sendReply(caseId: string): Promise<void> {
    const text = replyText.trim();
    if (text.length === 0) {
      say({ message: MAIL_COPY.messageNeeded, tone: 'info' });
      return;
    }
    let result: Awaited<ReturnType<MailDataSource['replyToCase']>>;
    try {
      result = await source.replyToCase(caseId, text);
    } catch {
      result = { status: 'failed' };
    }
    if (destroyed) return;
    if (result.status === 'failed') {
      say({ message: MAIL_COPY.sendFailed, tone: 'info' });
      return;
    }
    await refreshData();
    replyText = '';
    render();
    say({ message: result.reopened ? MAIL_COPY.replyReopened : MAIL_COPY.replySent, tone: 'success' });
  }

  const show = async (step: MailLabStep): Promise<void> => {
    await refreshData();
    if (destroyed) return;
    if (step === 'inbox') { await goInbox(); return; }
    if (step === 'update') { await openUpdate([...updates].sort((a, b) => (a.id < b.id ? 1 : -1))[0]?.id ?? ''); return; }
    if (step === 'thread') { await openThread(groupMailCases(caseMessages)[0]?.caseId ?? ''); return; }
    if (step === 'compose' || step === 'compose-cant') {
      openCompose(step === 'compose' ? 'signed-in' : 'cant-sign-in');
      return;
    }
    if (step === 'suggest') {
      openCompose('cant-sign-in');
      message = SAMPLE_SUGGEST_MESSAGE;
      email = 'name@example.com';
      suggestion = resolveMailSuggestion(message);
      go(suggestion === null ? 'compose' : 'suggest');
      return;
    }
    openCompose('signed-in');
    message = 'On my phone the maze looks cut off at the bottom on level 12.';
    await sendMessage();
  };

  void refreshData().then(() => { if (!destroyed) { go('inbox'); } });
  render();

  return {
    destroy: () => {
      destroyed = true;
      cancelSuggestion();
      if (copyTimer !== null) clearTimeout(copyTimer);
      root.remove();
    },
    getView: () => view,
    hasDraft: () => (view === 'compose' || view === 'suggest') && (message.trim().length > 0 || email.trim().length > 0) || (view === 'thread' && replyText.trim().length > 0),
    root,
    show
  };
};
