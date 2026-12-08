// Release-message tooling, pure parts (MAZER-MSG-002). No fs, no git, no network: cli.mjs does the IO and calls these.
// Docs: docs/ops/MAZER-RELEASE-MESSAGES.md

export const ENTRIES_DIR = 'content/updates/entries';
export const SILENT_LOG_PATH = 'content/updates/silent.log.jsonl';
export const RELEASE_JSON_NAME = 'release.json';

// ENFORCE since the Mail UI (MAZER-MSG-003): the Mail screen can show entries, so a release with player-visible changes and
// no entry fails the check. MAZER_RELEASE_MESSAGE_ENFORCE=1 / =0 overrides per run.
export const ENFORCE_DEFAULT = true;

export const ENTRY_FILE_PATTERN = /^(\d{4}-\d{2}-\d{2}-[a-z])\.json$/;
const ID_PATTERN = /^(\d{4}-\d{2}-\d{2})-([a-z])$/;
const DATE_PATTERN = /^\d{4}-\d{2}-\d{2}$/;
const TRIVIAL_REASONS = new Set(['n/a', 'na', 'none', 'no', 'nothing', 'todo', 'tbd', 'skip', 'silent', 'test', 'wip', 'x', '-', '.']);
export const SILENT_REASON_MIN = 10;

export const enforceFromEnv = (env) => {
  const value = env.MAZER_RELEASE_MESSAGE_ENFORCE;
  if (value === '1') {
    return true;
  }
  if (value === '0') {
    return false;
  }
  return ENFORCE_DEFAULT;
};

export const idFromFileName = (name) => {
  const base = String(name).split(/[\\/]/).pop();
  const match = ENTRY_FILE_PATTERN.exec(base);
  return match === null ? null : match[1];
};

export const idsFromFileNames = (names) => names.map(idFromFileName).filter((id) => id !== null);

/** Newest id by plain string order (ids are YYYY-MM-DD-letter), or null. */
export const newestId = (ids) => ids.reduce((newest, id) => (newest === null || id > newest ? id : newest), null);

export const isRealDate = (value) => {
  if (!DATE_PATTERN.test(value)) {
    return false;
  }
  const [year, month, day] = value.split('-').map(Number);
  const date = new Date(Date.UTC(year, month - 1, day));
  return date.getUTCFullYear() === year && date.getUTCMonth() === month - 1 && date.getUTCDate() === day;
};

/** `new`: today's date and the next free letter for that day. Throws a plain-words Error when it cannot. */
export const nextEntryId = (existingIds, today) => {
  if (!isRealDate(today)) {
    throw new Error(`"${today}" is not a real date (use YYYY-MM-DD)`);
  }
  let day = today;
  const newest = newestId(existingIds);
  if (newest !== null && newest.slice(0, 10) > today) {
    // A local clock west of UTC can trail an entry dated by UTC by one day: keep that day so the new id still sorts last.
    const ahead = (Date.parse(newest.slice(0, 10)) - Date.parse(today)) / 86400000;
    if (ahead > 1) {
      throw new Error(`the newest entry ${newest} is dated more than a day after ${today}: the clock or --date is behind. An entry must sort after every existing one`);
    }
    day = newest.slice(0, 10);
  }
  const letters = existingIds
    .map((id) => ID_PATTERN.exec(id))
    .filter((match) => match !== null && match[1] === day)
    .map((match) => match[2]);
  if (letters.length === 0) {
    return `${day}-a`;
  }
  const last = letters.sort().pop();
  if (last === 'z') {
    throw new Error(`all 26 ids for ${day} are used`);
  }
  return `${day}-${String.fromCharCode(last.charCodeAt(0) + 1)}`;
};

export const scaffoldEntry = (id) => ({
  id,
  releasedOn: id.slice(0, 10),
  headline: 'TODO headline (40 characters at most)',
  lines: ['TODO say what changed for the player, in plain words (90 characters at most).']
});

export const PLACEHOLDER_PATTERN = /\bTODO\b/;

/** Paths whose change a player can see (a release with one of these and no new entry gets the warning). */
export const isPlayerVisiblePath = (path) => {
  const p = String(path).replace(/\\/g, '/');
  if (/\.(?:test|spec)\.[a-z]+$/.test(p) || p.endsWith('.d.ts')) {
    return false;
  }
  return p.startsWith('src/') || p.startsWith('public/') || p === 'index.html';
};

export const visibleChanges = (paths) => paths.filter(isPlayerVisiblePath);

export const validateSilentReason = (reason) => {
  const text = typeof reason === 'string' ? reason.trim() : '';
  if (text.length < SILENT_REASON_MIN || TRIVIAL_REASONS.has(text.toLowerCase())) {
    return `--silent needs a real reason of at least ${SILENT_REASON_MIN} characters (not "n/a" or "none"): it is logged`;
  }
  return null;
};

