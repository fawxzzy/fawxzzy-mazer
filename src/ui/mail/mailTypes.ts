/**
 * Mail (MAZER-MSG-003 walkthrough): the shapes every Mail surface reads, and the ONE interface the views talk to.
 * Contract: C:\ATLAS\tmp\msg-contract-20261208\CONTRACT.md sections 3 and 4. Pure types, no DOM, no network.
 *
 * The walkthrough ships a STUB source (mailStubSource.ts). The real catalog source (updates compiled into the build) and
 * the real case source (RPCs, signed-in own rows only) are later PRs and plug in here without touching a view.
 */

/** One release note, written by us and shipped inside the build (contract section 3). */
export interface MailUpdateEntry {
  /** Build-stable and sortable, e.g. '2026-12-08-a'. */
  readonly id: string;
  /** 'YYYY-MM-DD'. */
  readonly releasedOn: string;
  /** <= 40 chars. */
  readonly headline: string;
  /** 1..3 lines, each <= 90 chars, plain words. */
  readonly lines: readonly string[];
  /** Rare: a one-time attention pulse the first time it is unread (not built in the walkthrough). */
  readonly notable?: boolean;
}

export type MailCaseStatus = 'received' | 'replied' | 'resolved' | 'noted';
export type MailCaseKind = 'help' | 'feedback';
export type MailCaseSender = 'you' | 'team' | 'system';

export interface MailCaseMessage {
  readonly caseId: string;
  readonly kind: MailCaseKind;
  /** ISO time. */
  readonly at: string;
  readonly from: MailCaseSender;
  readonly status: MailCaseStatus;
  /** <= 600 chars. */
  readonly body: string;
}

/** How the player reaches us: signed in (never an email) or "can't sign in" (one email, used once). */
export type MailComposeVariant = 'signed-in' | 'cant-sign-in';

export interface MailSubmitInput {
  readonly variant: MailComposeVariant;
  readonly message: string;
  /** Only for 'cant-sign-in'. Never pre-filled, never stored on the device. */
  readonly contactEmail?: string;
  /** Set when the player pressed "Still need help" after a suggestion: tags the case `tried: <ruleId>`. */
  readonly triedRuleId?: string;
}

export type MailSubmitResult =
  | { readonly status: 'sent'; readonly caseId: string }
  | { readonly status: 'failed' };

export type MailReplyResult =
  | { readonly status: 'sent'; readonly reopened: boolean }
  | { readonly status: 'failed' };

export interface MailSeenState {
  /** The newest update id the player has opened (ids sort by time). Null = no record yet (first run). */
  readonly updatesSeenThrough: string | null;
  /** ISO time of the newest case message the player has opened. Null = no record yet. */
  readonly casesSeenThrough: string | null;
}

/** The only thing Mail views call. All methods may reject; a view treats a rejection as "could not load" (in-flow notice). */
export interface MailDataSource {
  listUpdates(): Promise<readonly MailUpdateEntry[]>;
  /** Every message of every case the player owns, oldest first (the views group by caseId). Capped by the source. */
  listCaseMessages(): Promise<readonly MailCaseMessage[]>;
  getSeen(): MailSeenState;
  saveSeen(next: MailSeenState): void;
  submitCase(input: MailSubmitInput): Promise<MailSubmitResult>;
  /** A follow-up on an existing case; on a resolved case it reopens it. */
  replyToCase(caseId: string, body: string): Promise<MailReplyResult>;
}
