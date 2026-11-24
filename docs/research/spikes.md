# Real-CLI run log

Every real `claude` invocation during development (docs/brief.md §10.1). All runs use a Dardanus-dev profile through `scripts/clean-env.ps1`. Model turns count toward the Phase 0 ceiling of about 40 short turns.

| Date | Profile | CLI | Command | Purpose | Model turns |
|---|---|---|---|---|---|
| 2026-11-22 | probe | npm 2.1.195 | `--version` | B1 version check | 0 |
| 2026-11-22 | probe | native 2.1.177 | `--version` | B1 version check | 0 |
| 2026-11-22 | probe | VS Code bundled 2.1.330 | `--version`, `--help` and `<subcommand> --help` for auth, auth status/login/logout, agents, attach, plugin, plugin validate, mcp, purge, doctor, update, install, setup-token | B2 flag check against an at-gate CLI | 0 |

| 2026-11-22 | probe | VS Code bundled 2.1.330 | `--version`; `auth status --json` (from the session guard, profile not signed in: refused) | test of the rewritten `clean-env.ps1` guards | 0 |

| 2026-11-22 | sandbox (never signed in) | VS Code bundled 2.1.330 | interactive TUI in `pty-probe` (bundled and inbox ConPTY), cwd `scratch\DARDANUS-CANARY-render`; terminal query replies only, no keystrokes | S1 render, resize and startup-query check | 0 |

Total model turns used in Phase 0: **0**.

## Live language-server downloads

Opt-in runs of `DARDANUS_LSP_LIVE=1 cargo test -p dardanus-lsp-manager --test live` (ADR 0014; never in the gate). Each downloads one catalog server from its official source over HTTPS into a dev data root, verifies it, and prints the archive layout. No `claude` runs and no model turns.

| Date | Server | Version | Source | Asset (size, pinned SHA-256) | Checks | Store | Layout | Result |
|---|---|---|---|---|---|---|---|---|
| 2026-11-24 | rust-analyzer (W4-10) | 2026-11-23 | GitHub releases of rust-lang/rust-analyzer | `rust-analyzer-x86_64-pc-windows-msvc.zip`, 18,147,240 bytes, `6d0c3835…a6a4add2` (matched) | catalog SHA-256, GitHub asset `digest` | `%LOCALAPPDATA%\Dardanus-dev\w4-10\lsp\rust-analyzer\2026-11-23\` (54,847,488 bytes on disk) | `rust-analyzer.exe` and `rust_analyzer.pdb` at the archive root; the catalog's launch `rust-analyzer.exe` resolves as written | passed; the catalog entry needs no change |
