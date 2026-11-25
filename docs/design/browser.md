# Browser: the pane, its identities and tools for agents

Date: 2026-11-24. Status: the engine (W4-08a) and the pane (W4-08b) are built; agent tools are W5-01 and W5-02, cookies W5-03. Decision record: ADR 0023. Threats: ADR 0003 T19-T21, T23, T33-T45. Measurements: `docs/research/discovery-2026-11-22/spike-s8.md`. Research: `browser.md` beside it.

New events of this area are documented here, not in `chat-structured.md` §2.

## Pieces

| Piece | Where | What |
|---|---|---|
| Engine trait, capability flags, errors, events | `crates/monolith-browser/src/engine.rs` | `BrowserEngine`; nothing platform-specific |
| Windows engine | `src/windows/` (`mod`, `tab`, `ask`, `process`, `args`, `com`) | own WebView2 controllers; every WebView2 and Win32 call of the pane |
| Other platforms | `src/unsupported.rs` | refuses (`Unsupported`), all capabilities off |
| URL policy | `src/policy.rs` | what loads at all |
| Request guard | `src/guard.rs` | filter patterns and resolver rules made from the policy |
| Site approvals | `src/approvals.rs` | the data model for agents |
| Questions, downloads | `src/prompts.rs` | what a page asks the user, the answers, safe file names |
| Site answers | `src/sites.rs` | what the user allowed a site to use, per identity |
| Local pages | `src/local.rs` | host, CSP, reports, start script, web hosts |
| Identities, data | `src/identity.rs`, `src/data.rs` | folders, wiping |
| Proofs | `src/grant.rs` | `EnvironmentCleared`, `BrowserClick` |
| Host | `apps/desktop/src-tauri/src/browser/` (`mod`, `choices`, `pane`, `files`, `events`) | guard, ports, managed policy, retention, settings, IPC, local files, events |
| UI | `apps/desktop/src/lib/browser/` (`port`, `model`, `store`, `pane`), `components/browser/` | the pane; the UI talks to the port and the capability flags only |

## Start

Nothing runs before `browser_open` or `browser_open_file`. Every open, in this order:

1. the start sweep of the data folders has run;
2. `webview_env::check_secondary_environment()`; on a refusal the error is `browserGuard` with every reason, and nothing is created;
3. the engine: the folder is created (refused when it is a link), the first tab of an identity starts its environment with fixed arguments, exclusive folder access, no sign-in with the Windows account, local crash dumps, no extensions, tracking prevention;
4. the environment must use the folder it was asked to use (`browserTampered` otherwise);
5. the browser process and its helpers join a kill-on-close job (`browserNotTied` otherwise), and its command line must carry no debugging switch (`browserTampered`, and the process is ended);
6. settings, event handlers and the request filter; a missing interface fails the tab;
7. only then the first navigation.

A folder another process holds is `browserFolderInUse`: shown, never retried. The runtime keeps other processes out while the browser process lives; within one process it would share the browser process of an environment with the same arguments, so an engine claims the folder first and the claim ends with the browser process itself (`windows/claims.rs`). Every call has a deadline (60 s to open, 10 s, 5 s for a picture) and must come off the UI thread. The first tab of an identity usually takes 0.2 to 0.8 s and sometimes about 5 s (as in S8 2.4; the cause is in the runtime and unknown); the UI does not wait for it.

## Identities

