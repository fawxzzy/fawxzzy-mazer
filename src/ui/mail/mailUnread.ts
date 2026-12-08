import type { MailCaseMessage, MailSeenState, MailUpdateEntry } from './mailTypes';
import { isValidUpdateId } from './mailUpdateValidator';

/**
 * The shared Mail unread marker (MAZER-MSG-001, Mail contract section 2): pure selectors and transitions. No storage, no
 * DOM, no clock. There is NO numeric count anywhere: callers only ever ask "is anything unread".
 *
 *  - unread = any update entry newer than updatesSeenThrough OR any team/system case message newer than casesSeenThrough.
 *  - First run (no record, or no valid updatesSeenThrough): only the NEWEST update entry counts as unread, so a new
 *    player is never flooded by the whole back catalog (flood guard).
 *  - A seen marker newer than every entry (a rollback, or older entries trimmed away) leaves nothing unread.
 *  - Opening the inbox clears nothing; only opening an entry / thread calls markUpdateSeen / markCasesSeen.
 *  - Markers only move forward, so a stale tab can never un-see something.
 */

export const EMPTY_MAIL_SEEN: MailSeenState = Object.freeze({
  updatesSeenThrough: null,
  casesSeenThrough: null,
  updatePulsedThrough: null
});

const isIsoTime = (value: unknown): value is string => typeof value === 'string' && Number.isFinite(Date.parse(value));

/** Tolerant reader for whatever came out of storage: anything not recognisable becomes "no record" for that field. */
export const parseMailSeen = (raw: unknown): MailSeenState => {
  if (typeof raw !== 'object' || raw === null || Array.isArray(raw)) {
    return EMPTY_MAIL_SEEN;
  }
  const record = raw as Record<string, unknown>;
  return {
    updatesSeenThrough: typeof record.updatesSeenThrough === 'string' && isValidUpdateId(record.updatesSeenThrough) ? record.updatesSeenThrough : null,
    casesSeenThrough: isIsoTime(record.casesSeenThrough) ? record.casesSeenThrough : null,
    updatePulsedThrough: typeof record.updatePulsedThrough === 'string' && isValidUpdateId(record.updatePulsedThrough) ? record.updatePulsedThrough : null
  };
};

const newestFirst = (catalog: readonly MailUpdateEntry[]): MailUpdateEntry[] => (
  [...catalog].sort((a, b) => (a.id < b.id ? 1 : a.id > b.id ? -1 : 0))
);

/** Unread update entries, newest first. */
export const unreadUpdates = (catalog: readonly MailUpdateEntry[], seen: MailSeenState): MailUpdateEntry[] => {
  const ordered = newestFirst(catalog);
  const through = seen.updatesSeenThrough;
  if (through === null || !isValidUpdateId(through)) {
    return ordered.slice(0, 1);
  }
  return ordered.filter((entry) => entry.id > through);
};

/** Case messages that count as unread: from the team or system, with a valid time newer than casesSeenThrough. */
export const unreadCaseMessages = (messages: readonly MailCaseMessage[], seen: MailSeenState): MailCaseMessage[] => {
  const through = seen.casesSeenThrough === null ? Number.NEGATIVE_INFINITY : Date.parse(seen.casesSeenThrough);
  const floor = Number.isFinite(through) ? through : Number.NEGATIVE_INFINITY;
  return messages.filter((message) => {
    if (message.from === 'you') {
      return false;
    }
    const at = Date.parse(message.at);
    return Number.isFinite(at) && at > floor;
  });
};

export interface MailUnreadInput {
  catalog: readonly MailUpdateEntry[];
  caseMessages: readonly MailCaseMessage[];
  seen: MailSeenState;
}

export const isMailUnread = ({ catalog, caseMessages, seen }: MailUnreadInput): boolean => (
  unreadUpdates(catalog, seen).length > 0 || unreadCaseMessages(caseMessages, seen).length > 0
);

/**
 * The entry whose ONE-TIME attention pulse should play now, or null. Needs: unread, notable, not already pulsed, and
 * reduced motion OFF. (With reduced motion on, nothing is recorded here, so the pulse is simply never shown.)
 */
export const pendingPulseEntry = (
  catalog: readonly MailUpdateEntry[],
  seen: MailSeenState,
  reducedMotion: boolean
): MailUpdateEntry | null => {
  if (reducedMotion) {
    return null;
  }
  const pulsed = seen.updatePulsedThrough ?? null;
  return unreadUpdates(catalog, seen).find((entry) => entry.notable === true && (pulsed === null || entry.id > pulsed)) ?? null;
};

const laterId = (a: string | null, b: string): string => (a !== null && isValidUpdateId(a) && a > b ? a : b);

/** Opening an entry marks it, and everything older, seen. */
export const markUpdateSeen = (seen: MailSeenState, id: string): MailSeenState => (
  isValidUpdateId(id) ? { ...seen, updatesSeenThrough: laterId(seen.updatesSeenThrough, id) } : seen
);

/** The pulse for this entry has played; never play it (or an older one) again. */
export const markUpdatePulsed = (seen: MailSeenState, id: string): MailSeenState => (
  isValidUpdateId(id) ? { ...seen, updatePulsedThrough: laterId(seen.updatePulsedThrough ?? null, id) } : seen
);

/** Opening a case thread marks its messages up to `at` seen. */
export const markCasesSeen = (seen: MailSeenState, at: string): MailSeenState => {
  if (!isIsoTime(at)) {
    return seen;
  }
  const current = seen.casesSeenThrough;
  return current !== null && isIsoTime(current) && Date.parse(current) >= Date.parse(at) ? seen : { ...seen, casesSeenThrough: at };
};

/** Merge two states, keeping the later marker per field (used when storage and memory disagree). */
export const mergeMailSeen = (a: MailSeenState, b: MailSeenState): MailSeenState => {
  let merged: MailSeenState = a;
  if (b.updatesSeenThrough !== null) {
    merged = markUpdateSeen(merged, b.updatesSeenThrough);
  }
  if (b.updatePulsedThrough != null) {
    merged = markUpdatePulsed(merged, b.updatePulsedThrough);
  }
  if (b.casesSeenThrough !== null) {
    merged = markCasesSeen(merged, b.casesSeenThrough);
  }
  return merged;
};
