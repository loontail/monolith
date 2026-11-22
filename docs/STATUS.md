# Status

Last updated: 2026-11-22

## Current

Phase 0 (bootstrap and spikes), steps B0-B2, then user checkpoint U1. Brief sections for the next session: §0, §10.1-§10.2, §16, Appendix A, Appendix B.

## Done

- B0: repository bootstrap: git (`main`), `.gitignore`, `.gitattributes`, `.editorconfig`, MIT + Apache-2.0 licenses, README with the non-affiliation notice, the brief moved to `docs/brief.md`, `CLAUDE.md`, this file, `scripts/clean-env.ps1`, `scripts/login-profile.ps1`, `scripts/scan-sensitive.ps1`, `.githooks/pre-commit` (gitleaks + personal-data scan), ADR 0001 (MADR).
- B1: environment check, see `docs/research/environment-2026-11-22.md`.

## In progress

- B2: verification of the [verify] items and Appendix A against today's docs, CHANGELOG, policy pages and `claude --help` of 2.1.330; result goes to `docs/research/verification-2026-11-22.md`.
- Independent review of the B0 scripts.

## Next

1. U1 (user): update Claude Code to >= 2.1.327 and keep one install; install pnpm, gitleaks, cargo-deny; sign in dev profiles `spike-a` and `spike-b` with `scripts/login-profile.ps1`.
2. Re-run `claude --version` / `--help` on the user's at-gate install and diff against the 2.1.330 capture.
3. S1 ConPTY spike (`spikes/pty-probe`, minimal Tauri + xterm.js window).

## Blockers

- Waiting for U1.

## User decisions

| Date | Decision |
|---|---|
| 2026-11-22 | Brief approved as spec and plan; multi-agent orchestration opted in for the whole project (§0.2). |
| pending | Default UI language: Russian or English (§0.1). |

## Real-CLI usage (Phase 0 ceiling: about 40 short model turns)

Model turns used: 0. Non-model invocations (`--version`, `--help`) are logged in `docs/research/spikes.md`.
