import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it, vi } from 'vitest';
import {
  normalizeHelpSendContext,
  readHelpDeviceContext,
  resolveHelpPlatform,
  resolveHelpStandalone,
  resolveHelpViewport,
  type HelpSendContext
} from '../../src/ui/help/helpContext';
import { createHelpPopup } from '../../src/ui/help/helpPopup';
import {
  HELP_CATEGORIES,
  HELP_CONTACT_EMAIL,
  HELP_CONTACT_HREF,
  HELP_COPY,
  HELP_FAQ_ROWS,
  HELP_MESSAGE_MAX,
  HELP_TOPICS,
  buildHelpPayload,
  canSendHelp,
  copyHelpRef,
  createHelpDraft,
  formatHelpRetryWait,
  normalizeHelpRef,
  reduceHelpDraft,
  resolveHelpFaqRows,
  resolveHelpResultNotice,
  resolveHelpViewModel,
  type HelpDraft,
  type HelpEvent,
  type HelpSubmitResult
} from '../../src/ui/help/helpState';

/**
 * Help screen (MAZER-ONB-001 family; redesign picks 1B-4B, 2026-12-07): the pure rules behind the sheet. No jsdom here, so
 * every rule lives in helpState.ts / helpContext.ts and is pinned against it; the popup is driven once through a small
 * fake document (the kit primitives pattern of tests/ui/dom-primitives.test.ts) for Copy and Done.
 */

const ROOT = process.cwd();
const read = (path: string): string => readFileSync(resolve(ROOT, path), 'utf8').replace(/\r\n?/g, '\n');

const run = (events: readonly HelpEvent[], from: HelpDraft = createHelpDraft()): HelpDraft => (
  events.reduce((draft, event) => reduceHelpDraft(draft, event), from)
);
const filled = (): HelpDraft => run([
  { type: 'open-form' },
  { type: 'message', message: '  The star will not open.  ' }
]);
const sending = (): HelpDraft => reduceHelpDraft(filled(), { type: 'submit' });
const signedInSending = (): HelpDraft => run([
  { type: 'open-form', category: 'bug' },
  { type: 'message', message: 'The star will not open.' },
  { type: 'submit' }
], createHelpDraft({ signedIn: true }));

const ALL_RESULTS: readonly HelpSubmitResult[] = [
  { ref: 'MZ-4K7P2X', status: 'saved' },
  { retryAfterSeconds: 120, status: 'rate_limited' },
  { status: 'bad_email' },
  { status: 'message_empty' },
  { status: 'message_too_long' },
  { status: 'offline' },
  { status: 'failed' }
];

const CONTEXT: HelpSendContext = Object.freeze({
  buildId: 'abc1234',
  gameMode: 'endless',
  platform: 'ios' as const,
  playerLevel: 12,
  standalone: true,
  viewport: '390x844'
});

