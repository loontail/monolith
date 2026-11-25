---
status: accepted
date: 2026-11-25
decision-makers: lead agent (docs/design/redesign/plan.md R2, R4, R5, R14); the user may override it
---

# Lifetime in the tray and start with Windows

## Context and Problem Statement

Chats, agents, dev servers and schedules live in processes Monolith owns: they end with the app. Until now closing the window ended the app, after a question whenever any chat had a process, an idle one included, and without a question when files were not saved. The redesign (docs/design/redesign/agents-inbox.md 2.5-2.7, 6.2-6.6) wants work to go on without a window, the app to say what waits and when a limit resets, and the app to open with Windows. How does Monolith stay, come back, start and end, so that nothing but the user's own click decides anything?

## Decision Drivers

* The app is never left running out of reach: hidden only while there is a way back.
* C4, C11: the tray, a notification and a second start can only bring the window forward. None of them answers, prompts, writes to a CLI or changes a setting.
* C5: what is said about a limit names its own account and offers no other.
* A quit loses nothing without a question, and asks nothing when nothing would be lost.
* The registry was untouched. One exception, on the user's click, taken back by the uninstaller (plan.md R2).
* ADR 0019: operating-system calls in the platform module, a typed error where there is no implementation.

## Considered Options

* Closing the window: hide it and keep a tray icon (chosen); minimize it; a background service that owns the chats, with the window as its client.
* Starting with Windows: a value under the user's `Run` key (chosen); a shortcut in the Startup folder; a scheduled task; a plugin.
* A second start: a named event the first process waits on (chosen); showing the first one's window from outside; a message or a pipe with a payload.

## Decision Outcome

### Close, hide and show

* "Keep working in the tray" (`window.keepInTray`) is on by default; a development instance on a port of its own (`MONOLITH_DEV_PORT`) has it off (R4). Closing the window never asks: it hides the window while the icon is **really** there (Windows accepts a change of it; a lost one is added again first) and the user has not quit. Otherwise closing is quitting.
* Hidden is hidden for pages too: the main webview is set invisible, so its `visibilityState` follows and its polling stops, and the browser pane's pages are off as while minimized. Chats, shells and downloads go on. A shell's output goes to the terminal from a timer then, and nothing of it is dropped: the view tells the core what it has taken in, and a program that prints faster than that waits. The first time ever, one notification says where the app went.
* Only the window's own process shows it, on the UI thread: tao keeps its own flags. The tray, a notification's click and a quit that asks also take the focus; a second start does not force it. While the app ends nothing shows it again.
* The app may be hidden for days, so a page whose process ends is loaded again and attaches to the chats and shells that went on. One that ends again and again (four times in a minute), or whose browser process is gone, cannot come back: a dialog of the system's own asks whether the app ends.

### The tray icon

The app icon at the notification area's size, an amber dot while a chat needs the user, a tooltip with the same words. Left click: the window. Menu: Open Monolith, Inbox, Quit Monolith. The core draws it; the capability names the core sets one by one (`core:app`, `event`, `image`, `path`, `resources`, `webview`, `window`) instead of `core:default`, so the plugins that the `tray-icon` feature registers are not open to the page.

### Start with Windows

* A value `Monolith` (`Monolith (dev)` in debug builds) under `HKCU\Software\Microsoft\Windows\CurrentVersion\Run`: the quoted path of this executable, no arguments. Written and removed only by the user's switch; off leaves another copy's entry alone.
* Windows' own switch is respected: its mark under `...\Explorer\StartupApproved\Run` is read and shown ("Turned off in Windows settings") and removed only when the user switches on here.
* The state is always the system's, never a setting of Monolith's. The uninstaller deletes both values at its end, when it can no longer be cancelled; a newer installer keeps them, also when it uninstalls the old version first (its preselected choice). Monolith writes nothing else to the registry.

### A second start

