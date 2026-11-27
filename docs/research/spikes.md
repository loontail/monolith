# Real-CLI run log

Every real `claude` invocation during development (docs/brief.md §10.1). All runs use a Monolith-dev profile through `scripts/clean-env.ps1`. Model turns count toward the Phase 0 ceiling of about 40 short turns.

| Date | Profile | CLI | Command | Purpose | Model turns |
|---|---|---|---|---|---|
| 2026-11-22 | probe | npm 2.1.195 | `--version` | B1 version check | 0 |
| 2026-11-22 | probe | native 2.1.177 | `--version` | B1 version check | 0 |
| 2026-11-22 | probe | VS Code bundled 2.1.330 | `--version`, `--help` and `<subcommand> --help` for auth, auth status/login/logout, agents, attach, plugin, plugin validate, mcp, purge, doctor, update, install, setup-token | B2 flag check against an at-gate CLI | 0 |

| 2026-11-22 | probe | VS Code bundled 2.1.330 | `--version`; `auth status --json` (from the session guard, profile not signed in: refused) | test of the rewritten `clean-env.ps1` guards | 0 |

| 2026-11-22 | sandbox (never signed in) | VS Code bundled 2.1.330 | interactive TUI in `pty-probe` (bundled and inbox ConPTY), cwd `scratch\MONOLITH-CANARY-render`; terminal query replies only, no keystrokes | S1 render, resize and startup-query check | 0 |

Total model turns used in Phase 0: **0**.

## V1 (W2-02), 2026-11-24

All runs: profile `spike-a`, native CLI **2.1.331**, `scripts\clean-env.ps1 -ProfileId spike-a -Harness -- …\stream-probe.exe <script>`, cwd under `scratch\v1-*`. Command shape: the product's flags (`-p --input-format stream-json --output-format stream-json --verbose --include-partial-messages --permission-prompt-tool stdio`) with the `--settings` guard and `--permission-mode default`; the table lists only what each run adds. Scripts: `spikes/stream-probe/scripts/<run>.json`. Results: [spike-v1.md](discovery-2026-11-22/spike-v1.md). "Turns" are results with a model call; "requests" are their `num_turns`.

| Time | Run | Adds | Model | Turns (requests) |
|---|---|---|---|---|
| 18:25 | (direct) | `--version`; `auth status --json` (signed in, claude.ai) | - | 0 |
| 18:27 | a1-control | `--session-id`, `--thinking-display summarized`; 28 control requests, no message | Haiku 5.5 | 0 |
| 18:28 | a2-haiku45-modes | `--permission-mode auto`; control requests | Haiku 4.5 | 0 |
| 18:28 | a3-resume-missing | `--resume` of an unknown id | - | 0 |
| 18:28 | a4-ultracode-settings | `--effort low`, `ultracode` in the settings | Haiku 5.5 | 0 |
| 18:31 | b1-main | a1's id again; mid-turn message, question, Bash rules, interrupt, `/clear`, plan mode | Haiku 5.5 (plan turn: Sonnet 5.5 and Haiku 5.5) | 4 (2, 2, 6, 9) |
| 18:33 | b2-resume | `--resume`, `--model default` (then `set_model haiku`), `--add-dir`, task tools, image, PDF | Haiku 5.5 | 2 (7, 4) |
| 18:34 | b3-background | background shell and agent, task controls, interrupt, Auto | Haiku 5.5 | 3 (3, 1, 3) |
| 18:35 | o1-thinking-summarized | `--thinking-display summarized`, `--max-turns 1` | Opus 5.5 | 1 (1) |
| 18:35 | o2-ultracode | ultracode keyword, every card denied, `--max-turns 3` | Opus 5.5 | 1 (3) |
| 18:37 | c1, c2, c3 | a worktree inside the repository, the main checkout, a worktree outside | Haiku 5.5 | 0 |
| 18:37 | c4-enterworktree | EnterWorktree, `--max-turns 4` | Haiku 5.5 | 1 (3) |
| 18:38 | b4-fork | `--resume --fork-session --session-id`, `--thinking-display summarized`, `--add-dir` | Haiku 5.5 | 1 (2) |
| 18:39 | d1-wallclock | 33 minutes: background Bash, ScheduleWakeup, one-shot cron | Haiku 5.5 | 4 (5, 1, 1, 1) |
| 18:39 | d2-stdin-closed | stdin closed with a background Bash; ended by the agent at 19:02 | Haiku 5.5 | 1 (2) |
| 18:39 | d3-ceiling-env | the same with `CLAUDE_CODE_PRINT_BG_WAIT_CEILING_MS=20000` | Haiku 5.5 | 1 (2) |
| 18:52 | b5-edit-write | `--permission-mode acceptEdits`, `--max-turns 8` | Haiku 5.5 | 1 (6) |
| 18:55 | c5, c6, c6b, c7 | `--resume` after EnterWorktree; `file_suggestions`; path deny rules | Haiku 5.5 | 0 |

