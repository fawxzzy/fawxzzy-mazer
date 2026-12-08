import { createMazerButton, createMazerField, createStatusBanner } from '../dom';
import { resolveHelpAttachedParts, type HelpSendContext } from './helpContext';
import {
  HELP_COPY,
  HELP_MESSAGE_MAX,
  HELP_TOPICS,
  copyHelpRef,
  createHelpDraft,
  reduceHelpDraft,
  resolveHelpViewModel,
  type HelpCategory,
  type HelpDraft,
  type HelpEvent
} from './helpState';

/**
 * Builds the Help sheet (MAZER-ONB-001 family; redesign picks 1B-4B, 2026-12-07). Everything visual is the real kit:
 * createMazerButton (solid mint primary, quiet Close / Back / Done), createMazerField (the email), the kit field look for
 * the message box, createStatusBanner (the one in-flow notice) and the shared tokens; help.css dresses the panel, the topic
 * tiles, the chips and the receipt in the neon edge text skin (src/ui/skin/neonTextSkin.ts). What shows and when comes
 * only from resolveHelpViewModel (helpState.ts).
 *
 * Two views share one sheet: "Help" (four topic tiles, then Quick fixes and All tips) and "Contact support" (topic chips,
 * the message, the email for a guest, the line naming what is sent, Send). After a send the form gives way to the
 * receipt. Inputs are built once and only shown, hidden and refilled, so typing never loses focus.
 */
export interface HelpPopupOptions {
  /** Optional starting draft (tests); the game starts with createHelpDraft({ signedIn }). */
  draft?: HelpDraft;
  /** From the scene's real session state (never a URL flag): a signed-in player gets no email box. */
  signedIn?: boolean;
  /** What rides along with the message; read on every paint so the line matches the send. */
  context?: () => HelpSendContext;
  /** The receipt's Copy (navigator.clipboard in the game). */
  clipboard?: { writeText: (text: string) => Promise<void> } | null;
  /** The shard answer shows only while shards can appear (the hazard layer). */
  includeShards?: boolean;
  /** The "All tips" label when the first-time Guide hides tips; null/absent = no All tips block. */
  allTipsLabel?: string | null;
  onSubmit?: (draft: HelpDraft) => void;
  onAllTips?: () => void;
  /** Close, and Done on the receipt. */
  onClose?: () => void;
  idPrefix?: string;
}

export interface HelpPopupHandle {
  root: HTMLElement;
  dispatch: (event: HelpEvent) => void;
  getDraft: () => HelpDraft;
}

/** The message counter appears near the cap only (a counter from the first letter reads like a test). */
export const HELP_COUNTER_FROM = 1500;

const el = <K extends keyof HTMLElementTagNameMap>(
  doc: Document,
  tag: K,
  className?: string,
  text?: string
): HTMLElementTagNameMap[K] => {
  const node = doc.createElement(tag);
  if (className) node.className = className;
  if (text !== undefined) node.textContent = text;
  return node;
};