describe('help draft reducer', () => {
  it('starts on the Help home with nothing pre-filled and no email field in the draft (2026-12-08: no email box)', () => {
    const guest = createHelpDraft();
    expect(guest).toEqual({ category: null, message: '', notice: null, phase: 'editing', ref: null, signedIn: false, view: 'answers' });
    expect(createHelpDraft({ signedIn: true })).toMatchObject({ signedIn: true });
    expect(canSendHelp(guest)).toBe(false);
    expect(reduceHelpDraft(guest, { type: 'open-form' }).view).toBe('form');
  });

  it('every topic tile pre-tags the form with its p_category; tiles and chips share one table', () => {
    expect(HELP_TOPICS.map((topic) => topic.id)).toEqual([...HELP_CATEGORIES]);
    expect(HELP_CATEGORIES).toEqual(['bug', 'question', 'idea', 'other']);
    expect(HELP_TOPICS.map((topic) => topic.title)).toEqual(['Report a bug', 'Ask a question', 'Share an idea', 'Something else']);
    for (const topic of HELP_TOPICS) {
      const draft = run([{ type: 'open-form', category: topic.id }, { type: 'message', message: 'hi' }]);
      expect(draft.category, topic.id).toBe(topic.id);
      expect(buildHelpPayload(draft, {}).p_category, topic.id).toBe(topic.id);
    }
    // A junk category from a tile is ignored (the server would store NULL anyway).
    expect(reduceHelpDraft(createHelpDraft(), { type: 'open-form', category: 'nope' as never }).category).toBeNull();
  });

  it('a chip picks the topic, another chip switches it, the same chip clears it; chips are locked while sending', () => {
    const open = run([{ type: 'open-form' }]);
    const bug = reduceHelpDraft(open, { type: 'category', category: 'bug' });
    expect(bug.category).toBe('bug');
    expect(reduceHelpDraft(bug, { type: 'category', category: 'idea' }).category).toBe('idea');
    expect(reduceHelpDraft(bug, { type: 'category', category: 'bug' }).category).toBeNull();
    const busy = signedInSending();
    expect(reduceHelpDraft(busy, { type: 'category', category: 'idea' })).toBe(busy);
    for (const category of HELP_CATEGORIES) {
      expect(buildHelpPayload(reduceHelpDraft(open, { type: 'category', category }), {}).p_category).toBe(category);
    }
  });

  it('Send stays off until the message has text (whitespace does not count)', () => {
    const open = run([{ type: 'open-form' }]);
    expect(canSendHelp(open)).toBe(false);
    expect(canSendHelp(reduceHelpDraft(open, { type: 'message', message: '   ' }))).toBe(false);
    expect(canSendHelp(reduceHelpDraft(open, { type: 'message', message: 'hi' }))).toBe(true);
    expect(reduceHelpDraft(open, { type: 'submit' })).toBe(open);
  });

  it('there is no email event or email check: Send needs only the message, and the payload never carries an address', () => {
    const draft = run([{ type: 'open-form' }, { type: 'message', message: 'hi' }]);
    expect(reduceHelpDraft(draft, { type: 'submit' }).phase).toBe('sending');
    expect(Object.keys(draft).sort()).toEqual(['category', 'message', 'notice', 'phase', 'ref', 'signedIn', 'view']);
    // Guest or signed in, p_email is null: the server reads the account email (a signed-out caller is refused there).
    expect(buildHelpPayload(draft, CONTEXT).p_email).toBeNull();
    expect(buildHelpPayload(signedInSending(), CONTEXT).p_email).toBeNull();
  });

  it('bad_email (the account email cannot be used) keeps the message, shows Contact us, and gives no text box', () => {
    const after = reduceHelpDraft(signedInSending(), { type: 'result', result: { status: 'bad_email' } });
    expect(after).toMatchObject({ message: 'The star will not open.', phase: 'editing', signedIn: true });
    expect(after.notice).toEqual({ contact: true, message: HELP_COPY.accountEmailUnusable, retry: false, tone: 'info' });
    const model = resolveHelpViewModel(after);
    expect(model.contactFallback).toEqual({ email: HELP_CONTACT_EMAIL, href: HELP_CONTACT_HREF, lede: HELP_COPY.contactFallbackLede });
    expect(model).not.toHaveProperty('emailShown');
    // The message is still there, so Send works again at once.
    expect(canSendHelp(after)).toBe(true);
    expect(reduceHelpDraft(after, { type: 'submit' }).phase).toBe('sending');
  });

  it('caps the message at the server cap (2000 characters, counted as code points)', () => {
    const open = run([{ type: 'open-form' }]);
    expect(reduceHelpDraft(open, { type: 'message', message: 'x'.repeat(HELP_MESSAGE_MAX + 50) }).message).toHaveLength(HELP_MESSAGE_MAX);
    const emoji = '\u{1F31F}'.repeat(HELP_MESSAGE_MAX + 1);
    expect(Array.from(reduceHelpDraft(open, { type: 'message', message: emoji }).message)).toHaveLength(HELP_MESSAGE_MAX);
    expect(HELP_MESSAGE_MAX).toBe(2000);
  });

  it('sending locks the fields and ignores Back, typing and a second submit', () => {
    const draft = sending();
    expect(draft.phase).toBe('sending');
    expect(reduceHelpDraft(draft, { type: 'back' })).toBe(draft);
    expect(reduceHelpDraft(draft, { type: 'message', message: 'other' })).toBe(draft);
    expect(reduceHelpDraft(draft, { type: 'submit' })).toBe(draft);
    expect(resolveHelpViewModel(draft)).toMatchObject({ fieldsDisabled: true, sendDisabled: true, sendLabel: HELP_COPY.sending });
  });

  it('after a failed or offline send the Send button reads "Try again"; a rate limit or bad email keeps "Send"', () => {
    const result = (r: HelpSubmitResult) => reduceHelpDraft(sending(), { type: 'result', result: r });
    expect(resolveHelpViewModel(result({ status: 'failed' })).sendLabel).toBe(HELP_COPY.tryAgain);
    expect(resolveHelpViewModel(result({ status: 'offline' })).sendLabel).toBe(HELP_COPY.tryAgain);
    expect(resolveHelpViewModel(result({ retryAfterSeconds: 60, status: 'rate_limited' })).sendLabel).toBe(HELP_COPY.send);
    expect(resolveHelpViewModel(result({ status: 'bad_email' })).sendLabel).toBe(HELP_COPY.send);
  });

  it('saved: the reference comes from the RPC answer, the message clears, and no green banner shows (the receipt does)', () => {
    const sent = reduceHelpDraft(sending(), { type: 'result', result: { ref: 'MZ-4K7P2X', status: 'saved' } });
    expect(sent).toMatchObject({ message: '', notice: null, phase: 'sent', ref: 'MZ-4K7P2X' });
    const model = resolveHelpViewModel(sent);
    expect(model.formHidden).toBe(true);
    expect(model.notice).toBeNull();
    expect(model.receipt).toEqual({ line: 'We reply to your account email. Quote the reference if you write again.', ref: 'MZ-4K7P2X' });
    expect(model.secondaryLabel).toBe(HELP_COPY.done);
    // Back from the receipt (the old path) starts clean, keeping who is signed in.
    expect(reduceHelpDraft(sent, { type: 'back' })).toEqual(createHelpDraft());
  });

  it('saved without a usable ref: no reference row, a shorter reply line, never an invented code', () => {
    for (const ref of [null, 'MZ-0O1IL0', 'bogus']) {
      const sent = reduceHelpDraft(sending(), { type: 'result', result: { ref, status: 'saved' } });
      expect(sent.ref, String(ref)).toBeNull();
      expect(resolveHelpViewModel(sent).receipt, String(ref)).toEqual({ line: 'We reply to your account email.', ref: null });
    }
  });

  it('a signed-in receipt names the account email, and Back from it stays signed in', () => {
    const sent = reduceHelpDraft(signedInSending(), { type: 'result', result: { ref: 'MZ-7U5HEP', status: 'saved' } });
    expect(resolveHelpViewModel(sent).receipt?.line).toBe('We reply to your account email. Quote the reference if you write again.');
    expect(reduceHelpDraft(sent, { type: 'back' })).toEqual(createHelpDraft({ signedIn: true }));
  });

  it('every failure keeps the message and the topic, so a retry loses nothing', () => {
    for (const result of ALL_RESULTS.filter((r) => r.status !== 'saved')) {
      const after = reduceHelpDraft(sending(), { type: 'result', result });
      expect(after.phase, result.status).toBe('editing');
      expect(after.message, result.status).toBe('  The star will not open.  ');
      expect(after.ref, result.status).toBeNull();
    }
  });

  it('Back keeps what was typed (an accidental Back loses nothing) and clears the notice', () => {
    const failed = reduceHelpDraft(sending(), { type: 'result', result: { status: 'failed' } });
    const back = reduceHelpDraft(failed, { type: 'back' });
    expect(back).toMatchObject({ message: '  The star will not open.  ', notice: null, view: 'answers' });
    expect(reduceHelpDraft(back, { type: 'open-form', category: 'idea' })).toMatchObject({ category: 'idea', message: '  The star will not open.  ' });
  });

  it('a result that arrives when nothing is sending is ignored', () => {
    const draft = filled();
    expect(reduceHelpDraft(draft, { type: 'result', result: { ref: 'MZ-4K7P2X', status: 'saved' } })).toBe(draft);
  });
});

