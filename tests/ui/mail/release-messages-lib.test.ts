import { spawnSync } from 'node:child_process';
import { describe, expect, it } from 'vitest';
import {
  buildReleaseJson, decide, enforceFromEnv, idFromFileName, isPlayerVisiblePath, newestId, nextEntryId, parseArgs,
  parseReleaseJson, scaffoldEntry, validateSilentReason, visibleChanges
} from '../../../scripts/release-messages/lib.mjs';
import { buildUpdateCatalog } from '../../../src/ui/mail/updateCatalog';

const base = { workingNewest: '2026-12-08-a', baseKnown: true, baseNewest: '2026-12-01-a', visibleFiles: ['src/a.ts'], enforce: false };

describe('nextEntryId', () => {
  it('starts a day at a', () => {
    expect(nextEntryId([], '2026-12-08')).toBe('2026-12-08-a');
    expect(nextEntryId(['2026-12-07-c'], '2026-12-08')).toBe('2026-12-08-a');
  });
  it('takes the next letter', () => {
    expect(nextEntryId(['2026-12-08-a', '2026-12-08-b'], '2026-12-08')).toBe('2026-12-08-c');
  });
  it('keeps the newest entry day when the local clock trails it by one day', () => {
    expect(nextEntryId(['2026-12-08-a'], '2026-12-07')).toBe('2026-12-08-b');
  });
  it('refuses a bad date, a behind clock and a full day', () => {
    expect(() => nextEntryId([], '2026-02-30')).toThrow(/real date/);
    expect(() => nextEntryId(['2026-12-10-a'], '2026-12-08')).toThrow(/more than a day/);
    expect(() => nextEntryId(['2026-12-08-z'], '2026-12-08')).toThrow(/26/);
  });
});

describe('scaffold and ids', () => {
  it('scaffold carries the id, date and a TODO the check rejects', () => {
    const entry = scaffoldEntry('2026-12-08-a');
    expect(entry.releasedOn).toBe('2026-12-08');
    expect(JSON.stringify(entry)).toMatch(/\bTODO\b/);
  });
  it('scaffold headline and line already respect the caps, so only the TODO blocks it', () => {
    const entry = scaffoldEntry('2026-12-08-a');
    expect(entry.headline.length).toBeLessThanOrEqual(40);
    expect(entry.lines[0].length).toBeLessThanOrEqual(90);
    expect(() => buildUpdateCatalog({ '2026-12-08-a.json': entry })).not.toThrow();
  });
  it('reads ids from file names and finds the newest', () => {
    expect(idFromFileName('content/updates/entries/2026-12-08-b.json')).toBe('2026-12-08-b');
    expect(idFromFileName('notes.txt')).toBeNull();
    expect(newestId(['2026-12-08-a', '2026-12-08-b', '2026-11-30-z'])).toBe('2026-12-08-b');
    expect(newestId([])).toBeNull();
  });
});

describe('visible paths', () => {
  it('counts player-facing source and assets, not tests, docs or tooling', () => {
    expect(isPlayerVisiblePath('src/ui/menu/x.ts')).toBe(true);
    expect(isPlayerVisiblePath('public/icons/a.png')).toBe(true);
    expect(isPlayerVisiblePath('index.html')).toBe(true);
    expect(isPlayerVisiblePath('src/a.test.ts')).toBe(false);
    expect(isPlayerVisiblePath('src/types.d.ts')).toBe(false);
    expect(isPlayerVisiblePath('docs/a.md')).toBe(false);
    expect(isPlayerVisiblePath('tests/a.ts')).toBe(false);
    expect(visibleChanges(['docs/a.md', 'src/b.ts'])).toEqual(['src/b.ts']);
  });
});

