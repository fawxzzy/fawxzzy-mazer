import { readFileSync, readdirSync, statSync } from 'node:fs';
import { join, sep } from 'node:path';
import { describe, expect, it } from 'vitest';

/*
 * 2026-12-09 jitter fix: on a real phone the centred mode of "Choose a maze" shook 1 css px every frame once the rail came
 * to rest. Root cause: the scroll-snap target was the card, and the card is turned (perspective / rotateY) and pushed back
 * by custom properties (--d / --ad) that JS derives from the scroll position, so the snap target moved with the scroll
 * position it was snapped to (WebKit: 515 <-> 516 flip-flop; Chromium: resting up to 8 px off centre).
 *
 * The pattern pinned here: an element that is a scroll-snap target is never transformed, directly or by another rule. The
 * transformed card sits inside an untransformed slot that carries the snap alignment. A real layout engine is not available
 * to the unit tests, so this reads the stylesheets and the rail source (the real-browser numbers are in the PR body).
 */

const ROOT = join(__dirname, '..', '..');
const read = (path: string): string => readFileSync(join(ROOT, path), 'utf8').replace(/\r\n/g, '\n');

interface Rule { body: string; selector: string }

const rulesOf = (css: string): Rule[] => {
  const stripped = css.replace(/\/\*[\s\S]*?\*\//g, '');
  const rules: Rule[] = [];
  for (const match of stripped.matchAll(/([^{}]+)\{([^{}]*)\}/g)) {
    const selector = match[1]!.trim();
    if (selector.startsWith('@')) continue;
    rules.push({ body: match[2]!, selector });
  }
  return rules;
};

const lastClass = (selector: string): string | null => {
  const compound = selector.split(/[\s>+~]+/).filter(Boolean).pop() ?? '';
  const names = [...compound.matchAll(/\.([\w-]+)/g)].map((m) => m[1]!);
  return names[0] ?? null;
};

const MOVES = /(perspective|rotate[XYZ]?|translate[XYZ3d]*|scale[XYZ3d]*|matrix)\(/;

const walk = (dir: string): string[] => readdirSync(dir).flatMap((name) => {
  const path = join(dir, name);
  return statSync(path).isDirectory() ? walk(path) : [path];
});

/** Dev-only stylesheets with a known, recorded exception (see the PR sweep table). */
const KNOWN_EXCEPTIONS = [join('src', 'ui', 'gameModeOptions') + sep];

describe('a scroll-snap target is never transformed (selector jitter, 2026-12-09)', () => {
  const css = read('src/ui/modeSelect/modeSelect.css');
  const rail = read('src/ui/modeSelect/modeSelectRail.ts');
  const rules = rulesOf(css);

  it('the snap alignment lives on the untransformed slot, not on the turned card', () => {
    const snapping = rules.filter((rule) => /scroll-snap-align\s*:/.test(rule.body));
    expect(snapping.map((rule) => rule.selector)).toEqual(['.mms-slot']);
    const slot = snapping[0]!;
    expect(slot.body).toMatch(/scroll-snap-stop\s*:\s*always/);
    expect(slot.body).not.toMatch(MOVES);
    const card = rules.find((rule) => rule.selector === '.mms-item')!;
    expect(card.body).not.toMatch(/scroll-snap/);
    expect(card.body).toMatch(/perspective\(/);
  });

  it('the rail wraps each card in a presentational slot and never rotates or moves the slot', () => {
    expect(rail).toContain("make(doc, 'div', 'mms-slot')");
    expect(rail).toContain("slot.setAttribute('role', 'presentation');");
    expect(rail).toContain('slot.append(item);');
    expect(rail).toContain('track.append(...slots);');
    // Only cards get the scroll-derived custom properties, never the slot.
    expect(rail).not.toMatch(/slot\.style/);
    expect(rail).not.toMatch(/setStyleOnChange\(slot/);
  });

  it('scroll targets and depth come from the slot geometry, not from rounded offsetLeft / offsetWidth of the card', () => {
    expect(rail).not.toMatch(/\.offsetLeft/);
    expect(rail).toContain('getBoundingClientRect()');
    expect(rail).toContain('resolveModeSelectRailScrollFor(slotBox(slot), rail.clientWidth)');
    expect(rail).toContain('resolveModeSelectRailDepth(placed[i]!, scrollLeft, railWidth)');
  });

  it('an unchanged scroll position makes no style write (the custom properties are set only on change)', () => {
    expect(rail).toContain('if (node.style.getPropertyValue(name) !== value) node.style.setProperty(name, value);');
    expect(rail).not.toMatch(/item\.style\.setProperty\('--d'/);
  });

  it('app-wide: no stylesheet transforms the element it also snaps (same rule or another rule on the same class)', () => {
    const offenders: string[] = [];
    for (const path of walk(join(ROOT, 'src')).filter((p) => p.endsWith('.css'))) {
      const rel = path.slice(ROOT.length + 1);
      if (KNOWN_EXCEPTIONS.some((prefix) => rel.startsWith(prefix))) continue;
      const fileRules = rulesOf(readFileSync(path, 'utf8').replace(/\r\n/g, '\n'));
      const snapClasses = new Set(
        fileRules.filter((rule) => /scroll-snap-align\s*:/.test(rule.body)).map((rule) => lastClass(rule.selector)).filter(Boolean)
      );
      for (const rule of fileRules) {
        const cls = lastClass(rule.selector);
        if (cls && snapClasses.has(cls) && /(^|[;\s])transform\s*:/.test(rule.body) && MOVES.test(rule.body)) {
          offenders.push(`${rel}: ${rule.selector}`);
        }
      }
    }
    expect(offenders).toEqual([]);
  });

  it('the recorded exception is the dev-only options page, which no shipped code imports', () => {
    const dormant = read('src/ui/gameModeOptions/gameModeOptions.css');
    // Still the same shape there (follow-up in the PR sweep table); when it is fixed, delete this and the exception.
    expect(dormant).toMatch(/\.gm-v-depth \.gm-item[\s\S]*perspective\(/);
    expect(read('tests/architecture/game-mode-options-dormant.test.ts')).toContain('stays out of the game');
  });
});
