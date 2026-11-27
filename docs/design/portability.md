# Portability: macOS and Linux

Date: 2026-11-24. Status: audit and plan (no product code). ADR: [0019 (proposed)](../adr/0019-portability-boundary.md). The user decided that Monolith will be ported to macOS and other platforms. Windows stays the reference platform, and its behaviour and tests do not change.

Marks: **[measured]** = checked in this audit; **[doc]** = Claude Code documentation (code.claude.com/docs, read 2026-11-24); **[verify]** = to be checked on the target OS; **est.** = estimate.

## 1. Where we are

**Compile check [measured].** From Windows, with `cargo check --target`, the target's `std` only, and stub C compiler, `ar` and `pkg-config` (check-only, nothing links):

| Target | Result today | With ~60 lines of changes |
|---|---|---|
| `x86_64-unknown-linux-gnu`, 8 pure crates (core, pty, bridge, git, workspace, adapter-claude, fake-claude, scrub-fixtures) | passes, no extra tools | - |
| `aarch64-apple-darwin`, the same crates | fails in `notify` only | passes after one manifest change: `notify`'s `macos_fsevent` feature |
| Whole workspace (`monolith-desktop` included), macOS; the same code paths on Linux | 25 errors in the desktop crate (macOS, after the `notify` fix; on Linux only measured after the stubs) | passes (lib and bins); `--all-targets` then fails in one test (`watch.rs` uses the Windows-only `write` module) |

Of the 25 errors, 24 are the `Workspace` methods that exist only under `#[cfg(windows)]`; the last is `set_overlay_icon`, which Tauri builds on Windows only. **Limits:** nothing was linked, run or tested on macOS or Linux, and no Mac was used. The errors were counted on macOS only, and only `check` ran. Building for real also needs system libraries: on Linux WebKitGTK 4.1, libsoup 3 and OpenSSL headers (`native-tls` in `monolith-lsp-manager`); on macOS nothing beyond Xcode command line tools.

**Size of the problem.** 153 `cfg(windows)`/`cfg!(windows)` sites, 162 `unsafe` blocks, 16 source files that use the `windows` crate directly, 8 integration-test files under `#![cfg(windows)]` (all of `monolith-pty`'s and most of `monolith-workspace`'s). Roughly 4,500 lines of Windows-only Rust (est.).

**The biggest risk is not missing code, it is silent wrong code.** Some non-Windows branches compile today and do the wrong thing (§3). They must become errors before anyone runs a non-Windows build.

## 2. Windows-only inventory

