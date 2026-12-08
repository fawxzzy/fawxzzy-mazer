import { beforeEach, describe, expect, it, vi } from 'vitest';
import { buildUpdateRows, clipMailText, defaultMailList, formatMailDay, isMailUnreadVisible, unreadVisibleUpdates, visibleUpdates } from '../../../src/ui/mail/mailInbox';
import {
  MAIL_CLEARED_KEY,
  addMailCleared,
  mailClearedKey,
  parseMailCleared,
  readMailCleared,
  resetMailClearedMemory
} from '../../../src/ui/mail/mailClearedStorage';
import { createMailSource } from '../../../src/ui/mail/mailSource';
import { EMPTY_MAIL_SEEN } from '../../../src/ui/mail/mailUnread';
import { resetMailSeenMemory } from '../../../src/ui/mail/mailSeenStorage';
import type { MailUpdateEntry } from '../../../src/ui/mail/mailTypes';

const upd = (id: string, notable = false): MailUpdateEntry => ({ id, releasedOn: id.slice(0, 10), headline: `Head ${id}`, lines: ['A line of news.'], ...(notable ? { notable: true } : {}) });
const CATALOG = [upd('2026-12-01-a'), upd('2026-12-05-a'), upd('2026-12-08-a')];
const store = (): { getItem: (k: string) => string | null; setItem: (k: string, v: string) => void; data: Map<string, string> } => {
  const data = new Map<string, string>();
  return { data, getItem: (k) => data.get(k) ?? null, setItem: (k, v) => { data.set(k, v); } };
};

beforeEach(() => { resetMailClearedMemory(); resetMailSeenMemory(); });

describe('mail cleared storage (mail.cleared.v1)', () => {
  it('uses the contract key, per account, guests on the bare key', () => {
    expect(MAIL_CLEARED_KEY).toBe('mail.cleared.v1');
    expect(mailClearedKey(null)).toBe('mail.cleared.v1');
    expect(mailClearedKey('u1')).not.toBe(mailClearedKey('u2'));
  });

  it('adds ids, never removes one, and keeps accounts apart', () => {
    const s = store();
    addMailCleared('u1', ['2026-12-01-a'], s);
    addMailCleared('u1', ['2026-12-05-a'], s);
    expect([...readMailCleared('u1', s)].sort()).toEqual(['2026-12-01-a', '2026-12-05-a']);
    expect(readMailCleared('u2', s).size).toBe(0);
    expect(readMailCleared(null, s).size).toBe(0);
  });

  it('survives junk, a throwing getItem and a throwing setItem', () => {
    expect(parseMailCleared('nope')).toEqual([]);
    const s = store();
    s.data.set(mailClearedKey(null), '{not json');
    expect(readMailCleared(null, s).size).toBe(0);
    const broken = { getItem: () => { throw new Error('blocked'); }, setItem: () => { throw new Error('full'); } };
    expect(() => addMailCleared(null, ['2026-12-08-a'], broken)).not.toThrow();
    expect(readMailCleared(null, broken).has('2026-12-08-a')).toBe(true);
  });

  it('rejects ids that are not update ids', () => {
    expect(addMailCleared(null, ['<script>', ''], store()).size).toBe(0);
  });
});

describe('mail inbox model', () => {
  it('formats days and clips previews', () => {
    expect(formatMailDay('2026-12-08')).toBe('Dec 8');
    expect(formatMailDay('junk')).toBe('');
    expect(clipMailText('a  b', 90)).toBe('a b');
    expect(clipMailText('x'.repeat(200), 90)).toMatch(/x...$/);
  });

  it('lists newest first and drops cleared updates', () => {
    expect(visibleUpdates(CATALOG, new Set()).map((e) => e.id)).toEqual(['2026-12-08-a', '2026-12-05-a', '2026-12-01-a']);
    expect(visibleUpdates(CATALOG, new Set(['2026-12-08-a'])).map((e) => e.id)).toEqual(['2026-12-05-a', '2026-12-01-a']);
  });

  it('first run: only the newest counts as unread, and a cleared update never counts', () => {
    expect(unreadVisibleUpdates(CATALOG, EMPTY_MAIL_SEEN, new Set()).map((e) => e.id)).toEqual(['2026-12-08-a']);
    expect(unreadVisibleUpdates(CATALOG, EMPTY_MAIL_SEEN, new Set(['2026-12-08-a']))).toEqual([]);
    expect(isMailUnreadVisible({ caseMessages: [], catalog: CATALOG, cleared: new Set(['2026-12-08-a']), seen: EMPTY_MAIL_SEEN })).toBe(false);
    expect(isMailUnreadVisible({ caseMessages: [], catalog: CATALOG, cleared: new Set(), seen: EMPTY_MAIL_SEEN })).toBe(true);
  });

  it('rows carry the unread flag and a short preview', () => {
    const rows = buildUpdateRows(CATALOG, EMPTY_MAIL_SEEN, new Set());
    expect(rows.map((r) => r.unread)).toEqual([true, false, false]);
    expect(rows[0]).toMatchObject({ dayLabel: 'Dec 8', heading: 'Head 2026-12-08-a', preview: 'A line of news.' });
  });

  it('opens on Updates', () => {
    expect(defaultMailList({ caseMessages: [], catalog: CATALOG, cleared: new Set(), seen: EMPTY_MAIL_SEEN })).toBe('updates');
  });
});

describe('mail source', () => {
  it('loads the catalog once, does not cache a rejection, and clearing also marks seen', async () => {
    const loadCatalog = vi.fn<() => Promise<readonly MailUpdateEntry[]>>()
      .mockRejectedValueOnce(new Error('offline'))
      .mockResolvedValue(CATALOG);
    const source = createMailSource({ getScope: () => 'acct-1', loadCatalog });
    await expect(source.listUpdates()).rejects.toThrow('offline');
    expect(await source.listUpdates()).toBe(CATALOG);
    await source.listUpdates();
    expect(loadCatalog).toHaveBeenCalledTimes(2);
    expect(source.getCleared().size).toBe(0);
    source.clearUpdates(['2026-12-08-a']);
    expect(source.getCleared().has('2026-12-08-a')).toBe(true);
    expect(source.getSeen().updatesSeenThrough).toBe('2026-12-08-a');
    expect((await source.listCaseMessages())).toEqual([]);
  });
});