export const createHelpPopup = (options: HelpPopupOptions = {}, doc: Document = document): HelpPopupHandle => {
  const prefix = options.idPrefix ?? 'mazer-help';
  let draft = options.draft ?? createHelpDraft({ signedIn: options.signedIn === true });
  const viewOptions = { allTipsLabel: options.allTipsLabel ?? null, includeShards: options.includeShards === true };

  const root = el(doc, 'section', 'mazer-help');
  root.dataset.mazerComponent = 'HelpPopup';
  root.setAttribute('role', 'dialog');
  root.setAttribute('aria-modal', 'true');
  root.setAttribute('aria-labelledby', `${prefix}-title`);

  // Head: kicker + title (the neon skin's two-line heading) and a quiet Close.
  const head = el(doc, 'header', 'mazer-help__head');
  const heading = el(doc, 'div', 'mazer-help__heading');
  const kicker = el(doc, 'span', 'mazer-help__kicker', HELP_COPY.kicker);
  const title = el(doc, 'h2', 'mazer-help__title mazer-sheet-title');
  title.id = `${prefix}-title`;
  heading.append(kicker, title);
  const close = createMazerButton({
    label: HELP_COPY.close,
    tone: 'quiet',
    className: 'mazer-help__close',
    onPress: () => options.onClose?.()
  }, doc);
  head.append(heading, close);

  // Help home (1B): four topic tiles first; each opens the form tagged with its topic.
  const answers = el(doc, 'div', 'mazer-help__answers');
  const topics = el(doc, 'div', 'mazer-help__topics');
  const topicsLede = el(doc, 'p', 'mazer-help__lede', HELP_COPY.topicsLede);
  topicsLede.id = `${prefix}-topics`;
  const topicGrid = el(doc, 'div', 'mazer-help__topic-grid');
  topicGrid.setAttribute('role', 'group');
  topicGrid.setAttribute('aria-labelledby', topicsLede.id);
  const tiles = HELP_TOPICS.map((topic) => {
    const tile = el(doc, 'button', 'mazer-help__topic');
    tile.type = 'button';
    tile.dataset.topic = topic.id;
    tile.append(el(doc, 'span', 'mazer-help__topic-title', topic.title), el(doc, 'span', 'mazer-help__topic-sub', topic.sub));
    tile.addEventListener('click', () => openForm(topic.id));
    topicGrid.append(tile);
    return tile;
  });
  topics.append(topicsLede, topicGrid);

  // The short answers, now "Quick fixes" under the tiles (all closed: the tiles lead).
  const quickFixes = el(doc, 'div', 'mazer-help__quick-fixes');
  const quickLede = el(doc, 'p', 'mazer-help__lede', HELP_COPY.quickFixes);
  const faqList = el(doc, 'div', 'mazer-help__faq-list');
  const vm0 = resolveHelpViewModel(draft, viewOptions);
  vm0.faqRows.forEach((row) => {
    const item = el(doc, 'details', 'mazer-help__faq');
    item.dataset.faqId = row.id;
    const summary = el(doc, 'summary', 'mazer-help__question', row.question);
    const answer = el(doc, 'p', 'mazer-help__answer', row.answer);
    item.append(summary, answer);
    faqList.append(item);
  });
  quickFixes.append(quickLede, faqList);
  const allTips = el(doc, 'div', 'mazer-help__all-tips');
  const allTipsLede = el(doc, 'p', 'mazer-help__all-tips-lede');
  const allTipsButton = createMazerButton({
    label: vm0.allTips?.label ?? '',
    tone: 'secondary',
    className: 'mazer-help__all-tips-button',
    onPress: () => options.onAllTips?.()
  }, doc);
  allTips.append(allTipsLede, allTipsButton);
  answers.append(topics, quickFixes, allTips);

  // The form (2B): topic chips, the message, then the email for a guest (or the account line for a signed-in player).
  const form = el(doc, 'form', 'mazer-help__form');
  form.noValidate = true;
  form.addEventListener('submit', (event) => {
    event.preventDefault();
    submit();
  });
  const fields = el(doc, 'div', 'mazer-help__fields');
  const chips = el(doc, 'div', 'mazer-help__chips');
  chips.setAttribute('role', 'group');
  chips.setAttribute('aria-label', HELP_COPY.topicLabel);
  const chipButtons = HELP_TOPICS.map((topic) => {
    const chip = el(doc, 'button', 'mazer-help__chip', topic.chip);
    chip.type = 'button';
    chip.dataset.topic = topic.id;
    chip.setAttribute('aria-pressed', 'false');
    chip.addEventListener('click', () => dispatch({ type: 'category', category: topic.id }));
    chips.append(chip);
    return chip;
  });
  const messageField = el(doc, 'div', 'mazer-field mazer-help__message');
  const messageLabel = el(doc, 'label', 'mazer-field__label', HELP_COPY.messageLabel);
  const textarea = el(doc, 'textarea', 'mazer-field__input mazer-help__textarea');
  textarea.id = `${prefix}-message`;
  textarea.name = 'message';
  textarea.rows = 4;
  textarea.maxLength = HELP_MESSAGE_MAX;
  textarea.placeholder = HELP_COPY.messagePlaceholder;
  textarea.autocomplete = 'off';
  messageLabel.htmlFor = textarea.id;
  textarea.addEventListener('input', () => dispatch({ type: 'message', message: textarea.value }));
  messageField.append(messageLabel, textarea);
  const counter = el(doc, 'span', 'mazer-help__counter');
  counter.setAttribute('aria-live', 'off');
  const replying = el(doc, 'p', 'mazer-help__replying');
  const email = createMazerField({
    id: `${prefix}-email`,
    label: HELP_COPY.emailLabel,
    type: 'email',
    autoComplete: 'email',
    inputMode: 'email',
    placeholder: HELP_COPY.emailPlaceholder,
    description: HELP_COPY.emailHint,
    className: 'mazer-help__email',
    onInput: () => dispatch({ type: 'email', email: email.input.value })
  }, doc);
  email.input.name = 'email';
  fields.append(chips, messageField, counter, replying, email.root);

  // The receipt (3B): replaces the form after a send; the reference is the server's, never made up here.
  const receipt = el(doc, 'div', 'mazer-help__receipt');
  receipt.setAttribute('role', 'status');
  const receiptHead = el(doc, 'div', 'mazer-help__receipt-head');
  receiptHead.append(el(doc, 'span', 'mazer-help__receipt-tick'), el(doc, 'strong', 'mazer-help__receipt-title', HELP_COPY.receiptTitle));
  const receiptRef = el(doc, 'div', 'mazer-help__receipt-ref');
  const receiptRefCode = el(doc, 'strong', 'mazer-help__receipt-ref-code');
  const copyButton = createMazerButton({
    label: HELP_COPY.copyButton,
    tone: 'quiet',
    className: 'mazer-help__receipt-copy',
    onPress: () => copyRef()
  }, doc);
  copyButton.setAttribute('aria-label', HELP_COPY.copyRefLabel);
  receiptRef.append(el(doc, 'span', 'mazer-help__receipt-ref-label', HELP_COPY.receiptRefLabel), receiptRefCode, copyButton);
  const receiptLine = el(doc, 'p', 'mazer-help__receipt-line');
  receipt.append(receiptHead, receiptRef, receiptLine);

  const noticeSlot = el(doc, 'div', 'mazer-help__notice-slot');
  noticeSlot.setAttribute('aria-live', 'polite');
  const contactFallback = el(doc, 'p', 'mazer-help__contact');
  const contactLede = el(doc, 'span', 'mazer-help__contact-lede');
  const contactLink = el(doc, 'a', 'mazer-help__contact-link');
  contactFallback.append(contactLede, contactLink);

  // 4B: one line above Send names exactly what rides along.
  const attached = el(doc, 'p', 'mazer-help__attached');
  const attachedLede = el(doc, 'span', 'mazer-help__attached-lede', `${HELP_COPY.attachedLede} `);
  const attachedValues = el(doc, 'span', 'mazer-help__attached-values');
  attached.append(attachedLede, attachedValues);

  const send = createMazerButton({
    label: HELP_COPY.send,
    tone: 'primary',
    className: 'mazer-help__send',
    onPress: () => submit()
  }, doc);
  send.type = 'submit';
  const back = createMazerButton({
    label: HELP_COPY.back,
    tone: 'quiet',
    className: 'mazer-help__back',
    onPress: () => {
      // On the receipt this is Done: it closes the sheet.
      if (draft.phase === 'sent') {
        options.onClose?.();
        return;
      }
      dispatch({ type: 'back' });
      tiles[0]?.focus({ preventScroll: true });
    }
  }, doc);
  const actions = el(doc, 'div', 'mazer-help__actions');
  actions.append(send, back);
  form.append(fields, receipt, noticeSlot, contactFallback, attached, actions);

  root.append(head, answers, form);

  function openForm(category: HelpCategory): void {
    dispatch({ type: 'open-form', category });
    textarea.focus({ preventScroll: true });
  }

  function submit(): void {
    const before = draft;
    dispatch({ type: 'submit' });
    if (before.phase === 'editing' && draft.phase === 'sending') options.onSubmit?.(draft);
  }

  let copied = false;
  function copyRef(): void {
    const ref = draft.ref;
    void copyHelpRef(ref, options.clipboard ?? null).then((outcome) => {
      if (draft.ref !== ref) return;
      if (outcome === 'copied') {
        copied = true;
        render();
        return;
      }
      // No clipboard (an old browser, a denied permission): select the code so a long press copies it.
      const selection = doc.defaultView?.getSelection?.();
      if (selection && typeof doc.createRange === 'function') {
        const range = doc.createRange();
        range.selectNodeContents(receiptRefCode);
        selection.removeAllRanges();
        selection.addRange(range);
      }
    });
  }

  let renderedNoticeKey = '';
  const renderNotice = (notice: ReturnType<typeof resolveHelpViewModel>['notice']): void => {
    const key = notice ? `${notice.tone}|${notice.message}|${notice.retry}` : '';
    if (key === renderedNoticeKey) return;
    renderedNoticeKey = key;
    noticeSlot.replaceChildren();
    if (!notice) return;
    noticeSlot.append(createStatusBanner({
      message: notice.message,
      tone: notice.tone,
      className: 'mazer-help__banner'
    }, doc));
  };

  const render = (): void => {
    const vm = resolveHelpViewModel(draft, viewOptions);
    root.dataset.view = vm.view;
    root.classList.toggle('mazer-help--receipt', vm.receipt !== null);
    title.textContent = vm.title;
    answers.hidden = vm.view !== 'answers';
    form.hidden = vm.view !== 'form';
    allTips.hidden = vm.allTips === null;
    if (vm.allTips) {
      allTipsLede.textContent = vm.allTips.lede;
      allTipsButton.textContent = vm.allTips.label;
    }
    fields.hidden = vm.formHidden;
    send.hidden = vm.formHidden;
    for (const chip of chipButtons) {
      chip.setAttribute('aria-pressed', String(chip.dataset.topic === vm.category));
      chip.disabled = vm.fieldsDisabled;
    }
    email.root.hidden = !vm.emailShown;
    replying.hidden = vm.replyingLine === null;
    replying.textContent = vm.replyingLine ?? '';
    if (email.input.value !== draft.email) email.input.value = draft.email;
    if (textarea.value !== draft.message) textarea.value = draft.message;
    email.input.disabled = vm.fieldsDisabled;
    textarea.disabled = vm.fieldsDisabled;
    const length = Array.from(draft.message).length;
    counter.textContent = length >= HELP_COUNTER_FROM ? `${length}/${HELP_MESSAGE_MAX}` : '';
    counter.hidden = counter.textContent.length === 0;
    const parts = vm.formHidden || !options.context ? [] : resolveHelpAttachedParts(options.context(), { signedIn: draft.signedIn });
    attached.hidden = parts.length === 0;
    attachedValues.textContent = parts.join(' · ');
    send.disabled = vm.sendDisabled;
    send.textContent = vm.sendLabel;
    back.textContent = vm.secondaryLabel;
    back.disabled = draft.phase === 'sending';
    receipt.hidden = vm.receipt === null;
    if (vm.receipt) {
      receiptRef.hidden = vm.receipt.ref === null;
      receiptRefCode.textContent = vm.receipt.ref ?? '';
      receiptLine.textContent = vm.receipt.line;
      copyButton.textContent = copied ? HELP_COPY.copiedButton : HELP_COPY.copyButton;
    } else {
      copied = false;
    }
    renderNotice(vm.notice);
    contactFallback.hidden = vm.contactFallback === null;
    if (vm.contactFallback) {
      contactLede.textContent = `${vm.contactFallback.lede} `;
      contactLink.textContent = vm.contactFallback.email;
      contactLink.href = vm.contactFallback.href;
    }
  };

  function dispatch(event: HelpEvent): void {
    draft = reduceHelpDraft(draft, event);
    render();
  }

  render();
  return { root, dispatch, getDraft: () => draft };
};