| Area | Files | Purpose | macOS | Linux |
|---|---|---|---|---|
| ConPTY, OpenConsole | `monolith-pty` conpty.rs, win.rs, `ConptySource`; `scripts/fetch-conpty.ps1`, `native/` resources | pseudo console | `posix_openpt` + `posix_spawn`/`execve`; raw bytes, so no bundled console host | same; frames, session threads and the replay filter (`frames.rs`, `session.rs`, `replay.rs`) are already portable |
| Process on pipes | `monolith-pty` process.rs; `running_processes` there (ToolHelp snapshot: whether a git runs that Monolith did not start) | `CreateProcessW` with an explicit env, an allowlist of inherited handles, `CREATE_NO_WINDOW` | `proc_listallpids`; `posix_spawn` with `CLOEXEC` by default and `POSIX_SPAWN_SETSIGDEF`; `chdir` via `addchdir_np` | `/proc`; glibc `posix_spawn_file_actions_addchdir_np` (2.29) or own fork/exec |
| Process tree (Job Objects, kill-on-close, breakaway) | conpty.rs, process.rs, win.rs | a session's whole tree dies with it, also when Monolith crashes; its processes are listed (`process_ids`) | **No equivalent** (§5.1); children by `proc_listchildpids` | process group + `PR_SET_CHILD_SUBREAPER`, `PR_SET_PDEATHSIG`, optionally a cgroup per session (§5.1), whose `cgroup.procs` is the list |
| Spawn lock | `monolith-pty` `spawn_lock` | serialises spawns because inherited handles leak | keep for parity; `CLOEXEC` removes the reason | same |
| Command line and env block | win.rs `command_line`, `quote_arg`, `environment_block`; adapter `platform.rs` | one UTF-16 block, MSVC quoting, `=C:` entries, 8.3 `short_path` | `argv`/`envp` arrays, no quoting | same |
| Default environment | adapter `env.rs` `user_default_environment` | `CreateEnvironmentBlock`, no inheritance | not the GUI process's environment: launchd gives Finder/Dock apps a minimal `PATH` (§5.3) | from the session (systemd user environment) or the login shell (§5.3) |
| CLI detection | adapter `detect.rs`, `signin.rs` | `claude.exe` in `PATH` (`;`), npm `claude.cmd` shim, WinGet, `WindowsApps`, `MZ` magic, reparse points refused | `claude`: Mach-O magic, `:`, symlinks (§7) | ELF, `:`, symlinks, distro packages (§7) |
| Managed policy | adapter `policy.rs` (`RegGetValueW`, `MANAGED_DIR`), desktop `platform::registry_value_exists` | HKLM/HKCU `Settings`, `C:\Program Files\ClaudeCode` | `com.anthropic.claudecode` managed preferences + `/Library/Application Support/ClaudeCode/` (§8) | `/etc/claude-code/` (§8) |
| Permission path form | adapter `plugin.rs` `permission_path` | `//c/Users/...` deny rules; refuses non-drive paths | `//Users/...` or `~/...` form **[verify]** | same |
| Folder protection | adapter/desktop `protect_directory`, `is_protected`, `current_user_sid` (DACL, SID, SYSTEM) | `profiles\`, `runtime\`, ... readable by the user and SYSTEM only | mode `0700`, owner check; strip ACLs; the CLI's credential fallback file relies on this | `0700`; the same |
| Known folders | desktop `platform::local_app_data`, `paths.rs`; `MONOLITH_HOME` | `%LOCALAPPDATA%\Monolith`, `%APPDATA%\Anthropic` (denied tree) | `~/Library/Application Support/Monolith`; denied tree `~/.config/anthropic` [doc] | `$XDG_DATA_HOME/monolith`; `~/.config/anthropic` |
| Workspace guard (reads) | `monolith-workspace` guard.rs, paths.rs, win.rs, roots.rs, deny.rs | `GetFinalPathNameByHandleW`, reparse walk, device names, UNC, 8.3, `FindFirstFileNameW` hard-link names, `GetDriveType` | `openat` + `O_NOFOLLOW_ANY` (macOS 11+), `F_GETPATH`, `statfs` type for network mounts | `openat2(RESOLVE_BENEATH\|RESOLVE_NO_MAGICLINKS)`, `/proc/self/fd`, `statfs` magic; `/dev`, FIFO and device refusal with `O_NONBLOCK` |
| Workspace guard (writes) | write.rs, ops.rs, held.rs, win_write.rs | `ReplaceFileW`, `MoveFileEx`, `IFileOperation`, parent chain held open | temp file + `fsync` + `rename`, `renamex_np(RENAME_EXCL)` for new names, trash via `NSFileManager` | `rename`, `renameat2(RENAME_NOREPLACE)`, freedesktop trash |
| Watching | watch.rs (`notify`, ReadDirectoryChangesW); `monolith-git` watch.rs: one watcher per set of checkouts on the outermost folders (a handle inside would keep the folders above it from being renamed) | one watcher per root | FSEvents (coarse, batched) via `macos_fsevent` | inotify: one watch per folder, `max_user_watches` limit for large repos |
| Links | `monolith-git` links.rs, adapter `platform.rs` `open_plain_file` and `final_path` (used by `stage.rs` and `structured/tasks.rs` `tail`), `lsp-manager` extract.rs, `detect.rs` `is_reparse_point` | junctions and reparse points | symlinks only | symlinks only |
| Path comparison | `monolith-store` codec.rs `path_key`, `monolith-git` lib.rs/`same_path`, `projects.rs` `key`, git.rs lowercasing, folder rules (TS) | case-insensitive, `\` | APFS default is case-insensitive **and Unicode-normalisation insensitive**: `cfg!(windows)` is the wrong test (§5.4) | case-sensitive |
| Git | `monolith-git` run.rs (`git.exe`, Git for Windows folders), launch.rs (`CREATE_NO_WINDOW` of `StdLauncher`), `native_path`; desktop git/launcher.rs (`JobLauncher` over `monolith-pty`; elsewhere `StdLauncher`, which ends only the process itself on a cancel and cannot say whether other gits run, so no lock is removed), reach.rs (paths on other computers: UNC and device paths), tools.rs (the folders of Git for Windows and of the installers of Git Credential Manager, gh and glab; ADR 0029) | finding and starting git | `/usr/bin/git` is a stub that shows an install dialog when the Command Line Tools are missing: check `/Library/Developer/CommandLineTools` first | `git` in `PATH` |
| Shells | desktop `shells/`, `platform::wsl_distribution` | pwsh, powershell, cmd, Git Bash, WSL (the default distribution's name from the user's `Lxss` key) | login shell (`$SHELL`, `/etc/shells`): zsh, bash, fish | same |
| Child window control | `CREATE_NO_WINDOW` in pty, runner, git | no console flashes | not needed | not needed |
| LSP catalog and TLS | `monolith-lsp-manager` catalog (Windows platforms only), `ureq` + `native-tls` | SChannel | Security.framework (nothing to build) | OpenSSL: a C dependency ADR 0014 avoided, or `rustls` with a platform verifier (§10) |
| Single instance, show event (AI-4, ADR 0027) | desktop `instance.rs`, `platform::to_front` | share-mode lock whose file also says that its process is ending; a named auto-reset event per data root that asks the first process to show its window, `AllowSetForegroundWindow` + `SetForegroundWindow`; `EnumWindows` as the fallback | `flock` on the lock file; on the same run, a message over a 0600 Unix socket in the data root that can only bring the window forward (macOS itself reopens the running app from Finder and the Dock: `applicationShouldHandleReopen`) | same; focus on Wayland needs an activation token from the second process (`xdg-activation`) |
| Tray (AI-4, ADR 0027) | desktop `tray.rs` (Tauri's `tray-icon`, portable), `platform::small_icon_size`, `window.rs` (`SetIsVisible`, `TaskbarButtonCreated`, `TaskbarCreated`) | the icon with its dot, the hidden window, the taskbar overlay after it | `NSStatusItem` (a template image, so the dot needs its own form); a closed window with a running app is the platform's own convention, so the icon is not the only way back **[verify]** | StatusNotifierItem through libayatana-appindicator, absent on plain GNOME: `keeps` must find out that no host shows it and quit instead **[verify]** |
| Start with the system (AI-4, ADR 0027) | desktop `autostart.rs`, `platform::{registry_string, registry_binary, set_registry_string, delete_registry_value}`, `windows/installer-hooks.nsh` | a value under the user's `Run` key, Windows' own mark beside it | `SMAppService.mainApp` (`requiresApproval` is "blocked") | `~/.config/autostart/<id>.desktop` (`Hidden=true` is "blocked") |
| Git profiles' sign-ins (GP-2) | desktop `platform::delete_credentials` and `platform::delete_host_credentials` (`CredEnumerateW`, `CredDeleteW`: a removed profile's `monolith-<id>:` entries, and one host's of them, its renewal token among them, by name), `ipc/folders.rs` `window_handle` (the main window's `hwnd`, which `git_profiles/mod.rs` hands Git Credential Manager as its windows' parent) | removing a profile's own sign-ins and what a host's sign-out leaves, the parent of the manager's windows | the Keychain items Git Credential Manager makes there, by their service names | the credential store GCM was set up with (Secret Service, `pass`, a GPG file) |
| Shell integration | desktop `platform/windows.rs`, `external.rs` (and `external/freecad.rs`, FreeCAD's install folders), `ipc/folders.rs` | `ShellExecuteW`, pickers, reveal, `AssocIsDangerous`, URL handlers | `NSWorkspace`, `NSOpenPanel`, `LSRegisterURL`; `BLOCKED_EXTENSIONS` needs `.app`, `.command`, `.terminal`, `.pkg`, `.workflow`, `.webloc`, `.fileloc`, `.scpt` | XDG portal or `xdg-open` with argv only; `.desktop`, `.sh`, `.AppImage`, any executable bit |
| Page process, system dialog (AI-4, ADR 0027) | `window.rs` `page_process` (`ProcessFailed`), `platform::ask_yes_no` | a page that ended is loaded again; the question when the page cannot ask | `webViewWebContentProcessDidTerminate`, `NSAlert` | `web-process-terminated`, a GTK dialog |
| Notifications and badge | `notifications.rs` (WinRT, AUMID, overlay icon), `platform::{open_settings_page, in_front}` | "needs you", "finished", "limit reset", whether Windows shows them, whether the user is at the window, the taskbar count | `UNUserNotificationCenter` (needs a signed bundle and the user's permission), `NSDockTile` badge | `org.freedesktop.Notifications` with actions; badge only on some desktops |
| Browser pane (W4-08a, ADR 0023) | `crates/monolith-browser/src/windows/` only, behind `BrowserEngine` | own WebView2 controllers, child windows, a kill-on-close job, `NtQueryInformationProcess` for the started command line | an engine that refuses (`unsupported.rs`) until §9 is decided | same |
| Local servers (BR-2, ADR 0023) | `crates/monolith-browser/src/windows/listen.rs` and `process.rs`, behind `listeners`, `process_facts`, `process_started` | the TCP listeners with their processes (`GetExtendedTcpTable`), a process's start, program and command line with the limited query right | `proc_pidfdinfo` per process, `proc_pidinfo`, `KERN_PROCARGS2`; refuses until then | `/proc/net/tcp` and `tcp6` joined with `/proc/<pid>/fd`, `/proc/<pid>/stat`, `exe`, `cmdline`; refuses until then |
| WebView2 | `window.rs` (accelerator keys; the viewer frames' handler and navigation guard, ADR 0022), `webview_env.rs` (T20, T21), `scripts/ui-snapshot.mjs` and `scripts/frame-probe.mjs` (CDP), `about.webview` | the UI webview, its guard, PDF and HTML frames, CDP snapshots | WKWebView: no CDP; a system menu is required for copy and paste (§6) | WebKitGTK: `WEBKIT_INSPECTOR_SERVER` must be cleared like `WEBVIEW2_*` |
| The window's place and first frame (SH-4) | desktop `window_state.rs`, `look.rs`: Tauri's window and monitor calls, an initialization script, and `platform::set_restored_place` (`SetWindowPlacement`: where a window that opened maximized goes back to) | physical pixels over all monitors; a hidden window built, placed, painted, shown | the same **[verify]**; the restored place: `NSWindow` keeps its own frame (no call needed) **[verify]**: `set_background_color` and the script before the first paint in WKWebView | the same **[verify]** for X11; on Wayland the app knows no position and cannot set one: size and maximized only |
| Title bar | `TitleBar.svelte`, `WindowControls.svelte` (Windows glyphs, right side), `decorations: false` | frameless window | traffic lights, `titleBarStyle: Overlay`; the brand zone moves | client-side decorations differ per desktop; Wayland has no app-chosen position |
| Installer | `tauri.bundle.conf.json` (NSIS, ConPTY resources), `windows/installer-hooks.nsh` | per-user install, program folder moved off the data root | `.app` + DMG, Developer ID, notarisation, hardened runtime | `.deb`/`.rpm`/AppImage, not Flatpak or Snap (§5.6) |
| Dev loop, scripts | `check.ps1`, `clean-env.ps1`, `login-profile.ps1`, `MonolithDev.psm1` (983 lines), `prepare-native.ps1`, `fetch-conpty.ps1`, `.githooks/pre-commit` | the gate, real-CLI runs, native files | none run as they are | none run as they are |
| CI | `.github/workflows/check.yml` (windows-latest, `rust-toolchain.toml` with the MSVC target only) | the gate | `macos-latest` job | `ubuntu-latest` job with WebKitGTK packages |

Rust tests that use `mklink`, `cmd /C`, drive letters or the `MZ` header need Unix twins; unit tests with Windows path strings are fine where they only compare strings.

## 3. Silent wrong fallbacks (fix first)

Each compiles on other OSes today. None is reachable while the app is Windows only, but each would be wrong or unsafe on a port:

1. `monolith-workspace` `read_at`: on non-Windows it returns an empty buffer, so a file looks empty instead of failing.
2. `permission_path` accepts only drive paths. Deny rules for Monolith's own folders then fail the launch (safe), but folders and files of other accounts outside the data root (the default login's `~/.claude`, `~/.claude.json`) are skipped with a debug line: the agent could read them.
3. `deny_spec` reads `USERPROFILE` and `APPDATA`: without them no home and no denied tree is known (`~/.claude.json`, `~/.config/anthropic`), and `view_only_trees` names `C:\Program Files\ClaudeCode`.
4. `DenyRules::is_denied` skips component 0 as "the drive or UNC": on Unix the first folder of an absolute path is then never checked against the credential names.
5. `instance.rs`: without share modes the lock file excludes nobody: two instances would run on one data root.
6. Case folding is keyed on `cfg!(windows)` in the store, projects and git comparisons: on macOS (case-insensitive by default) one folder would be two projects and "same path" checks would miss. The guard's own name check folds on every OS.
7. Link checks: `tasks.rs` `is_reparse_point` is false on Unix (symlinks are checked first, so only other link kinds are missed). Not unsafe but a blocker: `detect.rs` refuses every symlink, so the native installer's `~/.local/bin/claude` would never be found (§7).
8. `policy.rs` `SystemRegistry` reads nothing: the profile would show "no managed policy" on a managed Mac (hard constraint 8).
9. `local_app_data` falls back to `$XDG_DATA_HOME` on macOS, not `~/Library/Application Support`.

Rule for all non-Windows code until it is ported: **refuse with a typed error, never return a neutral value.** P-02 does this first.

## 4. Proposed boundary

One crate, `monolith-platform`, holds every operating-system call. Everything else is portable Rust that takes the platform as data or through a trait.

```
crates/monolith-platform/
  src/lib.rs        the public functions and types
  src/path.rs       PathPolicy: case, separators, comparison (shared, tested on all OSes)
  src/proc/         spawn on pipes, PTY, process trees
  src/fs/           folder protection, safe open and write primitives, trash, links
  src/env.rs        default environment, env blocks and arrays
  src/shell.rs      open URL, reveal, pickers, handlers, notifications, badge, instance
  src/policy.rs     managed-policy sources (registry, plist, files)
  src/windows/ src/unix/ src/macos/ src/linux/
