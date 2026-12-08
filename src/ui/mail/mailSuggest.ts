/**
 * Suggest-before-send (contract section 4): after a ~800 ms pause in typing, show ONE matching answer from a FIXED rule
 * list. No model, no network. Send is never blocked by it. Pure.
 *
 *  - Fail-closed: a message that touches safety, money or accounts-of-others never gets a canned answer (NEVER_MATCH).
 *  - A rule needs a clear keyword hit; no hit = no suggestion (silence beats a wrong answer).
 */
export interface MailSuggestionRule {
  readonly id: string;
  readonly title: string;
  readonly answer: string;
  readonly pattern: RegExp;
}

export const MAIL_SUGGEST_MIN_CHARS = 12;

/** Anything here means a person must read it: no suggestion at all. */
const NEVER_MATCH = /\b(hurt|harm|abus|bull(y|ied)|scared|afraid|unsafe|stranger|threat|suicid|kill|dying|refund|charge[ds]?|payment|billing|credit card|parent|police|private|address)\w*/i;

export const MAIL_SUGGESTION_RULES: readonly MailSuggestionRule[] = Object.freeze([
  {
    answer: 'Check that Caps Lock is off and try once more. After a few tries in a row, sign-in pauses for a short while.',
    id: 'sign-in',
    pattern: /\b(sign[ -]?in|log[ -]?in|password|locked out)\b/i,
    title: 'Trouble signing in'
  },
  {
    answer: 'Close Mazer completely and open it again. If the gold Update ready row is in the menu, tap it to load the newest version.',
    id: 'update',
    pattern: /\b(old version|not updating|won'?t update|update)\b/i,
    title: 'Not on the newest version'
  },
  {
    answer: 'Close other apps and tabs, then reopen Mazer. If a long run feels heavy, go back to the main menu and start fresh.',
    id: 'slow',
    pattern: /\b(lag|laggy|slow|freez\w*|stutter\w*|choppy)\b/i,
    title: 'The game feels slow'
  },
  {
    answer: 'Open the menu and check that Sound says On. On an iPhone also check the silent switch and the volume.',
    id: 'sound',
    pattern: /\b(sound|audio|music|volume|no noise)\b/i,
    title: 'No sound'
  }
]);

export interface MailSuggestion {
  readonly ruleId: string;
  readonly title: string;
  readonly answer: string;
}

export const resolveMailSuggestion = (message: string): MailSuggestion | null => {
  const text = message.trim();
  if (Array.from(text).length < MAIL_SUGGEST_MIN_CHARS || NEVER_MATCH.test(text)) {
    return null;
  }
  const rule = MAIL_SUGGESTION_RULES.find((candidate) => candidate.pattern.test(text));
  return rule === undefined ? null : { answer: rule.answer, ruleId: rule.id, title: rule.title };
};
