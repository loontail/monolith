# Monolith: agent guide

Desktop cockpit for Windows and macOS (Tauri 2 + Svelte 5, Rust core) that hosts the user's unmodified `claude` (`claude.exe` on Windows) and observes it through documented extension points. Where things live: [docs/code-map.md](docs/code-map.md). The hard constraints in full: [docs/constraints.md](docs/constraints.md).

## Working mode
- The product is built and the user works in the installed release build on both machines: Windows `%LOCALAPPDATA%\Programs\Monolith`, data in `%LOCALAPPDATA%\Monolith`; macOS `/Applications/Monolith.app`, data in `~/Library/Application Support/Monolith`. The user changes code on either machine and syncs through the GitHub remote, so every change keeps both OSes building and passing. The user finds bugs and asks for improvements; you fix them. The code is the source of truth.
- Talk to the user in Russian. Code, comments and commits in English.
- No status file, reports, ADRs or design docs. Do not add documentation unless the user asks; keep `docs/code-map.md` true when a change moves what it names. Comments explain the code itself and never cite documents.

## Hard constraints (one-line summary; the full text in docs/constraints.md wins)
1. Unmodified binary: spawn the installed `claude.exe` by absolute path; never patch, bundle, download-and-run it or hide its login methods.
2. Credentials: never read, copy, store, proxy or parse the vendor's `.credentials.json`, `.claude.json`, Credential Manager entries or OAuth tokens; Git-host sign-ins have their own rule there (Monolith's own browser sign-in keeps its tokens in the OS keychain only); profile file ops skip the list in constraints.md item 2.
3. Honest identity: child env per constraints.md Appendix B; no first-party markers, custom headers/UA or proxy; only `TERM_PROGRAM=Monolith`.
4. Human-initiated input: PTY writes only from a user action in the window; no timers, retries, auto-continue or app-chosen dialog answers.
5. Accounts are identities, not capacity: no auto-rotation; never offer "move to another account" on limit or error UI.
6. Branding: no vendor names or logos in product name, icons or UI chrome; non-affiliation notice in About and README.
7. Flags: never `--bare` for subscription profiles. Bypass (`--allow-dangerously-skip-permissions` plus the mode) is allowed only:
   - per chat;
   - after an opt-in in Monolith's own dialog;
   - never as a default;
   - where policy allows;
   - in any folder: the user decided this on 2026-11-24, replacing "only in a Monolith worktree".

   `--dangerously-skip-permissions` is never used.
8. Managed policy: detect per profile and degrade; never work around it or install the bridge as a regular plugin.
9. Observe-only bridge: fixed embedded template; events returned unmodified; decisions only as hook responses after a user click.
10. Workspace trust: never accept trust for the user.
11. Same-user rule: nothing arriving on a bridge endpoint can approve, prompt, write to a PTY or change settings.