```

Rules:
- The `windows` crate, `webview2-com`, `windows::core`, `std::os::windows` and direct Win32 imports are allowed only in `monolith-platform/src/windows`, in the test helpers listed in the allowlist, and (until moved) in the files the guardrail lists. The guardrail (§11, P-01) fails on new uses.
- Unix code uses `rustix` (MIT/Apache-2.0; safe wrappers) where possible, and one small `libc` block per call where not.
- Each module has one function surface implemented per OS (`cfg(windows)` picks the file), and the same contract tests run on every OS. Platform tests that need real OS features stay in `#[cfg(windows)]` or `#[cfg(unix)]` files, with the same names and cases.
- The Windows behaviour of every moved function is unchanged: the move is mechanical, the current tests move with it, and no test expectation changes in the same commit.

Traits (the few places where a test double is useful):

| Trait | Implementations | Used by |
|---|---|---|
| `PtyHost` (spawn, resize, kill tree, wait) | `conpty`, `unix_pty` | `monolith-pty` session threads (frames, exit) |
| `ProcessTree` (terminate now, terminate gracefully, on-crash policy) | `job`, `process_group` (Linux: plus cgroup or subreaper) | pty, runner, git |
| `SafeFs` (open root, resolve, read at, write atomic, trash, link info) | `win`, `unix` | `monolith-workspace` guard, write, ops |
| `PolicySource` (the registry reader becomes one implementation) | `registry`, `plist`, `files` | adapter `policy.rs` |
| `ShellHost` (open, reveal, pick, notify, badge, focus) | `win`, `mac`, `linux` | `external.rs`, `notifications.rs`, `instance.rs` |

