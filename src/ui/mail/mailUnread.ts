/**
 * Mail unread rule (contract section 2). Pure: no DOM, no storage, no clock.
 *
 *   unread = any update entry newer than updatesSeenThrough OR any case message from the team newer than casesSeenThrough.
 *   No numeric count anywhere. First run with no record: only the NEWEST update counts (flood guard).
 *   Opening the inbox clears nothing; opening an entry or thread marks that part seen (markUpdateSeen / markCaseSeen).
 */
import type { MailCaseMessage, MailSeenState, MailUpdateEntry } from './mailTypes';

export const MAIL_SEEN_STORAGE_KEY = 'mail.seen.v1';
export const EMPTY_MAIL_SEEN: MailSeenState = Object.freeze({ casesSeenThrough: null, updatesSeenThrough: null });

export interface MailUnreadSummary {
  readonly unread: boolean;
  readonly unreadUpdateIds: readonly string[];
  /** Case ids that hold a message from the team the player has not opened. */
  readonly unreadCaseIds: readonly string[];
}

const byIdAscending = (a: MailUpdateEntry, b: MailUpdateEntry): number => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0);

export const resolveMailUnread = (input: {
  readonly updates: readonly MailUpdateEntry[];
  readonly caseMessages: readonly MailCaseMessage[];
  readonly seen: MailSeenState;
}): MailUnreadSummary => {
  const sorted = [...input.updates].sort(byIdAscending);
  const newest = sorted.length > 0 ? sorted[sorted.length - 1]! : null;
  const unreadUpdateIds = input.seen.updatesSeenThrough === null
    ? (newest === null ? [] : [newest.id])
    : sorted.filter((entry) => entry.id > input.seen.updatesSeenThrough!).map((entry) => entry.id);
  const unreadCaseIds = [...new Set(
    input.caseMessages
      .filter((message) => message.from === 'team'
        && (input.seen.casesSeenThrough === null || message.at > input.seen.casesSeenThrough))
      .map((message) => message.caseId)
  )];
  return {
    unread: unreadUpdateIds.length > 0 || unreadCaseIds.length > 0,
    unreadCaseIds,
    unreadUpdateIds
  };
};

/** Opening one update marks it (and everything older) seen. */
export const markMailUpdateSeen = (seen: MailSeenState, updateId: string): MailSeenState => (
  seen.updatesSeenThrough !== null && seen.updatesSeenThrough >= updateId ? seen : { ...seen, updatesSeenThrough: updateId }
);

/** Opening a thread marks every message in it seen (the newest message time moves the marker forward). */
export const markMailCaseSeen = (seen: MailSeenState, newestMessageAt: string): MailSeenState => (
  seen.casesSeenThrough !== null && seen.casesSeenThrough >= newestMessageAt ? seen : { ...seen, casesSeenThrough: newestMessageAt }
);

const isNullableString = (value: unknown): value is string | null => value === null || typeof value === 'string';

/** Reads `mail.seen.v1`; any problem (blocked storage, junk, wrong shape) is the empty record. Never throws. */
export const readMailSeen = (storage: Pick<Storage, 'getItem'> | null | undefined, key = MAIL_SEEN_STORAGE_KEY): MailSeenState => {
  try {
    const raw = storage?.getItem(key);
    if (typeof raw !== 'string') {
      return EMPTY_MAIL_SEEN;
    }
    const parsed = JSON.parse(raw) as Record<string, unknown> | null;
    if (parsed === null || typeof parsed !== 'object'
      || !isNullableString(parsed.updatesSeenThrough ?? null) || !isNullableString(parsed.casesSeenThrough ?? null)) {
      return EMPTY_MAIL_SEEN;
    }
    return {
      casesSeenThrough: (parsed.casesSeenThrough as string | null | undefined) ?? null,
      updatesSeenThrough: (parsed.updatesSeenThrough as string | null | undefined) ?? null
    };
  } catch {
    return EMPTY_MAIL_SEEN;
  }
};

/** Writes `mail.seen.v1`; a blocked or full storage is silently skipped (the marker just stays as it was). */
export const writeMailSeen = (
  storage: Pick<Storage, 'setItem'> | null | undefined,
  seen: MailSeenState,
  key = MAIL_SEEN_STORAGE_KEY
): void => {
  try {
    storage?.setItem(key, JSON.stringify(seen));
  } catch {
    // Storage blocked or full: unread state is a convenience, never a reason to fail.
  }
};