| Identity | Folder in `<MONOLITH_HOME>\browser\` | Data |
|---|---|---|
| `{kind:"account", id}` | `acct-<profile id>` | a normal profile; emptied at exit and at start unless kept |
| `{kind:"clean"}` | `clean` | InPrivate |
| `{kind:"localPages"}` | `local` | InPrivate, offline; never offered, opened by `browser_open_file` only |
| `{kind:"localWeb", id}` | `local-web-<1..12>` | InPrivate; one local page with web access each ("Load from the web"); never offered |

- **Crash dumps** are never uploaded (the engine's default is to send them; C12): every environment is made with custom crash reporting, so they stay in the identity's folder, at most a week and 32 MiB, and go with its data.
- Each identity has its own folder, environment and process tree. With one tab: 6 processes, 177-188 MB private, about 21 MB of components on disk (local pages: none).
- "Keep cookies after Monolith closes" is `IdentityPrefs.keepData`, off by default, stored as the setting `browser.identity.<folder>` with `keepAsked`; changing it takes a `BrowserClick`. The pane asks once per account identity, after its first page. A removed account keeps nothing. Without the database the choice is unknown and account folders are left alone.
- **Site answers** ("Always allow", "Never") are `sites.json` in the identity's own folder, so they live exactly as long as its cookies. An InPrivate identity keeps its answers for the run only. Nothing of a page is in the database.
- **Clear data** ends the identity's browser and wipes its folder (the runtime's components stay); **Delete** removes the folder and the choices. The account itself stays.
- The pane's settings are `browser.settings`: SmartScreen (off; asked on first use), Do Not Track (off), component downloads (on), the search address (none), links in the pane (off). The first three apply when an identity's environment starts; for local pages SmartScreen and the component downloads are always off.
- **Wiping** deletes everything in the folder except the runtime's components (`data::COMPONENTS`). A name the list does not know is deleted. Links are removed, never followed.
- **Exit.** The window's close (or the app's exit) closes the tabs, gives kept identities up to 3 s to write, ends the others at once, then wipes. What is still held is wiped at the next start.

## URL policy

`UrlPolicy::check(address, kind, scope)` for `Page`, `Frame`, `NewWindow` and `Resource`:

| Refused | Code | For |
|---|---|---|
| Anthropic and OpenAI hosts and subdomains (`VENDOR_HOSTS`, the list the downloads refuse) | `vendor` | everyone, always |
| `tauri.`, `ipc.`, `asset.`, `monolith-fs.`, `monolith-view.localhost`, their subdomains, any `monolith-*.localhost` | `appHost` | everyone, always |
| the app's ports on any host: the bridge; in development builds the dev server and the next port (HMR) | `appPort` | everyone, always |
| schemes other than http and https (`about:blank`, `about:srcdoc`; `data:` and `blob:` below the top level) | `scheme` | everyone, always |
| a user name or password in the address | `credentials` | everyone, always |
| a local page's host from elsewhere; anything but its own host from a local page | `localPage`, `offline` | everyone, always |
| private and public hosts in pages, frames and new windows, while `disableBrowserExternalNavigation` is `true` | `managed` | everyone |

- Classes: `loopback` (`localhost`, `*.localhost`, 127/8, `::1`, `0.0.0.0`, mapped and NAT64 forms), `private` (RFC 1918, link-local, 100.64/10, unique local, `.local`, `.internal`, `.home.arpa`, `.lan`, single labels), `external`.
- `parse_address` turns what the user typed into an address: http for loopback and private hosts, https otherwise. Invisible characters are refused. `parse_input` adds the search: only with a search address the user set (an `https` address with one `%s`), and only for what does not look like an address.
- The engine navigates in one place, which asks the policy: a `javascript:` address runs in the page without any navigation event. `view-source:` is refused there too; past it, the event names the address inside, which is judged.
- The managed policy and the app's ports are read again before every open and navigation.

### Request guard

1. **Filter.** Patterns for what may be refused (a local page: `*`), for every request source (documents, dedicated, shared and service workers). A refused request gets a 403 and never leaves.
2. **Resolver rules.** The same hosts and ports do not resolve in the environment (`--host-resolver-rules`); for local pages nothing resolves. This stops WebSockets, redirects inside a subresource, preconnects and workers. It does not apply to hosts a system proxy handles; the filter does.

Both layers are needed, and the live tests fail without either.

### What a page asks for

The engine holds a question open and reports a `Prompt`; the pane's strip shows it; `browser_answer` takes the user's click (`BrowserClick`). Nobody else answers, nothing is granted by waiting, and a question whose page goes is refused.

| Asked | Answers |
|---|---|
| camera, microphone, location, clipboard read (web tabs) | block, never, allow once, always allow; "never" and "always" are per identity and origin |
| `alert`, `confirm`, `prompt`, leaving (`beforeunload`) | the page waits; "No more dialogs from this page" until it is left. The text is shown as the page's |
| a download | save or not. Nothing is saved before; then in the Downloads folder, under a name of Monolith's own (`safe_file_name`, `free_name`), never over another file, with the mark of the web. A file that can run a program is said to be one. A refused one leaves nothing |

- At most four questions of a tab wait; more are refused. The navigation of a page refuses its questions except downloads; closing the tab refuses all.
- The strip takes no "yes" in its first 500 ms, so a page cannot put it under a click of its own.
- Refused without a question: every other permission, saving, certificate errors, client certificates, basic authentication, external programs, notifications, screen capture. They are in the bar's "blocked" list, by kind and host, never with an address.
- A new window opens as a tab of the same identity (with its opener) only when the user caused it. From a local page, a window onto its own folder loads in the same tab.
- W5-01 must record agent actions before it clicks in a page: a CDP click looks like the user's (S8 3.11). The answer itself cannot be an agent's: it is a command of the app's own window.

## Local pages

`browser_open_file(root, path)`: an `.html`, `.htm` or `.xhtml` file of a workspace root, from Files, a preview tab or a path in a chat ("Open in browser"; the click on the file keeps the scriptless preview of W4-01). Its folder and the folders below are served read-only through the workspace guard (ADR 0012) on `https://<32 hex>.monolith.test`, one host per folder and run, GET and HEAD, at most 32 MiB a file, scripts and styles with their real types. Headers: `local::csp` (everything from the own origin, `connect-src 'self'`, no forms, no plugins), a permissions policy, `nosniff`, `no-store`, same-origin resource and opener policies. WebRTC and WebTransport are removed at document start. A picked file serves itself only. No permission, dialog of another site, window or download. Ranges are not served; PDF and video have their own viewers.

