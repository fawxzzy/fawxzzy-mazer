import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { UPDATE_ENTRIES_DIR, readUpdateEntryFiles, updateCatalogPlugin } from '../../../scripts/build/updateCatalogPlugin';

const roots: string[] = [];
const makeRoot = (files: Record<string, string>): string => {
  const root = mkdtempSync(join(tmpdir(), 'mazer-catalog-'));
  roots.push(root);
  mkdirSync(join(root, UPDATE_ENTRIES_DIR), { recursive: true });
  for (const [name, text] of Object.entries(files)) {
    writeFileSync(join(root, UPDATE_ENTRIES_DIR, name), text);
  }
  return root;
};
const entryJson = (id: string, extra: Record<string, unknown> = {}): string => (
  JSON.stringify({ id, releasedOn: id.slice(0, 10), headline: 'Head', lines: ['A plain line.'], ...extra })
);

/** Runs the plugin's buildStart the way Rollup would and returns the message passed to this.error (or null). */
const runBuildStart = (root: string): string | null => {
  let message: string | null = null;
  const plugin = updateCatalogPlugin(root);
  const hook = plugin.buildStart as (this: { error: (m: string) => never }) => void;
  hook.call({
    error: (m: string): never => {
      message = m;
      throw new Error(m);
    }
  });
  return message;
};

afterEach(() => {
  while (roots.length > 0) {
    rmSync(roots.pop() as string, { recursive: true, force: true });
  }
});

describe('updateCatalogPlugin (fails the build on a bad entry)', () => {
  it('applies to builds only', () => {
    expect(updateCatalogPlugin('.').apply).toBe('build');
  });

  it('passes a valid folder', () => {
    const root = makeRoot({ '2026-12-08-a.json': entryJson('2026-12-08-a') });
    expect(() => runBuildStart(root)).not.toThrow();
  });

  it('passes when the folder is missing or empty (no entries yet)', () => {
    expect(() => runBuildStart(makeRoot({}))).not.toThrow();
    expect(() => runBuildStart(join(tmpdir(), 'mazer-catalog-does-not-exist'))).not.toThrow();
  });

  it('fails the build on an invalid entry and names the file', () => {
    const root = makeRoot({ '2026-12-08-a.json': entryJson('2026-12-08-a', { lines: ['see https://example.com'] }) });
    expect(() => runBuildStart(root)).toThrow(/2026-12-08-a\.json: lines\[0\] must not contain a link/);
  });

  it('fails on broken JSON, a stray non-json file, and a mismatched file name', () => {
    expect(() => runBuildStart(makeRoot({ '2026-12-08-a.json': '{ nope' }))).toThrow(/not valid JSON/);
    expect(() => runBuildStart(makeRoot({ 'notes.txt': 'x' }))).toThrow(/only <id>\.json/);
    expect(() => runBuildStart(makeRoot({ '2026-12-08-b.json': entryJson('2026-12-08-a') }))).toThrow(/file name must be 2026-12-08-a\.json/);
  });

  it('readUpdateEntryFiles reads every file by name', () => {
    const root = makeRoot({ '2026-12-08-a.json': entryJson('2026-12-08-a'), '2026-12-09-a.json': entryJson('2026-12-09-a') });
    expect(Object.keys(readUpdateEntryFiles(root))).toEqual(['2026-12-08-a.json', '2026-12-09-a.json']);
  });
});
