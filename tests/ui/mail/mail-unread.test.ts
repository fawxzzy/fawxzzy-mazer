import { beforeEach, describe, expect, it } from 'vitest';
import type { MailCaseMessage, MailSeenState, MailUpdateEntry } from '../../../src/ui/mail/mailTypes';
import {
  EMPTY_MAIL_SEEN,
  isMailUnread,
  markCasesSeen,
  markUpdatePulsed,
  markUpdateSeen,
  mergeMailSeen,
  parseMailSeen,
  pendingPulseEntry,
  unreadCaseMessages,
  unreadUpdates
} from '../../../src/ui/mail/mailUnread';
import {
  MAIL_SEEN_KEY,
  mailSeenKey,
  readMailSeen,
  resetMailSeenMemory,
  writeMailSeen,
  type MailSeenStorageLike
} from '../../../src/ui/mail/mailSeenStorage';

const upd = (id: string, notable = false): MailUpdateEntry => ({ id, releasedOn: id.slice(0, 10), headline: 'h', lines: ['l'], ...(notable ? { notable: true } : {}) });
const msg = (at: string, from: MailCaseMessage['from'] = 'team'): MailCaseMessage => ({ caseId: 'H-ABC234', kind: 'help', at, from, status: 'replied', body: 'b' });
const seen = (patch: Partial<MailSeenState> = {}): MailSeenState => ({ ...EMPTY_MAIL_SEEN, ...patch });
const CATALOG = [upd('2026-12-01-a'), upd('2026-12-05-a'), upd('2026-12-08-a')];
const ids = (list: readonly MailUpdateEntry[]) => list.map((e) => e.id);

describe('update unread: first-run flood guard', () => {
  it('with no record only the NEWEST entry is unread', () => {
    expect(ids(unreadUpdates(CATALOG, EMPTY_MAIL_SEEN))).toEqual(['2026-12-08-a']);
  });
  it('is independent of catalog order', () => {
    expect(ids(unreadUpdates([...CATALOG].reverse(), EMPTY_MAIL_SEEN))).toEqual(['2026-12-08-a']);
  });
  it('an empty catalog is never unread', () => {
    expect(unreadUpdates([], EMPTY_MAIL_SEEN)).toEqual([]);
    expect(isMailUnread({ catalog: [], caseMessages: [], seen: EMPTY_MAIL_SEEN })).toBe(false);
  });
  it('a garbage marker counts as no record (flood guard still applies)', () => {
    expect(ids(unreadUpdates(CATALOG, seen({ updatesSeenThrough: 'banana' })))).toEqual(['2026-12-08-a']);
  });
});

describe('update unread: seen-through', () => {
  it('everything newer than the marker is unread, newest first (they coalesce under one marker)', () => {
    expect(ids(unreadUpdates(CATALOG, seen({ updatesSeenThrough: '2026-12-01-a' })))).toEqual(['2026-12-08-a', '2026-12-05-a']);
  });
  it('nothing is unread once the newest is seen', () => {
    expect(unreadUpdates(CATALOG, seen({ updatesSeenThrough: '2026-12-08-a' }))).toEqual([]);
  });
  it('a marker newer than every entry (rollback or trimmed catalog) leaves nothing unread', () => {
    expect(unreadUpdates(CATALOG, seen({ updatesSeenThrough: '2027-01-01-a' }))).toEqual([]);
  });
  it('a marker between entries counts only the later ones', () => {
    expect(ids(unreadUpdates(CATALOG, seen({ updatesSeenThrough: '2026-12-03-z' })))).toEqual(['2026-12-08-a', '2026-12-05-a']);
  });
  it('a letter suffix orders within one day', () => {
    const day = [upd('2026-12-08-a'), upd('2026-12-08-b')];
    expect(ids(unreadUpdates(day, seen({ updatesSeenThrough: '2026-12-08-a' })))).toEqual(['2026-12-08-b']);
  });
  it('does not mutate the catalog it is given', () => {
    const copy = [...CATALOG];
    unreadUpdates(CATALOG, EMPTY_MAIL_SEEN);
    expect(CATALOG).toEqual(copy);
  });
});

describe('case unread', () => {
  it('team and system messages newer than the marker are unread; your own never are', () => {
    const marker = seen({ casesSeenThrough: '2026-12-05T10:00:00Z' });
    const messages = [msg('2026-12-05T09:00:00Z'), msg('2026-12-05T11:00:00Z'), msg('2026-12-06T00:00:00Z', 'system'), msg('2026-12-07T00:00:00Z', 'you')];
    expect(unreadCaseMessages(messages, marker).map((m) => m.at)).toEqual(['2026-12-05T11:00:00Z', '2026-12-06T00:00:00Z']);
  });
  it('a message exactly at the marker is seen', () => {
    expect(unreadCaseMessages([msg('2026-12-05T10:00:00Z')], seen({ casesSeenThrough: '2026-12-05T10:00:00Z' }))).toEqual([]);
  });
  it('with no marker every team message is unread (a real reply on a new device)', () => {
    expect(unreadCaseMessages([msg('2026-12-05T10:00:00Z')], EMPTY_MAIL_SEEN)).toHaveLength(1);
  });
  it('compares instants, not strings (different offsets)', () => {
    expect(unreadCaseMessages([msg('2026-12-05T10:30:00+02:00')], seen({ casesSeenThrough: '2026-12-05T09:00:00Z' }))).toEqual([]);
  });
  it('ignores a message with an unreadable time', () => {
    expect(unreadCaseMessages([msg('not a time')], EMPTY_MAIL_SEEN)).toEqual([]);
  });
});

