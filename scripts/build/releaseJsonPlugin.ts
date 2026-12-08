import { existsSync, readdirSync } from 'node:fs';
import { resolve } from 'node:path';
import type { Plugin } from 'vite';
import { ENTRIES_DIR, buildReleaseJson, idsFromFileNames, newestId } from '../release-messages/lib.mjs';

/**
 * MAZER-MSG-002: emits release.json ({buildSha, newestEntryId, builtAt}) next to index.html so
 * `scripts/release-messages/cli.mjs check --live <url>` can read what is live. The app never fetches it (yet), and it is
 * kept out of the service-worker precache (workbox globIgnores in vite.config.ts).
 */
export const releaseJsonPlugin = (root: string, buildSha: string | null): Plugin => ({
  name: 'mazer-release-json',
  apply: 'build',
  generateBundle() {
    const dir = resolve(root, ENTRIES_DIR);
    const ids = existsSync(dir) ? idsFromFileNames(readdirSync(dir)) : [];
    this.emitFile({
      type: 'asset',
      fileName: 'release.json',
      source: `${JSON.stringify(buildReleaseJson({ buildSha, newestEntryId: newestId(ids), builtAt: new Date().toISOString() }))}\n`
    });
  }
});
