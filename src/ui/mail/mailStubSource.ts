/**
 * Stub Mail source for the walkthrough (MAZER-MSG-003 preview). In-memory only: NO network, NO storage, NO Supabase,
 * no real submit. The example copy is real recent releases (Update ready, trail limit, key visibility) so the "What's
 * new" card reads like a true one. Later PRs replace this with the compiled catalog and the case RPC wrappers behind the
 * same MailDataSource interface.
 */
import type {
  MailCaseMessage,
  MailDataSource,
  MailReplyResult,
  MailSeenState,
  MailSubmitInput,
  MailSubmitResult,
  MailUpdateEntry
} from './mailTypes';

export type MailStubState = 'release' | 'reply' | 'both' | 'read' | 'empty';
export type MailStubThread = 'replied' | 'resolved';

export const MAIL_STUB_CASE_ID = 'H-4K7Q2M';

export const MAIL_STUB_UPDATES: readonly MailUpdateEntry[] = Object.freeze([
  {
    headline: 'Updates now tell you',
    id: '2026-12-04-a',
    lines: [
      'A gold "Update ready" row shows in the menu when a new version is waiting.',
      'Tap it when you are ready and Mazer loads the new build.'
    ],
    releasedOn: '2026-12-04'
  },
  {
    headline: 'A lighter trail',
    id: '2026-12-03-a',
    lines: ['The glowing trail now shows your last 25 steps, so long runs stay smooth.'],
    releasedOn: '2026-12-03'
  },
  {
    headline: 'Keys are easier to spot',
    id: '2026-12-02-a',
    lines: [
      'Keys glow in their own shape, with a soft ping to follow.',
      'A small counter shows how many keys are left on the level.'
    ],
    releasedOn: '2026-12-02'
  }
]);

const caseMessages = (thread: MailStubThread): readonly MailCaseMessage[] => {
  const base: MailCaseMessage[] = [
    {
      at: '2026-12-05T18:20:00Z',
      body: 'On my phone the maze looks cut off at the bottom on level 12.',
      caseId: MAIL_STUB_CASE_ID,
      from: 'you',
      kind: 'help',
      status: 'received'
    },
    {
      at: '2026-12-05T18:20:01Z',
      body: `We got your message. Your case number is ${MAIL_STUB_CASE_ID}.`,
      caseId: MAIL_STUB_CASE_ID,
      from: 'system',
      kind: 'help',
      status: 'received'
    },
    {
      at: '2026-12-06T14:05:00Z',
      body: 'Thanks for the detail. We can see it on a phone this size and it is on our list. We will write here when it changes.',
      caseId: MAIL_STUB_CASE_ID,
      from: 'team',
      kind: 'help',
      status: 'replied'
    }
  ];
  return thread === 'resolved'
    ? [...base, {
      at: '2026-12-07T09:30:00Z',
      body: 'This is fixed in the newest version. Reopen Mazer to get it. Reply here if it still happens.',
      caseId: MAIL_STUB_CASE_ID,
      from: 'team',
      kind: 'help',
      status: 'resolved'
    }]
    : base;
};

/** What the player has already opened, per lab state. The newest update is unread in 'release' and 'both'. */
const seenFor = (state: MailStubState, thread: MailStubThread): MailSeenState => {
  const newestCase = caseMessages(thread)[caseMessages(thread).length - 1]!.at;
  switch (state) {
    case 'release':
      return { casesSeenThrough: newestCase, updatesSeenThrough: '2026-12-03-a' };
    case 'reply':
      return { casesSeenThrough: '2026-12-05T18:20:01Z', updatesSeenThrough: '2026-12-04-a' };
    case 'both':
      return { casesSeenThrough: '2026-12-05T18:20:01Z', updatesSeenThrough: '2026-12-03-a' };
    case 'read':
      return { casesSeenThrough: newestCase, updatesSeenThrough: '2026-12-04-a' };
    case 'empty':
      return { casesSeenThrough: null, updatesSeenThrough: null };
  }
};

export interface MailStubOptions {
  readonly state?: MailStubState;
  readonly thread?: MailStubThread;
  /** Test seam for the receipt case id (default: the walkthrough example). */
  readonly caseId?: string;
  /** Test seam: make submit / reply fail (to see the calm in-flow notice). */
  readonly failSends?: boolean;
}

export const createStubMailDataSource = (options: MailStubOptions = {}): MailDataSource => {
  const state = options.state ?? 'release';
  const thread = options.thread ?? 'replied';
  let messages: MailCaseMessage[] = state === 'empty' ? [] : [...caseMessages(thread)];
  const updates = state === 'empty' ? [] : MAIL_STUB_UPDATES;
  let seen = seenFor(state, thread);
  let clock = 0;
  const stamp = (): string => new Date(Date.UTC(2026, 11, 8, 12, 0, clock++)).toISOString();
  return {
    getSeen: () => seen,
    listCaseMessages: () => Promise.resolve(messages),
    listUpdates: () => Promise.resolve(updates),
    replyToCase: (caseId: string, body: string): Promise<MailReplyResult> => {
      if (options.failSends === true) {
        return Promise.resolve({ status: 'failed' });
      }
      const last = [...messages].reverse().find((message) => message.caseId === caseId);
      const reopened = last?.status === 'resolved';
      messages = [...messages, {
        at: stamp(), body, caseId, from: 'you', kind: last?.kind ?? 'help', status: reopened ? 'received' : last?.status ?? 'received'
      }];
      return Promise.resolve({ reopened, status: 'sent' });
    },
    saveSeen: (next: MailSeenState) => { seen = next; },
    submitCase: (input: MailSubmitInput): Promise<MailSubmitResult> => {
      if (options.failSends === true) {
        return Promise.resolve({ status: 'failed' });
      }
      const caseId = options.caseId ?? MAIL_STUB_CASE_ID;
      messages = [...messages.filter((message) => message.caseId !== caseId), {
        at: stamp(), body: input.message, caseId, from: 'you', kind: 'help', status: 'received'
      }, {
        at: stamp(), body: `We got your message. Your case number is ${caseId}.`, caseId, from: 'system', kind: 'help', status: 'received'
      }];
      return Promise.resolve({ caseId, status: 'sent' });
    }
  };
};