## Agent rules
- Never run `claude auth login` or `/login`, never touch credential files, never script prompts or keystrokes into an interactive real `claude`.
- Every real `claude` goes through `node scripts/clean-env.mjs --profile-id <dev-id>` in a throwaway cwd under `<dev root>/scratch/`, never in this repo.
- Dev and test data: the dev root, `%LOCALAPPDATA%\Monolith-dev\` on Windows, `~/Library/Application Support/Monolith-dev/` on macOS (`MONOLITH_HOME` in debug builds); automated tests use a temp dir.
- Ask first: global installs, `claude update`/`install`, PATH, registry, anything under `%USERPROFILE%\.claude*`, real Monolith data.
- Commit without asking (Conventional Commits, one logical change each); never push, add remotes or rewrite history.
- Fixtures use placeholders (`<user>`) for user names and paths; `scripts/scan-sensitive.mjs` enforces it.
- In a worktree, .NET file calls in PowerShell (`[IO.File]::ReadAllText`, `WriteAllText` and the like) take absolute paths only: a relative path resolves against the process directory (this checkout), not `cd`/`Set-Location`, and edits the wrong tree.
- Portability (Windows and macOS ship; Linux keeps compiling):
  - OS calls (`windows`, `webview2-com`, `std::os::windows`, registry, Win32; objc2/AppKit/WebKit, libc, libproc) only in the files listed under "OS-specific code" in `docs/code-map.md`. POSIX code under `cfg(unix)`, Apple-only under `cfg(target_os = "macos")`.
  - Never compare paths by `cfg!(windows)`.
  - A function without a real implementation on an OS returns a typed error, never an empty or default value.
  - Before committing, the other OS must still build: `node scripts/cross-clippy.mjs` (part of `check.mjs --fast`). UI code asks `isMac()` (`ui/platform.ts`); UI tests answer as Windows unless they call `useOs`.

## Dev loop
- Scripts: `node scripts/<script>.mjs`, one implementation for Windows and macOS.
- Clean env for any real `claude` or the dev app: `node scripts/clean-env.mjs [--profile-id <id>] [--working-directory <dir>] -- [NAME=VALUE ...] <command> ...` (`--show-environment` lists names). The base is the user's default environment (Windows: CreateEnvironmentBlock's; macOS: the login shell's), never this shell's. Without `--profile-id` the throwaway profile `sandbox` is used. For `claude` it enforces the gate, a cwd under `<dev root>/scratch/`, and for sessions a signed-in claude.ai dev profile plus a generated `--settings` guard; NAME=VALUE takes allowlisted names only; `FAKE_CLAUDE_*` knobs pass only when `MONOLITH_DEV_CLAUDE_EXE` is the workspace-built fake-claude.
- Dev profile sign-in (the user runs it in their own window): `node scripts/login-profile.mjs <id>`.
- Pre-commit hook: `.githooks/pre-commit` (gitleaks + `scripts/scan-sensitive.mjs`); enable with `git config core.hooksPath .githooks`.
- `pnpm dev` (= `pnpm -C apps/desktop tauri dev`) started in the background through `scripts/clean-env.mjs`; with fake-claude: `node scripts/clean-env.mjs -- MONOLITH_DEV_CLAUDE_EXE=target/debug/fake-claude pnpm dev` (`fake-claude.exe` on Windows; only the workspace-built fake-claude passes).
- While working, agents run the inner loop `node scripts/check.mjs --changed` (each step only for what changed since the merge base with main: the changed crates, the changed files' lint, `vitest related`, the related script tests; a step with nothing changed is SKIP); the full gate runs once, by the lead, before merging.
- Gate (CI runs the same script on Windows and macOS): `node scripts/check.mjs [--only <steps>] [--skip <steps>] [--fast] [--changed[=<base>]] [--list]`, steps comma-separated. Steps: fmt, clippy, cross-clippy (`node scripts/cross-clippy.mjs`: clippy for the other desktop OS), cargo-test, deny (`deny.toml`), lint, svelte-check, js-test (`pnpm -C apps/desktop lint|check|test`), script-test (`node --test scripts/*.test.mjs`), npm-licenses (`scripts/check-npm-licenses.mjs`, deny.toml's allow list), gitleaks, scan-sensitive, cli-drift (`node scripts/cli-strings.mjs --check`: reads the installed claude's embedded JavaScript, never runs it; WARN when its version has no `fixtures/claude/<version>` folder, SKIP without a binary), plugin-validate (SKIP without `plugins/claude-bridge` or an at-gate CLI; never a session). `--fast` skips cargo-test, deny, js-test and script-test. Prints PASS/FAIL/SKIP/WARN per step; exit 1 on any FAIL. `deny` needs network for the advisory DB.
- Logs: stdout in debug builds and `<MONOLITH_HOME>\logs\`; filter with `RUST_LOG`.
- UI check (debug builds only): `MONOLITH_DEV_CDP=1`, then `node scripts/ui-snapshot.mjs [--port=<cdp>] [--scenario=…]` writes `target/ui/` (WebView2's CDP: Windows only); `--launch=http://127.0.0.1:<vite>/` or `--launch=build` captures dev-mock scenarios without Tauri, on macOS too.
- Agents' dev apps never use the user's ports 1420, 1421 or 9222 and never the user's data root. Run from your own worktree: `node scripts/clean-env.mjs -- MONOLITH_DEV_CLAUDE_EXE=target/debug/fake-claude MONOLITH_HOME=<dev root>/<wp> MONOLITH_DEV_PORT=<p> MONOLITH_DEV_CDP=1 MONOLITH_DEV_CDP_PORT=<c> pnpm dev`.
  - Vite runs on `<p>` with HMR on `<p>+1`, both on loopback.
  - Without `MONOLITH_DEV_PORT`, `pnpm dev` is plain `tauri dev` on 1420.
  - A second app from the same worktree needs `node scripts/dev.mjs -- --target-dir target/<name>`, which runs without the native helpers.
  - Stop only processes started from your own worktree.
- Raw chat capture (debug builds only): `MONOLITH_DEV_CAPTURE=1` writes each chat's stdin/stdout stream-json lines to `<MONOLITH_HOME>\captures\<session>.ndjson` (local only, never commit; fixtures only via `crates/scrub-fixtures`).
- Before rebuilding: `Get-Process monolith* -ErrorAction SilentlyContinue | Stop-Process`.

## Layout
- `crates/`: monolith-core (types, traits, Paths; no IO), -store, -pty, -bridge, -relay (the SSH prompt helper), -git, -hosts, -workspace, -preview, -lsp-manager, -browser, -adapter-claude, fake-claude, fake-git-tools, fake-lsp, runtime-tests, scrub-fixtures
- `apps/desktop/`: `src-tauri/` thin Tauri shell, `src/` SvelteKit SPA
- `packages/design-system/`: `@monolith/design-system`, the tokens, styles and every shared component (`src/`), their Storybook (`.storybook/`, `stories/`; `pnpm -C packages/design-system storybook -- --port=<p>`)
- `plugins/claude-bridge/`: embedded bridge plugin/mod template
- `fixtures/claude/<version>/`: scrubbed payloads (raw captures in git-ignored `fixtures/raw/`)
- `scripts/`: clean-env, login-profile, dev-doctor, scan-sensitive, check, cross-clippy, check-npm-licenses, prepare-native, fetch-conpty, ui-snapshot (scenes in `scripts/ui/`); shared code in `lib/` (`dev-env.mjs` Appendix B lists, `user-env.mjs`, `dev-paths.mjs`, `dev-process.mjs`, `dev-claude.mjs`, `windows.mjs`)
- `docs/`: code-map.md, constraints.md
