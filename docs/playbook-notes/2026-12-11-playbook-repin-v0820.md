# 2026-12-11 - Re-pin Playbook to v0.82.0

- WHAT changed:
  - `scripts/playbook-runtime.mjs` (`DEFAULT_PLAYBOOK_VERSION`, `DEFAULT_OFFICIAL_FALLBACK_SHA256`) and the `Playbook clean-environment validation` job env in `.github/workflows/verify.yml` moved from v0.81.0 to v0.82.0 (SHA-256 `57b5afe6fa87a1ad5e132644ea61b38c53c976de33485afa5e4e86800fa060df`, equal to the digest GitHub reports for `playbook-cli-0.82.0.tgz`).
- WHY it changed: stay on the current release (tag on Playbook `9eca8e8f`, PR #87). 0.82.0 honours `--out` per command or rejects it (exit 1) where no artifact is written, writes `--out` files as an artifact envelope, reads value options before a subcommand, and warns `verify.policy.rules.no-hook` under `verify --policy`. This repo runs only `verify` (no `--out`, no `--policy`).
- Rule: version, URL and digest move together; the digest is read from the downloaded release asset, never retyped.
- Pattern: before a release that rejects a flag, search the consumer's scripts and workflows for callers of that flag.
- Failure Mode: a pin changed in only one of the runtime script and the CI workflow makes local verify and CI validate different Playbook builds.
- Decision: no game code, UI or deploy surface touched; source only.