describe('decide', () => {
  it('OK when there is a newer entry than the base', () => {
    expect(decide(base)).toMatchObject({ status: 'OK', exitCode: 0 });
    expect(decide({ ...base, baseNewest: null })).toMatchObject({ status: 'OK' });
  });
  it('OK when nothing visible changed', () => {
    expect(decide({ ...base, workingNewest: '2026-12-01-a', visibleFiles: [] })).toMatchObject({ status: 'OK' });
  });
  it('WARN (exit 0) for visible changes with no new entry', () => {
    const r = decide({ ...base, workingNewest: '2026-12-01-a' });
    expect(r.status).toBe('WARN');
    expect(r.exitCode).toBe(0);
    expect(r.message).toMatch(/WARN/);
  });
  it('FAIL (exit 1) for the same under enforce', () => {
    expect(decide({ ...base, workingNewest: '2026-12-01-a', enforce: true })).toMatchObject({ status: 'FAIL', exitCode: 1 });
    expect(decide({ ...base, workingNewest: null, enforce: true })).toMatchObject({ status: 'FAIL', exitCode: 1 });
  });
  it('UNKNOWN (exit 0, even enforced) when the base or the changed files cannot be read', () => {
    expect(decide({ ...base, baseKnown: false, enforce: true })).toMatchObject({ status: 'UNKNOWN', exitCode: 0 });
    expect(decide({ ...base, workingNewest: '2026-12-01-a', visibleFiles: null, enforce: true })).toMatchObject({ status: 'UNKNOWN', exitCode: 0 });
  });
  it('--silent passes with a real reason and fails with a trivial one', () => {
    expect(decide({ ...base, workingNewest: '2026-12-01-a', enforce: true, silentReason: 'internal refactor only' })).toMatchObject({ status: 'SILENT', exitCode: 0 });
    expect(decide({ ...base, silentReason: 'n/a' })).toMatchObject({ status: 'FAIL', exitCode: 1 });
    expect(decide({ ...base, silentReason: '' })).toMatchObject({ status: 'FAIL' });
  });
});

describe('silent reason, env and args', () => {
  it('validates the reason', () => {
    expect(validateSilentReason('short')).not.toBeNull();
    expect(validateSilentReason(undefined)).not.toBeNull();
    expect(validateSilentReason('fixes a typo in a log line')).toBeNull();
  });
  it('enforce comes from the env var, on by default since the Mail UI', () => {
    expect(enforceFromEnv({})).toBe(true);
    expect(enforceFromEnv({ MAZER_RELEASE_MESSAGE_ENFORCE: '1' })).toBe(true);
    expect(enforceFromEnv({ MAZER_RELEASE_MESSAGE_ENFORCE: '0' })).toBe(false);
  });
  it('parses flags in three forms', () => {
    expect(parseArgs(['check', '--live', 'https://x', '--silent=why not here', '--verbose'])).toEqual({
      command: 'check', flags: { live: 'https://x', silent: 'why not here', verbose: true }
    });
    expect(() => parseArgs(['check', 'stray'])).toThrow(/unexpected/);
  });
});

describe('release.json', () => {
  it('round-trips and rejects other shapes', () => {
    const json = buildReleaseJson({ buildSha: 'abcdef123456', newestEntryId: '2026-12-08-a', builtAt: '2026-12-08T00:00:00.000Z' });
    expect(parseReleaseJson(JSON.stringify(json))).toEqual(json);
    expect(buildReleaseJson({ builtAt: 'x' })).toEqual({ buildSha: null, newestEntryId: null, builtAt: 'x' });
    expect(parseReleaseJson('<html>')).toBeNull();
    expect(parseReleaseJson('[]')).toBeNull();
    expect(parseReleaseJson(JSON.stringify({ buildSha: 'nope', newestEntryId: null, builtAt: 'x' }))).toBeNull();
    expect(parseReleaseJson(JSON.stringify({ buildSha: null, newestEntryId: 'bad', builtAt: 'x' }))).toBeNull();
  });
});

describe('cli check end to end', () => {
  const run = (...args: string[]) =>
    spawnSync(process.execPath, ['scripts/release-messages/cli.mjs', 'check', '--base', 'HEAD', ...args], {
      encoding: 'utf8', env: { ...process.env, MAZER_RELEASE_MESSAGE_ENFORCE: '0' }
    });
  it('prints OK and exits 0 when the working tree matches the base', () => {
    const result = run();
    expect(result.status).toBe(0);
    expect(result.stdout).toMatch(/release-messages check: working newest = \S+; base = git HEAD;/);
    expect(result.stdout).toMatch(/^OK/m);
  });
  it('fails with exit 1 on a placeholder silent reason', () => {
    const result = run('--silent', 'n/a');
    expect(result.status).toBe(1);
    expect(result.stdout).toMatch(/real reason of at least 10 characters/);
  });
});
