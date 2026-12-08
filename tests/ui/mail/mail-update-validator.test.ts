import { describe, expect, it } from 'vitest';
import {
  UPDATE_HEADLINE_MAX,
  UPDATE_LINE_MAX,
  isRealIsoDate,
  isValidUpdateId,
  validateUpdateEntry
} from '../../../src/ui/mail/mailUpdateValidator';

// Invisible characters are built from code points so this file itself never contains one.
const ch = (codePoint: number): string => String.fromCodePoint(codePoint);
const LF = ch(0x0a);
const TAB = ch(0x09);
const RLO = ch(0x202e);

const good = () => ({ id: '2026-12-08-a', releasedOn: '2026-12-08', headline: 'Calmer menu', lines: ['A short plain line.'] });
const errorsFor = (patch: Record<string, unknown>): string[] => validateUpdateEntry({ ...good(), ...patch }).errors;

describe('validateUpdateEntry', () => {
  it('accepts a good entry and returns the cleaned copy', () => {
    const result = validateUpdateEntry({ ...good(), notable: true, lines: ['  one  ', 'two', 'three'] });
    expect(result.ok).toBe(true);
    expect(result.entry).toEqual({ id: '2026-12-08-a', releasedOn: '2026-12-08', headline: 'Calmer menu', lines: ['one', 'two', 'three'], notable: true });
    expect(result.stripped).toBe(0);
  });

  it('omits notable unless it is true', () => {
    expect(validateUpdateEntry({ ...good(), notable: false }).entry).not.toHaveProperty('notable');
  });

  it.each([null, undefined, 'text', 4, [], [good()]])('rejects a non-object entry (%j)', (value) => {
    expect(validateUpdateEntry(value).ok).toBe(false);
  });

  it('rejects unknown fields (a typo must not pass silently)', () => {
    expect(errorsFor({ notible: true }).join()).toMatch(/unknown field "notible"/);
  });

  describe('id and date', () => {
    it.each(['2026-12-08-a', '2026-02-28-z', '2028-02-29-b'])('accepts id %s', (id) => expect(isValidUpdateId(id)).toBe(true));
    it.each(['2026-12-08', '2026-12-08-A', '2026-12-08-aa', '2026-12-08-1', '2026-13-01-a', '2026-02-30-a', '26-12-08-a', ' 2026-12-08-a', `2026-12-08-a${LF}`, ''])(
      'rejects id %j',
      (id) => expect(isValidUpdateId(id)).toBe(false)
    );
    it.each(['2026-12-08', '2028-02-29'])('accepts date %s', (date) => expect(isRealIsoDate(date)).toBe(true));
    it.each(['2026-02-29', '2026-00-10', '2026-12-32', '2026-1-1', '2026/12/08', '20261208'])('rejects date %s', (date) => expect(isRealIsoDate(date)).toBe(false));
    it('reports a bad id and a bad date', () => {
      expect(errorsFor({ id: 'nope' }).join()).toMatch(/id must look like/);
      expect(errorsFor({ releasedOn: '2026-02-30' }).join()).toMatch(/releasedOn must be a real date/);
      expect(errorsFor({ id: 12, releasedOn: null }).length).toBe(2);
    });
  });

  describe('length caps', () => {
    it('allows exactly the cap and rejects one over (headline)', () => {
      expect(validateUpdateEntry({ ...good(), headline: 'x'.repeat(UPDATE_HEADLINE_MAX) }).ok).toBe(true);
      expect(errorsFor({ headline: 'x'.repeat(UPDATE_HEADLINE_MAX + 1) }).join()).toMatch(/headline is 41 characters, the limit is 40/);
    });
    it('allows exactly the cap and rejects one over (line)', () => {
      expect(validateUpdateEntry({ ...good(), lines: ['y'.repeat(UPDATE_LINE_MAX)] }).ok).toBe(true);
      expect(errorsFor({ lines: ['y'.repeat(UPDATE_LINE_MAX + 1)] }).join()).toMatch(/lines\[0\] is 91 characters, the limit is 90/);
    });
    it('counts characters, not UTF-16 units', () => {
      expect(validateUpdateEntry({ ...good(), headline: ch(0x1f600).repeat(UPDATE_HEADLINE_MAX) }).ok).toBe(true);
    });
    it('measures after trimming and stripping', () => {
      expect(validateUpdateEntry({ ...good(), headline: `  ${'x'.repeat(UPDATE_HEADLINE_MAX)}  ` }).ok).toBe(true);
    });
  });

  describe('lines', () => {
    it('needs 1 to 3 lines', () => {
      expect(errorsFor({ lines: [] }).join()).toMatch(/1 to 3 entries, found 0/);
      expect(errorsFor({ lines: ['a', 'b', 'c', 'd'] }).join()).toMatch(/1 to 3 entries, found 4/);
      expect(validateUpdateEntry({ ...good(), lines: ['a', 'b', 'c'] }).ok).toBe(true);
    });
    it('rejects empty and whitespace-only lines and headline', () => {
      expect(errorsFor({ lines: ['ok', '   '] }).join()).toMatch(/lines\[1\] must not be empty/);
      expect(errorsFor({ lines: [''] }).join()).toMatch(/lines\[0\] must not be empty/);
      expect(errorsFor({ headline: '  ' }).join()).toMatch(/headline must not be empty/);
    });
    it('rejects non-text values', () => {
      expect(errorsFor({ lines: 'one line' }).join()).toMatch(/lines must be a list/);
      expect(errorsFor({ lines: [3] }).join()).toMatch(/lines\[0\] must be text/);
      expect(errorsFor({ headline: 9 }).join()).toMatch(/headline must be text/);
      expect(errorsFor({ notable: 'yes' }).join()).toMatch(/notable must be true or false/);
    });
    it('rejects line breaks and tabs inside a line', () => {
      expect(errorsFor({ lines: [`one${LF}two`] }).join()).toMatch(/one line/);
      expect(errorsFor({ headline: `a${TAB}b` }).join()).toMatch(/one line/);
      expect(errorsFor({ lines: [`a${ch(0x2028)}b`] }).join()).toMatch(/one line/);
    });
  });

  describe('no links or addresses', () => {
    it.each([
      'See https://mazer.fawxzzy.com now',
      'http://example.org',
      'ftp://files',
      'Visit www.example',
      'Go to mazer.fawxzzy.com',
      'Open fawxzzy.com today',
      'mailto:fawxzzy@gmail.com',
      'javascript:alert(1)',
      'Write to someone@example',
      'data:text/html,hi'
    ])('rejects %j', (line) => {
      expect(errorsFor({ lines: [line] }).join()).toMatch(/link or address/);
    });
    it.each(['Version 1.2 is calmer.', 'Fixed the e.g. case.', 'Level 3.5 now loads.', 'Sound: on by default.'])('allows %j', (line) => {
      expect(validateUpdateEntry({ ...good(), lines: [line] }).ok).toBe(true);
    });
    it('applies to the headline too', () => {
      expect(errorsFor({ headline: 'Go to a.com' }).join()).toMatch(/headline must not contain a link/);
    });
  });

  describe('no markup', () => {
    it.each(['<b>bold</b>', 'a < b', 'use `code`', '**bold**', '[link](x)', '{x}', `back${ch(0x5c)}slash`, '&amp; more', '&#39;x', '# Heading', '> quote'])('rejects %j', (line) => {
      expect(errorsFor({ lines: [line] }).join()).toMatch(/plain words/);
    });
    it('allows ordinary punctuation', () => {
      expect(validateUpdateEntry({ ...good(), lines: ['Ready? Yes, it works - nice (finally)! It is 100% better; "really".'] }).ok).toBe(true);
    });
  });

  describe('invisible characters', () => {
    it('strips bidirectional controls and zero-width characters and counts them', () => {
      const result = validateUpdateEntry({
        ...good(),
        headline: `Cal${RLO}ember${ch(0x200b)} menu${ch(0x2066)}`,
        lines: [`${RLO}alert${ch(0x202c)} ok`]
      });
      expect(result.ok).toBe(true);
      expect(result.entry?.headline).toBe('Calember menu');
      expect(result.entry?.lines).toEqual(['alert ok']);
      expect(result.stripped).toBe(5);
    });
    it.each([0x200e, 0x200f, 0x61c, 0x202a, 0x202b, 0x202c, 0x202d, 0x202e, 0x2066, 0x2067, 0x2068, 0x2069, 0xfeff, 0x2060, 0x07, 0x85, 0x7f, 0xad])(
      'strips code point U+%s',
      (codePoint) => {
        const result = validateUpdateEntry({ ...good(), lines: [`a${ch(codePoint)}b`] });
        expect(result.ok).toBe(true);
        expect(result.entry?.lines).toEqual(['ab']);
        expect(result.stripped).toBe(1);
      }
    );
    it('a line of only invisible characters is empty, not valid', () => {
      expect(errorsFor({ lines: [`${RLO}${ch(0x200b)}`] }).join()).toMatch(/must not be empty/);
    });
    it('hides nothing: an invisible character cannot smuggle a link past the check', () => {
      expect(errorsFor({ lines: [`mazer${ch(0x200b)}.fawxzzy.com`] }).join()).toMatch(/link or address/);
      expect(errorsFor({ lines: [`ht${RLO}tps://x`] }).join()).toMatch(/link or address/);
    });
    it('normalises to NFC', () => {
      expect(validateUpdateEntry({ ...good(), headline: `Cafe${ch(0x301)}` }).entry?.headline).toBe(`Caf${ch(0xe9)}`);
    });
  });

  it('collects every problem at once', () => {
    const result = validateUpdateEntry({ id: 'x', releasedOn: 'y', headline: '', lines: [] });
    expect(result.ok).toBe(false);
    expect(result.entry).toBeNull();
    expect(result.errors.length).toBeGreaterThanOrEqual(4);
  });
});

describe('validator hardening (look-alike invisibles and dots)', () => {
  it.each([0xe0000, 0xe0041, 0xe007f, 0x3164, 0x180e, 0x034f])('rejects code point U+%s in a line', (codePoint) => {
    const result = validateUpdateEntry({ ...good(), lines: [`Plain${ch(codePoint)} words`] });
    expect(result.ok).toBe(false);
    expect(result.errors.join()).toMatch(/hidden characters/);
  });
  it('rejects a hidden character in the headline', () => {
    expect(errorsFor({ headline: `Calm${ch(0xe0061)}er` }).join()).toMatch(/headline must not contain hidden characters/);
  });
  it.each([0xff0e, 0x3002, 0xff61])('treats U+%s as a dot in a domain', (codePoint) => {
    expect(errorsFor({ lines: [`See example${ch(codePoint)}com now`] }).join()).toMatch(/link or address/);
  });
  it('treats a fullwidth dot after www as a link', () => {
    expect(errorsFor({ lines: [`Visit www${ch(0xff0e)}example`] }).join()).toMatch(/link or address/);
  });
});
