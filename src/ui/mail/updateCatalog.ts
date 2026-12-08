import type { MailUpdateEntry } from './mailTypes';
import { validateUpdateEntry } from './mailUpdateValidator';

/**
 * UPDATE catalog builder (MAZER-MSG-001): pure, no import.meta, no fs. Takes raw entry files (file name -> parsed JSON)
 * and returns the inbox list, newest first, capped at `limit`.
 *
 * The build fails loudly (UpdateCatalogError) on ANY invalid entry, a file name that is not `<id>.json`, a duplicate id, or
 * invisible characters left in the source text. It never drops a bad entry and carries on: a catalog that fails open would
 * ship a release with a silently missing message.
 */

export const UPDATE_CATALOG_DEFAULT_LIMIT = 20;
export const UPDATE_ENTRY_FILE_SUFFIX = '.json';

export class UpdateCatalogError extends Error {
  readonly problems: readonly string[];

  constructor(problems: readonly string[]) {
    super(`Update catalog is invalid:\n${problems.map((problem) => `  - ${problem}`).join('\n')}`);
    this.name = 'UpdateCatalogError';
    this.problems = problems;
  }
}

/** `/content/updates/entries/2026-12-08-a.json` or `2026-12-08-a.json` -> `2026-12-08-a.json`. */
const baseName = (path: string): string => path.slice(Math.max(path.lastIndexOf('/'), path.lastIndexOf(String.fromCharCode(92))) + 1);

export const buildUpdateCatalog = (
  files: Readonly<Record<string, unknown>>,
  limit: number = UPDATE_CATALOG_DEFAULT_LIMIT
): readonly MailUpdateEntry[] => {
  if (!Number.isInteger(limit) || limit < 1) {
    throw new UpdateCatalogError([`limit must be a whole number of 1 or more, got ${String(limit)}`]);
  }
  const problems: string[] = [];
  const entries: MailUpdateEntry[] = [];
  const seen = new Map<string, string>();

  for (const path of Object.keys(files).sort()) {
    const name = baseName(path);
    const result = validateUpdateEntry(files[path]);
    if (!result.ok || result.entry === null) {
      for (const error of result.errors) {
        problems.push(`${name}: ${error}`);
      }
      continue;
    }
    if (result.stripped > 0) {
      problems.push(`${name}: contains ${result.stripped} invisible character(s) (bidirectional or zero-width); retype the text`);
      continue;
    }
    const entry = result.entry;
    if (name !== `${entry.id}${UPDATE_ENTRY_FILE_SUFFIX}`) {
      problems.push(`${name}: file name must be ${entry.id}${UPDATE_ENTRY_FILE_SUFFIX} (it matches the entry id)`);
      continue;
    }
    const earlier = seen.get(entry.id);
    if (earlier !== undefined) {
      problems.push(`${name}: id ${entry.id} is already used by ${earlier}`);
      continue;
    }
    seen.set(entry.id, name);
    entries.push(entry);
  }

  if (problems.length > 0) {
    throw new UpdateCatalogError(problems);
  }
  // Ids are `YYYY-MM-DD-<letter>`, so plain string order is release order. Newest first, keep the newest `limit`.
  entries.sort((a, b) => (a.id < b.id ? 1 : a.id > b.id ? -1 : 0));
  return Object.freeze(entries.slice(0, limit).map((entry) => Object.freeze({ ...entry, lines: Object.freeze([...entry.lines]) as string[] })));
};

/** The newest entry id, or null for an empty catalog. */
export const newestUpdateId = (catalog: readonly MailUpdateEntry[]): string | null => (
  catalog.reduce<string | null>((newest, entry) => (newest === null || entry.id > newest ? entry.id : newest), null)
);
