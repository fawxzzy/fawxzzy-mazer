import type { MailUpdateEntry } from './mailTypes';

/**
 * Pure validator for one UPDATE entry (MAZER-MSG-001, Mail contract section 3). No DOM, no network, no node APIs, so the
 * same code runs in the app, in vitest, in the build plugin and (bundled) in scripts/release-messages.
 *
 * Fail closed: anything not on the allowed shape is an error (unknown keys, wrong types, URLs, markup, empty lines).
 * Invisible characters (bidirectional controls, zero-width, C0/C1 controls) are STRIPPED from the cleaned entry and
 * counted in `stripped`; the build loader treats stripped > 0 as an error so the source file gets fixed.
 */

export const UPDATE_HEADLINE_MAX = 40;
export const UPDATE_LINE_MAX = 90;
export const UPDATE_LINES_MIN = 1;
export const UPDATE_LINES_MAX = 3;

/** `YYYY-MM-DD-<one lowercase letter>`: 26 releases per day, and string order is chronological order. */
export const UPDATE_ID_PATTERN = /^(\d{4})-(\d{2})-(\d{2})-[a-z]$/;
const DATE_PATTERN = /^(\d{4})-(\d{2})-(\d{2})$/;

const ALLOWED_KEYS = new Set(['id', 'releasedOn', 'headline', 'lines', 'notable']);
// Invisible code point ranges, written as numbers so no invisible character ever sits in this source file: C0 controls
// (except tab, LF, CR, which are rejected below instead), DEL and C1 controls, soft hyphen, Arabic letter mark,
// zero-width and bidi marks (U+200B-200F), bidi embeddings/overrides (U+202A-202E), word joiner and invisible operators
// (U+2060-2064), bidi isolates and deprecated format controls (U+2066-206F), and the BOM.
const INVISIBLE_RANGES: ReadonlyArray<readonly [number, number]> = [
  [0x00, 0x08], [0x0b, 0x0c], [0x0e, 0x1f], [0x7f, 0x9f], [0xad, 0xad], [0x61c, 0x61c], [0x200b, 0x200f],
  [0x202a, 0x202e], [0x2060, 0x2064], [0x2066, 0x206f], [0xfeff, 0xfeff]
];
// Look-alike invisibles that are REJECTED outright (never stripped): Unicode tag characters (U+E0000-E007F, used to hide
// text), Hangul filler (U+3164), Mongolian vowel separator (U+180E) and combining grapheme joiner (U+034F).
const REJECTED_INVISIBLE_RANGES: ReadonlyArray<readonly [number, number]> = [
  [0x034f, 0x034f], [0x180e, 0x180e], [0x3164, 0x3164], [0xe0000, 0xe007f]
];
const hasRejectedInvisible = (text: string): boolean =>
  Array.from(text).some((char) => REJECTED_INVISIBLE_RANGES.some(([low, high]) => (char.codePointAt(0) as number) >= low && (char.codePointAt(0) as number) <= high));
// Fullwidth full stop, ideographic full stop and halfwidth ideographic full stop all read as a dot to a person.
const DOT_LOOKALIKES = /[\uff0e\u3002\uff61]/g;
const LINE_BREAK_CODES: ReadonlySet<number> = new Set([0x09, 0x0a, 0x0d, 0x2028, 0x2029]);

const isInvisible = (codePoint: number): boolean => INVISIBLE_RANGES.some(([low, high]) => codePoint >= low && codePoint <= high);
const hasLineBreak = (text: string): boolean => Array.from(text).some((char) => LINE_BREAK_CODES.has(char.codePointAt(0) as number));

