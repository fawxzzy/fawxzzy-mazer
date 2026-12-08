/**
 * Help screen (MAZER-ONB-001 family): pure state, copy and view model. No DOM, no network.
 *
 * First picks (2026-11-26, options page help-options.html from PR #728): a "Help" row right after Guide, short answers
 * plus a contact form. Redesign picks (2026-12-07, option B on all four):
 *  1. Help home = four topic tiles (bug / question / idea / something else); a tile opens the form pre-tagged with that
 *     topic, and the short answers move under a "Quick fixes" list below the tiles.
 *  2. Form = message first with topic chips on top. A signed-in player gets no email box (one line says the reply goes to
 *     the account email; the server reads it from the account); a guest types an email under the message.
 *  3. After send = a receipt: "Sent to the Mazer team", the reference code from the server's answer (never made up here)
 *     with Copy, who we reply to, and Done (closes the sheet). No second "sent" banner.
 *  4. One line above Send names what rides along (src/ui/help/helpContext.ts).
 *
 * The send path is mazer.mazer_submit_help_request_v2 (docs/ops/sql-proposals/mazer-help-notify-20261207/apply.sql);
 * src/legacy-runtime/legacyHelpSubmit.ts maps its answers onto HelpSubmitResult.
 *
 * Rules this module pins (tests/ui/help-state.test.ts):
 *  - every notice is ONE calm in-flow banner (tone info or success), never red text under a field;
 *  - a rate-limited answer ALWAYS shows the "Contact us" fallback (the address outside the form);
 *  - Send is disabled until the message has text; the message is capped at the server cap (2000 characters);
 *  - the typed email is never pre-filled, stored or logged: it lives only in the open form's draft;
 *  - a failed send keeps every field, so a retry loses nothing.
 */
import type { HelpSendContext } from './helpContext';

/** Server cap on the message (characters, after trimming). */
export const HELP_MESSAGE_MAX = 2000;
/** Server cap on the email (characters, after trimming). */
export const HELP_EMAIL_MAX = 254;
export const HELP_EMAIL_MIN = 3;
/** The same shape check the server runs (`local@domain.tld`, no spaces, one `@`). */
const HELP_EMAIL_PATTERN = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
/** The server's reference code: "MZ-" and six characters from an alphabet with no 0/O, 1/I/L. */
export const HELP_REF_PATTERN = /^MZ-[ABCDEFGHJKMNPQRSTUVWXYZ23456789]{6}$/;

/** The "Contact us" fallback outside the form (Zac approved this address, 2026-11-28). */
export const HELP_CONTACT_EMAIL = 'fawxzzy@gmail.com';
export const HELP_CONTACT_HREF = `mailto:${HELP_CONTACT_EMAIL}`;

export type HelpCategory = 'bug' | 'question' | 'idea' | 'other';
export const HELP_CATEGORIES: readonly HelpCategory[] = Object.freeze(['bug', 'question', 'idea', 'other'] as const);

export interface HelpTopic {
  readonly id: HelpCategory;
  /** The big tile on the Help home. */
  readonly title: string;
  readonly sub: string;
  /** The chip on the form. */
  readonly chip: string;
}

/** Tiles and chips share one table, so a tile and its chip always send the same p_category. */
export const HELP_TOPICS: readonly HelpTopic[] = Object.freeze([
  Object.freeze({ id: 'bug' as const, title: 'Report a bug', sub: 'Something broke', chip: 'Bug' }),
  Object.freeze({ id: 'question' as const, title: 'Ask a question', sub: 'How does it work', chip: 'Question' }),
  Object.freeze({ id: 'idea' as const, title: 'Share an idea', sub: 'Make Mazer better', chip: 'Idea' }),
  Object.freeze({ id: 'other' as const, title: 'Something else', sub: 'Anything else', chip: 'Other' })
]);