describe('help notices', () => {
  it('every notice is calm: tone info or success only, never error or warning', () => {
    for (const result of ALL_RESULTS) {
      expect(['info', 'success'], result.status).toContain(resolveHelpResultNotice(result).tone);
    }
  });

  it('rate_limited ALWAYS shows Contact us with the support address, whatever the wait', () => {
    for (const seconds of [1, 60, 1500, 3600, 86_400, Number.NaN, -5, 0]) {
      const after = reduceHelpDraft(sending(), { type: 'result', result: { retryAfterSeconds: seconds, status: 'rate_limited' } });
      expect(after.notice?.contact, String(seconds)).toBe(true);
      expect(resolveHelpViewModel(after).contactFallback, String(seconds)).toEqual({
        email: HELP_CONTACT_EMAIL,
        href: HELP_CONTACT_HREF,
        lede: HELP_COPY.contactFallbackLede
      });
    }
    expect(HELP_CONTACT_EMAIL).toBe('fawxzzy@gmail.com');
    expect(HELP_CONTACT_HREF).toBe('mailto:fawxzzy@gmail.com');
  });

  it('failed offers Try again plus the address; offline offers Try again only; an unusable account email offers the address only; message errors offer neither', () => {
    expect(resolveHelpResultNotice({ status: 'failed' })).toMatchObject({ contact: true, retry: true });
    expect(resolveHelpResultNotice({ status: 'offline' })).toMatchObject({ contact: false, retry: true });
    expect(resolveHelpResultNotice({ status: 'bad_email' })).toMatchObject({ contact: true, retry: false });
    for (const status of ['message_empty', 'message_too_long'] as const) {
      expect(resolveHelpResultNotice({ status }), status).toMatchObject({ contact: false, retry: false });
    }
  });

  it('the rate-limit wait reads in whole minutes (at least 1), hours past 90 minutes, singular for one', () => {
    expect(formatHelpRetryWait(1)).toBe('1 minute');
    expect(formatHelpRetryWait(60)).toBe('1 minute');
    expect(formatHelpRetryWait(61)).toBe('2 minutes');
    expect(formatHelpRetryWait(1500)).toBe('25 minutes');
    expect(formatHelpRetryWait(90 * 60)).toBe('90 minutes');
    expect(formatHelpRetryWait(90 * 60 + 1)).toBe('2 hours');
    expect(formatHelpRetryWait(86_400)).toBe('24 hours');
    expect(formatHelpRetryWait(Number.NaN)).toBe('1 minute');
    expect(HELP_COPY.rateLimited(1500)).toBe('You have sent a few messages already. Try again in 25 minutes.');
  });

  it('the address line shows only on the form and only when the notice asks for it', () => {
    const limited = reduceHelpDraft(sending(), { type: 'result', result: { retryAfterSeconds: 60, status: 'rate_limited' } });
    expect(resolveHelpViewModel({ ...limited, view: 'answers' }).contactFallback).toBeNull();
    const offline = reduceHelpDraft(sending(), { type: 'result', result: { status: 'offline' } });
    expect(resolveHelpViewModel(offline).contactFallback).toBeNull();
  });
});