const URL_SCHEME = /\b[a-z][a-z0-9+.-]*:\/\//i;
const URL_PSEUDO_SCHEME = /\b(?:mailto|javascript|data|file|tel|sms|blob):/i;
const URL_WWW = /\bwww\./i;
const URL_DOMAIN = /\b[a-z0-9-]+(?:\.[a-z0-9-]+)*\.(?:com|net|org|io|app|dev|gg|me|co|us|uk|ly|xyz|info|biz|tv|gov|edu|ai|ru|cn|de|fr)\b/i;
const EMAIL_LIKE = /\S+@\S+/;
const MARKUP_CHARS = /[<>`*[\]{}\\]/;
const HTML_ENTITY = /&#?[a-z0-9]+;/i;
const HEADING_START = /^\s*#/;

export interface UpdateEntryValidation {
  ok: boolean;
  /** Plain-words problems, each prefixed with the field. Empty when ok. */
  errors: string[];
  /** The cleaned entry (invisible characters stripped, text trimmed, NFC). Present only when ok. */
  entry: MailUpdateEntry | null;
  /** How many invisible characters were stripped across all fields. */
  stripped: number;
}

/** Calendar-real `YYYY-MM-DD` (rejects 2026-02-30). */
export const isRealIsoDate = (value: string): boolean => {
  const match = DATE_PATTERN.exec(value);
  if (match === null) {
    return false;
  }
  const year = Number(match[1]);
  const month = Number(match[2]);
  const day = Number(match[3]);
  const date = new Date(Date.UTC(year, month - 1, day));
  return date.getUTCFullYear() === year && date.getUTCMonth() === month - 1 && date.getUTCDate() === day;
};

export const isValidUpdateId = (value: string): boolean => {
  const match = UPDATE_ID_PATTERN.exec(value);
  return match !== null && isRealIsoDate(`${match[1]}-${match[2]}-${match[3]}`);
};

const codePointLength = (value: string): number => Array.from(value).length;

interface CleanedText {
  text: string;
  stripped: number;
}

const cleanText = (raw: string): CleanedText => {
  const kept = Array.from(raw).filter((char) => !isInvisible(char.codePointAt(0) as number));
  return { text: kept.join('').normalize('NFC').trim(), stripped: Array.from(raw).length - kept.length };
};

/** Plain-text rules shared by the headline and every line. Returns problems (without the field prefix). */
const textProblems = (raw: string, cleaned: string, max: number): string[] => {
  const problems: string[] = [];
  if (hasLineBreak(raw)) {
    problems.push('must be one line (no line breaks or tabs)');
  }
  if (cleaned === '') {
    problems.push('must not be empty');
    return problems;
  }
  if (codePointLength(cleaned) > max) {
    problems.push(`is ${codePointLength(cleaned)} characters, the limit is ${max}`);
  }
  if (hasRejectedInvisible(raw)) {
    problems.push('must not contain hidden characters');
  }
  const linkText = cleaned.replace(DOT_LOOKALIKES, '.');
  if (URL_SCHEME.test(linkText) || URL_PSEUDO_SCHEME.test(linkText) || URL_WWW.test(linkText) || URL_DOMAIN.test(linkText) || EMAIL_LIKE.test(linkText)) {
    problems.push('must not contain a link or address');
  }
  if (MARKUP_CHARS.test(cleaned) || HTML_ENTITY.test(cleaned) || HEADING_START.test(cleaned)) {
    problems.push('must be plain words (no markup characters)');
  }
  return problems;
};

export const validateUpdateEntry = (input: unknown): UpdateEntryValidation => {
  const errors: string[] = [];
  let stripped = 0;
  const fail = (): UpdateEntryValidation => ({ ok: false, errors, entry: null, stripped });

  if (typeof input !== 'object' || input === null || Array.isArray(input)) {
    errors.push('entry must be an object');
    return fail();
  }
  const record = input as Record<string, unknown>;
  for (const key of Object.keys(record)) {
    if (!ALLOWED_KEYS.has(key)) {
      errors.push(`unknown field "${key}" (allowed: id, releasedOn, headline, lines, notable)`);
    }
  }

  const id = record.id;
  if (typeof id !== 'string' || !isValidUpdateId(id)) {
    errors.push('id must look like 2026-12-08-a (a real date, then one lowercase letter)');
  }
  const releasedOn = record.releasedOn;
  if (typeof releasedOn !== 'string' || !isRealIsoDate(releasedOn)) {
    errors.push('releasedOn must be a real date like 2026-12-08');
  }

  let headline = '';
  if (typeof record.headline !== 'string') {
    errors.push('headline must be text');
  } else {
    const cleaned = cleanText(record.headline);
    stripped += cleaned.stripped;
    headline = cleaned.text;
    for (const problem of textProblems(record.headline, cleaned.text, UPDATE_HEADLINE_MAX)) {
      errors.push(`headline ${problem}`);
    }
  }

  const lines: string[] = [];
  if (!Array.isArray(record.lines)) {
    errors.push('lines must be a list of text');
  } else {
    if (record.lines.length < UPDATE_LINES_MIN || record.lines.length > UPDATE_LINES_MAX) {
      errors.push(`lines must have ${UPDATE_LINES_MIN} to ${UPDATE_LINES_MAX} entries, found ${record.lines.length}`);
    }
    record.lines.forEach((rawLine, index) => {
      if (typeof rawLine !== 'string') {
        errors.push(`lines[${index}] must be text`);
        return;
      }
      const cleaned = cleanText(rawLine);
      stripped += cleaned.stripped;
      lines.push(cleaned.text);
      for (const problem of textProblems(rawLine, cleaned.text, UPDATE_LINE_MAX)) {
        errors.push(`lines[${index}] ${problem}`);
      }
    });
  }

  if (record.notable !== undefined && typeof record.notable !== 'boolean') {
    errors.push('notable must be true or false when present');
  }

  if (errors.length > 0) {
    return fail();
  }
  const entry: MailUpdateEntry = {
    id: record.id as string,
    releasedOn: record.releasedOn as string,
    headline,
    lines
  };
  if (record.notable === true) {
    entry.notable = true;
  }
  return { ok: true, errors, entry, stripped };
};
