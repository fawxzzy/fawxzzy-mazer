# 2026-12-09 - Re-pin Playbook to v0.79.0 and add .playbookignore

- WHAT changed:
  - `scripts/playbook-runtime.mjs` (`DEFAULT_PLAYBOOK_VERSION`, `DEFAULT_OFFICIAL_FALLBACK_SHA256`) and the `Playbook clean-environment validation` job env in `.github/workflows/verify.yml` moved from v0.76.0 to v0.79.0 (SHA-256 `4d3175c62550c6e4a2b16512fc3a924faf559a08e3bcb20416ea5272f9587c92`, checked against the downloaded release asset).
  - New root `.playbookignore` keeps dependency folders, build output, test reports, caches and capture/generated folders (`artifacts/`, `public/screenshots/`, `public/splash/`, `public/share/`) out of `playbook index`.
- WHY it changed: stay on the current release (0.79.0 rejects unknown `--rule` ids, fails wrong-type rule config with `config.invalid`, normalises leading `/`, `./`, `\` in globs, and no longer counts a CRLF-only changelog change as updated).
- Rule: version, URL and digest move together; the digest is copied from the release notes, never retyped.
- Pattern: re-pins are tooling-only; check each 0.79.0 behaviour change against `playbook.config.json` before merging.
- Failure Mode: a pin changed in only one of the runtime script and the CI workflow makes local verify and CI validate different Playbook builds.
- Decision: no game code, UI or deploy surface touched; source only.
