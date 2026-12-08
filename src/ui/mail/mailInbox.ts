import type { MailCaseMessage, MailSeenState, MailUpdateEntry } from './mailTypes';
import { unreadCaseMessages, unreadUpdates } from './mailUnread';

/**
 * Mail inbox model (MAZER-MSG-003): pure selectors the Menu hook and the sheet share. No DOM, no storage, no clock.
 * The inbox is TWO lists, Updates and Help. This PR ships Updates; Help (cases) arrives with MAZER-MSG-005 and plugs into
 * the same shape. Cleared updates are hidden and NEVER count as unread (the contract's "no numeric count" still holds:
 * callers only ask "is anything unread").
 */
export type MailListId = 'updates' | 'help';
export const MAIL_LIST_IDS: readonly MailListId[] = Object.freeze(['updates', 'help'] as const);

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

/** One whitespace-collapsed line, cut with "..." at `max` characters (counted by code point). */
export const clipMailText = (text: string, max: number): string => {
  const chars = Array.from(text.replace(/\s+/g, ' ').trim());
  return chars.length <= max ? chars.join('') : `${chars.slice(0, max - 1).join('').trimEnd()}...`;
};

export const MAIL_PREVIEW_MAX = 90;

export interface MailUpdateRow {
  readonly id: string;
  readonly dayLabel: string;
  readonly heading: string;
  readonly preview: string;
  readonly unread: boolean;
}

/** Updates still in the inbox: newest first, cleared ones removed. */
export const visibleUpdates = (catalog: readonly MailUpdateEntry[], cleared: ReadonlySet<string>): MailUpdateEntry[] => (
  [...catalog].filter((entry) => !cleared.has(entry.id)).sort((a, b) => (a.id < b.id ? 1 : a.id > b.id ? -1 : 0))
);

/** Unread uses the WHOLE catalog (so the first-run flood guard still names the newest entry) and then drops cleared ones. */
export const unreadVisibleUpdates = (
  catalog: readonly MailUpdateEntry[],
  seen: MailSeenState,
  cleared: ReadonlySet<string>
): MailUpdateEntry[] => unreadUpdates(catalog, seen).filter((entry) => !cleared.has(entry.id));

export const buildUpdateRows = (
  catalog: readonly MailUpdateEntry[],
  seen: MailSeenState,
  cleared: ReadonlySet<string>
): MailUpdateRow[] => {
  const unread = new Set(unreadVisibleUpdates(catalog, seen, cleared).map((entry) => entry.id));
  return visibleUpdates(catalog, cleared).map((entry) => ({
    dayLabel: formatMailDay(entry.releasedOn),
    heading: entry.headline,
    id: entry.id,
    preview: clipMailText(entry.lines[0] ?? '', MAIL_PREVIEW_MAX),
    unread: unread.has(entry.id)
  }));
};

export interface MailUnreadInput {
  readonly catalog: readonly MailUpdateEntry[];
  readonly caseMessages: readonly MailCaseMessage[];
  readonly seen: MailSeenState;
  readonly cleared: ReadonlySet<string>;
}

/** Is anything unread (updates not cleared, or a team/system case message)? One boolean, never a count. */
export const isMailUnreadVisible = ({ catalog, caseMessages, seen, cleared }: MailUnreadInput): boolean => (
  unreadVisibleUpdates(catalog, seen, cleared).length > 0 || unreadCaseMessages(caseMessages, seen).length > 0
);

/** The list the sheet opens on: Updates, unless only Help has something unread. */
export const defaultMailList = (input: MailUnreadInput & { helpAvailable: boolean }): MailListId => (
  input.helpAvailable
  && unreadVisibleUpdates(input.catalog, input.seen, input.cleared).length === 0
  && unreadCaseMessages(input.caseMessages, input.seen).length > 0
    ? 'help'
    : 'updates'
);
