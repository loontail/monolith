# QA-docs: documents after the quality round (report)

Date: 2026-11-27. Branch `task/qa-docs` from `task/qa-train` 90e26ffd (the merge train of every other QA package; main d3d9db66 is in it, and neither moved meanwhile). Acceptance: [quality.md](../design/redesign/quality.md) 1 and its row qa-docs. Only `docs/` and `*.md` files changed; not `docs/STATUS.md`.

## What was read

The twelve `docs/reports/qa-*.md`, plan.md (rulings R1-R29), quality.md, the heads and the void-prone lines of every area spec, the ADR list (0000-0035) against the rulings, every `*.md` outside `docs/reports` and `docs/research` for names the code no longer has (`git grep` for migrations, `settings_migrate`, `migrate.ts`, `archiveAfterDays`, `session_terminal_command`, `resume_command`, `providers_list`, card expiry, the archive), and the code where a document made a claim (`trust.rs`, `programs.rs`, `plugin.rs`, `signin.rs`, `strip.ts`, the store's `migrations/mod.rs`, `0008_parked_hooks.sql`, `settings.rs`).

## What was changed

| Where | What |
|---|---|
| `README.md` | Features as built, area by area (chats, Inbox and agents, Context and tools, files and editor, Git, browser and terminal, the window); what Monolith never does (the hard constraints in users' words); the status (0.1.0, no release, Windows); how to build; links to the brief, specs and ADRs. The notice names Anthropic only (Codex postponed) and keeps the sentence `ipc::app`'s test reads |
| ADR 0034 (new) | Chats stay in the app until the user deletes them: no terminal hand-off, archive only by a click, no purge by age (R29, R16 void, qa-core-a). Takes the number R23 gave ch-4, which wrote none |
| ADR 0036 (new) | No migrations while in development (R20): the layout stamp of the store, defaults for unknown values, what is not a migration (GP-1's import), when to revisit |
| ADR 0037 (new) | One AI provider for now, Codex postponed (R12): no kit or registry, `keep/pc-1-codex`, 0026 stays free for the kit |
| ADR 0038 (new) | A worktree inherits its project's trust only on an equal portable fingerprint (R25, hard constraint 10) |
| ADR 0003 | A note: the archive of asset 5 was never built (ADR 0034) |
| `providers-codex.md` | Marked postponed: nothing of it is built, the file map is of b6edab5 |
| Area specs | A head note in accounts-settings, agents-inbox, chat, context-tools, files-editor, git-profiles, git and shell names the void parts (Codex and PC, migrations, Open in terminal, automatic archive) and where the round's deviations are written (browser.md has its own 0.2, design-system.md its state lines) |
| accounts-settings.md | 6.2 Migration void (no `settings_migrate.rs`, no `app.settingsVersion`); 2.10 without the label migration; 6.10 `programs_status` as `programs.rs` finds the programs (no registry); the hand-off is "New chat with a summary" between Claude accounts; tests, files and the removal table's grep proofs without the migration |
| chat.md | 6.7 the trust check as built (`inherits`, the portable fingerprint, the test's name); 6.8 without `archive.rs` and `chat_terminal.rs`; `chat.showCostEstimate` is never read again |
| files-editor.md, shell.md, git.md, context-tools.md, git-profiles.md | `migrate.ts`, the stored-tab conversion, the v2 strip migration, the `gitRepo` conversion and old extension JSON are void; the parked hooks table as its SQL makes it; `library.officialOffered` cleanup gone; Codex env and Open in terminal marked; git.md says the SSH prompt goes through `monolith-relay` (ADR 0028), there is no `monolith-askpass` |
| agents-inbox.md | "Keep working in the tray" is off only for a debug build with `MONOLITH_DEV_PORT` (R4, `settings.rs`), not for every debug build |
| `crates/monolith-adapter-claude/README.md`, `session-runtime.md` | No card expiry (qa-core-a removed the 60-minute timer), no `archive` deny rule (the folders are `runtime`, `db`, `browser`, `git`, `bin`), the sign-in calls that exist (`detect_default_login`, `default_profile` are gone) |
| brief.md | Amended: 5.4 no archive and no "Delete profile data"; 5.5 no folder rules, "Continue elsewhere" void (R29); 5.6 one head note (qa-core-a's moved up): only the `cleanupPeriodDays` pin is built; 6.4 and 9.4 no `archive\`, the folders of `Paths::protected_dirs` and the rules of `plugin::deny_rules`; 8.2 Stop is Ctrl+., Esc never stops a turn (R3), and Settings has no Project → profile rules |
| Deleted | `docs/design/workspace.md`: its UI half named components that no longer exist (`components/workspace/*`, the footer), its open questions were answered (drafts, the watches of a reloaded page), its contract is files-editor.md and ADRs 0012, 0017, 0018, 0035, and no code cites it; `chat-structured.md` points to files-editor.md instead. `ide-program.md` says its packages landed or were superseded |

Kept: every `docs/reports/*`, `docs/research/*`, `docs/perf/*`; the older design docs that code comments cite (`activity`, `attention`, `browser`, `chat-structured`, `extensions`, `ide-layout`, `lsp`, `permissions`, `policy`, `portability`, `session-runtime`, `settings`, `ui-sessions`, `ui-v2`, `worktrees`, `accounts`): each is a live contract or already says what supersedes it.

## Not changed, for the lead

- plan.md R7a still names a crate `monolith-askpass`; GT-3 built the prompt on `monolith-relay` (ADR 0028). R23's numbers: 0026 unused (pc-1), 0034 now R29's.
- CLAUDE.md's layout list misses `monolith-hosts`, `-workspace`, `-lsp-manager`, `-preview`, `fake-lsp`, `fake-git-tools`, `runtime-tests` (not mine to edit).
- Code comments outside this package's reach: `structured/lifecycle.rs` line 3 still names "card expiry" among the timers, and `structured/interactions.rs` lines 3 and 10 still name refusals and declines "on expiry"; `scripts/check-dev-mocks.mjs` cites `ui-sessions.md` "Dev mocks" (why that file stays).
- ADR 0003 is still "proposed" and written for the PTY era; a revision is a task of its own.

## Checks

`scripts\check.ps1 -Fast` on the last docs commit (brief 5.6, before this report): 8 PASS (fmt, clippy, lint, svelte-check, npm-licenses, gitleaks, scan-sensitive, plugin-validate with claude 2.1.331), exit 0. The pre-commit hook (gitleaks, scan-sensitive) passed on every commit. `git grep -i` for the old product name: empty. No code changed, so no test ran beyond the gate; `ipc::app`'s README test reads the notice's sentence, which the README keeps word for word.

## Not verified

The README's features were checked against the QA reports, the specs and the code named above, not in the running app; Markdown links were checked by path, not rendered.
