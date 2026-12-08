import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import {
  UPDATE_CATALOG_DEFAULT_LIMIT,
  UpdateCatalogError,
  buildUpdateCatalog,
  newestUpdateId
} from '../../../src/ui/mail/updateCatalog';
import { BUNDLED_UPDATE_CATALOG } from '../../../src/ui/mail/bundledUpdateCatalog';

const entry = (id: string, extra: Record<string, unknown> = {}) => ({ id, releasedOn: id.slice(0, 10), headline: `Release ${id}`, lines: ['One plain line.'], ...extra });
const file = (id: string) => `/content/updates/entries/${id}.json`;
const files = (...ids: string[]): Record<string, unknown> => Object.fromEntries(ids.map((id) => [file(id), entry(id)]));
const problemsOf = (input: Record<string, unknown>, limit?: number): string => {
  try {
    buildUpdateCatalog(input, limit);
  } catch (error) {
    expect(error).toBeInstanceOf(UpdateCatalogError);
    return (error as UpdateCatalogError).problems.join('\n');
  }
  throw new Error('expected the catalog build to fail');
};

describe('buildUpdateCatalog', () => {
  it('sorts newest first by id regardless of file order', () => {
    const catalog = buildUpdateCatalog(files('2026-12-02-a', '2026-12-08-b', '2026-12-08-a', '2026-11-30-c'));
    expect(catalog.map((e) => e.id)).toEqual(['2026-12-08-b', '2026-12-08-a', '2026-12-02-a', '2026-11-30-c']);
  });

  it('keeps only the newest N (default 20)', () => {
    const ids = Array.from({ length: 25 }, (_, i) => `2026-11-${String(i + 1).padStart(2, '0')}-a`);
    const catalog = buildUpdateCatalog(files(...ids));
    expect(UPDATE_CATALOG_DEFAULT_LIMIT).toBe(20);
    expect(catalog).toHaveLength(20);
    expect(catalog[0].id).toBe('2026-11-25-a');
    expect(catalog[19].id).toBe('2026-11-06-a');
    expect(buildUpdateCatalog(files(...ids), 3).map((e) => e.id)).toEqual(['2026-11-25-a', '2026-11-24-a', '2026-11-23-a']);
  });

  it('an invalid entry that would be trimmed away still fails the build', () => {
    const input = { ...files(...Array.from({ length: 25 }, (_, i) => `2026-11-${String(i + 1).padStart(2, '0')}-a`)), [file('2026-10-01-a')]: entry('2026-10-01-a', { headline: '' }) };
    expect(problemsOf(input)).toMatch(/2026-10-01-a\.json: headline must not be empty/);
  });

  it('fails on an invalid entry and names the file and every problem (never drops it)', () => {
    const input = { ...files('2026-12-08-a'), [file('2026-12-09-a')]: entry('2026-12-09-a', { lines: ['see https://x.com'] }) };
    expect(problemsOf(input)).toMatch(/2026-12-09-a\.json: lines\[0\] must not contain a link/);
  });

  it('fails when the file name does not match the id', () => {
    expect(problemsOf({ [file('2026-12-08-b')]: entry('2026-12-08-a') })).toMatch(/file name must be 2026-12-08-a\.json/);
  });

  it('fails on a duplicate id (two files, one id)', () => {
    expect(problemsOf({ 'a/2026-12-08-a.json': entry('2026-12-08-a'), 'b/2026-12-08-a.json': entry('2026-12-08-a') })).toMatch(/already used by/);
  });

  it('fails on invisible characters left in the source text', () => {
    expect(problemsOf({ [file('2026-12-08-a')]: entry('2026-12-08-a', { headline: `Hi${String.fromCodePoint(0x202e)} there` }) })).toMatch(/invisible character/);
  });

  it('fails on a non-object file, a JSON array, and a bad limit', () => {
    expect(problemsOf({ [file('2026-12-08-a')]: 'text' })).toMatch(/entry must be an object/);
    expect(problemsOf({ [file('2026-12-08-a')]: [] })).toMatch(/entry must be an object/);
    expect(problemsOf(files('2026-12-08-a'), 0)).toMatch(/limit must be/);
  });

  it('reports all problems together', () => {
    const input = { [file('2026-12-08-a')]: entry('2026-12-08-a', { headline: '' }), [file('2026-12-08-b')]: entry('2026-12-08-b', { lines: [] }) };
    expect(problemsOf(input).split('\n').filter((l) => l.startsWith('  - ') || l.includes('.json:')).length).toBeGreaterThanOrEqual(2);
  });

  it('accepts an empty catalog (no entries yet)', () => {
    expect(buildUpdateCatalog({})).toEqual([]);
    expect(newestUpdateId([])).toBeNull();
  });

  it('returns frozen entries so a caller cannot edit the catalog', () => {
    const [first] = buildUpdateCatalog(files('2026-12-08-a'));
    expect(Object.isFrozen(first)).toBe(true);
    expect(Object.isFrozen(first.lines)).toBe(true);
  });

  it('newestUpdateId finds the max id whatever the order', () => {
    expect(newestUpdateId(buildUpdateCatalog(files('2026-12-02-a', '2026-12-08-a', '2026-11-30-c')))).toBe('2026-12-08-a');
  });
});

describe('the catalog compiled from content/updates/entries', () => {
  const dir = resolve(__dirname, '../../../content/updates/entries');
  const names = readdirSync(dir).filter((name) => name.endsWith('.json')).sort();

  it('has at least one entry and every file in the folder is an entry (no stray files)', () => {
    expect(names.length).toBeGreaterThan(0);
    expect(readdirSync(dir).filter((name) => !name.endsWith('.json'))).toEqual([]);
  });

  it('builds from the raw files exactly like the bundled glob does', () => {
    const raw = Object.fromEntries(names.map((name) => [name, JSON.parse(readFileSync(join(dir, name), 'utf8')) as unknown]));
    const direct = buildUpdateCatalog(raw);
    expect(BUNDLED_UPDATE_CATALOG).toEqual(direct);
    expect(BUNDLED_UPDATE_CATALOG.length).toBe(Math.min(names.length, UPDATE_CATALOG_DEFAULT_LIMIT));
  });

  it('ships the current-release example entry', () => {
    expect(BUNDLED_UPDATE_CATALOG.some((e) => e.id === '2026-12-08-a')).toBe(true);
  });
});

describe('boot budget: the catalog is never on the boot path', () => {
  const srcRoot = resolve(__dirname, '../../../src');
  const walk = (dir: string): string[] => readdirSync(dir).flatMap((name) => {
    const full = join(dir, name);
    return statSync(full).isDirectory() ? walk(full) : /\.(ts|tsx|mjs|js)$/.test(name) ? [full] : [];
  });

  it('no source file imports bundledUpdateCatalog statically (use import() to lazy-load it)', () => {
    const offenders = walk(srcRoot).filter((path) => {
      if (path.endsWith('bundledUpdateCatalog.ts')) {
        return false;
      }
      const text = readFileSync(path, 'utf8');
      return /^\s*(?:import|export)\b[^;]*?from\s+['"][^'"]*bundledUpdateCatalog['"]/m.test(text);
    });
    expect(offenders).toEqual([]);
  });
});
