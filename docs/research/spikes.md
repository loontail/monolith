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
