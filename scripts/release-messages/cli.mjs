#!/usr/bin/env node
// Release-message tooling (MAZER-MSG-002). Docs: docs/ops/MAZER-RELEASE-MESSAGES.md
//
//   node scripts/release-messages/cli.mjs new [--date YYYY-MM-DD]
//   node scripts/release-messages/cli.mjs check [--live <url>] [--base <git ref>] [--silent "<reason>"] [--log <file>]
//
// Exit codes: 0 = OK / SILENT / WARN / UNKNOWN, 1 = FAIL (invalid catalog, enforced missing entry, bad --silent reason), 2 = usage.
import { execFileSync } from 'node:child_process';
import { appendFileSync, existsSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import {
  ENTRIES_DIR,
  PLACEHOLDER_PATTERN,
  RELEASE_JSON_NAME,
  SILENT_LOG_PATH,
  decide,
  enforceFromEnv,
  idsFromFileNames,
  newestId,
  nextEntryId,
  parseArgs,
  parseReleaseJson,
  scaffoldEntry,
  visibleChanges
} from './lib.mjs';

const repoRoot = resolve(dirname(fileURLToPath(import.meta.url)), '..', '..');
const FETCH_TIMEOUT_MS = 8000;

const git = (args) => execFileSync('git', args, { cwd: repoRoot, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] }).trim();

const todayLocal = () => {
  const now = new Date();
  const pad = (n) => String(n).padStart(2, '0');
  return `${now.getFullYear()}-${pad(now.getMonth() + 1)}-${pad(now.getDate())}`;
};

/** Loads the app's own catalog validator (TypeScript) by bundling it in memory with esbuild, so there is ONE validator. */
const loadCatalogBuilder = async () => {
  const { buildSync } = await import('esbuild');
  const result = buildSync({
    entryPoints: [join(repoRoot, 'src/ui/mail/updateCatalog.ts')],
    bundle: true,
    format: 'esm',
    platform: 'node',
    write: false,
    logLevel: 'silent'
  });
  const code = result.outputFiles[0].text;
  return import(`data:text/javascript;base64,${Buffer.from(code).toString('base64')}`);
};

const readEntryFiles = () => {
  const dir = join(repoRoot, ENTRIES_DIR);
  const files = {};
  if (!existsSync(dir)) {
    return files;
  }
  for (const name of readdirSync(dir).sort()) {
    if (!name.endsWith('.json')) {
      throw new Error(`${name}: only <id>.json entry files belong in ${ENTRIES_DIR}`);
    }
    try {
      files[name] = JSON.parse(readFileSync(join(dir, name), 'utf8'));
    } catch (error) {
      throw new Error(`${name}: not valid JSON (${error.message})`);
    }
  }
  return files;
};

const findPlaceholders = (files) => (
  Object.entries(files)
    .filter(([, entry]) => PLACEHOLDER_PATTERN.test(JSON.stringify(entry)))
    .map(([name]) => name)
);

const runNew = (flags) => {
  const existing = existsSync(join(repoRoot, ENTRIES_DIR)) ? idsFromFileNames(readdirSync(join(repoRoot, ENTRIES_DIR))) : [];
  const id = nextEntryId(existing, typeof flags.date === 'string' ? flags.date : todayLocal());
  const path = join(repoRoot, ENTRIES_DIR, `${id}.json`);
  mkdirSync(dirname(path), { recursive: true });
  if (existsSync(path)) {
    throw new Error(`${path} already exists`);
  }
  writeFileSync(path, `${JSON.stringify(scaffoldEntry(id), null, 2)}\n`);
  console.log(`Created ${ENTRIES_DIR}/${id}.json`);
  console.log('Edit it: headline <= 40 characters, 1 to 3 lines of <= 90 characters, plain words, no links, no markup.');
  console.log('Optional: "notable": true gives ONE attention pulse (rare). Then run: node scripts/release-messages/cli.mjs check');
  console.log('Merge conflict on this file name means another PR took the same id: delete yours and run `new` again.');
  return 0;
};

const fetchLive = async (url) => {
  const target = `${url.replace(/\/+$/, '')}/${RELEASE_JSON_NAME}?cb=${Date.now()}`;
  try {
    const response = await fetch(target, { signal: AbortSignal.timeout(FETCH_TIMEOUT_MS), headers: { 'cache-control': 'no-cache' } });
    if (!response.ok) {
      return { ok: false, why: `${target} answered ${response.status}` };
    }
    const parsed = parseReleaseJson(await response.text());
    return parsed === null ? { ok: false, why: `${target} is not a release.json` } : { ok: true, release: parsed };
  } catch (error) {
    return { ok: false, why: `could not reach ${target} (${error instanceof Error ? error.message : 'network error'})` };
  }
};

const commitExists = (ref) => {
  try {
    git(['cat-file', '-e', `${ref}^{commit}`]);
    return true;
  } catch {
    return false;
  }
};

const changedFiles = (ref) => {
  try {
    return git(['diff', '--name-only', `${ref}...HEAD`]).split('\n').filter((line) => line !== '');
  } catch {
    return null;
  }
};