describe('isMailUnread combines both sources', () => {
  const caught = seen({ updatesSeenThrough: '2026-12-08-a', casesSeenThrough: '2026-12-05T10:00:00Z' });
  it('is false when everything is seen', () => {
    expect(isMailUnread({ catalog: CATALOG, caseMessages: [msg('2026-12-05T10:00:00Z')], seen: caught })).toBe(false);
  });
  it('is true for an unread update alone', () => {
    expect(isMailUnread({ catalog: [...CATALOG, upd('2026-12-09-a')], caseMessages: [], seen: caught })).toBe(true);
  });
  it('is true for an unread case message alone', () => {
    expect(isMailUnread({ catalog: CATALOG, caseMessages: [msg('2026-12-06T00:00:00Z')], seen: caught })).toBe(true);
  });
});

describe('transitions only move forward', () => {
  it('markUpdateSeen advances and never goes back', () => {
    const a = markUpdateSeen(EMPTY_MAIL_SEEN, '2026-12-05-a');
    expect(a.updatesSeenThrough).toBe('2026-12-05-a');
    expect(markUpdateSeen(a, '2026-12-01-a').updatesSeenThrough).toBe('2026-12-05-a');
    expect(markUpdateSeen(a, '2026-12-08-a').updatesSeenThrough).toBe('2026-12-08-a');
  });
  it('ignores an invalid id', () => {
    expect(markUpdateSeen(EMPTY_MAIL_SEEN, 'junk')).toBe(EMPTY_MAIL_SEEN);
  });
  it('markCasesSeen advances only', () => {
    const a = markCasesSeen(EMPTY_MAIL_SEEN, '2026-12-05T10:00:00Z');
    expect(markCasesSeen(a, '2026-12-01T00:00:00Z')).toBe(a);
    expect(markCasesSeen(a, '2026-12-06T00:00:00Z').casesSeenThrough).toBe('2026-12-06T00:00:00Z');
    expect(markCasesSeen(a, 'nope')).toBe(a);
  });
  it('opening the inbox clears nothing: only the mark calls change state', () => {
    const before = seen({ updatesSeenThrough: '2026-12-01-a' });
    expect(isMailUnread({ catalog: CATALOG, caseMessages: [], seen: before })).toBe(true);
    // Reading unread lists is pure; the state object is untouched.
    unreadUpdates(CATALOG, before);
    expect(before.updatesSeenThrough).toBe('2026-12-01-a');
  });
  it('mergeMailSeen keeps the later marker per field', () => {
    const merged = mergeMailSeen(
      seen({ updatesSeenThrough: '2026-12-05-a', casesSeenThrough: '2026-12-06T00:00:00Z' }),
      seen({ updatesSeenThrough: '2026-12-08-a', casesSeenThrough: '2026-12-01T00:00:00Z', updatePulsedThrough: '2026-12-08-a' })
    );
    expect(merged).toEqual({ updatesSeenThrough: '2026-12-08-a', casesSeenThrough: '2026-12-06T00:00:00Z', updatePulsedThrough: '2026-12-08-a' });
  });
});

describe('notable pulse (one time, never with reduced motion)', () => {
  const catalog = [upd('2026-12-05-a'), upd('2026-12-08-a', true)];
  it('pulses the unread notable entry', () => {
    expect(pendingPulseEntry(catalog, EMPTY_MAIL_SEEN, false)?.id).toBe('2026-12-08-a');
  });
  it('never pulses with reduced motion', () => {
    expect(pendingPulseEntry(catalog, EMPTY_MAIL_SEEN, true)).toBeNull();
  });
  it('pulses once: after markUpdatePulsed it is gone, even while still unread', () => {
    const after = markUpdatePulsed(EMPTY_MAIL_SEEN, '2026-12-08-a');
    expect(pendingPulseEntry(catalog, after, false)).toBeNull();
    expect(isMailUnread({ catalog, caseMessages: [], seen: after })).toBe(true);
  });
  it('a newer notable entry pulses again', () => {
    const after = markUpdatePulsed(EMPTY_MAIL_SEEN, '2026-12-08-a');
    expect(pendingPulseEntry([...catalog, upd('2026-12-09-a', true)], after, false)?.id).toBe('2026-12-09-a');
  });
  it('does not pulse a notable entry the player already saw, or a plain one', () => {
    expect(pendingPulseEntry(catalog, seen({ updatesSeenThrough: '2026-12-08-a' }), false)).toBeNull();
    expect(pendingPulseEntry([upd('2026-12-08-a')], EMPTY_MAIL_SEEN, false)).toBeNull();
  });
  it('a notable entry hidden by the first-run flood guard does not pulse', () => {
    expect(pendingPulseEntry([upd('2026-12-05-a', true), upd('2026-12-08-a')], EMPTY_MAIL_SEEN, false)).toBeNull();
  });
});

