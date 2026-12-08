# Mazer release messages (update messages for Mail)

Status: ENFORCE mode (MAZER-MSG-002 tooling, flipped on by MAZER-MSG-003). Catalog and validator: MAZER-MSG-001. The Mail screen itself is MAZER-MSG-003.

An update message is one JSON file in `content/updates/entries/`. It ships INSIDE the build, so it can never describe a feature the build does not have. Because deploys build from an exact main sha, the entry must be merged to main BEFORE the deploy that carries the feature.

## Add an entry

1. `node scripts/release-messages/cli.mjs new` (scaffolds `content/updates/entries/<id>.json` with today's date and the next free letter; `--date YYYY-MM-DD` overrides).
2. Edit the file. Replace every `TODO`.
3. `node scripts/release-messages/cli.mjs check` (validates the whole catalog and compares with `origin/main`). It compares against the local `origin/main` ref, so run `git fetch origin` first (a stale ref can give a wrong OK or WARN).
4. Commit it in the same PR as the change, or in a small PR before the deploy.

Two open PRs that both ran `new` get the same id (same file name). The second to merge hits a conflict on that one file; delete yours and run `new` again. If a merge conflict names your file, another PR took that id.

## Format

```json
{
  "id": "2026-12-08-a",
  "releasedOn": "2026-12-08",
  "headline": "Calmer menu, smoother start",
  "lines": ["One plain-words sentence per line.", "Second line.", "Third line."],
  "notable": false
}
```

- File name is `<id>.json`. Id is `YYYY-MM-DD-<one lowercase letter>` (26 per day), so plain string order is release order.
- `headline`: 1 to 40 characters. `lines`: 1 to 3 lines, each at most 90 characters, no line breaks.
- No links, domains, email addresses, markup characters or HTML entities. Unknown keys are rejected.
- `notable: true` gives ONE attention pulse on the Mail row, once, never with reduced motion. Rare.
- Invisible and bidirectional characters fail the build. Retype the text.
- Only the newest 20 entries are kept in the app.
- An invalid entry fails `vite build` (the `mazer-update-catalog` plugin) and `check`.

## The pre-deploy check

```
node scripts/release-messages/cli.mjs check --live https://mazer.fawxzzy.com
```

Run it from a checkout of the exact main sha that is about to deploy, after `git fetch origin`. Each build writes `release.json` (`{buildSha, newestEntryId, builtAt}`) at the site root; the check reads the live one. It then lists the player-visible files (`src/`, `public/`, `index.html`, not tests or `.d.ts`) changed between the live build sha and HEAD.

| Result | Meaning | Exit |
|---|---|---|
| OK | a newer entry than live, or nothing player-visible changed | 0 |
| WARN | player-visible changes and NO new entry | 1 (enforced by default; 0 only with `MAZER_RELEASE_MESSAGE_ENFORCE=0`) |
| UNKNOWN | live url unreachable, no `release.json` yet (first deploy with this tooling), or the live sha is not in the clone | 0 always. Not a pass: look by hand |
| SILENT | `--silent "<reason>"` | 0 |
| FAIL | invalid catalog, a `TODO` left in an entry, or a trivial `--silent` reason | 1 |

Without `--live`, `--base <git ref>` (default `origin/main`) is the comparison.

`release.json` is live now (read 2026-12-08: `{"buildSha":"ba8e13f1889d","newestEntryId":"2026-12-08-c",...}` at https://mazer.fawxzzy.com/release.json), so the live side reports a real sha and newest entry; UNKNOWN now only means the url is unreachable or the live sha is not in the clone.

ENFORCE is a manual deploy-step check (project-release step 2b: run `cli.mjs check --live https://mazer.fawxzzy.com` from the exact deploy sha), not a CI job: no workflow runs it, so it blocks only whoever runs it. Do not read a green CI as "the release message check passed".

Known limit: on a fresh device (no marker) only the newest entry is unread. Opening an older card first pins the marker at the second newest first, so the entries in between stay read.

## Silent releases

`check --silent "internal refactor, nothing the player sees"` always passes. The reason must be at least 10 characters (not `n/a`, `none`). It is appended as one JSON line to `content/updates/silent.log.jsonl` (override with `--log <file>` or `MAZER_RELEASE_SILENT_LOG`). That file lives in the working tree: it is only durable if committed, so a deploy checkout normally keeps it as a local record. The coordinator should also copy the reason into the deploy note.

## Turning enforcement on

Enforcement is ON by default (`ENFORCE_DEFAULT = true` in `scripts/release-messages/lib.mjs`, set by the Mail UI PR, MAZER-MSG-003, once the Mail screen could show entries). WARN is therefore reported as FAIL (exit 1) and blocks a deploy with player-visible changes and no entry, unless the run uses `--silent "<reason>"`. `MAZER_RELEASE_MESSAGE_ENFORCE=0` turns it back to warn-only for one run; `=1` forces it. UNKNOWN stays exit 0 so an offline live check never blocks a deploy.

## Not covered

- Nothing here deploys, merges or touches the database.
- `release.json` is excluded from the service-worker precache, so it is always read from the network.
- Whether a change is "player-visible" is a path rule, not a judgement. A src change a player will not notice can use `--silent`.