What stays shared: every parser (stream-json, MCP), the store, the bridge, the stream filter, `deny.rs` rules over normalized components, policy evaluation, environment rules (names, prefixes, `NEVER_SET`), detection logic (candidates, gates, versions) with an `InstallLayout` value per OS, and all UI.

Three path rules replace `cfg!(windows)`:
- `PathPolicy { case: Fold|Exact, separators, normalise: None|Nfc }` is a value, chosen per volume at run time on macOS (`pathconf(_PC_CASE_SENSITIVE)`) and per OS elsewhere; comparisons go through it;
- deny rules fold case and normalise to NFC **always** (an over-match is safe); containment compares exactly under the volume's policy;
- the data root, config folders and project roots are canonicalised once at creation, and stored canonical.

## 5. Hard parts per platform

### 5.1 Process trees (both)
Windows: every child is in a kill-on-close Job Object, and breakaway is explicit (the CLI supervisor, S9; the sign-in browser, BT-11). Unix has no kill-on-close and no equivalent of a descendant set that cannot be left.
- **Design:** each session child gets its own session (`setsid` for a PTY, `setpgid(0,0)` for pipes). Stop = `SIGTERM` to the group, a short grace, `SIGKILL` to the group. Linux adds `PR_SET_PDEATHSIG(SIGKILL)` and `PR_SET_CHILD_SUBREAPER` in Monolith, so descendants that leave the group (a new session) reparent to Monolith and can be swept; a cgroup per session (`systemd-run --user --scope` or a delegated cgroup with `cgroup.kill`) is the strong option where systemd exists.
- **macOS:** no subreaper, no `PDEATHSIG`, no cgroups. Two mitigations: the app polls `proc_listpids`/`proc_pidinfo` for descendants of the session at stop (best effort), and a *watchdog pipe*: a small helper process per session holds the read end of a pipe whose write end Monolith owns; when Monolith dies the helper sees EOF and kills the group. `PR_SET_PDEATHSIG` on Linux is tied to the spawning *thread*, so spawns need a thread that lives as long as the app.
- **Residual risk:** a tool the agent starts that calls `setsid` (common for daemons) escapes, as it escapes a process group anywhere. On Windows the Job catches it. The CLI supervisor's own intent (survive the session) must be tested separately, because "who escapes" is now a convention, not a kernel rule.
- **Crash behaviour:** on Windows a crash of Monolith kills every session. On Unix, without the watchdog, a `claude -p` whose stdin closes keeps its turn running for up to 10 minutes (brief §A.13), spending the plan unattended.

### 5.2 PTY and VT streams
`posix_openpt`, `setsid`, `TIOCSCTTY`, `TIOCSWINSZ` (resize), exit through `waitpid` or `pidfd`/`EVFILT_PROC`. The frames and replay code are unchanged. **Difference:** ConPTY re-renders the stream (it is a terminal emulator), so bytes differ: on Unix they are the child's own. Any test that asserts exact bytes after a ConPTY round trip need per-OS expectations. The bundled OpenConsole has no Unix counterpart because nothing is in between.