V1 total: **18 Haiku turns** (the plan-mode one mostly on Sonnet 5.5, which the CLI chose) and **2 Opus 5.5 turns**, 64 model requests; wakeup, cron and task-notification turns are included (1, 1 and 2). No Fable turn. Both ceilings of D6 (18 and 2) are used up. git-only check: `git worktree remove` against a junction (git 2.51.0).

Notes:
- **Unintended approval.** In b2-resume a catch-all allow in the script approved a `Glob` the model chose itself (`**/extra.txt` under `%LOCALAPPDATA%\Monolith-dev`, outside the scratch folder). It returned one file name. The harness now denies every call a script does not name.
- **Three runs at once.** d1, d2 and d3 ran in parallel, not one session alone, so that Part D fits its 45 minutes.
- **Changed outside scratch, in the spike profile only:** transcripts, task output and one plan file, and the rule `Bash(mkdir userdir *)` in its user settings (Q6), removed at 19:13.
- The scratch folders `v1-*` were left in place; `v1-git` holds a locked CLI worktree.

## Live language-server downloads

Opt-in runs of `MONOLITH_LSP_LIVE=1 cargo test -p monolith-lsp-manager --test live` (ADR 0014; never in the gate). Each downloads one catalog server from its official source over HTTPS into a dev data root, verifies it, and prints the archive layout. No `claude` runs and no model turns.

| Date | Server | Version | Source | Asset (size, pinned SHA-256) | Checks | Store | Layout | Result |
|---|---|---|---|---|---|---|---|---|
| 2026-11-24 | rust-analyzer (W4-10) | 2026-11-23 | GitHub releases of rust-lang/rust-analyzer | `rust-analyzer-x86_64-pc-windows-msvc.zip`, 18,147,240 bytes, `6d0c3835…a6a4add2` (matched) | catalog SHA-256, GitHub asset `digest` | `%LOCALAPPDATA%\Monolith-dev\w4-10\lsp\rust-analyzer\2026-11-23\` (54,847,488 bytes on disk) | `rust-analyzer.exe` and `rust_analyzer.pdb` at the archive root; the catalog's launch `rust-analyzer.exe` resolves as written | passed; the catalog entry needs no change |

## S4, a conversation continued in another account (AS-3)

**Not run yet** (2026-11-25): the agent that built AS-3 had no signed-in dev accounts, and real-CLI runs need the user's (plan R11). The move ships on; its first launch is guarded at run time (a CLI that keeps the source's id is stopped with `continueFailed` and the move is taken back, ADR 0033).

To run, with `spike-a` and `spike-b` signed in through `scripts\login-profile.ps1`: `powershell -NoProfile -ExecutionPolicy Bypass -File spikes\s3-s4\run-s4.ps1 spike-a spike-b` (about eight Haiku turns, cwd `scratch\MONOLITH-CANARY-s4`). Its six steps and verdict are in the script's help: mechanism B as built (step 2), whether a fork's transcript resumes without its copy (step 3, `STAGED_COPY_SELF_CONTAINED` in `crates/monolith-adapter-claude/src/stage.rs`, `false` until then), mechanism A by path (step 4), `get_usage` in an empty chat (step 5), and back (step 6). Log the run in a table here, as above.
