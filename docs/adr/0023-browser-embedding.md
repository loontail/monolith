---
status: accepted
date: 2026-11-24
amended: 2026-11-25 (BR-1 and BP-1 of the redesign; the user chose browser profiles as a kind of their own; BR-2: what is drawn over a live page, and the engine's functions; see "Amended 2026-11-25")
decision-makers: lead agent (option C and the points listed in "Accepted before this ADR", after spike S8); accepted by the lead at the W4-08a merge; the user may override it
---

# Browser embedding and the in-band MCP route

## Amended 2026-11-25: browser profiles

W4-08a gave every Monolith account (an AI account) a browser identity, plus a "clean" one. BR-1 took the Git profile in its place, as the reference draws it. The same day the user decided that there are three kinds of profile, independent of each other: AI accounts, Git profiles and browser profiles ("better make separate profiles"; redesign plan R27). BP-1 built the third kind. Design: [redesign/browser.md](../design/redesign/browser.md) 0.1.

What changed:

* **An identity is a browser profile or Private.** A browser profile is a name, a colour and a data folder: its own cookies, storage, site answers. It knows nothing of AI accounts and Git profiles, and they know nothing of it. Wire form `{kind:"profile", id}` and `{kind:"private"}`, folders `profile-<id>` and `private`. Private is InPrivate, one session for all its tabs.
* **The list is the pane's own** (`browser/profiles.rs`; table `browser_profiles`, behind the port `BrowserProfiles`, the seam for tests). The user makes, names, colours, orders and removes them in Settings; every change is one click's, and every window hears of it (`browser-profiles-changed`). A list that is empty gets "Default" when the app starts, and the last one stays. Without the database which profiles there are is not known: their folders are left alone and only Private opens.
* **A new tab** takes the project's choice (a row per project, gone with the project and with the profile), else the profile used last in this run, else the first. No host decides anything, and other areas name a project, never a profile.
* **A removed profile** is off the list first, so nothing opens as it any more; then its tabs, its processes and its folder go (`BrowserState::retire`). What is held, or what a crash cut off, goes with the exit or the next start, because the folder of a profile that is not listed is deleted there.
* **No migration** (the user's decision of 2026-11-25, redesign plan R20). What other kinds of identity had is not read, listed, moved or deleted: their folders and rows mean nothing any more.
* **One at a time.** Whatever clears or removes a folder has it alone from its checks to its last step (`folders.rs`), and ending an identity's browser also ends what is still being opened. A clear that could not delete everything, or that the app's end cut off, is finished later, also for an identity that stays signed in; so is the clean-up of a start. No page opens on what has to go.
* **Gone:** the "Keep cookies?" and SmartScreen questions ("Stay signed in" is a switch per profile in Settings › Browser profiles, SmartScreen one in Settings › Browser, both off), Do Not Track, site icons, links in the pane by default, a search address of one's own.
* **Search** is one of three engines by name, or "Ask": words go nowhere before the user picked one, and no address of an engine crosses IPC.

Alternatives considered: an identity by AI account (a chat's account says nothing about a page's sign-ins); by Git profile (no second list, but whoever commits with one profile and signs in to sites as several cannot say so, and removing one thing would remove the other); browser profiles that can be linked to a Git profile (a rule nobody sees until a page opens as somebody else).

## Amended 2026-11-25: over a live page, and the engine's functions

The redesign draws menus and popovers over the page, one of which changes the page while it is open, and gives the pane find, zoom, a context menu and a list of local servers. Design: [redesign/browser.md](../design/redesign/browser.md) 2.0, 6.3-6.5.

* **Airspace: a hole.** What the app draws over a live page is seen through a hole in the pane's window (`SetWindowRgn`, at most eight rounded rectangles). Spike row 5.14 measured it first: the app's overlay and its mouse inside, the page outside, at full frame rate, over twenty openings and a resize. The picture stays for what dims the page (dialogs, the settings window) and for an engine without `cutouts`. Rejected: the engine below a transparent main webview (windowed WebView2 does not blend siblings), visual hosting (all input and accessibility would be ours), popovers in a second Tauri window or in child webviews (more privileged webviews). BR-3 reads one list for it, the overlay registry of the design system, and nothing of the document: a menu is a hole the moment it is mounted, and a page under a dialog is not paused while its picture stands in.
* **Nothing is injected** for find and zoom: the engine's own search and the controller's zoom factor. Zoom is per identity and site, kept like the sites' answers.
* **A context menu** is the engine's, filtered by a fixed list of names: an item a later runtime adds is removed. "Open link in new tab" goes through the policy and opens as the same identity.
* **One DevTools method** is called by the engine itself, with a constant argument: `Emulation.setEmulatedMedia` for the colours of InPrivate tabs, whose profile ignores its own setting (runtime 158). The trait still takes no method name.
* **Local servers** are listed from the system's table of listeners, joined with the jobs of Monolith's own chats and shells and then with the command lines of the same user's programs. Nothing is contacted before the user's click: a probe could use up a one-shot sign-in callback. Docker and WSL servers are owned by relays and are not listed.
* **The app's theme** reaches pages as a preferred colour scheme; SmartScreen's and the component downloads' rules are unchanged.

The sections below describe the decision as amended.

## Context and Problem Statement

Monolith gets a browser the user and Claude's agents share (brief §9.6, roadmap W4-08a to W5-03). The pane shows untrusted pages next to the privileged UI, holds sign-ins, and will be driven by agents. Brief §7 planned a Tauri child webview; L13 asked spike S8 (W3-10) to confirm the embedding and the agent route. S8 measured both ([spike-s8.md](../research/discovery-2026-11-22/spike-s8.md)); W4-08a built the engine. Contract: [docs/design/browser.md](../design/browser.md). Threat rows: ADR 0003 T19-T21 and T33-T45.

## Decision Drivers

* No page reaches an app command, the file protocol, the dev server or the bridge (ADR 0003 T19).
* C2, C12 and D4: Anthropic and OpenAI pages never load; no request of Monolith's own.
* One identity's pages and cookies are out of reach of another's.
* No debugging port, ever (T20); no page outlives the app (S8 3.10).
* Agents act only where the user approved, in every permission mode (D4, C11).
* The port to macOS and Linux (ADR 0019): no WebView2 call outside one module.

## Considered Options

* A. A Tauri child webview (brief §7).
* B. A separate Tauri window.
* C. Own WebView2 controllers in a child window of the main window (chosen).
* D. A bundled Chromium (CEF).

### Accepted before this ADR

The lead accepted after S8: option C; a `BrowserEngine` trait with capability flags; local pages through our own request handler with the ADR 0012 guard, a CSP and a request filter, never folder mapping, offline by default; the runtime's component downloads stay on; hidden tabs hide only their window.

## Decision Outcome

Chosen option: C, because S8 showed that a page in an own controller has no Tauri bridge, IPC or message channel, and because the environment options a browser needs are not reachable through Tauri.

### The engine

* `crates/monolith-browser` holds the policy, the data model and the `BrowserEngine` trait; every WebView2 and Win32 call of the pane is in its `windows` module. Other platforms get an engine that refuses with `Unsupported`. `EngineCapabilities` says what an engine can do; the agent flags turn on with their implementation (W5-01).
* One child window and one controller per tab. A hidden tab hides only its window (S8 5.3); on minimize the host turns the controllers off (S8 5.7).
* The engine's calls are neutral: no DevTools method, script or switch crosses the trait. The engine itself navigates in one place, which asks the policy, because a `javascript:` address runs without any navigation event.
* **Start.** Every tab passes `webview_env::check_secondary_environment` right before it opens; the proof is a value the engine consumes. Afterwards the environment must use the folder it was asked to use, and the browser process's command line must carry no debugging switch, or the process is ended and the pane says so.
* **Crash dumps** stay in the identity's folder and are never uploaded (C12): every environment is made with custom crash reporting, and the folder keeps at most a week and 32 MiB of them (W4-08b).
* **End.** The browser process and its helpers are in a kill-on-close job. If that fails, the tab does not open.

### Identities and data

* One identity per browser profile, one Private, one for local pages. **Each has its own data folder `browser\<identity>\`, environment and process tree**, as brief §9.6 says, instead of one environment with profiles (S8, roadmap). DevTools sees the pages of every profile of an environment (S8 3.9), so separate environments keep identities apart even if an agent tool had a hole; "clear after a crash" and "remove" are folder operations. The price is measured in "Consequences".
* Private and local pages are InPrivate. A browser profile's folder is emptied when the app exits (opened in that run or not) and, because a crash skips that, when it starts, unless the user chose to stay signed in (off by default). The runtime's downloaded components stay, so a start does not fetch 20 MB again; a folder the list does not know is deleted.

### What loads

* `UrlPolicy` decides for every navigation, frame, new window and request, for the user and for agents alike. Never: Anthropic and OpenAI hosts; the app's hosts (`tauri`, `ipc`, `asset`, `monolith-fs`, `monolith-view` and any `monolith-*` under `.localhost`); the app's ports (the bridge, the dev server and its HMR socket) on any host name; schemes other than http and https; addresses with credentials.
* Two layers refuse the same: a request filter in the engine, and host-resolver rules in the environment's arguments. The second covers what no request event sees. Without it a WebSocket reached `tauri.localhost` in the live test; with it nothing does. This closes the WebSocket hole S8 left in section 6.
* Permissions, downloads, certificate errors, sign-in prompts, external programs, notifications, screen capture and saving are refused and reported. Dialogs close by themselves. A new window opens as a tab of the same identity only when the user caused it. W4-08b puts the ones the user may allow into the pane's UI.

### Local pages

A random `https://<32 hex>.monolith.test` host per opened folder and run; GET and HEAD through the workspace guard; a CSP and a permissions policy on every answer; a request filter on everything; nothing resolves in the identity's environment; WebRTC removed at document start; no new windows. Scripts run.

**"Load from the web" (W4-08b).** S8's eighth recommendation, with the hosts named: the page opens again with exactly the hosts the user was shown and clicked, for what it loads (never pages, frames, forms or windows), over https and wss on the default port. The CSP and the request filter allow these, and the resolver rules of an environment of its own (`local-web-<n>`) resolve only `<host>:443`; everything else, this machine included, stays unresolvable. Loopback, private and vendor hosts, the app's hosts and IP addresses cannot be named. Alternatives: any https host (no list to read, and every host becomes a way out for the page's data); one shared environment with hosts added later (the rules are fixed at start, so every page with web access would reload). The price is one process tree per page with web access.

### What the user may allow (W4-08b)

Pages' questions are held open by the engine and answered through one command with a `BrowserClick`: camera, microphone, location and clipboard (once, always, never; per identity and origin), dialogs, and downloads. "Always" and "never" are a file in the identity's own folder, so they end with its cookies. Downloads are saved only after the answer, under a name of Monolith's own, with the mark of the web; Chromium's own dangerous-type gate is taken over by that question (SmartScreen is not). Everything else a page can ask for stays refused.

### Keys a page hands over (SH-1, ADR 0030)

While a page has the focus the engine hands the app's chords over, and the pane's own, and runs none of its own. The list is the UI's: `browser_set_chords` replaces it while tabs run (`SharedChords`, read by every tab's accelerator handler), with `app_chords()` as the start value. The UI sends the chords of the actions that act everywhere, as the user bound them, and the fixed ones. The core refuses a list whole when it has more than 64 chords, a chord with Enter, Backspace, Escape, Delete, Space or Period, or one without Ctrl, Alt or an F key: a key pressed in a page must never send, stop or answer a card beside it, whatever the UI sends. AltGr is not Ctrl+Alt. The pane's own keys are the pane's and cannot be bound.

### Beside the chat, the link dialog (BR-4)

A page beside a chat is a second place the keyboard can be. The chat's keys (its Esc, Send, Allow once, Deny, Stop) act only on a key typed in the chat's column; a key that came from a page matches none of them in the UI's keymap, whatever they are bound to, on top of the core's refusal to have a page hand them over. A page that has the keyboard keeps the window focused for the UI (title bar, what counts as seen); notifications ask Windows which window is in front. The link dialog offers "Open here" only after `browser_check` said the page would open (policy, managed keys, app ports) and the engine runs; a page's own "Open in system browser" asks for the system browser alone.

### Site approvals

`approvals::ApprovalBook` is the data model: per identity, origin and scope (read or act), once, for a chat or always, with "while hidden" separate (L14). The permission mode is not an input. Only a `BrowserClick`, which only command handlers may make, grants or revokes. The URL policy comes first, so an approval opens nothing it refuses. Storage and cards are W5-02.

### The agent route

Agents will use an in-band `type:"sdk"` MCP server on the chat's own control channel if S8's R1 shows that the CLI accepts it from a raw client; otherwise the named-pipe relay of brief §9.3. The gates are in the tools on both routes. CDP stays in-process behind one method allowlist; no tool takes a method name. W4-08a builds none of this.

### Amendments to the brief

* §7 Browser row: own WebView2 controllers, one per tab; Tauri's `unstable` feature is not needed.
* §9.3: the in-band SDK MCP server for structured chats; the relay as fallback; never the project's `.mcp.json`.
* §9.6: the block list, approvals in every mode, vendor hosts (not only sign-in hosts), the start refusals and SmartScreen as a user choice, as docs/design/browser.md states them; the fixed tool list is W5-01's and W5-02's. Amended 2026-11-25: one folder per browser profile and one for Private, instead of one per account.

### Consequences

* Good, because no Tauri script, protocol or label exists in the pane; the ACL is a second line, not the first.
* Good, because the same policy code runs in tests without an engine, and the live tests run S8's rows against the installed runtime in the gate.
* Bad, because the pane's window covers the UI (airspace): what the app draws over it needs a hole in the window, or the page a picture in its place (`capture`).
* Bad, because each identity in use costs its own processes: 177-188 MB private with one tab (measured in the app, 2026-11-24), against 22-27 MB for a further profile in one environment (S8 2.7), and about 21 MB of components on disk.
* Bad, because refusing every vendor subresource also stops a page the user builds that calls those APIs from the browser.
* Neutral: the runtime's own services (component downloads) stay on unless the user turns them off (Settings › Browser), and are off for local pages.
* Bad, because a local page with web access is one more process tree, and loads nothing behind a system proxy (the resolver rules stop the proxy's address).
* Good, because one person's work and private sign-ins stay apart whatever AI account a chat uses and whoever commits, and removing a browser profile leaves nothing of it.
* Bad, because there is one more list to keep; with the one profile an app starts with there is nothing to choose.

### Confirmation

* `crates/monolith-browser` unit tests (policy, guard, approvals, local pages, data) and live tests (`src/windows/live.rs`, `live/functions.rs`), all in `cargo test`. Without a WebView2 runtime the live tests say so and pass.
* `apps/desktop/src-tauri/src/browser/tests.rs`: the guard's refusals, retention, the managed keys, the list of profiles, removed ones (also after a crash in between), a project's choice, what a clear left, and source scans (one guard proof, one environment, the commands that make a click).
* `apps/desktop/src/lib/browser/*.test.ts` (W4-08b, BR-1, BP-1): no page before a click, answers, whose sign-ins a new tab uses, nothing sent before an engine is picked, storage, C5.
* Real-app checks in docs/reports/w4-08a.md, w4-08b.md, br-1.md, bp-1.md, br-2.md and br-3.md. R1-R8 of S8 before W5-01.

## Pros and Cons of the Options

### A. Tauri child webview

* Good, because it is the least code.
* Bad, because every page gets the invoke key and a live IPC channel; only the ACL is left.
* Bad, because profiles, single sign-on, exclusive folder access and crash uploads cannot be set.

### B. A separate Tauri window

* Good, because there is no airspace problem.
* Bad, because it has A's isolation and is not docked. Own controllers can still be popped out later.

### C. Own WebView2 controllers

* Good, because nothing of the app is in the pane.
* Bad, because placement, focus, DPI and lifecycle are ours; Windows only.

### D. CEF

* Good, because one engine on every platform.
* Bad, because of 200 MB per platform and Chromium's security updates every two weeks, which C12 gives no way to deliver. The trait keeps it possible.

## More Information

* Open: refusing vendor requests from pages the user builds; one environment per identity against one with profiles (both in docs/reports/w4-08a.md "Decisions").
* Not covered: registry overrides on a real machine (their rules are tested with a fake reader), several monitors, IME and screen readers, proxies (the resolver rules do not apply to proxied hosts; the request filter does).
* Revisit at every WebView2 major change (T45) and when the macOS and Linux panes are decided (ADR 0019).
