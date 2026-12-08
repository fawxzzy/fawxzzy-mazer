/**
 * Mail view model: everything the DOM views need to decide, as pure functions (no DOM, no storage, no clock).
 * Inbox rows, thread steps, the compose fields per variant, case-id check. Contract sections 1, 2 and 4.
 */
import type { MailCaseMessage, MailCaseStatus, MailComposeVariant, MailUpdateEntry } from './mailTypes';
import { MAIL_COPY, MAIL_MESSAGE_MAX } from './mailCopy';
import type { MailUnreadSummary } from './mailUnread';

export const MAIL_INBOX_UPDATE_CAP = 20;

const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'] as const;

/** 'Dec 7' from an ISO date or time (UTC calendar day, so every device reads the same). Junk becomes ''. */
export const formatMailDay = (iso: string): string => {
  const match = /^(\d{4})-(\d{2})-(\d{2})/.exec(iso);
  if (match === null) {
    return '';
  }
  const month = Number(match[2]);
  return month >= 1 && month <= 12 ? `${MONTHS[month - 1]} ${Number(match[3])}` : '';
};

export const clipMailText = (text: string, max: number): string => {
  const chars = Array.from(text.replace(/\s+/g, ' ').trim());
  return chars.length <= max ? chars.join('') : `${chars.slice(0, max - 1).join('').trimEnd()}...`;
};

// ---- case grouping and thread steps

export interface MailCaseThread {
  readonly caseId: string;
  readonly kind: MailCaseMessage['kind'];
  readonly status: MailCaseStatus;
  readonly messages: readonly MailCaseMessage[];
  readonly lastAt: string;
}

export const groupMailCases = (messages: readonly MailCaseMessage[]): readonly MailCaseThread[] => {
  const groups = new Map<string, MailCaseMessage[]>();
  for (const message of [...messages].sort((a, b) => (a.at < b.at ? -1 : a.at > b.at ? 1 : 0))) {
    groups.set(message.caseId, [...(groups.get(message.caseId) ?? []), message]);
  }
  return [...groups.entries()]
    .map(([caseId, list]): MailCaseThread => {
      const last = list[list.length - 1]!;
      return { caseId, kind: last.kind, lastAt: last.at, messages: list, status: last.status };
    })
    .sort((a, b) => (a.lastAt < b.lastAt ? 1 : a.lastAt > b.lastAt ? -1 : 0));
};

export type MailStepKey = 'received' | 'replied' | 'resolved' | 'reopened';
export type MailStepState = 'done' | 'current' | 'pending';

export interface MailThreadStep {
  readonly key: MailStepKey;
  readonly label: string;
  readonly state: MailStepState;
  readonly at: string | null;
  readonly from: MailCaseMessage['from'] | null;
  readonly body: string | null;
}

const STEP_LABEL: Readonly<Record<MailStepKey, string>> = Object.freeze({
  received: MAIL_COPY.stepReceived,
  replied: MAIL_COPY.stepReplied,
  reopened: MAIL_COPY.stepReopened,
  resolved: MAIL_COPY.stepResolved
});

/**
 * Received -> Replied (from the team) -> Resolved. A player message after Resolved shows as "Reopened". Steps still to
 * come are listed as pending so the path ahead is visible. 'noted' (feedback that needs no answer) ends at Received + Noted.
 */
export const resolveMailThreadSteps = (thread: MailCaseThread): readonly MailThreadStep[] => {
  const steps: MailThreadStep[] = [];
  thread.messages.forEach((message, index) => {
    const isFollowUp = message.from === 'you' && index > 0;
    if (message.from === 'you' && index === 0) {
      return; // the player's own first words belong to the Received step (the system receipt, below)
    }
    if (isFollowUp && message.status !== 'received') {
      return;
    }
    const key: MailStepKey = isFollowUp ? 'reopened' : message.status === 'noted' ? 'resolved' : message.status;
    steps.push({ at: message.at, body: message.body, from: message.from, key, label: STEP_LABEL[key], state: 'done' });
  });
  const first = thread.messages[0];
  if (first !== undefined && (steps.length === 0 || steps[0]!.key !== 'received')) {
    steps.unshift({ at: first.at, body: first.body, from: first.from, key: 'received', label: STEP_LABEL.received, state: 'done' });
  }
  const last = steps[steps.length - 1]!;
  const lastKey: MailStepKey = last.key === 'reopened' ? 'received' : last.key;
  const pending: MailStepKey[] = lastKey === 'received' ? ['replied', 'resolved'] : lastKey === 'replied' ? ['resolved'] : [];
  const out: MailThreadStep[] = steps.map((step, index) => ({ ...step, state: index === steps.length - 1 ? 'current' : 'done' }));
  for (const key of pending) {
    out.push({ at: null, body: null, from: null, key, label: STEP_LABEL[key], state: 'pending' });
  }
  return out;
};

