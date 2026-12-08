/**
 * Mail types (MAZER-MSG-001). Contract: the Mail contract v1, sections 2-4 (docs/ops/MAZER-RELEASE-MESSAGES.md
 * restates the update-entry format). Pure types only: no runtime, no DOM, no network.
 */

/** One UPDATE message, written by us and shipped inside the build (one file per entry under content/updates/entries). */
export interface MailUpdateEntry {
  /** Build-stable and sortable: `YYYY-MM-DD-<letter>`, e.g. `2026-12-08-a`. Also the entry's file name (`<id>.json`). */
  id: string;
  /** `YYYY-MM-DD`, a real calendar date. */
  releasedOn: string;
  /** 1..40 characters. */
  headline: string;
  /** 1..3 lines, each 1..90 characters, plain words, no markup, no links. */
  lines: string[];
  /** Rare: adds a ONE-TIME attention pulse the first time the entry is unread (never with reduced motion). */
  notable?: boolean;
}

export type MailCaseStatus = 'received' | 'replied' | 'resolved' | 'noted';

/** One message in a CASE thread (Help or Feedback the player sent). Declared here so every Mail module shares it. */
export interface MailCaseMessage {
  caseId: string;
  kind: 'help' | 'feedback';
  /** ISO 8601 time. */
  at: string;
  from: 'you' | 'team' | 'system';
  status: MailCaseStatus;
  /** <= 600 characters. */
  body: string;
}

/**
 * The shared unread marker (`mail.seen.v1`), per account (guests: per device). No numeric count anywhere.
 * `updatePulsedThrough` is an additive optional field: the newest notable update whose one-time pulse already played.
 */
export interface MailSeenState {
  updatesSeenThrough: string | null;
  casesSeenThrough: string | null;
  updatePulsedThrough?: string | null;
}