describe('help reference and payload', () => {
  it('a reference is "MZ-" plus six characters from the no-0/O/1/I/L alphabet, exactly as the server sends it', () => {
    expect(normalizeHelpRef('MZ-4K7P2X')).toBe('MZ-4K7P2X');
    for (const bad of ['mz-4k7p2x', 'MZ-4K7P2', 'MZ-4K7P2XX', 'MZ-0K7P2X', 'MZ-IK7P2X', 'MZ-LK7P2X', 'MZ-OK7P2X', ' MZ-4K7P2X', 42, null, undefined]) {
      expect(normalizeHelpRef(bad), String(bad)).toBeNull();
    }
  });

  it('the payload is exactly the nine v2 parameters, trimmed; no user id, IP or device id (the server reads auth.uid())', () => {
    const payload = buildHelpPayload({ ...filled(), category: 'bug' }, CONTEXT);
    expect(payload).toEqual({
      p_build_id: 'abc1234',
      p_category: 'bug',
      p_email: null,
      p_game_mode: 'endless',
      p_message: 'The star will not open.',
      p_platform: 'ios',
      p_player_level: 12,
      p_standalone: true,
      p_viewport: '390x844'
    });
    expect(buildHelpPayload({ category: null, message: 'x' }, {})).toEqual({
      p_build_id: null, p_category: null, p_email: null, p_game_mode: null, p_message: 'x', p_platform: null, p_player_level: null, p_standalone: null, p_viewport: null
    });
  });
});