**What it asked for.** The CSP reports blocked loads to `/.monolith-blocked` on the page's own host; the handler answers, reads the host and reports it like a request the filter stopped. A page can only name hosts this way; nothing follows from it.

**Load from the web** (`browser_local_web(tab, hosts)`, the user's click on the names). The page opens again as `localWeb` with exactly these hosts:

| Layer | What it lets through |
|---|---|
| `UrlPolicy` (`TabScope::Local.web`) | resources only (never pages, frames, windows), `https` and `wss`, default port, a named public host |
| CSP | scripts, styles, images, media, fonts, connections from the named hosts; frames, workers, forms unchanged |
| resolver rules | `MAP <host>:443 <host>:443` for each, then `MAP * ~NOTFOUND` |

Loopback, private and vendor hosts, the app's own hosts, IP addresses and wildcards cannot be named (`UrlPolicy::allows_local_web`), and `disableBrowserExternalNavigation` refuses all of it. Each page has its own environment, because the hosts are fixed when it starts. Off again, the page is offline in `local`. Behind a system proxy nothing loads: the rules stop the proxy's own address too.

**Links.** A link out of a local page that the user clicked is refused and handed to the host (`link` event); the UI shows the link dialog with the full address. A script's navigation reports nothing.

## Site approvals (agents; data model)

`ApprovalBook::access(policy, request)`:

1. the URL policy refuses: `Blocked`, whatever was approved;
2. a blank page, a local page or the chat's own ports: `SessionLocal`;
3. `browserExternalPageTools: "disabled"` and the host is not loopback: `Blocked(managed)`;
4. an approval of the same identity and origin, with this scope or wider, that is `always` or this chat's: `Approved` (acting while the pane is hidden needs `whileHidden`, else `PaneHidden`);
5. otherwise `NeedsApproval {origin, class, scope}`: a card.

The permission mode is not an input (D4). Scope: `read` or `act`. Lifetime: `once`, `chat`, `always`. `grant` and `revoke` take a `BrowserClick`; today no command makes one (a source scan checks it). `with_stored` takes `always` rows only; the table, the cards and Settings are W5-02. Wildcards (`*.domain`) are not in the model.

## Placing

`browser_place(rect, active)` in CSS pixels, cut to the window. Each tab is a child window of the main window above the main webview. A hidden tab hides only its window and keeps rendering (S8 5.3); the UI pauses it after 60 s (`browser_suspend`) and showing it starts it again; the tab on screen is never paused. On minimize every controller is turned off and back on.

The pane covers whatever the UI draws in its rectangle (`lib/browser/pane.svelte.ts`):

- it is placed exactly over its slot and hidden the moment the slot is gone (another tab, another project, a page that failed);
- while a dialog, menu or popover touches the slot, a picture (`browser_capture`) stands in and the engine's window is hidden;
- what stays longer takes its part of the slot: the floating context panel (a column), notices (rows);
- tooltips of the pane's own bar open upwards.

Chords the app keeps while a page has the focus are the UI's (`keymap.engineChords()`, sent with `browser_set_chords` at the start and on every change; `app_chords()` until then), never the chat's (ADR 0023 "Keys a page hands over"); the engine's own accelerators are off.

## Events

`browser-changed` (app event, to the main window, transient): `{events: EngineEvent[], dropped}`, joined for 50 ms so that a page cannot flood the UI (the latest state per tab, each refusal once, at most 256 waiting; `dropped` counts the rest).

| `kind` | Payload |
|---|---|
| `tab` | `tab: TabInfo` (opened or changed): id, identity, opener, local, web (a local page's hosts), url, title, loading, canGoBack, canGoForward, error, crashed |
| `closed` | `tab`, `reason`: `host`, `page`, `browserEnded` |
| `refused` | `tab`, `what`, `reason` (a code above, or null), `host` (never a path or query) |
| `accelerator` | `tab`, `chord` |
| `focusLeaves` | `tab`, `forward`: Tab left the page; the UI moves its focus |
| `focused` | `tab` |
| `prompt` | `prompt: {id, tab, ask}`; `ask` is `feature`, `dialog` or `download` |
| `promptGone` | `tab`, `prompt`: answered, or its page was left |
| `icon` | `tab`, `png` (base64, the engine's own PNG, at most 64 KiB and 256 px a side) or null |
| `download` | `download: {id, tab, fileName, received, total, state}` |
| `link` | `tab`, `url`: the user followed a link out of a local page |

`url` and `title` are the page's: cut, without control and bidi characters, and never to be shown as the app's own words. Logs carry tab ids, identity folders and codes only; a refusal kind is logged once per tab.

## IPC

`browser_status`, `browser_open(identity, address?)`, `browser_open_file(root, path)`, `browser_close(tab)`, `browser_navigate(tab, address)`, `browser_history(tab, back|forward|reload|stop)`, `browser_place(rect?, active?)`, `browser_focus(tab?)` (null: the app's own UI), `browser_capture(tab)`, `browser_suspend(tab, suspended)`, `browser_dev_tools(tab)`, `browser_download_cancel(id)`, `browser_download_show(id)` (shows it in its folder, never opens it), `browser_sites(identity)`.

With a `BrowserClick` made in the command itself (a source scan checks that these are all): `browser_answer`, `browser_local_web`, `browser_set_settings`, `browser_set_prefs`, `browser_site_forget`, `browser_clear_data`, `browser_delete_identity`.

Main webview only (app ACL). Errors: `browserGuard`, `browserUnsupported`, `browserRuntimeMissing`, `browserFolderInUse`, `browserFolder`, `browserNotTied`, `browserTampered`, `browserTimeout`, `browserStopped`, `browserDownload`, `browserNotCleared`, `searchAddress`, `tabLimit`, `noTab`, `noPrompt`, `noDownload`, `browserFailed`, and `blocked<Reason>` for a refused address. A code the UI does not know reads "The browser could not do that."

## MCP route

W5-01 (ADR 0023 "The agent route").

## UI

A `browser` tab of the title bar's strip, per project like every tab (Ctrl+Shift+B, the palette, "Open in Monolith" in the link dialog, "Open in browser" for an HTML file). One engine tab each; a tab without a page starts nothing.

- **Bar (32 px):** back, forward, reload or stop; the address with the site as the engine spells it (punycode) and the connection (encrypted, not secure, this computer, a file, an invalid certificate); what was blocked; a local page's "Offline" / "Web: n"; the identity; the menu (new tab, copy address, open in the system browser through the link dialog, developer tools, settings). While a page has the focus Ctrl+L, Ctrl+T, Ctrl+R, F5, F12 and Alt+Left/Right are the pane's; the app's chords stay the app's.
- **Identity:** the account of the chat in view, else clean; chosen per tab; another one opens the page again. The tab carries the account's colour, a dot while its page asks something, and the site's icon. The chip is the same in every state (C5).
- **States:** Monolith's own words for a new tab, starting, a load error, a crash, an ended browser, a refused start (every reason of the guard). The engine's error page is off. No state offers another account.
- **Links of a chat** keep the link dialog with the full address; the system browser comes first unless the user picked the pane in Settings › Browser.
- **Storage:** a web page's address and title are never stored by the UI (`storable` in `lib/layout/strip.ts`); an HTML file's tab is a file's and is restored. Reopening a closed tab works within the run. A reload of the window ends the pages it left behind.
- **Settings › Browser:** links, search, Do Not Track, SmartScreen, component downloads, and per identity "Keep cookies", the sites' answers with Forget, Clear data and Delete.

The dev mocks (`?devMocks=browser…`) put a box over the app where the engine's window would be, so the freeze and the cuts show in `ui-snapshot`. The real engine refuses to start under `MONOLITH_DEV_CDP=1`; live checks drive the app through UI Automation.

## fake-claude

W5-01 (SDK MCP scenario).

## Open questions

- One environment per identity, or one with profiles (memory against separation); refusing vendor requests from pages the user builds: docs/reports/w4-08a.md "Decisions".
- The occasional 5 s first start (the pane says "Starting the browser…").
- Not tried: DPI changes between monitors, IME, screen readers, real Ctrl chords by hand, drag and drop.
- Not built: pop-out, a context menu in pages, find in page, "Proceed" for a self-signed certificate on this machine, basic authentication, ranges for local pages.