export const HELP_COPY = Object.freeze({
  title: 'Help',
  kicker: 'Mazer',
  close: 'Close',
  topicsLede: 'What do you need?',
  quickFixes: 'Quick fixes',
  // Short on purpose: it shares the header row with Close, so it must fit one line at 320 px (tests/ui/help-layout-source.test.ts).
  formTitle: 'Contact us',
  topicLabel: 'Topic',
  back: 'Back',
  done: 'Done',
  emailLabel: 'Your email',
  emailHint: 'We reply here.',
  emailPlaceholder: 'you@example.com',
  replyingToAccount: "We'll reply to your account email.",
  messageLabel: 'Message',
  messagePlaceholder: 'Tell us what happened',
  attachedLede: 'Sent with your message:',
  send: 'Send',
  sending: 'Sending',
  tryAgain: 'Try again',
  allTipsLede: 'See every Guide tip, even the ones you have not met yet.',
  contactFallbackLede: 'You can also email us:',
  receiptTitle: 'Sent to the Mazer team',
  receiptRefLabel: 'Reference',
  copyButton: 'Copy',
  copiedButton: 'Copied',
  copyRefLabel: 'Copy the reference',
  receiptReplyAccount: 'your account email',
  receiptReply: (to: string, hasRef: boolean): string => (
    hasRef ? `We reply to ${to}. Quote the reference if you write again.` : `We reply to ${to}.`
  ),
  badEmail: 'Check your email address and try again.',
  accountEmailUnusable: 'We cannot reply to your account email. Type an email for this message.',
  messageEmpty: 'Write a message first.',
  messageTooLong: 'Your message is too long. Keep it under 2000 characters.',
  failed: 'Could not send. Check your connection and try again.',
  rateLimited: (retryAfterSeconds: number): string => (
    `You have sent a few messages already. Try again in ${formatHelpRetryWait(retryAfterSeconds)}.`
  )
});

export interface HelpFaqRow {
  readonly id: 'progress' | 'shards' | 'sound';
  readonly question: string;
  readonly answer: string;
}

/** The short answers ("Quick fixes"). The shard row shows only while shards can appear (the hazard layer). */
export const HELP_FAQ_ROWS: readonly HelpFaqRow[] = Object.freeze([
  Object.freeze({
    id: 'progress' as const,
    question: 'My progress is missing',
    answer: 'Progress saves to this device. Sign in from Profile to keep it across devices.'
  }),
  Object.freeze({
    id: 'shards' as const,
    question: 'The star will not open',
    answer: 'Take every key in order. The next one pulses; the star opens when all are taken.'
  }),
  Object.freeze({
    id: 'sound' as const,
    question: 'Sound is off',
    answer: 'Open the menu and set Sound to On. Your phone silent switch can also mute the game.'
  })
]);

export const resolveHelpFaqRows = (options: { includeShards?: boolean } = {}): readonly HelpFaqRow[] => (
  options.includeShards === true ? HELP_FAQ_ROWS : HELP_FAQ_ROWS.filter((row) => row.id !== 'shards')
);

/** "N minutes" from a wait in seconds: ceil to whole minutes, shown in hours when over 90 minutes. */
export const formatHelpRetryWait = (retryAfterSeconds: number): string => {
  const seconds = Number.isFinite(retryAfterSeconds) && retryAfterSeconds > 0 ? retryAfterSeconds : 60;
  const minutes = Math.max(1, Math.ceil(seconds / 60));
  if (minutes > 90) {
    const hours = Math.ceil(minutes / 60);
    return `${hours} ${hours === 1 ? 'hour' : 'hours'}`;
  }
  return `${minutes} ${minutes === 1 ? 'minute' : 'minutes'}`;
};

/** The server's email rule, client side, so an obvious typo never costs a round trip. */
export const isHelpEmailValid = (email: string): boolean => {
  const trimmed = email.trim();
  return trimmed.length >= HELP_EMAIL_MIN && trimmed.length <= HELP_EMAIL_MAX && HELP_EMAIL_PATTERN.test(trimmed);
};

