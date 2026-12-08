/**
 * Pure helpers for scripts/analysis/verify-update-path.mjs (MAZER-PWA-010).
 *
 * No browser, network or file system in here: the decisions the proof makes (which lazy chunks a deploy renames, what a
 * stale-chunk fetch answered, whether the new worker script was fetched from the new build) are unit-tested in
 * tests/analysis/update-path-proof.test.mjs.
 */

/**
 * Chunks the running page loads on demand AFTER boot (a dynamic import()). If a deploy renames one of these and the new
 * service worker has already removed the old build's precache, an old page that asks for its OLD name gets whatever the
 * host answers for a file that no longer exists.
 */
export const LAZY_CHUNK_BASENAMES = Object.freeze(['helpMount', 'feedbackMount', 'modeSelectMount', 'inFlowNotice']);

/** `assets/helpMount-AbC_12.js` -> { base: 'helpMount', hash: 'AbC_12' }; anything else -> null. */
/**
 * The failed-module-fetch wordings the app's stale chunk recovery acts on (src/boot/staleChunkRecovery.ts,
 * MAZER_STALE_CHUNK_FETCH_ERROR_PATTERNS; a unit test keeps the two lists equal). The harness uses them to check that
 * the error each engine really raised is one the recovery recognises.
 */
export const STALE_CHUNK_FETCH_ERROR_PATTERNS = Object.freeze([
  /Failed to fetch dynamically imported module/i,
  /error loading dynamically imported module/i,
  /Importing a module script failed/i,
  /Unable to preload CSS/i
]);

export const isStaleChunkFetchMessage = (message) => typeof message === 'string'
  && STALE_CHUNK_FETCH_ERROR_PATTERNS.some((pattern) => pattern.test(message));

export const parseHashedAssetName = (fileName) => {
  const match = /^(?:.*\/)?([A-Za-z0-9_]+(?:-[A-Za-z0-9_]+)*?)-([A-Za-z0-9_-]{8})\.js$/.exec(fileName);
  return match ? { base: match[1], hash: match[2] } : null;
};

/**
 * For each lazy chunk, its file name in build A and build B (asset file names, e.g. readdirSync(dist/assets)).
 * `renamed` = present in both and different: the old page's URL for it is gone after the deploy.
 */
export const diffLazyChunks = (assetNamesA, assetNamesB, basenames = LAZY_CHUNK_BASENAMES) => {
  const pick = (names, base) => names.find((name) => parseHashedAssetName(name)?.base === base) ?? null;
  return basenames.map((base) => {
    const a = pick(assetNamesA, base);
    const b = pick(assetNamesB, base);
    return { base, a, b, renamed: a !== null && b !== null && a !== b };
  });
};

/**
 * What a request for a chunk answered, in player terms:
 *   ok            JavaScript came back (the import works)
 *   not-found     404/410 (the import rejects)
 *   html-fallback 200 with an HTML body (an SPA rewrite; the import rejects with a MIME error)
 *   wrong-mime    any other non-JavaScript 2xx
 *   http-error    any other status
 *   network-error no response at all
 */
export const classifyChunkFetch = ({ status = null, contentType = null, error = null } = {}) => {
  if (error !== null || status === null || status === 0) {
    return 'network-error';
  }
  if (status === 404 || status === 410) {
    return 'not-found';
  }
  if (status < 200 || status >= 300) {
    return 'http-error';
  }
  const type = String(contentType ?? '').toLowerCase();
  if (/(?:java|ecma)script/.test(type)) {
    return 'ok';
  }
  return type.includes('text/html') ? 'html-fallback' : 'wrong-mime';
};

/** The server hits (in order) for the worker script after `sinceIndex`, served from `dist`. */
export const findServiceWorkerScriptHits = (hits, sinceIndex, dist, scriptPath = '/app-sw.js') => (
  hits.slice(sinceIndex).filter((hit) => hit.path.split('?')[0] === scriptPath && hit.dist === dist)
);

export const parseUpdateProofArgs = (argv) => {
  const args = { json: false, keep: false, distA: null, distB: null, port: 0, outFile: null, shotsDir: null, engines: ['chromium'] };
  for (const raw of argv) {
    if (raw === '--json') {
      args.json = true;
    } else if (raw === '--keep') {
      args.keep = true;
    } else if (raw.startsWith('--dist-a=')) {
      args.distA = raw.slice('--dist-a='.length);
    } else if (raw.startsWith('--dist-b=')) {
      args.distB = raw.slice('--dist-b='.length);
    } else if (raw.startsWith('--port=')) {
      const port = Number.parseInt(raw.slice('--port='.length), 10);
      if (!Number.isInteger(port) || port < 0 || port > 65535) {
        throw new Error(`Invalid --port value: ${raw}`);
      }
      args.port = port;
    } else if (raw.startsWith('--out=')) {
      args.outFile = raw.slice('--out='.length);
    } else if (raw.startsWith('--shots=')) {
      args.shotsDir = raw.slice('--shots='.length);
    } else if (raw.startsWith('--engines=')) {
      const engines = raw.slice('--engines='.length).split(',').map((value) => value.trim()).filter(Boolean);
      if (engines.length === 0 || engines.some((engine) => engine !== 'chromium' && engine !== 'webkit')) {
        throw new Error(`Invalid --engines value (chromium,webkit): ${raw}`);
      }
      args.engines = [...new Set(engines)];
    } else {
      throw new Error(`Unknown argument: ${raw}`);
    }
  }
  if ((args.distA === null) !== (args.distB === null)) {
    throw new Error('--dist-a and --dist-b must be given together (two builds of different versions).');
  }
  return args;
};