### 5.3 Environment (the macOS GUI problem)
Appendix B says "the user's default environment block, never Monolith's own". That has no macOS equivalent: a Finder-launched app inherits launchd's environment (`PATH=/usr/bin:/bin:/usr/sbin:/sbin`), no Homebrew, no `~/.local/bin`. Options:
- A. Read the login shell's environment once (`$SHELL -l -i -c 'env -0'` with a timeout and a fixed command line). It runs the user's startup files, which is what VS Code and others do. It is the only faithful source of `PATH`, but it executes user code at app start.
- B. `launchctl getenv` plus well-known directories (`/opt/homebrew/bin`, `/usr/local/bin`, `~/.local/bin`, `~/.npm-global/bin`) plus the PATH from `/etc/paths` and `/etc/paths.d`. No user code runs; user-specific settings are missed.
- C. Inherit the Monolith process's own environment (forbidden today by Appendix B because Monolith may run inside a Claude shell).
Proposal: B by default, A as a per-installation opt-in, and the Appendix B removal list applied to the result. The Linux case is the same, with systemd's user environment as the base.

### 5.4 Filesystem guard
- **Walk:** never `realpath` then open. Open the root once (`O_DIRECTORY | O_NOFOLLOW`), then `openat` each component with `O_NOFOLLOW` (`openat2` `RESOLVE_BENEATH` on Linux 5.6+ as the fast path). Final path for display: `/proc/self/fd/N` or `F_GETPATH`. Links are refused or their targets re-walked from the root, as on Windows.
- **Hard links:** Unix cannot list a file's other names, so the Windows rule "refuse when another name is denied" becomes: for files with more than one link, compare `(device, inode)` against the inodes of the protected files in the config folders (listed once per rules refresh, bounded). Refusing all multi-link files is simpler but breaks `node_modules` from pnpm. Decision needed (§10).
- **Network and special files:** `statfs` type `nfs`, `cifs`, `smbfs`, `afpfs`, `webdav`, `fuse.*` unless the root is on that mount; character and block devices, FIFOs and sockets are refused after `fstat` with `O_NONBLOCK` (a FIFO open would block); autofs and `/net` are network roots.
- **Writes:** temp file in the same folder (mode copied, `O_EXCL|O_NOFOLLOW`), `fsync`, then `rename` (replace) or `renamex_np(RENAME_EXCL)` / `renameat2(RENAME_NOREPLACE)` (create and move); the parent is held open (`openat` handles) so a swapped folder fails. `chmod`, extended attributes and owner are carried over. macOS: do not clear `com.apple.quarantine`; a write to a file from a downloaded archive stays quarantined.
- **APFS and HFS+:** names compare without case by default and without Unicode normalisation; `F_GETPATH` may return a different normalisation than the request. Symlinked temp folders (`/var` -> `/private/var`) mean the root must be canonicalised before the "final path equals the request" check.
- **Case-insensitive volumes** are the rule on macOS and an option on Linux: the deny list must fold case and NFC before comparing.