/** A reference code exactly as the server makes it, or null. Never invented client side. */
export const normalizeHelpRef = (value: unknown): string | null => (
  typeof value === 'string' && HELP_REF_PATTERN.test(value) ? value : null
);

export type HelpSubmitResult =
  | { status: 'saved'; ref: string | null }
  | { status: 'rate_limited'; retryAfterSeconds: number }
  | { status: 'bad_email' }
  | { status: 'message_empty' }
  | { status: 'message_too_long' }
  | { status: 'offline' }
  | { status: 'failed' };

export interface HelpNotice {
  /** Never 'error' or 'warning': a help failure is not an alarm. */
  readonly tone: 'info' | 'success';
  readonly message: string;
  /** The banner carries a "Try again" action (offline / failed). */
  readonly retry: boolean;
  /** Show the "Contact us" fallback under the banner (always for rate_limited, and for a generic failure). */
  readonly contact: boolean;
}

export type HelpView = 'answers' | 'form';

export interface HelpDraft {
  readonly view: HelpView;
  readonly phase: 'editing' | 'sending' | 'sent';
  /** From the scene's real auth state when the sheet opened (never a URL flag). */
  readonly signedIn: boolean;
  /**
   * The email box shows. Always for a guest; for a signed-in player only after the server could not use the account
   * email (MAZER_HELP_BAD_EMAIL with no typed address), so that player can still be answered.
   */
  readonly askEmail: boolean;
  readonly category: HelpCategory | null;
  readonly email: string;
  readonly message: string;
  readonly notice: HelpNotice | null;
  /** The server's reference code, set only by a saved answer. */
  readonly ref: string | null;
  /** Who the receipt says we reply to: the typed address, or null for the account email. */
  readonly replyTo: string | null;
}

export type HelpEvent =
  | { type: 'open-form'; category?: HelpCategory | null }
  | { type: 'category'; category: HelpCategory }
  | { type: 'back' }
  | { type: 'email'; email: string }
  | { type: 'message'; message: string }
  | { type: 'submit' }
  | { type: 'result'; result: HelpSubmitResult };

/** Always starts on the Help home with empty fields: nothing is pre-filled (never the account email either). */
export const createHelpDraft = (options: { signedIn?: boolean } = {}): HelpDraft => {
  const signedIn = options.signedIn === true;
  return {
    view: 'answers',
    phase: 'editing',
    signedIn,
    askEmail: !signedIn,
    category: null,
    email: '',
    message: '',
    notice: null,
    ref: null,
    replyTo: null
  };
};

const clampHelpMessage = (value: string): string => (
  Array.from(value).length > HELP_MESSAGE_MAX ? Array.from(value).slice(0, HELP_MESSAGE_MAX).join('') : value
);

export const canSendHelp = (draft: HelpDraft): boolean => (
  draft.view === 'form' && draft.phase === 'editing' && draft.message.trim().length > 0
);

const isHelpCategory = (value: unknown): value is HelpCategory => (
  typeof value === 'string' && (HELP_CATEGORIES as readonly string[]).includes(value)
);

const notice = (message: string, extra: Partial<Omit<HelpNotice, 'message'>> = {}): HelpNotice => ({
  tone: extra.tone ?? 'info',
  message,
  retry: extra.retry ?? false,
  contact: extra.contact ?? false
});

/** One result into one notice. rate_limited always carries the Contact us fallback. */
export const resolveHelpResultNotice = (result: HelpSubmitResult): HelpNotice => {
  switch (result.status) {
    case 'saved': return notice(HELP_COPY.receiptTitle, { tone: 'success' });
    case 'rate_limited': return notice(HELP_COPY.rateLimited(result.retryAfterSeconds), { contact: true });
    case 'bad_email': return notice(HELP_COPY.badEmail);
    case 'message_empty': return notice(HELP_COPY.messageEmpty);
    case 'message_too_long': return notice(HELP_COPY.messageTooLong);
    case 'offline': return notice(HELP_COPY.failed, { retry: true });
    case 'failed': return notice(HELP_COPY.failed, { retry: true, contact: true });
  }
};