const idsAtRef = (ref) => {
  try {
    return idsFromFileNames(git(['ls-tree', '-r', '--name-only', ref, '--', ENTRIES_DIR]).split('\n'));
  } catch {
    return null;
  }
};

const appendSilentLog = (logPath, record) => {
  try {
    mkdirSync(dirname(logPath), { recursive: true });
    appendFileSync(logPath, `${JSON.stringify(record)}\n`);
    return true;
  } catch (error) {
    console.log(`WARNING: could not write the silent log ${logPath} (${error.message}). The release is still silent: record the reason by hand.`);
    return false;
  }
};

const runCheck = async (flags) => {
  // 1. The catalog itself must be valid (the build would fail on it anyway).
  let files;
  try {
    files = readEntryFiles();
    const { buildUpdateCatalog } = await loadCatalogBuilder();
    buildUpdateCatalog(files);
  } catch (error) {
    console.log(`FAIL: the update catalog is invalid.\n${error.message}`);
    return 1;
  }
  const placeholders = findPlaceholders(files);
  if (placeholders.length > 0) {
    console.log(`FAIL: ${placeholders.join(', ')} still has TODO placeholder text. Write the real message.`);
    return 1;
  }
  const workingNewest = newestId(idsFromFileNames(Object.keys(files)));

  // 2. What is the base?
  let baseKnown = false;
  let baseNewest = null;
  let visibleFiles = null;
  let baseLabel = 'none';
  const notes = [];
  let usedLive = false;
  if (typeof flags.live === 'string') {
    const live = await fetchLive(flags.live);
    if (live.ok) {
      usedLive = true;
      baseKnown = true;
      baseNewest = live.release.newestEntryId;
      baseLabel = `live ${flags.live} (build ${live.release.buildSha ?? 'unknown'}, built ${live.release.builtAt})`;
      if (live.release.buildSha !== null && commitExists(live.release.buildSha)) {
        const changed = changedFiles(live.release.buildSha);
        visibleFiles = changed === null ? null : visibleChanges(changed);
      } else {
        notes.push('the live build sha is not in this clone (run git fetch), so changed files cannot be listed');
      }
    } else {
      notes.push(`live check skipped: ${live.why}`);
    }
  }
  if (!usedLive && (typeof flags.base === 'string' || typeof flags.live !== 'string')) {
    const ref = typeof flags.base === 'string' ? flags.base : 'origin/main';
    const ids = commitExists(ref) ? idsAtRef(ref) : null;
    if (ids === null) {
      notes.push(`base ${ref} could not be read`);
    } else {
      baseKnown = true;
      baseNewest = newestId(ids);
      baseLabel = `git ${ref}`;
      const changed = changedFiles(ref);
      visibleFiles = changed === null ? null : visibleChanges(changed);
    }
  }

  const enforce = enforceFromEnv(process.env);
  const silentReason = flags.silent === true ? '' : typeof flags.silent === 'string' ? flags.silent : undefined;
  const result = decide({ workingNewest, baseKnown, baseNewest, visibleFiles, enforce, silentReason });

  console.log(`release-messages check: working newest = ${workingNewest ?? 'none'}; base = ${baseLabel}; base newest = ${baseKnown ? (baseNewest ?? 'none') : 'unknown'}; mode = ${enforce ? 'ENFORCE' : 'WARN'}`);
  for (const note of notes) {
    console.log(`note: ${note}`);
  }
  console.log(result.message);

  if (result.status === 'SILENT') {
    let head = 'unknown';
    try {
      head = git(['rev-parse', '--short=12', 'HEAD']);
    } catch {
      // not a git checkout: the log still records the reason
    }
    const logPath = typeof flags.log === 'string' ? resolve(flags.log) : process.env.MAZER_RELEASE_SILENT_LOG ? resolve(process.env.MAZER_RELEASE_SILENT_LOG) : join(repoRoot, SILENT_LOG_PATH);
    const wrote = appendSilentLog(logPath, { at: new Date().toISOString(), head, workingNewest, baseNewest: baseKnown ? baseNewest : null, reason: silentReason.trim() });
    if (wrote) {
      console.log(`Logged to ${logPath}`);
    }
  }
  return result.exitCode;
};

const main = async () => {
  let parsed;
  try {
    parsed = parseArgs(process.argv.slice(2));
  } catch (error) {
    console.error(error.message);
    return 2;
  }
  try {
    if (parsed.command === 'new') {
      return runNew(parsed.flags);
    }
    if (parsed.command === 'check') {
      return await runCheck(parsed.flags);
    }
  } catch (error) {
    console.error(`release-messages ${parsed.command}: ${error.message}`);
    return 1;
  }
  console.error('Usage: cli.mjs new [--date YYYY-MM-DD] | cli.mjs check [--live <url>] [--base <ref>] [--silent "<reason>"] [--log <file>]');
  return 2;
};

if (import.meta.url === pathToFileURL(process.argv[1]).href) {
  main().then((code) => {
    process.exitCode = code;
  });
}