### 5.5 macOS specifics
- No CDP in WKWebView, no Job Objects, no `PDEATHSIG`; a sandboxed (App Store) build cannot spawn the user's `claude` at all, so distribution is Developer ID with the hardened runtime, notarised, outside the App Store (est. a Developer account and a notarisation step in release).
- The hardened runtime signs Monolith, not its children. Quarantine: an app or CLI downloaded by a browser carries the xattr; `claude` installed by the curl installer does not **[verify]**, and the Homebrew cask may **[verify]**. Never strip `com.apple.quarantine` from the CLI (it would be working around Gatekeeper); show the OS error.
- Keychain: Claude Code stores the login in the Keychain, keyed by `CLAUDE_CONFIG_DIR`, with a `0600` file as the fallback when the Keychain is locked (for example in an SSH session) [doc]. Monolith never reads either and never calls `security`; deleting a profile folder leaves the Keychain entry (the CLI's own `auth logout` removes it).
- Socket paths: `AF_UNIX` is limited to 104 bytes. `CLAUDE_CODE_TMPDIR` under `~/Library/Application Support/Monolith/profiles/<id>/tmp/...` may overflow sockets the CLI creates **[verify]**; a shorter per-profile tmp root (`~/Library/Caches/Monolith/t/<id>` with mode `0700`) avoids it.
- Universal binary: the CLI ships per-architecture binaries (`darwin-arm64`, `darwin-x64`); Monolith should too, or ship universal (two Rust targets, est. +15 % bundle).

### 5.6 Linux specifics
- WebKitGTK rendering differs per distro and GPU driver; X11 and Wayland both matter (no window placement, no global shortcuts on Wayland).
- inotify needs one watch per folder; large monorepos hit `fs.inotify.max_user_watches` (8,192 on old kernels). Detect `ENOSPC`, degrade to polling or to the visible folders, and say so.
- Flatpak and Snap sandboxes cannot spawn the user's `claude` or see its files without full host access, which defeats the sandbox; the app must not be packaged as Flatpak with `--talk-name=org.freedesktop.Flatpak`. Use `.deb`, `.rpm` and an AppImage (bundling WebKitGTK makes the AppImage large, est. 80-100 MB).
- Not all distributions have OpenSSL headers or the right version: see TLS in §10.

## 6. Webview differences (WKWebView, WebKitGTK)

Checked against the current UI. Items the code relies on that WebView2 gives for free:

| Dependency | Where | Risk on WebKit |
|---|---|---|
| `http://monolith-fs.localhost` host form and CSP | `fsproto.rs`, `workspace/index.ts` (`startsWith('http://monolith-fs.localhost/')`), `tauri.conf.json`, `APP_ORIGINS` | on macOS and Linux Tauri serves `monolith-fs://localhost`; addresses and origins must come from the core (the base is already built there), and CSP sources are per-OS |
| Media over the custom protocol (`Range`, 1 MiB parts) | `MediaViewer`, `fsproto.rs` | WKWebView sends Range to custom schemes inconsistently; WebKitGTK does not route media through a custom scheme (GStreamer reads a URL) **[verify]**; fallback: a token loopback HTTP server, only if it stays behind the same tokens |
| Frames for viewers (W4-01, PDF, HTML, 3D): a host Tauri does not register (`monolith-view.localhost`, T17, T18) | `fsproto.rs` `VIEW_ORIGIN`, planned W4-01 | WebView2 intercepts a host name; WKWebView needs a scheme registered before the webview is created, WebKitGTK a URI scheme on the context. The T16-T18 analysis must be repeated per engine: which frames carry the IPC bridge, and whether `Webview::is_local_url` covers them (T17's "init scripts in every frame" is Windows behaviour) |
| Native drag region `data-tauri-drag-region`, `decorations: false` | `TitleBar.svelte` | works; placement of window controls differs; double-click behaviour is an OS setting on macOS |
| Browser accelerator keys off | `window.rs` (`ICoreWebView2Settings3`) | WKWebView has no find, print or reload keys, but **no copy, paste, select-all or undo without an application menu with the standard selectors**; Tauri's default macOS menu also binds Cmd+W, Cmd+Q and Cmd+Z, which collide with our tab keys |
| Shortcuts | `keys/chord.ts`, `keys/actions.ts`, `terminal/keys.ts`, `composer.ts`, about 49 lines that name "Ctrl+" | every chord is Ctrl; `metaKey` is ignored; on macOS the modifier is Cmd, and in a terminal Ctrl+C must stay `^C` while Cmd+C copies; Option composes characters (`altKey` tests must not fire on them) |
| IME: Enter to send | `composer.ts` (`isComposing`) | WebKit reports composition-end Enter with `isComposing` false and `keyCode` 229 on macOS (known quirk) **[verify]** |
| `field-sizing: content` | `PromptBox`, `InteractionCard` | Chromium (and Safari 26 **[verify]**); needs a fallback measured in script |
| `showSaveFilePicker` | plan export | Chromium only; its fallback is a download, which the main window denies (`on_download` returns false): use the core's save dialog |
| `navigator.clipboard.writeText` after an await | about a dozen places | WebKit needs a live user activation; move the write before the await or use the clipboard command (Tauri API) |
| `::-webkit-scrollbar`, `scrollbar-width` | scroll styling | WebKit draws its own overlay scrollbars on macOS; test both |
| Media types `video/webm`, `ogg`, H.264 | `workspace/preview.ts` | per engine and per installed codecs: macOS plays H.264/AAC (WebM VP9 and Ogg support varies by macOS version **[verify]**), WebKitGTK depends on GStreamer plugins (H.264 often missing) |
| WebCodecs | spike fixture only | none of the product relies on it |
| `invoke` channels with raw bodies, 16 ms frame batching, virtual lists | terminals, `fs_open_text` | work on all engines; **performance budgets were measured on WebView2** (brief §11); WKWebView and WebKitGTK need their own measurements, WebKitGTK being the slowest (compositing, NVIDIA DMABUF path) |
| Custom scheme IPC (`http://ipc.localhost`) | CSP `connect-src` | `ipc:` also listed, the host form applies to Windows and Android only |
| Fonts | Geist (bundled) | identical; smoothing differs |
| Context menus | 11 handlers | WKWebView shows its own menu unless prevented; a build without devtools must not offer "Inspect" |
| Typing aids | composer `spellcheck="true"` | macOS substitutes smart quotes and dashes in text areas unless `autocorrect="off"` and friends are set; a prompt with a changed quote is a functional bug |

**Engine-independent guardrail:** run the UI's dev-mock scenarios in Playwright's WebKit build on Windows (`ui-snapshot.mjs --launch` with the `webkit` engine). It shares the CSS and JS engine family with WKWebView and catches layout and API differences without a Mac (P-04).

## 7. Claude Code on other platforms

Assumptions in the product that assume Windows, and what replaces them:

- **Name and kind.** `claude.exe`, `PATH` split on `;`, the `MZ` magic, and "links are never started" (reparse points, WindowsApps aliases). On macOS and Linux the native installer puts a symlink at `~/.local/bin/claude` that points into `~/.local/share/claude/versions/<version>` [doc]. The rule there is: resolve the link once at spawn, check that the target is under `~/.local/share/claude/versions/` (or another known layout), and launch the resolved path. Running sessions keep their version: the installer keeps the versions that run on this machine, but **not** on a shared home directory [doc].
- **Candidates:** `PATH`, then native (`~/.local/bin/claude`), Homebrew (`/opt/homebrew/bin`, `/usr/local/bin`), npm global prefix (the package's platform dependency `@anthropic-ai/claude-code-<platform>` holds the binary; the npm bin is a link), distro packages (`/usr/bin/claude` **[verify]**). No WinGet, no app execution alias, no PE check; use Mach-O or ELF magic with the same size rule.
- **Signing:** macOS binaries are signed by "Anthropic PBC" and notarised [doc]; Windows by "Anthropic, PBC"; Linux binaries are not individually signed. Monolith does not verify signatures of the user's own CLI today (constraint 1), so this is information for the diagnostics page, not a gate.
- **Updates:** the native CLI auto-updates in the background; Homebrew, apt, dnf and apk do not [doc]. The version cache keys on path, mtime and size, which still works through the resolved path.
- **Shell:** Bash or Zsh on macOS and Linux (POSIX `sh -c`); on Windows Git Bash or PowerShell.
- **Config folders:** `~/.claude`, `~/.claude.json` (same names everywhere; `USERPROFILE` becomes `HOME`). The Anthropic profile directory is `%APPDATA%\Anthropic` on Windows and `~/.config/anthropic` on macOS and Linux [doc]; it is a denied tree.
- **Credential storage:** Keychain on macOS keyed by `CLAUDE_CONFIG_DIR` with a file fallback; `.credentials.json` (0600) on Linux and Windows [doc].
- **Sandbox:** Claude Code's Bash sandbox exists on macOS, Linux and WSL2 only. The bypass dialog's sentence ("Native Windows has no Bash sandbox") must be per-OS.
- **Breakaway:** the CLI supervisor (S9) and the sign-in browser (BT-11) leave the Job on Windows through breakaway flags; on Unix they leave the process group by calling `setsid` themselves **[verify]** (spike with the real CLI).
- **Not changeable by constraint:** running the unmodified binary by path, no bundling, no download, no patching, no stripping of quarantine, no Keychain access, no login-flag tricks (constraints 1-3); the sign-in flow itself stays the CLI's.

## 8. Managed-policy paths (to verify before any port ships)

| Source | Windows (today) | macOS | Linux and WSL |
|---|---|---|---|
| Server-managed (claude.ai org) | per session, not readable | same | same |
| OS-level policy | `HKLM\SOFTWARE\Policies\ClaudeCode`, value `Settings` (`REG_SZ`/`REG_EXPAND_SZ`) | configuration profile, managed-preferences domain `com.anthropic.claudecode` [doc]; on disk normally `/Library/Managed Preferences/com.anthropic.claudecode.plist` **[verify]** | none |
| Files | `C:\Program Files\ClaudeCode\managed-settings.json`, `managed-settings.d\*.json`, `managed-mcp.json` | `/Library/Application Support/ClaudeCode/` (same names) [doc] | `/etc/claude-code/` [doc] |
| User-level fallback | `HKCU\SOFTWARE\Policies\ClaudeCode` | none | none, except WSL: `wslInheritsWindowsSettings` reads the Windows policy chain [doc] |
| Not read | `C:\ProgramData\ClaudeCode` | - | - |

Notes: a malformed managed document makes the CLI refuse to start [doc]. On WSL `/etc/claude-code` is user-writable, which is why the Windows chain outranks it [doc]; native Linux policy should assume only root writes `/etc/claude-code` and check the owner and mode. Reading macOS managed preferences needs `CFPreferences` (or `plutil -convert json` on the managed plist, which the CLI itself uses [doc]); prefer the API to parsing a path that Apple may move. WebView2's own loader policies (T21) have no equivalent: the Linux and macOS counterparts are environment variables that must be cleared (`WEBKIT_INSPECTOR_SERVER`, `WEBKIT_INSPECTOR_HTTP_SERVER` **[verify]**).

## 9. Options for the built-in browser (L13 does not port)

Sizes, licences and efforts below are estimates from general knowledge, not measurements; check them before choosing.

L13's plan (own WebView2 controllers with in-process CDP) is Windows only. The agent tools in brief §9.6 need: navigation, text or accessibility snapshot, screenshot, click, type, console, per-site approval, no `Runtime.evaluate` on external origins.

| Option | What it is | Reach | Size (est.) | Licence | Effort (est.) | Notes |
|---|---|---|---|---|---|---|
| A. Native webview per OS | WKWebView (macOS) and WebKitGTK (Linux) as a second webview in the window; WebView2 on Windows as planned | all OSes | 0 MB | OS components | L per OS | No CDP: text, click, type and console go through fixed scripts in an isolated content world (`WKContentWorld`, WebKitGTK script worlds). That is Monolith code running on external pages, so §9.6's "no `Runtime.evaluate` on external origins" must be rewritten as "no agent-supplied script; a fixed script set in an isolated world" |
| B. CEF via `cef-rs` | Chromium embedded (offscreen or windowed) | all OSes | +150-300 MB on disk, about 100 MB compressed | CEF is BSD-3; Chromium bundles many licences, and the FFmpeg part is LGPL-2.1 unless built without it **[verify]** | XL, plus security updates every few weeks (Monolith would ship them) | One CDP-based toolset everywhere; U5 ("no LGPL exceptions") may block it without a custom build **[verify]**; macOS needs four signed helper apps |
| C. System Chromium over a pipe | Start the user's Chrome, Edge or Brave with a throwaway profile and `--remote-debugging-pipe` | Windows (Edge always), macOS and Linux (if installed) | 0 MB | - | M | A real Chromium window, not embedded (cannot be placed inside the Monolith window on macOS or Wayland); uses the user's browser binary; the profile is Monolith's own |
| D. Open in the system browser | `open`/`xdg-open` only | all OSes | 0 MB | - | S | No pane, no agent tools; R5's "browser on demand" becomes a link |
| E. Mixed | Windows: L13 option; macOS/Linux: A for viewing only, C or D for agent tools | all OSes | 0 MB | - | M per OS | The realistic v1 of a cross-platform pane; CEF stays the "Later" idea of the brief |

Recommendation: E for the first port, with the agent tools on macOS/Linux limited to navigate, screenshot and read text (fixed scripts in an isolated world) until the user decides on CEF.

## 10. Decisions the user must make

1. **Order:** macOS first (recommended: notarisation, menus and Keychain need lead time) or Linux first (easiest packaging, hardest webview and process-tree).
2. **Distribution:** Apple Developer ID, notarised, outside the App Store (a Developer account is needed; est. USD 99 per year); Linux `.deb`, `.rpm` and AppImage; no Flatpak or Snap.
3. **Browser pane on macOS/Linux:** option E (recommended), or wait for CEF, or accept system-browser-only. E needs a change to brief §9.6.
4. **Base environment on macOS:** run the login shell to read `PATH` (option A in §5.3) or the non-executing default (B).
5. **Hard links:** refuse every multi-link file (safe, breaks some package stores) or check inodes against protected files (§5.4).
6. **LSP manager TLS on Linux:** OpenSSL (a C build and distro package) or `rustls` with a platform verifier (no C build, a second TLS stack to review).
7. **Toolchain and tool downloads:** extra Rust targets in `rust-toolchain.toml` (about 60 MB per target) and Playwright's WebKit for local checks.

## 11. Work packages

Sizes: XS ≤ 1 day, S ≤ 2 days, M ≤ 1 week, L ≤ 2-3 weeks, XL more (est.). "Now" = safe to start while features continue, because it adds files or is mechanical and gate-tested.

| Id | Package | Size | Needs | Now? |
|---|---|---|---|---|
| P-01 | Guardrail: `scripts/check-platform.mjs` and a `platform` gate step that flag new uses of the `windows` crate, `std::os::windows`, `webview2-com`, `Command` with `.cmd`/`.bat`, `cfg!(windows)` comparisons and Windows path literals outside an allowlist (today's files); the allowlist can only shrink (ratchet) | S | - | **yes, first** |
| P-02 | Make the workspace compile for macOS and Linux: `notify` `macos_fsevent`, the non-Windows `Workspace` stub, `set_overlay_icon` behind `cfg`, the `watch.rs` test, then turn every silent fallback of §3 into a typed refusal (with tests) | S | - | **yes** |
| P-03 | CI and local check: a `macos-latest` and an `ubuntu-latest` job running `cargo check --workspace --all-targets` (apt: `libwebkit2gtk-4.1-dev libssl-dev`), and an optional local gate step `cargo check --target x86_64-unknown-linux-gnu` for the 9 pure crates, SKIP without the target | XS | P-02 for `--workspace` | **yes** (CI after a remote exists) |
| P-04 | UI snapshots in Playwright WebKit on Windows | S | user OK for the download | **yes** |
| P-05 | UI platform module: OS from the core; Cmd or Ctrl per OS in `keys/chord.ts`, terminal keys and composer; shortcut labels; path helpers accepting `/` and `\`; per-OS strings (Explorer, Finder, file manager; Recycle Bin, Trash; registry, profile); `monolith-fs` base and origins from the core; the save dialog instead of `showSaveFilePicker`; `autocorrect="off"`; clipboard before await | M | P-01 | partly (per file, with tests; avoid files owned by open packages) |
| P-06 | `monolith-platform` crate, Windows implementation moved from the 16 files (mechanical; no behaviour change), allowlist shrinks to the crate | M | P-01 | after the current wave, to avoid merge conflicts |
| P-07 | Unix PTY and process host: `posix_spawn`, `openpty`, session and process groups, resize, exit, the Linux subreaper and `PDEATHSIG`, the macOS watchdog, tree tests | L | P-06 | no |
| P-08 | Unix filesystem guard: `openat` walk, `openat2`, `O_NOFOLLOW_ANY`, hard-link and network rules, `renameat2`/`renamex_np`, trash, watcher limits, inode deny set; port `hostile.rs`, `write.rs`, `watch.rs`, `big_log.rs` | L | P-06 | no |
| P-09 | CLI on Unix: `PathPolicy`, detection layouts, environment (§5.3), policy sources (§8), permission paths, POSIX quoting; fake-claude on Unix (console, hooks) and the Unix half of `runtime-tests` | L | P-06 | detection layouts as data could start earlier |
| P-10 | Data root (`Application Support`, XDG), protection (`0700`), single instance (`flock` + socket), the short tmp root | M | P-06 | no |
| P-11 | Desktop on macOS/Linux: app menu with Edit commands, Dock badge and notifications, `NSWorkspace`/portal openers, pickers, traffic-light title bar, context menus, per-OS `BLOCKED_EXTENSIONS` | L | P-06, P-05 | no |
| P-12 | Git and language servers: git discovery per OS, LSP catalog platforms (darwin-arm64, darwin-x64, linux-x64, linux-arm64), TLS decision, executable bits on extraction | M | P-06, decision 6 | no |
| P-13 | Webview security re-check per engine: repeat T16-T18 and S-IDE-1 on WKWebView and WebKitGTK; viewer frames (W4-01) per engine; media over `monolith-fs` | M | W4-01 done | no |
| P-14 | Browser pane for macOS/Linux (decision 3) | L-XL | P-13, W4-08 | no |
| P-15 | Packaging: `tauri.macos.conf.json`, `tauri.linux.conf.json`, `tauri.windows.conf.json` (Windows bits moved out of the shared files), DMG, notarisation, `.deb`/`.rpm`/AppImage, per-arch builds | M | decision 2, P-11 | splitting the Tauri config files can be done now (XS, Windows output unchanged) |
| P-16 | Dev loop: `check`, `clean-env`, `login-profile` and `prepare-native` as Node or pwsh 7 scripts that run on all OSes; `.githooks` without PowerShell | M | - | `scan-sensitive` and `check` in Node would remove the PowerShell dependency early |
| P-17 | Real-CLI verification on macOS and Linux (spike): S9 breakaway, Keychain keying, TMPDIR socket length, `agents --json` supervisor | M | P-09, the user's approval and a machine | no |

Suggested order: P-01 → P-02 → P-03 → P-04 now; P-05 and the config split as small PRs between feature waves; P-06 at the next quiet point; then P-07 and P-08 in parallel, P-09, P-10, P-11, P-12; P-13 before P-14; P-15 last. Rough total for macOS (P-06 to P-13, P-15, P-17): 10-14 weeks of one agent (est.).

## 12. Open questions

- The macOS managed-preferences path and `CFPreferences` behaviour (§8), Homebrew/npm layouts and quarantine (§5.5, §7).
- WKWebView: IPC in iframes, `Range` on custom schemes, media playback, frame isolation; WebKitGTK media through a custom scheme.
- Whether `claude` creates Unix sockets under `CLAUDE_CODE_TMPDIR` (the 104-byte limit).
- How the CLI supervisor leaves the process group on Unix; what happens to a `-p` turn when its stdin closes (the 10-minute wait).
- Whether the managed-policy file on Linux can be owned by a non-root user, and how WSL is detected.
- Performance budgets per engine (brief §11 numbers are WebView2 numbers).