export const reduceHelpDraft = (draft: HelpDraft, event: HelpEvent): HelpDraft => {
  switch (event.type) {
    case 'open-form': {
      if (draft.view === 'form') return draft;
      // A topic tile pre-tags the form; the message already typed (an earlier Back) is kept.
      const category = isHelpCategory(event.category) ? event.category : draft.category;
      return { ...draft, view: 'form', category, notice: draft.phase === 'sent' ? draft.notice : null };
    }
    case 'category':
      if (draft.phase !== 'editing' || !isHelpCategory(event.category)) return draft;
      // Tapping the chosen chip again clears it: a topic is optional, the server stores NULL.
      return { ...draft, category: draft.category === event.category ? null : event.category };
    case 'back':
      // Back keeps what was typed (an accidental Back must not lose a message); a sent form starts clean next time.
      if (draft.phase === 'sending') return draft;
      return draft.phase === 'sent'
        ? createHelpDraft({ signedIn: draft.signedIn })
        : { ...draft, view: 'answers', notice: null };
    case 'email':
      if (draft.phase !== 'editing') return draft;
      return { ...draft, email: event.email.slice(0, HELP_EMAIL_MAX + 64), notice: null };
    case 'message':
      if (draft.phase !== 'editing') return draft;
      return { ...draft, message: clampHelpMessage(event.message), notice: null };
    case 'submit': {
      if (!canSendHelp(draft)) return draft;
      // A guest must give an address; a signed-in player's reply goes to the account email (the server reads it).
      if (draft.askEmail && !isHelpEmailValid(draft.email)) {
        return { ...draft, notice: resolveHelpResultNotice({ status: 'bad_email' }) };
      }
      return { ...draft, phase: 'sending', notice: null };
    }
    case 'result': {
      if (draft.phase !== 'sending') return draft;
      const result = event.result;
      if (result.status === 'saved') {
        const typed = draft.email.trim();
        return {
          ...draft,
          phase: 'sent',
          email: '',
          message: '',
          // The receipt replaces the old green "sent" banner: no notice while it shows.
          notice: null,
          ref: normalizeHelpRef(result.ref),
          replyTo: typed.length > 0 ? typed : null
        };
      }
      if (result.status === 'bad_email' && draft.signedIn && !draft.askEmail) {
        // The account email failed the server's shape check: ask for one, keep the message.
        return { ...draft, phase: 'editing', askEmail: true, notice: notice(HELP_COPY.accountEmailUnusable) };
      }
      return { ...draft, phase: 'editing', notice: resolveHelpResultNotice(result) };
    }
  }
};

/**
 * What the client sends to mazer.mazer_submit_help_request_v2: exactly its nine named parameters (no user id, no IP, no
 * device id: the server reads auth.uid()). p_email is null when nothing was typed, which the server accepts only from a
 * signed-in caller (it then uses the account email).
 */
export interface HelpSubmitPayload {
  readonly p_email: string | null;
  readonly p_message: string;
  readonly p_category: HelpCategory | null;
  readonly p_build_id: string | null;
  readonly p_player_level: number | null;
  readonly p_game_mode: string | null;
  readonly p_platform: HelpSendContext['platform'];
  readonly p_standalone: boolean | null;
  readonly p_viewport: string | null;
}

export const buildHelpPayload = (
  draft: Pick<HelpDraft, 'email' | 'message' | 'category'>,
  context: Partial<HelpSendContext>
): HelpSubmitPayload => {
  const email = draft.email.trim();
  return {
    p_email: email.length > 0 ? email : null,
    p_message: draft.message.trim(),
    p_category: isHelpCategory(draft.category) ? draft.category : null,
    p_build_id: context.buildId ?? null,
    p_player_level: context.playerLevel ?? null,
    p_game_mode: context.gameMode ?? null,
    p_platform: context.platform ?? null,
    p_standalone: context.standalone ?? null,
    p_viewport: context.viewport ?? null
  };
};

