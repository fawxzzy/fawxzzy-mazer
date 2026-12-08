import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import type { Plugin } from 'vite';
import { UpdateCatalogError, buildUpdateCatalog } from '../../src/ui/mail/updateCatalog';

/**
 * MAZER-MSG-001: fails `vite build` when any file in content/updates/entries is invalid (bad shape, caps, link or markup,
 * wrong file name, duplicate id, invisible characters). The same validation runs again when the app loads
 * src/ui/mail/bundledUpdateCatalog.ts, but the build is where a bad entry must be stopped.
 */
export const UPDATE_ENTRIES_DIR = 'content/updates/entries';

export const readUpdateEntryFiles = (root: string): Record<string, unknown> => {
  const dir = resolve(root, UPDATE_ENTRIES_DIR);
  const files: Record<string, unknown> = {};
  if (!existsSync(dir)) {
    return files;
  }
  for (const name of readdirSync(dir).sort()) {
    if (!name.endsWith('.json')) {
      throw new UpdateCatalogError([`${name}: only <id>.json entry files belong in ${UPDATE_ENTRIES_DIR}`]);
    }
    try {
      files[name] = JSON.parse(readFileSync(join(dir, name), 'utf8')) as unknown;
    } catch (error) {
      throw new UpdateCatalogError([`${name}: not valid JSON (${error instanceof Error ? error.message : 'unreadable'})`]);
    }
  }
  return files;
};

export const updateCatalogPlugin = (root: string = process.cwd()): Plugin => ({
  name: 'mazer-update-catalog',
  apply: 'build',
  buildStart() {
    try {
      buildUpdateCatalog(readUpdateEntryFiles(root));
    } catch (error) {
      this.error(error instanceof Error ? error.message : String(error));
    }
  }
});
