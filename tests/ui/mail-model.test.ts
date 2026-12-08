import { describe, expect, it } from 'vitest';
import { DISABLED_MAIL_LAB, parseMailLab } from '../../src/ui/mail/mailLook';
import { resolveMailSuggestion } from '../../src/ui/mail/mailSuggest';
import { createStubMailDataSource, MAIL_STUB_CASE_ID, MAIL_STUB_UPDATES } from '../../src/ui/mail/mailStubSource';
import { markMailUpdateSeen, readMailSeen, resolveMailUnread } from '../../src/ui/mail/mailUnread';
import { clampMailMessage, isMailCaseId } from '../../src/ui/mail/mailViewModel';
import { MAIL_MESSAGE_MAX } from '../../src/ui/mail/mailCopy';

/** Mail walkthrough (MAZER-MSG-003): pure model pieces, stub data only, no network. */
describe('mail look params', () => {
  it('is off unless ?lab=mail is present, and ?lab=off wins', () => {
    expect(parseMailLab('')).toBe(DISABLED_MAIL_LAB);
    expect(parseMailLab('?lab=mail&lab=off').enabled).toBe(false);
    expect(parseMailLab('?lab=mail').enabled).toBe(true);
  });

  it('maps the picks and lets the last value win', () => {
    const lab = parseMailLab('?lab=mail&mailSymbol=B&mailRow=C&mailCard=B&mailAsk=cant-sign-in&mailThread=resolved&mailState=read&mailRow=B');
    expect(lab.symbol).toBe('envelope');
    expect(lab.row.position).toBe('mid');
    expect(lab.card).toBe('letter');
    expect(lab.ask).toBe('cant-sign-in');
    expect(lab.thread).toBe('resolved');
    expect(lab.state).toBe('read');
  });
});

describe('mail unread', () => {
  const updates = MAIL_STUB_UPDATES;
  it('treats only the newest update as unread on a first visit', () => {
    const r = resolveMailUnread({ updates, caseMessages: [], seen: { casesSeenThrough: null, updatesSeenThrough: null } });
    expect(r.unreadUpdateIds).toEqual([[...updates].sort((a, b) => (a.id < b.id ? -1 : 1)).pop()!.id]);
  });

  it('clears once the newest update is opened', () => {
    const newest = [...updates].sort((a, b) => (a.id < b.id ? -1 : 1)).pop()!;
    const seen = markMailUpdateSeen({ casesSeenThrough: null, updatesSeenThrough: null }, newest.id);
    expect(resolveMailUnread({ updates, caseMessages: [], seen }).unread).toBe(false);
  });

  it('survives broken storage', () => {
    expect(readMailSeen({ getItem: () => '{nope' }).updatesSeenThrough).toBeNull();
    expect(readMailSeen(null).casesSeenThrough).toBeNull();
  });
});

describe('mail suggestion', () => {
  it('stays quiet on short or unrelated text', () => {
    expect(resolveMailSuggestion('hi')).toBeNull();
    expect(resolveMailSuggestion('I really like the colours in this game')).toBeNull();
  });

  it('gives one answer for a sign-in problem', () => {
    expect(resolveMailSuggestion("I can't sign in to my account since this morning.")?.ruleId).toBe('sign-in');
  });
});

describe('mail case id and message limit', () => {
  it('accepts the stub case id and rejects look-alikes', () => {
    expect(isMailCaseId(MAIL_STUB_CASE_ID)).toBe(true);
    expect(isMailCaseId('H-4K7Q2I')).toBe(false);
    expect(isMailCaseId('X-4K7Q2M')).toBe(false);
  });

  it('clamps to the message limit', () => {
    expect(Array.from(clampMailMessage('a'.repeat(MAIL_MESSAGE_MAX + 50))).length).toBe(MAIL_MESSAGE_MAX);
  });
});

describe('mail stub source', () => {
  it('submits, then a reply to a resolved thread reopens it', async () => {
    const source = createStubMailDataSource({ state: 'both', thread: 'resolved' });
    const result = await source.replyToCase(MAIL_STUB_CASE_ID, 'It happened again');
    expect(result).toEqual({ reopened: true, status: 'sent' });
  });

  it('reports a failed send calmly when asked to', async () => {
    const source = createStubMailDataSource({ failSends: true });
    expect(await source.replyToCase(MAIL_STUB_CASE_ID, 'x')).toEqual({ status: 'failed' });
  });

  it('is empty when asked for the empty state', async () => {
    const source = createStubMailDataSource({ state: 'empty' });
    expect(await source.listUpdates()).toEqual([]);
    expect(await source.listCaseMessages()).toEqual([]);
  });
});
