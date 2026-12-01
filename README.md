# Monolith

A Windows-first desktop cockpit for Claude Code: many chats at once, across projects and AI accounts, with the Git client, editor, browser and terminals the work needs, in one window. Monolith runs the Claude Code CLI that you install and sign in to yourself, unmodified, and observes it through its documented extension points. It has no agent loop of its own, makes no model API calls and never reads, copies or stores your sign-in.

**Status:** in development, version 0.1. Releases are built for Windows 10 and 11 (x64) and macOS 14 or later on Apple silicon (below); Linux is planned.

## Features

**Chats.** Each chat is a Claude Code process on the CLI's structured stream, in the project's folder or in a worktree of its own.

- The transcript shows text, reads, edits, commands and agents as they happen, with the cards the CLI asks for: permissions, questions, plans and forms. You answer each with a click or a key (Allow once Ctrl+Enter, Deny Ctrl+Backspace); Stop is Ctrl+. and Esc never stops a turn.
- The composer takes images and files, queues messages while a chat works (edit, remove, send now) and picks the model, the permission mode and the effort. Bypass permissions is per chat, only after Monolith's own dialog, never a default.
- Rename, Branch, Export, Archive with Undo, Unarchive and Delete. Chats are archived only by you.
- Usage limits as the CLI reports them. Continue in another account moves a chat to another of your accounts in place, on your click, with Undo.
- Trust: what a project's folder runs (hooks, servers, settings, plugins) is listed before its first chat and recorded only on your click, and asked again when it changes.

**Inbox and agents.** The Inbox lists the chats that wait for you, and Ctrl+J goes to the next. The Agents panel shows every chat's subagents and background commands, with live output and Stop. Notifications, a tray icon (closing the window keeps the chats working) and start with Windows on your switch.

**Context and tools.** The Context panel shows what a chat loaded (instruction files, skills, hooks, MCP servers, plugins), its usage and a log of its hook runs. Settings, Tools and Permissions change the CLI's own settings files on your click, one change at a time, with Undo; the organization's managed rules are shown and never written.

**Files and editor.** A Files panel, quick open (Ctrl+P) and find and replace in files. A code editor with autosave and local drafts that survive quitting; files the CLI reads as settings save only by Ctrl+S. Language servers, downloaded, run and kept up to date by Monolith for the languages you switch on: definitions, references, rename, format, fixes and problems. Viewers for images, PDF, tables, JSON, logs, SQLite, spreadsheets, documents, archives, notebooks, fonts, 3D models and audio; HTML files open offline in the browser pane.

**Git.** The Changes panel stages, unstages and discards files or lines, commits and amends, with Undo and Redo. The Git tab has the graph, branches, remotes, stashes, diff, blame, file history, conflicts, worktrees and submodules, and fetch, pull, push, clone, publish and pull requests, each on your click; the pull-request list of a connected host loads while the Git tab is open, and "Fetch in the background" is off unless you switch it on. Git profiles give each repository one identity (author, signing, host sign-in), written to the repository's own config on your pick and undone exactly; Monolith stores no token.

**Browser and terminal.** A browser pane (WebView2) in a tab or beside the chat, with browser profiles kept apart, the project's local servers, find, zoom, downloads and site permissions. A terminal panel with one shell per tab.

**The window.** One tab strip for chats, files, Git, browser pages and pages of the app; a side bar of projects and chats; Search (Ctrl+K) over chats, files, commands and settings; rebindable keys; the Dusk and Fog themes and three text sizes. AI accounts, Git profiles and browser profiles are three separate lists, and none is derived from another.

## What Monolith never does

- Modify, bundle or download the CLI, or hide any of its sign-in methods. You sign in with the CLI's own sign-in.
- Read, copy, store or pass on credential files, Credential Manager entries or tokens.
- Write to a chat without your action: no timers, retries or auto-continue, and no answer chosen for you.
- Switch accounts by itself, or offer another account when one hits a limit or fails.
- Work around a managed policy: what the organization turns off stays off.

## Not affiliated

Monolith is an independent project, not affiliated with or endorsed by Anthropic. It runs the Claude Code CLI that you install and sign in to yourself.

## Install

Download the latest release from [GitHub Releases](https://github.com/loontail/monolith/releases/latest): `Monolith_<version>_x64-setup.exe` for Windows, `Monolith_<version>_aarch64.dmg` for macOS (drag Monolith to Applications and start it from there). Install Claude Code yourself and sign in with its own sign-in; Monolith never installs it.

The builds are not code-signed yet. Windows SmartScreen warns before the first install (More info, then Run anyway). macOS refuses the first start: open System Settings › Privacy & Security and choose Open Anyway for Monolith.

Monolith checks for a newer version at its start and every six hours (Settings › About turns that off; Check for updates there asks on your click). A newer version shows at the foot of the side bar; Restart to update downloads it, checks its signature, asks about chats that still work and files that are not saved, and starts the new version.

## Building

You need Windows 10 or 11 (x64), Rust stable with the MSVC toolchain (`rust-toolchain.toml`), Node.js 24, pnpm (the version in `package.json`), the Microsoft Edge WebView2 Runtime, and Claude Code 2.1.330 or newer, installed and signed in by you.

```powershell
pnpm install
pnpm dev     # the app in development mode
pnpm build   # a release build and its installer
pnpm check   # the gate (scripts/check.mjs): format, lint, tests, licences, secret scans
```

A map of the code is in [docs/code-map.md](docs/code-map.md), and the rules Monolith keeps toward the CLI and your accounts are in [docs/constraints.md](docs/constraints.md).

## License

Licensed under either of

- Apache License, Version 2.0 ([LICENSE-APACHE](LICENSE-APACHE))
- MIT license ([LICENSE-MIT](LICENSE-MIT))

at your option.

Unless you explicitly state otherwise, any contribution intentionally submitted for inclusion in this work by you, as defined in the Apache-2.0 license, shall be dual licensed as above, without any additional terms or conditions.
