/**
 * Mail look candidates (MAZER-MSG-003 walkthrough) and the lab switch that selects them. Pure: no Phaser, no DOM.
 *
 * `?lab=mail` turns the whole Mail layer on for THIS page load only (never stored, like `?lab=update-ready`). The look
 * and state query params exist only so the options page can show each candidate on the real app:
 *
 *   ?lab=mail
 *   &mailSymbol=A|B|C|D   Menu button symbol: A none (today), B envelope, C spark dot, D diamond   (absent = A)
 *   &mailRow=A|B|C        Mail row look + place: A tint at top, B neon edge after Leaderboard, C dotted ring above Settings
 *   &mailCard=A|B|C       inbox / update card look: A two-line neon card, B letter, C timeline
 *   &mailAsk=signed-in|cant-sign-in      which Ask-for-help variant the compose screen shows
 *   &mailState=release|reply|both|read|empty   what is unread (see mailStubSource.ts)
 *   &mailThread=replied|resolved         how far the sample thread has got
 *   &lab=update-ready     (the existing switch) shows the Update-ready row and ring "!" too
 */
import type { MailStubState, MailStubThread } from './mailStubSource';
import type { MailComposeVariant } from './mailTypes';

export type MailSymbolLook = 'envelope' | 'spark' | 'diamond';
export type MailRowLook = 'tint' | 'edge' | 'dots';
export type MailRowPosition = 'top' | 'mid' | 'low';
export type MailCardLook = 'card' | 'letter' | 'timeline';

export interface MailLab {
  readonly enabled: boolean;
  readonly symbol: MailSymbolLook | null;
  readonly row: { readonly look: MailRowLook; readonly position: MailRowPosition };
  readonly card: MailCardLook;
  readonly ask: MailComposeVariant;
  readonly state: MailStubState;
  readonly thread: MailStubThread;
}

export const MAIL_LAB_QUERY_PARAM = 'lab';
export const MAIL_LAB_QUERY_ON = 'mail';

const SYMBOLS: Readonly<Record<string, MailSymbolLook | null>> = { A: null, B: 'envelope', C: 'spark', D: 'diamond' };
const ROWS: Readonly<Record<string, { look: MailRowLook; position: MailRowPosition }>> = {
  A: { look: 'tint', position: 'top' },
  B: { look: 'edge', position: 'mid' },
  C: { look: 'dots', position: 'low' }
};
const CARDS: Readonly<Record<string, MailCardLook>> = { A: 'card', B: 'letter', C: 'timeline' };
const STATES: readonly string[] = ['release', 'reply', 'both', 'read', 'empty'];

export const DISABLED_MAIL_LAB: MailLab = Object.freeze({
  ask: 'signed-in',
  card: 'card',
  enabled: false,
  row: Object.freeze({ look: 'tint', position: 'top' }),
  state: 'release',
  symbol: null,
  thread: 'replied'
});

export const parseMailLab = (search: string | URLSearchParams | null | undefined): MailLab => {
  let params: URLSearchParams;
  try {
    params = search instanceof URLSearchParams
      ? search
      : new URLSearchParams(typeof search === 'string' ? search : '');
  } catch {
    return DISABLED_MAIL_LAB;
  }
  const labValues = params.getAll(MAIL_LAB_QUERY_PARAM);
  if (labValues.includes('off') || !labValues.includes(MAIL_LAB_QUERY_ON)) {
    return DISABLED_MAIL_LAB;
  }
  // The last value wins, so a later options-page step can override an earlier pick.
  const last = (key: string): string | null => params.getAll(key).pop() ?? null;
  const pick = (key: string): string => (last(key) ?? 'A').toUpperCase();
  const state = last('mailState') ?? '';
  return {
    ask: last('mailAsk') === 'cant-sign-in' ? 'cant-sign-in' : 'signed-in',
    card: CARDS[pick('mailCard')] ?? 'card',
    enabled: true,
    row: ROWS[pick('mailRow')] ?? ROWS.A!,
    state: (STATES.includes(state) ? state : 'release') as MailStubState,
    symbol: SYMBOLS[pick('mailSymbol')] ?? null,
    thread: last('mailThread') === 'resolved' ? 'resolved' : 'replied'
  };
};