The first process waits on the auto-reset event `Local\monolith-show-<16 hex of SHA-256 of the data root>`; the second passes it the right to the foreground, signals it and ends. The event carries nothing, and any process of the user can signal it. So a request is answered at most four times a second, and the window comes to the front with that right only (`SetForegroundWindow`, not tao's forced focus): what the user types elsewhere cannot be drawn onto a card. Without the event (another logon session) the window is looked for by its title.

An instance that ends needs some seconds (the chats' grace, then shells, browser, language servers) and has no window to give. It says `ending` in its lock file from the user's answer on; a second start that reads it waits (at most 20 s) until the lock is free and takes the place. One that has just asked looks at the lock for 0.6 s more, because the request and the quit can cross.

### Quitting

* Every quit (close without the tray, the tray menu, the palette) goes to the UI as `quit-requested` with the chats that would lose work and why (`CloseFacts`: a card, a turn, background work, a watcher, a schedule, a starting or answering CLI). A process that only waits for a message is not listed. The UI saves what saves itself first; with nothing left it answers at once, and the window is not even shown. Otherwise the dialog lists the chats and the files that no save holds.
* Only the dialog's button ends a chat with work (a running turn is interrupted, every stdin closes, the job objects end what is left), and only a chat that was listed: the answer names them, nothing new starts from then on, and one that works by now and was not listed is the next question instead.
* "Save and quit" never decides a conflict: a file that cannot be saved (or takes more than 8 s) keeps the app open, and "Don't save" is a button of its own. While the question is open no file saves itself, so nothing is written after "Don't save"; Cancel works also while the files are being saved.
* A page that says nothing within 3 s (neither an answer nor that its dialog is open): the app ends only if nothing was and nothing is busy or unsaved; else the window is shown and a dialog of the system's own asks ("Monolith does not respond", No is the default). So a hung page can neither end work nor keep the app from ending. A page that is gone took its unsaved edits with it: they are no reason to ask any more.

### Notifications

Three kinds (needs you, finished, limit reset) and the one note about the tray; groups of Monolith's own, all cleared at exit. Whether the user is at the window is decided once, in the core: the main window is on screen and the foreground is it or something of it (`GetForegroundWindow`, `GA_ROOTOWNER`). Neither the toolkit's flag nor the page's focus says that: both follow which part of the window has the keyboard. A limit's reset is a notice in the app exactly when Windows did not say it. The limit watch is in the core, because timers of a hidden page are throttled: armed from the account's record, due at the **last** refusing window's reset, said once, silent after a report that does not refuse (docs/design/attention.md).

### Amendments to the brief

* §6.6: closing the window keeps the app in the tray whenever the switch is on, not only while a session works or is blocked; the quit dialog lists chats that would lose work and unsaved files, not every running session.
* §8.8: the kinds are the three above. The count on the taskbar button follows "A chat needs you"; a chat that fails or cannot sign in says so in the window.

### Consequences

* Good, because closing the window is safe at any time, and a quit asks only about losses.
* Good, because no channel into the process carries a decision or data.
* Bad, because the app can run unseen: the icon may sit in the overflow area. The first note says so, a second start always brings the window, and Task Manager shows the process.
* Bad, because hidden pages are throttled; everything time-critical stays in the core.
* Bad, because a same-user process can signal the event (the window shows) or write the `Run` value itself; neither needs Monolith.
* Neutral: macOS and Linux need their own icon, start entry and second-start request; until then they answer `Unsupported` (docs/design/portability.md).

### Confirmation

* Rust: `tray.rs` (the dot's pixels, the tooltip, `keeps` without an icon, no answer path), `autostart.rs` (the table of views, a fake) and `platform` (reads and writes on a private hive, never the user's registry), `limits.rs` (a fake clock, restart, once, told by one side), `sessions/usage.rs` (reports at the same moment), `quit.rs` (every close fact, a quiet quit, only what was asked about, nothing starts), `ops.rs`, `instance.rs` (the event's name and signal, the end of the first instance), `window.rs` (how often a page is loaded again), `shells` (a view that cannot keep up, one that says nothing), `ipc/acl.rs` (no tray or menu command), `settings.rs`, `notifications.rs`.
* UI: `lib/quit/quit.test.ts`, `lib/stores/windowOptions.test.ts`, `lib/attention/{attention,c5}.test.ts`, `lib/workspace/buffer.test.ts`, `lib/terminal/{terminal,hidden}.test.ts` (the real xterm.js without frames).
* Live with the debug app and fake-claude: docs/reports/ai-4.md. Not covered there: an installed build, the real `Run` key, a restart of Explorer.

## Pros and Cons of the Options

### Minimize on close

* Good, because there is nothing new to learn.
* Bad, because a minimized window is one Alt+Tab entry and one taskbar button that is always in the way, and "close" does not do what it says.

### A background service

* Good, because the window could crash or update while chats go on.
* Bad, because it is a second process with the privileges of the app and a channel into it (C11), and while the user is signed in it buys what a hidden window already gives. Work that outlives the app stays with the CLI's own background sessions (brief §6.6, S9).

### Startup folder, scheduled task, plugin

* A shortcut: needs COM to write, and users move and rename them.
* A scheduled task: more rights than needed, and not where Windows shows startup apps.
* `tauri-plugin-autostart`: a dependency for two values, opened to the page, and without Windows' own switch as a state the user sees.

### A message or pipe for the second start

* Good, because it could carry arguments (a folder to open).
* Bad, because it is an endpoint that takes data from any process of the user. If a later version needs arguments, they are a separate decision under C11.
