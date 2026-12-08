import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import { HELP_COPY, HELP_TOPICS } from '../../src/ui/help/helpState';

/**
 * Source pins for two layout defects Zac reported on the Help form (2026-12-08): the topic chip text ("Question") ran
 * out of its pill at 360 px wide and below, and the form title ("Contact support") broke onto two lines at 375 px and
 * below. jsdom has no layout, so these pin the rules and the copy that keep it fixed; the real measurement is the
 * headless phone probe recorded in the PR (chromium and webkit, 320 to 412 px wide).
 */
const css = readFileSync(resolve(process.cwd(), 'src/ui/help/help.css'), 'utf8');

const ruleBody = (selector: string): string => {
  const start = css.indexOf(`${selector} {`);
  expect(start, `${selector} rule exists`).toBeGreaterThanOrEqual(0);
  return css.slice(start, css.indexOf('}', start));
};

describe('Help form layout (chips and title)', () => {
  it('a chip grows to share the row but never shrinks below its own word', () => {
    const chip = ruleBody('.mazer-help__chip');
    expect(chip).toMatch(/flex:\s*1 1 auto;/);
    expect(chip).toMatch(/white-space:\s*nowrap;/);
    // Equal zero-basis shares with min-width 0 are what cut "Question" off the pill.
    expect(chip).not.toMatch(/flex:\s*1 1 0/);
    expect(chip).not.toMatch(/min-width:\s*0/);
  });

  it('the chip row wraps instead of squeezing when the four do not fit', () => {
    expect(ruleBody('.mazer-help__chips')).toMatch(/flex-wrap:\s*wrap;/);
  });

  it('the title sits flush left under the kicker instead of centred in the narrow header box', () => {
    expect(ruleBody('.mazer-help__heading .mazer-help__title')).toMatch(/text-align:\s*left;/);
  });

  it('both titles stay short enough for one line next to Close at 320 px (28 px type, about 160 px of room)', () => {
    // "Contact support" measured 225 px wide at 28 px and wrapped at 375 px and below; "Contact us" measures about 150 px.
    expect(HELP_COPY.formTitle.length).toBeLessThanOrEqual(11);
    expect(HELP_COPY.title.length).toBeLessThanOrEqual(11);
  });

  it('the receipt card is one shrinkable column and its reference row wraps (Copy was clipped at 360 px and below)', () => {
    expect(ruleBody('.mazer-help__receipt')).toMatch(/grid-template-columns:\s*minmax\(0,\s*1fr\);/);
    expect(ruleBody('.mazer-help__receipt-ref')).toMatch(/flex-wrap:\s*wrap;/);
  });

  it('every topic chip label is a single short word (nowrap chips must fit four across at 360 px)', () => {
    for (const topic of HELP_TOPICS) {
      expect(topic.chip).toMatch(/^\S+$/);
      expect(topic.chip.length).toBeLessThanOrEqual(8);
    }
  });
});
