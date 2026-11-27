---
status: accepted
date: 2026-11-24
decision-makers: the user (U3, 2026-11-24: a shell terminal panel); the lead agent and W3-15 for the details below
---

# Terminal panel: the user's own shells, never a chat

## Context and Problem Statement

On 2026-11-22 the user decided that chats show no terminal: they run on the structured transport and render natively (ADR 0008). On 2026-11-24 the user answered U3 (docs/design/ide-program.md §5): **yes** to a shell terminal panel, opened with Ctrl+\`, hidden at start, and never used for Claude chats. Builds, tests and git commands should run without another app (ide §4.8, brief §8.1 "extra terminal tabs").

A shell terminal is a pseudo console like the sign-in console, and it puts three hard constraints under pressure:

* **C4, human-initiated input.** A shell takes any bytes as commands. Nothing the app chooses may reach it.
* **C3, honest identity.** A shell's environment is inherited by everything the user runs there, a `claude` included.
* **C2 and C12.** A shell prints whatever the user's programs print, secrets included.

This ADR records how the panel works, its environment, its input rule, and where it is available. It also records that ADR 0008 stands.

## Decision Drivers

* U3, and ADR 0008: chats keep no terminal view.
* C4, with ADR 0003 T7's carve-out for automatic terminal replies. The panel's threat rows are ADR 0003 T25-T28.
* C3: the shell gets the user's own environment, never Monolith's or a profile's.
* C2: scrollback is never recorded; OSC 52 may write the clipboard and never reads it.
* C12: no network.
* Brief §11: lazy start and a smooth UI under an output flood.
* Separation: no code path from a chat's session to a shell.

## Considered Options

* **A. A separate `shell_*` host** (`src-tauri/src/shells/`) that reuses `monolith-pty` and the raw-byte channel, with its own commands.
* **B. Extending the sign-in `terminal_*` IPC** (`terminals.rs`) with a shell kind.
* **C. No panel** (the 2026-11-22 position for chats, extended to shells).

## Decision Outcome

Chosen option: **A**. The sign-in terminals are tied to profiles and the sign-in flow: `TerminalKind::Login`, `ProfileView` events, never a replay. A shell needs the opposite: no profile, a replay after a UI reload, an input cause on every write, and detection. Sharing the type would put profile code on the shell's path. The generic parts, `TerminalBytes`, `MAX_WRITE_BYTES` and the size checks, move to `termio.rs`, and both hosts use them. Option C is ruled out by U3.

### What a shell is

* **Shells, found by absolute path** in the user's default environment block, never searched for in the current folder:
  * PowerShell 7 (`pwsh.exe`): `PATH`, then `%ProgramFiles%\PowerShell\7`, then the Store alias;
  * Windows PowerShell;
  * Command Prompt;
  * Git Bash: `bin\bash.exe` beside the `git.exe` that `monolith-git` locates, never a `bash.exe` from `PATH` (`System32\bash.exe` is WSL's);
  * WSL, only when WSL itself is installed (`%ProgramFiles%\WSL\wsl.exe`). The inbox `wsl.exe` alone is a stub that offers to install WSL on a key press.

  The default is the user's pick in Settings, Editor and terminal. Without a pick, or when the picked one is not installed any more, it is PowerShell 7, then Windows PowerShell, then Command Prompt.
* **One shell per tab** (SH-4, redesign/shell.md 2.8, plan.md R19). A new tab starts the default shell. There is no split, no name of the user's own, no find, clear or kill button and no menu of shells: a tab's close mark ends its shell.
* **Folder:** the working folder of the chat on screen (its worktree's for a worktree chat), else the folder of the project in view, else the user's home folder. A folder that is gone falls back to home, and the terminal says so.
* **Process:** `PtySession::spawn` runs an absolute program with a complete, explicit environment block in a kill-on-close job. The bundled ConPTY is preferred, with the inbox one as the fallback. Output is never parsed and no query is answered by the core (`monolith-pty` has no parser), so a `claude` started in a shell gets no Monolith status integration.
* **Environment:** the user's default block (`CreateEnvironmentBlock`, `bInherit = FALSE`) plus `TERM_PROGRAM=Monolith` (C3, Appendix B). Nothing from Monolith's own environment, no account, bridge or telemetry variable. *Amended on 2026-11-25 (ADR 0029): in a repository whose Git profile signs in by itself also `GH_CONFIG_DIR` and `GLAB_CONFIG_DIR`, so that `gh` and `glab` are that profile's; nothing of the user's block is taken away.* A `MONOLITH_*` name a user stored globally is dropped too. A `claude` typed there runs under the user's own default sign-in and is not a Monolith chat.
* **Exit:** closing the app ends every shell through its job, and with it everything the shell started (`close_all` on `RunEvent::Exit`). A crash ends them the same way: the job closes with the process.

### The input rule (C4)

Only a key, a paste or a pointer event in the focused terminal, or the emulator's fixed reply to a query that the program itself printed, reaches a shell. Every `shell_write` names its cause:

| Cause | What it is |
|---|---|
| `key` | typing and IME text (keydown, keypress, input, composition) |
| `paste` | Ctrl+V, Shift+Insert, the right-click paste |
| `pointer` | a click, drag or wheel that the program asked to receive (mouse reporting, the wheel in a full-screen program), and the focus report it causes |
| `reply` | xterm.js's fixed answer to a query in the program's output: device attributes, cursor and status reports, mode, keyboard-flag, focus, colour and window reports, and DECRQSS or XTVERSION strings (ADR 0003 T7) |

* **The UI's input gate** (`lib/terminal/input.ts`) arms a cause from the DOM event being dispatched, through a capture listener on the terminal's element that runs before xterm.js. Data emitted while nothing is armed must parse as a reply, or it is dropped and counted.
* **The core checks the claim again** (`shells/input.rs`). A "reply" that does not parse as one is refused (`notAReply`).
* **A write counter per shell** records each cause, the refusals and the resizes (`ShellInfo.input`).
* **Never offered:** "Run selection in terminal", tasks that type into a shell, retries or timers. Tasks (W4-11) and Git operations ([ADR 0028](0028-git-operations-network-and-programs.md)) run as their own processes.
* *Amended on 2026-11-25 (GP-4, redesign/git-profiles.md 6.16):* **a new worktree's setup** is a shell started with a command, never a command typed into one. A project's "Run" (Settings › Projects, kept by Monolith, never read from the repository) is handed to the default shell as its start argument by the core (`shell_open_setup(worktreeId)`), once per worktree, after the worktree's own trust and only for the worktree's first chat that the user started. It is for worktrees made while the project has the command: `worktree_create` marks such a worktree (`worktree.setup.<id>` = `"due"`), the start of the setup marks it started, and a worktree made before the command was set never runs it. The window names the worktree, never the command. PowerShell 7 gets `-NoExit -EncodedCommand`, Command Prompt `/d /s /k "<command>"` on the raw command line (`PtyConfig.raw_tail`), Git Bash and WSL a quoted `eval "$1"` that then becomes the interactive shell; quotes, `&&` and folders with spaces are tested in each. Windows PowerShell 5.1 rejects `&&`, so where it is the default (or the user's choice) the setup runs in the first other shell of the default order, PowerShell 7, else Command Prompt. The shell also gets the worktree's `PORT` and `MONOLITH_PORT_RANGE`, as its chats do (WSL through `WSLENV`). Its tab "Setup, <project>" opens without taking the focus; its Restart starts the shell again without the command. Nothing is written to the shell: its write counter stays at zero.

### Output (C2, C12)

* **Scrollback** stays in memory: xterm.js keeps 10 000 lines, and the core keeps the last 1 MiB of raw output per shell for a view that re-attaches after a UI reload. That replay goes through `monolith_pty::replay::strip_queries`, so old queries are not answered again into the running shell.
* **Nothing is written to disk or logged.** Logs name the shell's id, kind and process id only.
* **OSC 52** may set the clipboard (at most 1 MiB of base64). A read (`?`) is never answered.
* **Links** go through the existing confirm dialog (LinkDialog, `open_external_url`), using the web-links addon.

### Not a chat (ADR 0008 stands)

* `shells/` uses nothing from the session, sign-in or profile modules or the vendor adapter, and no session module mentions shells (a Rust source check).
* The panel's TypeScript reads one thing of a chat, its folder (`lib/terminal/folder.ts`). No chat, session or runtime code imports the panel (a vitest source check).
* Chats still render natively, with no terminal view.

### Availability

* **Hidden at every start**; the open state is never remembered.
* **Lazy:** nothing is detected or started before the user opens the panel. With its last tab the panel goes; the next opening starts a shell. Ctrl+\` toggles it, also while a terminal has focus, on any layout (the `Backquote` code), as in W3-13's key table.
* **Debug builds with CDP:** while the debug webview accepts CDP without the fake-claude override, no shell starts (`devCdpActive`), as review finding 19 already rules for sessions and sign-in terminals.

### Consequences

* Good, because builds, tests and git run without another app, and a chat's working folder is one key away.
* Good, because every byte that reaches a shell is attributed to a user event or a parsed reply, and the counter shows it.
* Good, because the shell's environment is exactly what the user's own terminal would get.
* Bad, because users who expect "Run selection" do not get it.
* Neutral, because a focus report caused by a click or Ctrl+\` counts under that event, not under `reply`. It is still the user's event.

### Confirmation

* **Rust** (`src-tauri/src/shells/`):
  * a poisoned-parent test spawns a real `cmd.exe` and compares its `set` output with the user's default block plus `TERM_PROGRAM` and what the folder adds (ADR 0029);
  * the write counter and the refused fake reply, on a real shell;
  * `close_all` ends a shell and its `ping` grandchild;
  * the replay without queries, and the in-memory cap;
  * detection with a fake file system;
  * the folder rule;
  * the CDP refusal;
  * the source check.
* **Vitest** (`lib/terminal/shells.test.ts`):
  * the reply grammar;
  * the input gate, including IME timing and drags;
  * the panel hidden at start and lazy;
  * tabs, their names, close and restart, and a shell the core starts (the focus stays);
  * no write without a user event, across output floods, tab switches and timers;
  * Ctrl+\` while a terminal has focus;
  * a change of theme, text size or code font in an open terminal (`controller.test.ts`);
  * OSC 52 write-only;
  * the source checks.
* **Live** (docs/reports/w3-15.md):
  * a 100 MB flood kept the rAF gap p95 at 6.2 ms;
  * a marker printed in a shell was found in none of the data root's files;
  * closing the app left no shell, console host or grandchild.

## Pros and Cons of the Options

### A. A separate `shell_*` host

* Good, because the shell path holds no profile or sign-in type, so the source check can forbid them.
* Good, because it adds a replay, the write cause and detection without changing the sign-in console's guarantees (no replay of the sign-in, brief §3.2).
* Bad, because there are seven more commands in the ACL list.

### B. Extending `terminal_*`

* Good, because the IPC surface is smaller.
* Bad, because `TerminalKind::Login`, `ProfileView` events and the never-replay rule would share one type with shells, and the sign-in's "nothing is kept" guarantee would get exceptions.

### C. No panel

* Bad, because U3 decided otherwise.

## More Information

* U3 and W3-15: docs/design/ide-program.md (§2.3 W3-15, §3.3 threat row "Shell PTYs", §5).
* The layout and the look: docs/design/redesign/shell.md 2.8; the colours follow the theme ([ADR 0025](0025-design-tokens-and-themes.md)). The walks with the keyboard and the pointer are `scripts/ui/terminal.mjs`.
* The threat-model rows are ADR 0003 T25-T28 (proposed; ide-program §3.3): T25 input the user did not cause, T26 secrets in the environment, T27 scrollback on disk, T28 a link to a chat. The mitigations are the ones above.
* **Revisit when:**
  * WSL path mapping for links lands (Ctrl+click on a path opens the editor once W3-14 is in);
  * W4-11 adds task terminals.