describe('help send context (what rides along, pick 4B; no longer listed on the form since 2026-12-08)', () => {
  it('names the platform with one of the four contract values (iPadOS reports a touch Mac)', () => {
    expect(resolveHelpPlatform({ userAgent: 'Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X)' })).toBe('ios');
    expect(resolveHelpPlatform({ maxTouchPoints: 5, platform: 'MacIntel', userAgent: 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7)' })).toBe('ios');
    expect(resolveHelpPlatform({ maxTouchPoints: 0, platform: 'MacIntel', userAgent: 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7)' })).toBe('desktop');
    expect(resolveHelpPlatform({ userAgent: 'Mozilla/5.0 (Linux; Android 15; Pixel 9)' })).toBe('android');
    expect(resolveHelpPlatform({ userAgent: 'Mozilla/5.0 (Windows NT 10.0; Win64; x64)' })).toBe('desktop');
    expect(resolveHelpPlatform({ userAgent: 'SomeConsole/1.0' })).toBe('other');
    expect(resolveHelpPlatform({})).toBeNull();
    expect(resolveHelpPlatform(undefined)).toBeNull();
  });

  it('installed app vs browser tab; null when the browser cannot tell', () => {
    expect(resolveHelpStandalone({ navigator: { standalone: true } })).toBe(true);
    expect(resolveHelpStandalone({ matchMedia: () => ({ matches: true }), navigator: {} })).toBe(true);
    expect(resolveHelpStandalone({ matchMedia: () => ({ matches: false }), navigator: {} })).toBe(false);
    expect(resolveHelpStandalone({ navigator: { standalone: false } })).toBe(false);
    expect(resolveHelpStandalone({ navigator: {} })).toBeNull();
    expect(resolveHelpStandalone({ matchMedia: () => { throw new Error('x'); }, navigator: {} })).toBeNull();
    expect(resolveHelpStandalone(undefined)).toBeNull();
  });

  it('screen size is "WxH" in CSS pixels, or null when it would fail the server shape', () => {
    expect(resolveHelpViewport(390, 844)).toBe('390x844');
    expect(resolveHelpViewport(390.4, 843.6)).toBe('390x844');
    expect(resolveHelpViewport(5, 844)).toBeNull();
    expect(resolveHelpViewport(Number.NaN, 844)).toBeNull();
    expect(resolveHelpViewport('390', 844)).toBeNull();
    expect(readHelpDeviceContext({ innerHeight: 844, innerWidth: 390, matchMedia: () => ({ matches: false }), navigator: { userAgent: 'iPhone' } }))
      .toEqual({ platform: 'ios', standalone: false, viewport: '390x844' });
  });

  it('applies the server rules client side: "menu"/"play" are never a game mode, junk becomes null', () => {
    expect(normalizeHelpSendContext(CONTEXT)).toEqual(CONTEXT);
    for (const gameMode of ['menu', 'play', 'Endless', 'has space', '']) {
      expect(normalizeHelpSendContext({ ...CONTEXT, gameMode }).gameMode, gameMode).toBeNull();
    }
    expect(normalizeHelpSendContext({ buildId: 'bad build!', platform: 'win' as never, playerLevel: -1, standalone: 'yes' as never, viewport: '390*844' }))
      .toEqual({ buildId: null, gameMode: null, platform: null, playerLevel: null, standalone: null, viewport: null });
    expect(normalizeHelpSendContext({ playerLevel: 1_000_001 }).playerLevel).toBeNull();
  });

  it('the payload carries exactly the normalized context fields, and no sent-with line exists on the form', () => {
    const payload = buildHelpPayload({ category: null, message: 'x' }, CONTEXT);
    expect(payload).toMatchObject({
      p_build_id: 'abc1234', p_game_mode: 'endless', p_platform: 'ios', p_player_level: 12, p_standalone: true, p_viewport: '390x844'
    });
    // A "menu" mode is dropped before it is sent, so the server never receives a screen state as the mode.
    expect(buildHelpPayload({ category: null, message: 'x' }, normalizeHelpSendContext({ ...CONTEXT, gameMode: 'menu' })).p_game_mode).toBeNull();
    const helpContextSource = read('src/ui/help/helpContext.ts');
    expect(helpContextSource).not.toMatch(/deviceId|device_id|ipAddress|ip_address|localStorage|fingerprint/);
    expect(helpContextSource).not.toMatch(/resolveHelpAttachedParts|Sent with your message/);
    expect(JSON.stringify(HELP_COPY)).not.toMatch(/Sent with your message/);
  });
});

describe('help view model', () => {
  it('the Help home first, then the form titled Contact us', () => {
    expect(resolveHelpViewModel(createHelpDraft())).toMatchObject({ notice: null, receipt: null, secondaryLabel: HELP_COPY.back, title: HELP_COPY.title, view: 'answers' });
    expect(resolveHelpViewModel(filled()).title).toBe(HELP_COPY.formTitle);
  });

  it('no email box for anyone: the form shows the account line instead, signed in or not', () => {
    const signedIn = run([{ type: 'open-form' }], createHelpDraft({ signedIn: true }));
    for (const model of [resolveHelpViewModel(filled()), resolveHelpViewModel(signedIn)]) {
      expect(model.replyingLine).toBe("We'll reply to your account email.");
      expect(model).not.toHaveProperty('emailShown');
    }
  });

  it('the reply line is withdrawn while the notice says the account email cannot be used', () => {
    const unusable = reduceHelpDraft(sending(), { type: 'result', result: { status: 'bad_email' } });
    expect(unusable.notice?.message).toBe(HELP_COPY.accountEmailUnusable);
    expect(resolveHelpViewModel(unusable).replyingLine).toBeNull();
    expect(resolveHelpViewModel(unusable).contactFallback).not.toBeNull();
    const failed = reduceHelpDraft(sending(), { type: 'result', result: { status: 'failed' } });
    expect(resolveHelpViewModel(failed).replyingLine).toBe(HELP_COPY.replyingToAccount);
    expect(resolveHelpViewModel(reduceHelpDraft(unusable, { type: 'message', message: 'more text' })).replyingLine).toBe(HELP_COPY.replyingToAccount);
  });

  it('the shard answer shows only while shards can appear', () => {
    expect(resolveHelpFaqRows().map((row) => row.id)).toEqual(['progress', 'sound']);
    expect(resolveHelpFaqRows({ includeShards: true }).map((row) => row.id)).toEqual(['progress', 'shards', 'sound']);
    expect(resolveHelpViewModel(createHelpDraft(), { includeShards: true }).faqRows).toBe(HELP_FAQ_ROWS);
  });

  it('"All tips" (moved from the Guide foot) shows only when the scene passes its label', () => {
    expect(resolveHelpViewModel(createHelpDraft()).allTips).toBeNull();
    expect(resolveHelpViewModel(createHelpDraft(), { allTipsLabel: null }).allTips).toBeNull();
    expect(resolveHelpViewModel(createHelpDraft(), { allTipsLabel: 'All tips' }).allTips).toEqual({ label: 'All tips', lede: HELP_COPY.allTipsLede });
  });

  it('the short answers name only things the game has (Profile, Sound, the Menu) and each fits two short lines', () => {
    for (const row of HELP_FAQ_ROWS) {
      expect(row.answer.length, row.id).toBeLessThanOrEqual(90);
      expect(row.question.length, row.id).toBeLessThanOrEqual(40);
      expect(row.answer, row.id).not.toMatch(/teleport|skill|rank|compass|feedback/i);
    }
  });
});

describe('help receipt Copy', () => {
  it('copies the server reference; no clipboard, a refusal or no ref is a quiet "failed"', async () => {
    const writeText = vi.fn(async (_text: string) => {});
    await expect(copyHelpRef('MZ-4K7P2X', { writeText })).resolves.toBe('copied');
    expect(writeText).toHaveBeenCalledWith('MZ-4K7P2X');
    await expect(copyHelpRef('MZ-4K7P2X', null)).resolves.toBe('failed');
    await expect(copyHelpRef('MZ-4K7P2X', { writeText: async () => { throw new Error('denied'); } })).resolves.toBe('failed');
    await expect(copyHelpRef(null, { writeText })).resolves.toBe('failed');
    expect(writeText).toHaveBeenCalledTimes(1);
  });
});

// A small fake document: enough of the DOM for the popup and the kit primitives (no jsdom; package.json is frozen).
type Listener = (event: { type: string; preventDefault: () => void }) => void;
class FakeElement {
  readonly attributes = new Map<string, string>();
  readonly children: FakeElement[] = [];
  readonly dataset: Record<string, string> = {};
  readonly listeners = new Map<string, Listener[]>();
  className = '';
  disabled = false;
  hidden = false;
  id = '';
  name = '';
  type = '';
  value = '';
  textContent = '';
  placeholder = '';
  autocomplete = '';
  inputMode = '';
  htmlFor = '';
  href = '';
  required = false;
  noValidate = false;
  maxLength = -1;
  rows = 0;
  tabIndex = 0;
  focused = 0;
  parentElement: FakeElement | null = null;
  constructor(readonly tagName: string) {}
  readonly classList = {
    toggle: (name: string, on: boolean): void => {
      const names = new Set(this.className.split(/\s+/).filter(Boolean));
      if (on) names.add(name); else names.delete(name);
      this.className = [...names].join(' ');
    },
    contains: (name: string): boolean => this.className.split(/\s+/).includes(name)
  };
  append(...nodes: FakeElement[]): void { for (const node of nodes) { node.parentElement = this; this.children.push(node); } }
  replaceChildren(...nodes: FakeElement[]): void { this.children.splice(0, this.children.length); this.append(...nodes); }
  setAttribute(name: string, value: string): void { this.attributes.set(name, value); }
  getAttribute(name: string): string | null { return this.attributes.get(name) ?? null; }
  addEventListener(name: string, listener: Listener): void { this.listeners.set(name, [...(this.listeners.get(name) ?? []), listener]); }
  focus(): void { this.focused += 1; }
  click(): void { for (const listener of this.listeners.get('click') ?? []) listener({ preventDefault: () => {}, type: 'click' }); }
  fire(name: string): void { for (const listener of this.listeners.get(name) ?? []) listener({ preventDefault: () => {}, type: name }); }
  all(): FakeElement[] { return [this, ...this.children.flatMap((child) => child.all())]; }
  find(className: string): FakeElement {
    const hit = this.all().find((node) => node.className.split(/\s+/).includes(className));
    if (!hit) throw new Error(`no .${className}`);
    return hit;
  }
  shown(): boolean { for (let node: FakeElement | null = this; node; node = node.parentElement) { if (node.hidden) return false; } return true; }
}
const fakeDocument = (): Document => ({ createElement: (tag: string) => new FakeElement(tag.toUpperCase()) }) as unknown as Document;
const flushPromises = async (): Promise<void> => { for (let i = 0; i < 5; i += 1) await Promise.resolve(); };

describe('help popup (fake document): tiles, chips, no email box, receipt Copy and Done', () => {
  const mount = (options: Parameters<typeof createHelpPopup>[0]) => {
    const popup = createHelpPopup(options, fakeDocument());
    return { popup, root: popup.root as unknown as FakeElement };
  };
  const hasClass = (root: FakeElement, className: string): boolean => root.all().some((node) => node.className.split(/\s+/).includes(className));

  it('a tile opens the form tagged with its topic and the pressed chip follows; the sent payload carries it', () => {
    const onSubmit = vi.fn();
    const { popup, root } = mount({ onSubmit, signedIn: true });
    const tiles = root.all().filter((node) => node.className === 'mazer-help__topic');
    expect(tiles.map((tile) => tile.dataset.topic)).toEqual(['bug', 'question', 'idea', 'other']);
    tiles[2]!.click();
    expect(popup.getDraft()).toMatchObject({ category: 'idea', view: 'form' });
    const chips = root.all().filter((node) => node.className === 'mazer-help__chip');
    expect(chips.map((chip) => chip.getAttribute('aria-pressed'))).toEqual(['false', 'false', 'true', 'false']);
    chips[0]!.click();
    expect(chips.map((chip) => chip.getAttribute('aria-pressed'))).toEqual(['true', 'false', 'false', 'false']);
    // No email box and no sent-with line (2026-12-08); only the account line sits under the message.
    expect(hasClass(root, 'mazer-help__email')).toBe(false);
    expect(hasClass(root, 'mazer-help__attached')).toBe(false);
    expect(hasClass(root, 'mazer-help__attached-values')).toBe(false);
    expect(root.find('mazer-help__replying').textContent).toBe("We'll reply to your account email.");
    const textarea = root.find('mazer-help__textarea');
    textarea.value = 'hi';
    textarea.fire('input');
    root.find('mazer-help__form').fire('submit');
    expect(onSubmit).toHaveBeenCalledTimes(1);
    expect(buildHelpPayload(onSubmit.mock.calls[0]![0] as HelpDraft, CONTEXT)).toMatchObject({ p_category: 'bug', p_email: null });
  });

  it('a guest sees the same form: no email box, no sent-with line, the same account line', () => {
    const { popup, root } = mount({});
    popup.dispatch({ type: 'open-form' });
    expect(hasClass(root, 'mazer-help__email')).toBe(false);
    expect(hasClass(root, 'mazer-help__attached')).toBe(false);
    expect(root.find('mazer-help__replying').hidden).toBe(false);
    expect(root.find('mazer-help__replying').textContent).toBe("We'll reply to your account email.");
  });

  it('an unusable account email shows the Contact us address in the form and keeps the message', () => {
    const { popup, root } = mount({ signedIn: true });
    popup.dispatch({ type: 'open-form', category: 'bug' });
    popup.dispatch({ type: 'message', message: 'hi' });
    popup.dispatch({ type: 'submit' });
    popup.dispatch({ type: 'result', result: { status: 'bad_email' } });
    expect(popup.getDraft()).toMatchObject({ message: 'hi', phase: 'editing' });
    expect(root.find('mazer-help__contact').shown()).toBe(true);
    expect(root.find('mazer-help__contact-link').textContent).toBe('fawxzzy@gmail.com');
    expect(root.find('mazer-help__notice-slot').children).toHaveLength(1);
    expect(root.find('mazer-help__send').disabled).toBe(false);
  });

  it('the receipt shows the RPC reference; Copy writes it and reads "Copied"; Done closes the sheet', async () => {
    const writeText = vi.fn(async (_text: string) => {});
    const onClose = vi.fn();
    const { popup, root } = mount({ clipboard: { writeText }, onClose, signedIn: true });
    popup.dispatch({ type: 'open-form', category: 'bug' });
    popup.dispatch({ type: 'message', message: 'hi' });
    popup.dispatch({ type: 'submit' });
    popup.dispatch({ type: 'result', result: { ref: 'MZ-4K7P2X', status: 'saved' } });
    expect(root.classList.contains('mazer-help--receipt')).toBe(true);
    expect(root.find('mazer-help__receipt').shown()).toBe(true);
    expect(root.find('mazer-help__fields').hidden).toBe(true);
    expect(root.find('mazer-help__send').hidden).toBe(true);
    expect(root.find('mazer-help__notice-slot').children).toHaveLength(0);
    expect(root.find('mazer-help__receipt-title').textContent).toBe('Sent to the Mazer team');
    expect(root.find('mazer-help__receipt-ref-code').textContent).toBe('MZ-4K7P2X');
    expect(root.find('mazer-help__receipt-line').textContent).toBe('We reply to your account email. Quote the reference if you write again.');
    const copy = root.find('mazer-help__receipt-copy');
    expect(copy.textContent).toBe('Copy');
    copy.click();
    await flushPromises();
    expect(writeText).toHaveBeenCalledWith('MZ-4K7P2X');
    expect(copy.textContent).toBe('Copied');
    const done = root.find('mazer-help__back');
    expect(done.textContent).toBe('Done');
    done.click();
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  it('while sending, Done/Back is disabled and the topic chips are locked', () => {
    const { popup, root } = mount({ signedIn: true });
    popup.dispatch({ type: 'open-form' });
    popup.dispatch({ type: 'message', message: 'hi' });
    popup.dispatch({ type: 'submit' });
    expect(root.find('mazer-help__back').disabled).toBe(true);
    expect(root.all().filter((node) => node.className === 'mazer-help__chip').every((chip) => chip.disabled)).toBe(true);
  });
});

describe('help sheet isolation (source pins)', () => {
  const popup = read('src/ui/help/helpPopup.ts');
  const mount = read('src/ui/help/helpMount.ts');
  const css = read('src/ui/help/help.css');
  const state = read('src/ui/help/helpState.ts');
  const context = read('src/ui/help/helpContext.ts');
  const submit = read('src/legacy-runtime/legacyHelpSubmit.ts');

  it('uses the kit button and status banner and the kit field look for the message box, never red inline errors', () => {
    expect(popup).toContain('createMazerButton');
    expect(popup).toContain('mazer-field mazer-help__message');
    expect(popup).toContain('createStatusBanner');
    expect(popup).not.toMatch(/tone:\s*'(error|warning)'/);
    expect(css).not.toMatch(/semantic-danger|semantic-warning|tone-error|#[0-9a-f]{3,8}\b/i);
  });

  it('the typed message is never logged or stored, and no email or sent-with markup exists in the sheet', () => {
    expect(popup).not.toMatch(/mazer-help__email|mazer-help__attached|emailLabel|attachedLede|type:\s*'email'/);
    expect(css).not.toMatch(/mazer-help__attached|mazer-help__email/);
    for (const [name, source] of [['popup', popup], ['mount', mount], ['state', state], ['context', context], ['submit', submit]] as const) {
      expect(source, name).not.toMatch(/console\.\w+\(|localStorage\.|sessionStorage\.|sendBeacon\(|recordTelemetry|trackEvent/);
    }
  });

  it('the message box carries the 2000 cap and every tap target is at least 44px', () => {
    expect(popup).toContain('maxLength = HELP_MESSAGE_MAX');
    for (const selector of ['question', 'chip', 'receipt-copy\\.mazer-button']) {
      expect(css, selector).toMatch(new RegExp(`\\.mazer-help__${selector}\\s*\\{[\\s\\S]*?min-height:\\s*var\\(--mazer-token-touch-target-min, 44px\\)`));
    }
    expect(css).toMatch(/\.mazer-help__topic\s*\{[\s\S]*?min-height:\s*72px/);
  });

  it('the reference reads large and never wraps; the receipt hides the old notice slot', () => {
    expect(css).toMatch(/\.mazer-help__receipt-ref-code\s*\{[^}]*font:\s*700 1\.25rem[^}]*white-space:\s*nowrap/);
    expect(css).toMatch(/\.mazer-help--receipt \.mazer-help__notice-slot\s*\{\s*display:\s*none/);
  });

  it('no preview plumbing: no ?help* query flags, no enhance hook, no lab object in the sheet', () => {
    for (const [name, source] of [['popup', popup], ['mount', mount], ['state', state], ['context', context]] as const) {
      expect(source, name).not.toMatch(/URLSearchParams|location\.search|helpLab|enhance\(|\?help[A-Z]/);
    }
  });

  it('the sheet shares the rating popup scrim (z-index, key isolation) and restores focus on close', () => {
    expect(mount).toContain('FEEDBACK_SCRIM_CLASS');
    expect(mount).toContain('installFeedbackKeyIsolation');
    expect(mount).toMatch(/previousFocus\?\.focus\(/);
  });
});