// ---- inbox

export type MailInboxItem =
  | {
    readonly kind: 'update';
    readonly id: string;
    readonly sortKey: string;
    readonly dayLabel: string;
    readonly heading: string;
    readonly preview: string;
    readonly unread: boolean;
  }
  | {
    readonly kind: 'case';
    readonly id: string;
    readonly sortKey: string;
    readonly dayLabel: string;
    readonly heading: string;
    readonly preview: string;
    readonly unread: boolean;
    readonly statusLabel: string;
  };

const CASE_STATUS_LABEL: Readonly<Record<MailCaseStatus, string>> = Object.freeze({
  noted: 'Noted',
  received: MAIL_COPY.stepReceived,
  replied: MAIL_COPY.stepReplied,
  resolved: MAIL_COPY.stepResolved
});

export const buildMailInboxItems = (input: {
  readonly updates: readonly MailUpdateEntry[];
  readonly caseMessages: readonly MailCaseMessage[];
  readonly unread: MailUnreadSummary;
  readonly updateCap?: number;
}): readonly MailInboxItem[] => {
  const cap = input.updateCap ?? MAIL_INBOX_UPDATE_CAP;
  const updates = [...input.updates].sort((a, b) => (a.id < b.id ? 1 : a.id > b.id ? -1 : 0)).slice(0, cap)
    .map((entry): MailInboxItem => ({
      dayLabel: formatMailDay(entry.releasedOn),
      heading: entry.headline,
      id: entry.id,
      kind: 'update',
      preview: clipMailText(entry.lines[0] ?? '', 90),
      sortKey: entry.releasedOn,
      unread: input.unread.unreadUpdateIds.includes(entry.id)
    }));
  const cases = groupMailCases(input.caseMessages).map((thread): MailInboxItem => {
    const latestTeam = [...thread.messages].reverse().find((message) => message.from === 'team');
    const shown = latestTeam ?? thread.messages[thread.messages.length - 1]!;
    return {
      dayLabel: formatMailDay(thread.lastAt),
      heading: thread.caseId,
      id: thread.caseId,
      kind: 'case',
      preview: clipMailText(shown.body, 90),
      sortKey: thread.lastAt,
      statusLabel: CASE_STATUS_LABEL[thread.status],
      unread: input.unread.unreadCaseIds.includes(thread.caseId)
    };
  });
  return [...updates, ...cases].sort((a, b) => (a.sortKey < b.sortKey ? 1 : a.sortKey > b.sortKey ? -1 : 0));
};

// ---- compose

export interface MailComposeModel {
  readonly showEmail: boolean;
  readonly lede: string;
  readonly privacyHint: string;
  /** The fields a Send needs; null = ready. Calm wording, never an error colour. */
  readonly blocker: string | null;
}

const EMAIL_SHAPE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

export const resolveMailComposeModel = (input: {
  readonly variant: MailComposeVariant;
  readonly message: string;
  readonly email: string;
}): MailComposeModel => {
  const showEmail = input.variant === 'cant-sign-in';
  const blocker = input.message.trim().length === 0
    ? MAIL_COPY.messageNeeded
    : showEmail && !EMAIL_SHAPE.test(input.email.trim())
      ? MAIL_COPY.emailNeeded
      : null;
  return {
    blocker,
    lede: showEmail ? MAIL_COPY.composeLedeCantSignIn : MAIL_COPY.composeLedeSignedIn,
    privacyHint: MAIL_COPY.privacyHint,
    showEmail
  };
};

export const clampMailMessage = (message: string): string => Array.from(message).slice(0, MAIL_MESSAGE_MAX).join('');

// ---- case id

/** Crockford base32 without I, L, O, U (contract section 4): 0-9 A-Z minus those four. */
export const MAIL_CASE_ID_ALPHABET = '0123456789ABCDEFGHJKMNPQRSTVWXYZ';
export const MAIL_CASE_ID_PATTERN = /^[HF]-[0-9ABCDEFGHJKMNPQRSTVWXYZ]{6}$/;
export const isMailCaseId = (value: string): boolean => MAIL_CASE_ID_PATTERN.test(value);
