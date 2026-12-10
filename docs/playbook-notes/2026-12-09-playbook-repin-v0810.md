# 2026-12-09 - Re-pin Playbook to v0.81.0

- WHAT changed:
  - `scripts/playbook-runtime.mjs` (`DEFAULT_PLAYBOOK_VERSION`, `DEFAULT_OFFICIAL_FALLBACK_SHA256`) and the `Playbook clean-environment validation` job env in `.github/workflows/verify.yml` moved from v0.79.0 to v0.81.0 (SHA-256 `ee0f68c534bc0526cd64061624112ae860fcc7b9c677d9ebc61f6d3b31e6b0c0`, equal to the digest GitHub reports for `playbook-cli-0.81.0.tgz`).
- WHY it changed: stay on the current release. There is no v0.80.0 release (0.80.0 was source-only). 0.81.0 reports an unknown id in `verify.policy.rules` as `config.invalid`, normalises exclude globs, anchors a leading `/` in `.playbookignore`, and fails release governance closed when `docs/CHANGELOG.md` has managed markers.
- Rule: version, URL and digest move together; the digest is copied from the release notes, never retyped.
- Pattern: re-pins are tooling-only; check each behaviour change against `playbook.config.json` and `.playbookignore` before merging.
- Failure Mode: a pin changed in only one of the runtime script and the CI workflow makes local verify and CI validate different Playbook builds.
- Decision: no game code, UI or deploy surface touched; source only.