describe('parseMailSeen is tolerant', () => {
  it.each([null, undefined, 4, 'x', [], true])('treats %j as no record', (raw) => {
    expect(parseMailSeen(raw)).toEqual(EMPTY_MAIL_SEEN);
  });
  it('keeps valid fields and nulls bad ones', () => {
    expect(parseMailSeen({ updatesSeenThrough: '2026-12-08-a', casesSeenThrough: 'garbage', extra: 1 })).toEqual({
      updatesSeenThrough: '2026-12-08-a', casesSeenThrough: null, updatePulsedThrough: null
    });
  });
});

const fakeStorage = (initial: Record<string, string> = {}) => {
  const data = new Map(Object.entries(initial));
  const storage: MailSeenStorageLike = { getItem: (k) => data.get(k) ?? null, setItem: (k, v) => void data.set(k, v) };
  return { storage, data };
};
const throwing: MailSeenStorageLike = {
  getItem: () => { throw new Error('blocked'); },
  setItem: () => { throw new Error('quota'); }
};

describe('mail.seen.v1 storage', () => {
  beforeEach(() => resetMailSeenMemory());

  it('uses one key per account and one for the device', () => {
    expect(mailSeenKey(null)).toBe(MAIL_SEEN_KEY);
    expect(mailSeenKey('')).toBe(MAIL_SEEN_KEY);
    expect(mailSeenKey('abc')).toBe('mail.seen.v1:abc');
  });
  it('reads empty when nothing is stored, and round-trips a write', () => {
    const { storage, data } = fakeStorage();
    expect(readMailSeen(null, storage)).toEqual(EMPTY_MAIL_SEEN);
    writeMailSeen(null, seen({ updatesSeenThrough: '2026-12-08-a' }), storage);
    expect(JSON.parse(data.get(MAIL_SEEN_KEY) as string).updatesSeenThrough).toBe('2026-12-08-a');
    resetMailSeenMemory();
    expect(readMailSeen(null, storage).updatesSeenThrough).toBe('2026-12-08-a');
  });
  it('accounts do not share a marker', () => {
    const { storage } = fakeStorage();
    writeMailSeen('a', seen({ updatesSeenThrough: '2026-12-08-a' }), storage);
    expect(readMailSeen('b', storage)).toEqual(EMPTY_MAIL_SEEN);
  });
  it('a write never moves a marker backwards', () => {
    const { storage } = fakeStorage();
    writeMailSeen(null, seen({ updatesSeenThrough: '2026-12-08-a' }), storage);
    expect(writeMailSeen(null, seen({ updatesSeenThrough: '2026-12-01-a' }), storage).updatesSeenThrough).toBe('2026-12-08-a');
  });
  it('corrupt stored text reads as no record and does not throw', () => {
    const { storage } = fakeStorage({ [MAIL_SEEN_KEY]: '{not json' });
    expect(readMailSeen(null, storage)).toEqual(EMPTY_MAIL_SEEN);
    const { storage: s2 } = fakeStorage({ [MAIL_SEEN_KEY]: '"a string"' });
    expect(readMailSeen(null, s2)).toEqual(EMPTY_MAIL_SEEN);
  });
  it('storage that throws falls back to memory for the session', () => {
    expect(() => writeMailSeen(null, seen({ updatesSeenThrough: '2026-12-08-a' }), throwing)).not.toThrow();
    expect(readMailSeen(null, throwing).updatesSeenThrough).toBe('2026-12-08-a');
  });
  it('no storage at all (null) uses memory only', () => {
    writeMailSeen('x', seen({ casesSeenThrough: '2026-12-06T00:00:00Z' }), null);
    expect(readMailSeen('x', null).casesSeenThrough).toBe('2026-12-06T00:00:00Z');
  });
  it('keeps the memory copy when a later write is blocked', () => {
    const { storage } = fakeStorage();
    writeMailSeen(null, seen({ updatesSeenThrough: '2026-12-05-a' }), storage);
    writeMailSeen(null, seen({ updatesSeenThrough: '2026-12-08-a' }), throwing);
    expect(readMailSeen(null, throwing).updatesSeenThrough).toBe('2026-12-08-a');
  });
});