/** The view model the popup paints: which blocks show and their state. Pure, so the rules above are testable. */
export interface HelpViewModel {
  readonly view: HelpView;
  readonly title: string;
  readonly faqRows: readonly HelpFaqRow[];
  /** "All tips" (first-time cards, moved here from the Guide foot). Null when there is nothing hidden to show. */
  readonly allTips: { readonly label: string; readonly lede: string } | null;
  readonly category: HelpCategory | null;
  /** The email box (guests; a signed-in player only after the account email could not be used). */
  readonly emailShown: boolean;
  /** "We'll reply to your account email." while a signed-in player has no email box. */
  readonly replyingLine: string | null;
  readonly sendLabel: string;
  readonly sendDisabled: boolean;
  readonly fieldsDisabled: boolean;
  /** The form fields and Send are hidden once sent (only the receipt and Done stay). */
  readonly formHidden: boolean;
  /** The secondary button: Back while writing, Done (closes the sheet) on the receipt. */
  readonly secondaryLabel: string;
  readonly receipt: { readonly ref: string | null; readonly line: string } | null;
  readonly notice: HelpNotice | null;
  /** The address outside the form. Non-null whenever the notice asks for it (always on rate_limited). */
  readonly contactFallback: { readonly lede: string; readonly email: string; readonly href: string } | null;
}

export const resolveHelpViewModel = (
  draft: HelpDraft,
  options: { includeShards?: boolean; allTipsLabel?: string | null } = {}
): HelpViewModel => {
  const sent = draft.phase === 'sent';
  return {
    view: draft.view,
    title: draft.view === 'form' ? HELP_COPY.formTitle : HELP_COPY.title,
    faqRows: resolveHelpFaqRows({ includeShards: options.includeShards }),
    allTips: typeof options.allTipsLabel === 'string' && options.allTipsLabel.length > 0
      ? { label: options.allTipsLabel, lede: HELP_COPY.allTipsLede }
      : null,
    category: draft.category,
    emailShown: draft.askEmail,
    replyingLine: draft.askEmail ? null : HELP_COPY.replyingToAccount,
    // After a failed send the primary button itself is the retry ("Try again"); the banner carries no second button, so
    // its message keeps the full width on a 390px phone.
    sendLabel: draft.phase === 'sending' ? HELP_COPY.sending : (draft.notice?.retry ? HELP_COPY.tryAgain : HELP_COPY.send),
    sendDisabled: !canSendHelp(draft),
    fieldsDisabled: draft.phase !== 'editing',
    formHidden: sent,
    secondaryLabel: sent ? HELP_COPY.done : HELP_COPY.back,
    receipt: sent
      ? { ref: draft.ref, line: HELP_COPY.receiptReply(draft.replyTo ?? HELP_COPY.receiptReplyAccount, draft.ref !== null) }
      : null,
    notice: draft.view === 'form' && !sent ? draft.notice : null,
    contactFallback: draft.view === 'form' && !sent && draft.notice?.contact === true
      ? { lede: HELP_COPY.contactFallbackLede, email: HELP_CONTACT_EMAIL, href: HELP_CONTACT_HREF }
      : null
  };
};

/** Copy the reference to the clipboard. Pure over an injected clipboard, so the receipt's Copy is testable. */
export const copyHelpRef = async (
  ref: string | null,
  clipboard: { writeText: (text: string) => Promise<void> } | null | undefined
): Promise<'copied' | 'failed'> => {
  if (normalizeHelpRef(ref) === null || !clipboard || typeof clipboard.writeText !== 'function') return 'failed';
  try {
    await clipboard.writeText(ref as string);
    return 'copied';
  } catch {
    return 'failed';
  }
};
