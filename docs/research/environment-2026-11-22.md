# B1: development environment check (2026-11-22)

Machine: Windows 11 Pro 10.0.26200, 16 logical CPUs, 61.7 GB RAM. Paths use placeholders (`%USERPROFILE%`, `%LOCALAPPDATA%`).

## Toolchain

| Item | Required (brief) | Found | Status |
|---|---|---|---|
| rustup / rustc | rustc >= 1.91, default host `x86_64-pc-windows-msvc` | rustup 1.29.0; rustc 1.95.0 (2026-04-14), host `x86_64-pc-windows-msvc`, default `stable-x86_64-pc-windows-msvc` | OK |
| cargo | - | 1.95.0 | OK |
| MSVC Build Tools | "Desktop development with C++" | Visual Studio Build Tools 2022 17.14.37216.2 with VC x86/x64 tools; Windows SDK 10.0.22621.0 and 10.0.26100.0 | OK |
| Node | LTS | v24.16.0 (`process.release.lts` = Krypton), via nvm-windows at `C:\nvm4w\nodejs` | OK |
| npm / corepack | - | npm 11.13.0, corepack 0.35.0 | OK |
| pnpm | required | not installed | **missing** |
| git | required | 2.51.0.windows.1; global user.name/email set; `init.defaultBranch` unset (repo created with `-b main`) | OK |
| gitleaks | required for the pre-commit hook | not installed (hook warns and skips) | **missing** |
| cargo-deny | required for `scripts/check.ps1` | not installed | **missing** |
| WebView2 Runtime | required | 157.0.4341.60 (machine-wide) | OK |
| PowerShell | 5.1 + execution policy | 5.1.26100.8655; CurrentUser = RemoteSigned, other scopes Undefined; scripts run with `-ExecutionPolicy Bypass` | OK |
| Long paths | (MAX_PATH notes, brief §6.4) | `LongPathsEnabled` = 1 | OK |
| VS Code CLI | "Open in VS Code" (§8.1) | `code` on PATH | OK |
| gh | Later phases only | not installed | not needed yet |
| Package managers | for U1 installs | winget, choco | available |

Repository-local git settings applied in B0: `core.hooksPath=.githooks`, `core.autocrlf=false`, `core.longpaths=true`.

## Claude Code installs (brief §A.12 detection)

| Install | Path | Version | Gate >= 2.1.327 |
|---|---|---|---|
| npm (first on PATH via the `claude` / `claude.cmd` shims in `C:\nvm4w\nodejs`) | `C:\nvm4w\nodejs\node_modules\@anthropic-ai\claude-code\bin\claude.exe` | 2.1.195 | **below** |
| native | `%USERPROFILE%\.local\bin\claude.exe` (versions folder holds only 2.1.177) | 2.1.177 | **below** |
| VS Code extension (bundled, not a user CLI install; Dardanus never launches it) | `%USERPROFILE%\.vscode\extensions\anthropic.claude-code-2.1.330-win32-x64\resources\native-binary\claude.exe` | 2.1.330 | at gate; used once for `--help` in B2 |

The latest published version (npm `latest`) is 2.1.330. The Claude desktop app (MSIX) runs its own `claude.exe` under `WindowsApps`; it is not a CLI install. Versions were read with `--version` through `scripts/clean-env.ps1` under the throwaway dev profile `probe` (no model calls, see `spikes.md`).

## Environment observations

- The agent's own shell is a Claude Code child session: it exports `CLAUDECODE`, `CLAUDE_CODE_CHILD_SESSION`, `CLAUDE_CODE_ENTRYPOINT=claude-vscode`, `CLAUDE_CODE_SESSION_ID`, `CLAUDE_CODE_MESSAGING_SOCKET`/`_TOKEN`, `CLAUDE_AGENT_SDK_VERSION`, `AI_AGENT`, several other `CLAUDE_CODE_*` names and `VSCODE_*`. This confirms that every real `claude` must start through `scripts/clean-env.ps1` (Appendix B).
- The user's default environment block (registry) holds no `CLAUDE_*`, `ANTHROPIC_*`, `OTEL_*`, `VSCODE_*` or `TERM_PROGRAM*` variables; `clean-env.ps1 -ShowEnvironment` reports nothing removed. A poisoned parent environment (`ANTHROPIC_API_KEY`, `CLAUDE_CODE_ENTRYPOINT`, `DISABLE_AUTOUPDATER` set in the calling shell) did not reach the child.
- `%LOCALAPPDATA%` contains no spaces, so the statusLine relay path needs no 8.3 short name (§A.5).

## Missing items for U1

1. Claude Code at or above 2.1.327, one install only.
2. pnpm.
3. gitleaks.
4. cargo-deny.
