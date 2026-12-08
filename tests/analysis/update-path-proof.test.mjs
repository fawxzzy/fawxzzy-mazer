import { describe, expect, test } from 'vitest';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import {
  LAZY_CHUNK_BASENAMES,
  STALE_CHUNK_FETCH_ERROR_PATTERNS,
  isStaleChunkFetchMessage,
  classifyChunkFetch,
  diffLazyChunks,
  findServiceWorkerScriptHits,
  parseHashedAssetName,
  parseUpdateProofArgs
} from '../../scripts/analysis/lib/update-path-proof.mjs';

// MAZER-PWA-010: the pure decisions behind scripts/analysis/verify-update-path.mjs (the two-build update proof).
describe('update path proof helpers (MAZER-PWA-010)', () => {
  test('parses hashed chunk names, including a hash with a dash', () => {
    expect(parseHashedAssetName('assets/helpMount-D5Fyu-Zj.js')).toEqual({ base: 'helpMount', hash: 'D5Fyu-Zj' });
    expect(parseHashedAssetName('modeSelectMount-AbCdEf12.js')).toEqual({ base: 'modeSelectMount', hash: 'AbCdEf12' });
    expect(parseHashedAssetName('index.html')).toBeNull();
    expect(parseHashedAssetName('assets/helpMount-D5Fyu-Zj.css')).toBeNull();
  });

  test('finds which lazy chunks a deploy renamed', () => {
    const a = ['helpMount-AAAAAAAA.js', 'feedbackMount-BBBBBBBB.js', 'vendor-VVVVVVVV.js', 'inFlowNotice-CCCCCCCC.js'];
    const b = ['helpMount-AAAAAAA2.js', 'feedbackMount-BBBBBBBB.js', 'vendor-VVVVVVVV.js', 'modeSelectMount-DDDDDDDD.js'];
    expect(diffLazyChunks(a, b)).toEqual([
      { base: 'helpMount', a: 'helpMount-AAAAAAAA.js', b: 'helpMount-AAAAAAA2.js', renamed: true },
      { base: 'feedbackMount', a: 'feedbackMount-BBBBBBBB.js', b: 'feedbackMount-BBBBBBBB.js', renamed: false },
      { base: 'modeSelectMount', a: null, b: 'modeSelectMount-DDDDDDDD.js', renamed: false },
      { base: 'inFlowNotice', a: 'inFlowNotice-CCCCCCCC.js', b: null, renamed: false }
    ]);
    expect(LAZY_CHUNK_BASENAMES).toEqual(['helpMount', 'feedbackMount', 'modeSelectMount', 'inFlowNotice']);
  });

  test('classifies what a stale chunk request answered', () => {
    expect(classifyChunkFetch({ status: 200, contentType: 'application/javascript; charset=utf-8' })).toBe('ok');
    expect(classifyChunkFetch({ status: 200, contentType: 'text/javascript' })).toBe('ok');
    expect(classifyChunkFetch({ status: 404, contentType: 'text/plain' })).toBe('not-found');
    expect(classifyChunkFetch({ status: 410 })).toBe('not-found');
    expect(classifyChunkFetch({ status: 200, contentType: 'text/html' })).toBe('html-fallback');
    expect(classifyChunkFetch({ status: 200, contentType: 'text/plain' })).toBe('wrong-mime');
    expect(classifyChunkFetch({ status: 500, contentType: 'text/plain' })).toBe('http-error');
    expect(classifyChunkFetch({ error: 'Failed to fetch' })).toBe('network-error');
    expect(classifyChunkFetch()).toBe('network-error');
  });

  test('counts worker-script fetches from one build after a point', () => {
    const hits = [
      { path: '/app-sw.js', dist: 'A' },
      { path: '/', dist: 'B' },
      { path: '/app-sw.js?x=1', dist: 'B' },
      { path: '/app-sw.js', dist: 'A' }
    ];
    expect(findServiceWorkerScriptHits(hits, 1, 'B')).toEqual([{ path: '/app-sw.js?x=1', dist: 'B' }]);
    expect(findServiceWorkerScriptHits(hits, 0, 'A')).toHaveLength(2);
  });

  test('parses arguments and rejects bad ones', () => {
    expect(parseUpdateProofArgs([])).toMatchObject({ json: false, keep: false, distA: null, distB: null, port: 0, engines: ['chromium'] });
    expect(parseUpdateProofArgs(['--json', '--dist-a=a', '--dist-b=b', '--port=3200', '--engines=chromium,webkit,chromium']))
      .toMatchObject({ json: true, distA: 'a', distB: 'b', port: 3200, engines: ['chromium', 'webkit'] });
    expect(() => parseUpdateProofArgs(['--dist-a=a'])).toThrow(/together/);
    expect(() => parseUpdateProofArgs(['--engines=firefox'])).toThrow(/engines/);
    expect(() => parseUpdateProofArgs(['--port=70000'])).toThrow(/port/);
    expect(() => parseUpdateProofArgs(['--nope'])).toThrow(/Unknown/);
  });

  test('the harness knows the same failed-fetch wordings as the app recovery', () => {
    const source = readFileSync(resolve(__dirname, '../../src/boot/staleChunkRecovery.ts'), 'utf8');
    const start = source.indexOf('export const MAZER_STALE_CHUNK_FETCH_ERROR_PATTERNS');
    expect(start).toBeGreaterThan(-1);
    const block = source.slice(start, source.indexOf('];', start));
    const appPatterns = block.match(/\/[^\r\n,]+\/i/g) ?? [];
    expect(appPatterns.length).toBeGreaterThan(0);
    expect(STALE_CHUNK_FETCH_ERROR_PATTERNS.map(String)).toEqual(appPatterns);
    expect(isStaleChunkFetchMessage('Importing a module script failed.')).toBe(true);
    expect(isStaleChunkFetchMessage('Failed to fetch dynamically imported module: http://x/assets/helpMount-A.js')).toBe(true);
    expect(isStaleChunkFetchMessage('foo is not defined')).toBe(false);
    expect(isStaleChunkFetchMessage(undefined)).toBe(false);
  });
});