export const buildReleaseJson = ({ buildSha, newestEntryId, builtAt }) => ({
  buildSha: buildSha ?? null,
  newestEntryId: newestEntryId ?? null,
  builtAt
});

/** Reads a fetched release.json body. Returns null for anything that is not the expected shape (fail to UNKNOWN). */
export const parseReleaseJson = (text) => {
  let data;
  try {
    data = JSON.parse(text);
  } catch {
    return null;
  }
  if (typeof data !== 'object' || data === null || Array.isArray(data)) {
    return null;
  }
  const { buildSha, newestEntryId, builtAt } = data;
  const shaOk = buildSha === null || (typeof buildSha === 'string' && /^[0-9a-f]{7,64}$/i.test(buildSha));
  const idOk = newestEntryId === null || (typeof newestEntryId === 'string' && ID_PATTERN.test(newestEntryId));
  if (!shaOk || !idOk || typeof builtAt !== 'string') {
    return null;
  }
  return { buildSha, newestEntryId, builtAt };
};

/**
 * The decision. Inputs:
 *  workingNewest  newest entry id in the working tree (null when there are none)
 *  baseKnown      false when the base could not be read (offline live url, bad ref)
 *  baseNewest     newest entry id of the base (null when the base had none)
 *  visibleFiles   player-visible files changed since the base, or null when that could not be worked out
 *  enforce        MAZER_RELEASE_MESSAGE_ENFORCE state
 *  silentReason   the --silent text, or undefined
 * Returns { status: 'OK' | 'SILENT' | 'WARN' | 'FAIL' | 'UNKNOWN', exitCode, message }.
 */
export const decide = ({ workingNewest, baseKnown, baseNewest, visibleFiles, enforce, silentReason }) => {
  if (silentReason !== undefined) {
    const problem = validateSilentReason(silentReason);
    return problem === null
      ? { status: 'SILENT', exitCode: 0, message: `SILENT release: "${silentReason.trim()}" (logged). No update message for this deploy.` }
      : { status: 'FAIL', exitCode: 1, message: problem };
  }
  const entryIsNew = workingNewest !== null && (baseNewest === null || workingNewest > baseNewest);
  if (baseKnown && entryIsNew) {
    return { status: 'OK', exitCode: 0, message: `OK: new update entry ${workingNewest} (base newest: ${baseNewest ?? 'none'}).` };
  }
  if (!baseKnown) {
    return { status: 'UNKNOWN', exitCode: 0, message: 'UNKNOWN: could not read what is live or the base, so no decision was made. This is not a pass. Check by hand: is there a new entry for this deploy?' };
  }
  if (visibleFiles === null) {
    return { status: 'UNKNOWN', exitCode: 0, message: 'UNKNOWN: the base entry id is known but the files changed since it could not be listed (is the live build sha in this clone? git fetch). Not a pass.' };
  }
  if (visibleFiles.length === 0) {
    return { status: 'OK', exitCode: 0, message: 'OK: no player-visible files changed since the base, so no update message is needed.' };
  }
  const shown = visibleFiles.slice(0, 5).join(', ') + (visibleFiles.length > 5 ? `, and ${visibleFiles.length - 5} more` : '');
  const text = `${visibleFiles.length} player-visible file(s) changed since the base (${shown}) but there is NO new update entry (newest is ${workingNewest ?? 'none'}, base newest is ${baseNewest ?? 'none'}). Add one with: node scripts/release-messages/cli.mjs new, or deploy with --silent "<reason>".`;
  return enforce
    ? { status: 'FAIL', exitCode: 1, message: `FAIL (enforced): ${text}` }
    : { status: 'WARN', exitCode: 0, message: `WARN !!! ${text} (warn mode: this does not block; MAZER_RELEASE_MESSAGE_ENFORCE=1 makes it block.)` };
};

/** Tiny argument parser: first word is the command; --flag value, --flag=value, or a bare --flag (true). */
export const parseArgs = (argv) => {
  const [command, ...rest] = argv;
  const flags = {};
  for (let i = 0; i < rest.length; i += 1) {
    const arg = rest[i];
    if (!arg.startsWith('--')) {
      throw new Error(`unexpected argument "${arg}"`);
    }
    const eq = arg.indexOf('=');
    if (eq !== -1) {
      flags[arg.slice(2, eq)] = arg.slice(eq + 1);
    } else if (i + 1 < rest.length && !rest[i + 1].startsWith('--')) {
      flags[arg.slice(2)] = rest[i + 1];
      i += 1;
    } else {
      flags[arg.slice(2)] = true;
    }
  }
  return { command, flags };
};
