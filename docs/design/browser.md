# Browser: the pane, its identities and tools for agents

Date: 2026-11-24; browser profiles, the engine's functions, the pane's face, beside the chat, Settings and the link dialog 2026-11-25 (BR-1, BP-1, BR-2, BR-3 and BR-4 of the redesign, [redesign/browser.md](redesign/browser.md) 0.1). Status: the engine (W4-08a, BR-2), the pane (W4-08b, BR-3), beside the chat, Settings and the link dialog (BR-4) are built; agent tools are W5-01 and W5-02, cookies W5-03. Decision record: ADR 0023. Threats: ADR 0003 T19-T21, T23, T33-T45. Measurements: `docs/research/discovery-2026-11-22/spike-s8.md`. Research: `browser.md` beside it.

New events of this area are documented here, not in `chat-structured.md` §2.

## Pieces

| Piece | Where | What |
|---|---|---|
| Engine trait, capability flags, errors, events | `crates/monolith-browser/src/engine.rs` | `BrowserEngine`; nothing platform-specific |
| Windows engine | `src/windows/` (`mod`, `tab`, `ask`, `find`, `zoom`, `menu`, `listen`, `process`, `args`, `com`) | own WebView2 controllers; every WebView2 and Win32 call of the pane |
| Other platforms | `src/unsupported.rs` | refuses (`Unsupported`), all capabilities off |
| URL policy | `src/policy.rs` | what loads at all |
| Request guard | `src/guard.rs` | filter patterns and resolver rules made from the policy |
| Site approvals | `src/approvals.rs` | the data model for agents |
| Questions, downloads | `src/prompts.rs` | what a page asks the user, the answers, safe file names |
| Site answers | `src/sites.rs` | what the user allowed a site to use, per identity |
| Zoom | `src/zoom.rs` | how large the pages of a site are shown, per identity |
| Listeners | `src/listen.rs` | who listens on this machine |
| Local pages | `src/local.rs` | host, CSP, reports, start script, web hosts |
| Identities, data | `src/identity.rs`, `src/data.rs` | folders, wiping |
| Proofs | `src/grant.rs` | `EnvironmentCleared`, `BrowserClick` |
| Profiles | `crates/monolith-core/src/browser_profile.rs`, `crates/monolith-store/src/browser_profiles.rs` | the rules of a name and a colour; the list and the projects' choices in the database |
| Host | `apps/desktop/src-tauri/src/browser/` (`mod`, `profiles`, `identities`, `folders`, `choices`, `zoom`, `pane`, `servers`, `files`, `events`) | guard, ports, managed policy, the profiles, retention, who uses a folder, settings, IPC, local servers, local files, events |
| UI | `apps/desktop/src/lib/browser/` (`port`, `model`, `address`, `servers`, `order`, `store`, `pane`, `split`), `components/browser/`, `components/settings/browser/`, `components/LinkDialog.svelte`, `stores/links.svelte.ts` | the pane, its settings and the link dialog; the UI talks to the port and the capability flags only |

## Start

Nothing runs before `browser_open` or `browser_open_file`. Every open, in this order:

1. the start sweep of the data folders has run, and nothing has the identity's folder alone ("One at a time" below); a profile is listed, and what has to go from its folder ("Clear data" below) is deleted first (`browserNotCleared` while it is held);
2. `webview_env::check_secondary_environment()`; on a refusal the error is `browserGuard` with every reason, and nothing is created;
3. the engine: the folder is created (refused when it is a link), the first tab of an identity starts its environment with fixed arguments, exclusive folder access, no sign-in with the Windows account, local crash dumps, no extensions, tracking prevention;
4. the environment must use the folder it was asked to use (`browserTampered` otherwise);
5. the browser process and its helpers join a kill-on-close job (`browserNotTied` otherwise), and its command line must carry no debugging switch (`browserTampered`, and the process is ended);
6. settings, event handlers and the request filter; a missing interface fails the tab;
7. only then the first navigation.

A folder another process holds is `browserFolderInUse`: shown, never retried. The runtime keeps other processes out while the browser process lives; within one process it would share the browser process of an environment with the same arguments, so an engine claims the folder first and the claim ends with the browser process itself (`windows/claims.rs`). Every call has a deadline (60 s to open, 10 s, 5 s for a picture) and must come off the UI thread. The first tab of an identity usually takes 0.2 to 0.8 s and sometimes about 5 s (as in S8 2.4; the cause is in the runtime and unknown); the UI does not wait for it.

## Identities

Whose sign-ins a tab uses: a browser profile's, or none (Private). AI accounts and Git profiles are other kinds of profile and have nothing to do with it.

| Identity | Folder in `<MONOLITH_HOME>\browser\` | Data |
|---|---|---|
| `{kind:"profile", id}` | `profile-<browser profile id>` | a normal profile; emptied at exit and at start unless kept |
| `{kind:"private"}` | `private` | InPrivate: one session for all Private tabs, gone with the last of them |
| `{kind:"localPages"}` | `local` | InPrivate, offline; never offered, opened by `browser_open_file` only |
| `{kind:"localWeb", id}` | `local-web-<1..12>` | InPrivate; one local page with web access each ("Load from the web"); never offered |

- **A new tab** uses the first of: the identity asked for (a popup keeps its opener's); the choice of the project it is opened in; the one used last in this run; the first profile; Private. A link's host decides nothing. `browser.open(url, { project })` is what other areas call: they name a project, never a profile. A removed profile's page opens as nothing else by itself.
- **Crash dumps** are never uploaded (the engine's default is to send them; C12): every environment is made with custom crash reporting, so they stay in the identity's folder, at most a week and 32 MiB, and go with its data.
- Each identity has its own folder, environment and process tree. With one tab: 6 processes, 177-188 MB private, about 21 MB of components on disk (local pages: none).
- "Stay signed in" is the profile's `keepData`, off by default; changing it takes a `BrowserClick`, and nothing asks about it. A removed profile keeps nothing. Without the database, or while the profiles cannot be listed, the choice is unknown and the profiles' folders are left alone.
- **Site answers** ("Always allow", "Never") are `sites.json` in the identity's own folder, so they live exactly as long as its cookies. Private's are gone with its last tab, like its cookies (the engine does it where the tab closes). Nothing of a page is in the database. A file that cannot be read now (another program holds it) is read the next time and never written over: an answer given meanwhile counts for this run, and that it is not stored is said (`browserNotStored`).
- **Zoom** is `zoom.json` beside them, with the same rules: read when the identity's first tab opens, gone with its data, never written for an InPrivate identity (Private's sizes end with its last page). What changed is written half a second later, all of it at once, and at the exit for what is kept.
- **Clear data** ends the identity's browser and wipes its folder (the runtime's components stay); the choice stays. The click is noted before anything is waited for (`browser.clear.<folder>`, and in this run also without the database): what is still held, what the app's end cuts off, and what a browser writes that does not end, is deleted before the identity opens again, by the exit or by the next start, also when the user stays signed in. Whichever of them finds nothing left drops the note (the start leaves that to the next open); until then the cleared site answers are not read either. A clear that deleted everything is done, whatever the database says.
- **What a start could not delete** (a folder that is not kept, with something in it that is held) is noted the same way: no page opens on it, whatever is kept from then on. What a start left alone because it did not know (the profiles could not be listed) gets what is right by then before its first page opens.
- The pane's settings are `browser.settings`: SmartScreen (off), component downloads (on), the search engine (`ask`). The first two apply when an identity's environment starts; SmartScreen also goes off in open pages, from their next navigation on (`set_choices`), and in what is being opened: the engine keeps the choices as last given and reads them when a tab is there, a window a page opens included. While an open page keeps another choice, `browser_status.stale` says so. For local pages both are always off.
- **Wiping** deletes everything in the folder except the runtime's components (`data::COMPONENTS`). A name the list does not know is deleted. Links are removed, never followed.
- **Exit.** The window's close (or the app's exit) closes the tabs, gives kept identities up to 3 s to write, ends the others at once, then does with every identity folder there is what is right by then, opened in this run or not. It waits 2 s in all; what is still held then, or still being cleared, is left to the next start.

### Profiles

A browser profile is a name, a colour and a data folder. The list is the user's, in the database (`browser_profiles`: id, label, color, position, keep_data, created_at), and the host owns it (`profiles.rs`) behind the port `BrowserProfiles` (tests have a list of their own).

- **Rules.** A name has 1 to 40 characters, trimmed (`profileLabel`). It holds no control, line break or character that turns the text around, and one character of it at least is seen on its own (`profileLabelHidden`); what is not seen (Unicode's default-ignorable characters, which emoji need) may stand in it. It looks like no other's: two names are the same when they differ in their case, in what is not seen or in the width of their blanks only (`profileLabelTaken`). The window gives a name in NFC, so one written in two ways is one name (Rust's standard library has no normalisation, and the core takes no dependency for it). A colour is one of `RING_COLORS`. An id is random, names the folder and is never used again. A list that is empty gets "Default" when the app starts; the last one stays (`profileLast`); one that is not listed is `profileGone` and opens nothing.
- **`browser_status.profiles`** is the list in its order (`id, label, color, keepData`), or null: not known now (the database is not open), so only Private opens and the folders are left alone.
- **`browser-profiles-changed`** (app event, to every window, no payload): the list, or a project's choice, is another. The windows read both again.
- **A project's choice** is the settings row `browser.projectProfile.<project id>`; it goes with the project and with the profile, each in the transaction that removes them.
- **Removed:** the profile leaves the list with every project's choice of it, the windows hear of it and close its tabs in their strips (a tab of it that is reopened opens as a new tab of its project would), and then `BrowserState::retire(id)` closes its tabs, ends its browser and deletes its folder (the runtime's components too). What cannot be deleted then, or what a crash cut off, goes with the exit or the next start: the folder of a profile that is not listed is removed there (`Retention::Remove`).

### One at a time

Clearing an identity and removing its profile end a browser and then delete "until it is gone": a page that opened in between would lose what it has just written. Each has the identity's folder alone (`folders.rs`) from its checks to its last step; a tab that opens and the site answers use it together and wait for that. Another identity's folder is never waited for, and the exit waits for none longer than 2 s. `stop_identity` ends what is still being opened too: its environment, its controllers (they close as soon as they are there) and the browser that comes with them; until then the folder's claim stays.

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
- `input_kind` says what a text in the address bar is: empty, an address, words, or neither (control or invisible characters, too long, not an address after all). The UI's `inputKind` is its twin; both run `fixtures/browser/input-kinds.json`, and the core decides. `parse_address` makes the address: http for loopback and private hosts, https otherwise. `parse_input` adds the search.
- **Search engine:** `ask`, `duckduckgo`, `google` or `bing`; their addresses are constants in `policy.rs`, and no address of one crosses IPC. With `ask` words are refused by the core, and the UI asks which engine to use before it calls the core at all (L14); the pick is stored.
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
- Refused without a question: every other permission, saving, certificate errors, client certificates, basic authentication, external programs, notifications, screen capture. They are in the bar's "blocked" list, by kind and host, never with an address. A permission has its own kind: `notification`, `sensors`, `fileAccess`, `localFonts`, `midi`, `windowPlacement`, `autoplay`; `permission` is one Monolith does not know, and a feature the user said "never" to.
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

`browser_place(rect, active, holes)` in CSS pixels, cut to the window. Each tab is a child window of the main window above the main webview; nothing of the window itself is drawn (no class brush), and it shows once something of its page has arrived (`TabInfo.ready`: the first content, the end of a navigation that brought none, or a blank window its opener writes on), so no white ground flashes. A hidden tab hides only its window and keeps rendering (S8 5.3); the UI pauses it after 60 s (`browser_suspend`) and showing it starts it again; the tab on screen is never paused. While the main window is minimized or in the tray every controller is off.

**Holes** (`EngineCapabilities.cutouts`, S8 5.14). What the app draws over a live page is seen, and gets the mouse, where the pane's window has a hole: `SetWindowRgn` with the window's rectangle without them. At most eight rectangles with a corner radius, in the main window's coordinates, rounded outwards so that no page pixel stands at the edge of what is drawn; one past the pane's edge keeps its own corners. The region is made anew when the rectangle or a hole changes, and belongs to the tab on screen. A page cannot make, move or see one.

The pane covers whatever the UI draws in its rectangle. `lib/browser/pane.svelte.ts` decides what the window shows from one list, the overlay registry (`lib/overlays.svelte.ts`): every menu, context menu, popover, pick list, dialog, the settings window, tooltip and notice of the design system is in it while it is mounted, and so are the dialogs, menus and notices drawn before the redesign. Nothing watches the document, so a chat that streams beside the page costs the pane nothing.

- it is placed exactly over its slot and hidden the moment the slot is gone (another tab, another project, a page that failed);
- a menu, popover or notice over a live page is a hole in it; menus and popovers neither move nor throw a shadow there (`html[data-pane-live]`);
- a dialog or the settings window dims the page: a picture (`browser_capture`) is taken, decoded and drawn, and the window hides in the next frame; without a picture after 150 ms it hides anyway and the slot shows its ground. While covered the tab counts as shown, so it is not paused; a new size takes a new picture. The picture stays under the page for 700 ms after. Over a page that has not arrived there is nothing to picture, and the pane is hidden all the same, since the engine shows the tab on screen the moment something arrives;
- an engine without holes shows the picture under menus and popovers too, and a notice takes its rows of the slot;
- tooltips are nothing to it; those of the pane's own bar open upwards;
- the app window's `blur` (a click in the page, another program) and a page's `focused` close menus and popovers, as native ones close; dialogs stay.

**Keys.** Chords the app keeps while a page has the focus are the UI's (`keymap.engineChords()`, sent with `browser_set_chords` at the start and on every change; `app_chords()` until then), never the chat's (ADR 0023 "Keys a page hands over"); the engine's own accelerators are off. The pane's own stay whatever is sent (`pane_chords()`): Ctrl+L, T, R, F, F3, Shift+F3, F5, F12, Alt+Left and Right, and Ctrl with `=` (also shifted), `-`, `0` and their numeric twins. In the UI `paneKey` says what each does; those that act on the page leave the focus in it.

## What the pane does with a page

- **Find** (`browser_find(tab, start | next | previous | stop)`): the engine's own search (`ICoreWebView2Find`), case-insensitive, inside words too, every match marked, without a window of the engine's and without anything put into the page. `find` events say how many there are and which one is marked, and name the text they are of as it was asked for; nothing is said of a search before it has begun, so nothing of the text before is said of the next one. The same text again goes on; an empty one ends it; it ends with its document, not with a move within one. At most 256 characters. PDFs and other documents the engine shows find nothing. A runtime without it (before 139) refuses the call as `browserUnsupported`.
- **Zoom** (`browser_zoom(tab, percent)`, 25 to 500): per identity and site (`ZoomBook`, at most 500 sites, only sizes other than 100 %). A size the host sets lasts through navigations, one of the wheel only for the page, so the host sets that one too; every document gets its site's size when it begins to load, and the site's other open tabs follow a change. A blank page has no site.
- **Context menu** (`windows/menu.rs`): the engine's, from which every item is removed that is not on a fixed list (back, forward, reload, the editing commands, spelling, copy link, copy image and its address, inspect) with the separators that would be left alone; "Open link in new tab" is added on an http or https link the policy lets open, as a tab of the same identity with its opener. A menu that could not be looked through does not show. A page may have its own.
- **Colours** (`browser_set_theme(auto | light | dark)`): pages are asked for the app's colours (Black is dark, Fog is light, System is the system's), and the engine's menus follow. An InPrivate profile takes the value and asks for the system's all the same (runtime 158), so there the tab itself is told (`Emulation.setEmulatedMedia`, the one DevTools method the engine uses; frames of another site keep the system's).
- **Check** (`browser_check(address)`): whether a link may open here, by the policy as it is now; nothing opens.

## Local servers

`browser_local_servers(project?)` lists at most eight servers of the user's projects, as `{port, project}`: the project in view first, then as the projects are listed, then by port. Nothing is contacted to find them, because a server may answer its first visitor only (a sign-in's callback); no name or path of a process crosses IPC, and none is logged.

1. **Who listens:** the system's TCP table, listeners on this machine's own address or on all of them.
2. **What Monolith started:** the processes of each chat's job (without the CLI itself) belong to its project, those of a shell to the project whose folder or worktree holds the folder it started in (`process_ids`).
3. **Other programs of the same user** that name a project: the program's file, or an absolute path in its command line (a word, an option's value, a `file:///` address), lies inside a project's folder or worktree; the longest folder of all wins, and paths compare as the projects do (`path_key`). Read with the limited query right only, once per process.
4. **Left out:** Monolith, its ports and the engine's processes; ports below 1024 but 80; databases, queues and inspectors (1433, 2375, 2376, 3306, 5432, 5672, 6379, 9092, 9229-9239, 11211, 24678, 27017); what belongs to no project. Servers behind Docker or WSL relays belong to none.

## Events

`browser-changed` (app event, to the main window, transient): `{events: EngineEvent[], dropped}`, joined for 50 ms so that a page cannot flood the UI (the latest state per tab, each refusal once, at most 256 refusals and links waiting; `dropped` counts the rest). Questions, the user's chords and Tab out of a page, which a page cannot make, are never left out, nor is where the focus is: the `focused` and `blurred` that wait are joined into as few as leave it where all of them would (one per tab at most, and one more).

| `kind` | Payload |
|---|---|
| `tab` | `tab: TabInfo` (opened or changed): id, identity, opener, local, web (a local page's hosts), url (where it is, not where it is going: `about:blank` until its first page answers), title, loading, canGoBack, canGoForward, error (none for what the user stopped, or replaced by another address), crashed, zoom (percent), ready, document (another number is another document: states between are joined, so a `loading` may never be seen) |
| `closed` | `tab`, `reason`: `host`, `page`, `browserEnded` |
| `refused` | `tab`, `what`, `reason` (a code above, or null), `host` (never a path or query) |
| `accelerator` | `tab`, `chord` |
| `focusLeaves` | `tab`, `forward`: Tab left the page; the UI moves its focus |
| `focused`, `blurred` | `tab`: its page got, or lost, the keyboard focus |
| `find` | `tab`, `text` (as asked; empty: none), `active` (1 is the first, 0 none), `count` |
| `prompt` | `prompt: {id, tab, ask}`; `ask` is `feature`, `dialog` or `download` |
| `promptGone` | `tab`, `prompt`: answered, or its page was left |
| `download` | `download: {id, tab, fileName, received, total, state}` |
| `link` | `tab`, `url`: the user followed a link out of a local page |

`url` and `title` are the page's: cut, without control and bidi characters, and never to be shown as the app's own words. Logs carry tab ids, identity folders and codes only; a refusal kind is logged once per tab.

## IPC

`browser_status`, `browser_open(identity, address?)`, `browser_open_file(root, path)`, `browser_close(tab)`, `browser_navigate(tab, address)`, `browser_history(tab, back|forward|reload|stop)`, `browser_place(rect?, active?, holes)`, `browser_focus(tab?)` (null: the app's own UI), `browser_set_chords(chords)`, `browser_set_theme(scheme)`, `browser_check(address)`, `browser_find(tab, request)`, `browser_zoom(tab, percent)`, `browser_capture(tab)`, `browser_suspend(tab, suspended)`, `browser_dev_tools(tab)`, `browser_download_cancel(id)`, `browser_download_show(id)` (shows it in its folder, never opens it), `browser_sites(identity)`, `browser_local_servers(project?)`, `browser_project_profiles()` (`{project, profile}` for each project with a profile of its own).

With a `BrowserClick` made in the command itself (a source scan checks that these are all): `browser_answer`, `browser_local_web`, `browser_set_settings`, `browser_site_forget`, `browser_clear_data`, `browser_profile_create(label, color)`, `browser_profile_update(id, {label?, color?, keepData?})`, `browser_profile_reorder(ids)`, `browser_profile_remove(id)`, `browser_set_project_profile(project, profile?)`.

Main webview only (app ACL). Errors: `browserGuard`, `browserUnsupported`, `browserRuntimeMissing`, `browserFolderInUse`, `browserFolder`, `browserNotTied`, `browserTampered`, `browserTimeout`, `browserStopped`, `browserDownload`, `browserNotCleared`, `browserNotStored`, `profileGone`, `profileLast`, `profileLabel`, `profileLabelTaken`, `tabLimit`, `noTab`, `noPrompt`, `noDownload`, `browserFailed`, and `blocked<Reason>` for a refused address. A code the UI does not know reads "The browser could not do that."

## MCP route

W5-01 (ADR 0023 "The agent route").

## UI

A `browser` tab of the title bar's strip, per project like every tab (Ctrl+Shift+B, the palette, "Open here" in the link dialog, "Open in browser" for an HTML file). One engine tab each; a tab without a page starts nothing.

- **Bar (46 px,** `BrowserBar.svelte`, docs/design/redesign/browser.md 2.1): back, forward, reload or stop; the address; the page beside the chat (on, off, or why not: the window too narrow, no chat open); whose sign-ins (not for a file); More. Its tooltips open upwards.
- **Address** (`AddressField.svelte`): at rest the mark of the page that is there (encrypted, not encrypted, a certificate that is not valid, this computer, a file; nothing for a page on its way, nor beside typed or refused words, which name another site), which opens the site popover; the site as the engine spells it (punycode) apart from the rest, `http://` only before another site without encryption, a file as its folder and name; at its right end a file's Offline or Web chip, or the mark of what was blocked. Editing: the whole address, selected. Under it a pick list without a first highlight: on a blank tab the projects' servers (read every 2 s while it is on screen, `servers.svelte.ts`), for words the engines while none is set or the one search, for an address on a blank tab the servers that match. Enter goes, or for words that wait for an engine highlights the first one; the first Esc closes the list, the next puts the address back. The rules are `address.svelte.ts`. After going the page takes the keys once it is there, unless the user has put them somewhere in the app meanwhile. A press in the field closes the site popover and goes into it, as Ctrl+L does.
- **Site popover** (`SitePopover.svelte`): the site and how it is connected; what this profile allowed it and blocked for it, with Forget; what the page was refused, by kind, another site's host after it, the reason as the tooltip; for a file what it loads from and wants to load from, "Allow these sites" and "Go offline" (none under a managed policy that keeps files offline).
- **More** (`MoreMenu.svelte`): Find in page, the zoom, which changes the page while the menu stays open, Copy address (a file: Copy path), Open in system browser through the link dialog, Developer tools. On a blank tab every row is off.
- **Find in page** (Ctrl+F, the menu): a strip under the bar, 120 ms after the last key; the count shows once the engine has said it for the text in the strip (nothing before, "No results" only then); Enter and Shift+Enter, F3 and Shift+F3 go on; Esc closes it and gives the page the focus. It opens with what was looked for last, and closes with the document. **Zoom:** Ctrl with plus, minus and 0, and the wheel; plus and minus wherever the layout has them, never on a digit's or a letter's key; the last of several quick steps counts.
- **Identity** (`IdentityMenu.svelte`): chosen per tab from the profiles and Private; another one opens the page again, also one that failed or ended, or that is being opened (it closes as soon as it is there). The chip always has its menu, with "Manage profiles" at its end, and is the same in every state (C5). A profile's mark is a filled circle with its first letter (an AI account's a square, a Git profile's a ring). The tab has a globe, the file mark for an HTML file or the "private" mark, and a dot while its page asks something; no site icon and no profile colour.
- **What is entered** waits while the settings and the profiles are read, and while a page opens; the last entry counts, and Esc drops it. A blank tab shows it in the bar meanwhile.
- **Until its first page answers** a tab is `about:blank` for the engine. The bar, the tab's title and "Copy address" then have the address it opens at (`Page.address`), without a mark of the connection; a pick of another identity, "Reload" and the tab opened again go there (`Page.goal`). Only a tab the user opened that has shown nothing yet lends its blank page an address: a page could write on the blank one it leads to, and on a window it opens. Over a page that is there the bar keeps that page's address until it moves; a pick opens what was entered.
- **What is typed** and not entered belongs to the tab and stays until the page moves, or Esc; while the field has the focus it stays whatever the page does. Entered, it goes when it went nowhere else: nothing, the address the page is at, or an address that opens beside a file. A refused address stays, with its note.
- **Words** that are no address: while the search engine is `ask`, the address list asks which one ("Search with"); nothing is sent before. Words entered elsewhere wait in the address field with the same list. They go when the page moves, with Esc, and when an engine is set elsewhere (on a blank tab they stay in the field).
- **Strips** under the bar take their own height and never lie over the page: Find; one question of the page at a time, the oldest first (`AskStrip.svelte`: a feature with Remember, Block and Allow, which map to the four answers; the page's own dialogs with "Mute this page"; a download, which says when it can run a program); or a refused address or call (`NoteStrip.svelte`, with the system browser for an AI vendor's site); and at most three downloads, the newest first, in whichever browser tab is on screen (`DownloadStrip.svelte`). A yes counts after the strip was on screen for 500 ms and only from the user's own click or key; Esc and Enter outside its buttons do nothing.
- **States** (`PageState.svelte`): Monolith's own words for starting (after 300 ms), a load error with the site's host, a crash, an ended browser, a closed page, a refused first address (an AI vendor's with the system browser), a refused start (every reason of the guard on its own line), twelve pages, a file that is gone, a browser that did not answer. A blank tab shows nothing. The engine's error page is off. No state offers another identity or account.
- **Beside the chat** (redesign/browser.md 2.9): the bar's button, kept with the window's layout (`monolith.layout`), shows the first tab's chat at 42 % of the content column (at least 360 px) on the left of a browser tab, with its header (title, account, menu; no panel buttons) and no right panel; its row is the side bar's selected one. Under 760 px or without a chat the page shows alone and the button says why; the choice stays. A chat picked in the side bar, Search or with Ctrl+J changes the chat beside the page and stays in the split; the chat's tab, New chat and the Inbox show alone, and the browser tab brings the split back.
- **Keys beside a chat** (2.12): the pane's own keys act when they came from the page or are typed in its column (`data-browser-view`), or when the page stands alone; the chat's column keeps its own. The chat's keys act only on a key typed in the chat itself (Stop's Ctrl+. is its view's own handler, `ChatView.svelte`), so nothing typed in the browser's column reaches them; a key that came from a page never matches one of them in the keymap, whatever they are bound to, and a page never hands them over (`engineChords`, refused by `browser_set_chords`). Esc stops a loading page only from its own view, or when nothing has the focus.
- **Focus of the window:** a page that has the keyboard is the user in this window (`win.engineFocused`, from `focused` and `blurred`): the title bar does not dim and the chat beside counts as seen. Notifications ask Windows for the foreground window (`notifications::in_front`), which is the main window while one of its pages has the keyboard.
- **Link dialog** (`LinkDialog.svelte`, 2.10): every external link, with the whole address (`http://` in the colour of attention), Cancel, "System browser" and "Open here". "Open here" waits for `browser_check` and is not offered where the pane would refuse the page (an AI vendor's site, the organization's policy, a port of the app) or has no engine, nor where a page's own menu, note or state asked for the system browser; then "System browser" is the first. A system browser that could not start is a line in the dialog; what it answers after the dialog was cancelled or gave way to another link is nobody's. A link that cannot open at all says why ("This link does not open"). Nothing opens without a click.
- **Storage:** a web page's address and title are never stored by the UI (`storable` in `lib/layout/strip.ts`); an HTML file's tab is a file's and is restored. Reopening a closed tab works within the run. A reload of the window ends the pages it left behind.
- **Settings › Browser** (`components/settings/browser/BrowserPage.svelte`, 2.11): Search ("Search with": Ask, DuckDuckGo, Google, Bing), "Allowed to sites" over all profiles (`SiteRules.svelte`: the site, the feature, "blocked" for a never, Forget; a profile's mark only where several have answers), and "Sends data to Microsoft" (SmartScreen, "Checks the addresses you open"; Protection lists, the runtime's component downloads). The choice changed last says when open pages keep the old one (`status.stale`).
- **Settings › Browser profiles** (`ProfilesPage.svelte`, its own section after Git profiles, 0.1): one row per profile under "Stay signed in": a handle on hover to move it (also with the arrows), the mark, the name ("Default" beside the first unless that is its name), the switch with its tooltip, and Edit, "Clear data…", "Remove…" in its menu. Edit opens the row in its place (`ProfileForm.svelte`): name, colour, Cancel, Save; "Add profile" the same at the foot. Clear and Remove ask first; while they run the row waits. "Manage profiles" in the identity menu opens this section.
- **What could not be done** in either page is said under its row in the colour of errors, not in a notice; a profile that was removed although its folder could not all go has no row any more, so the corner says that. Each card waits for the status (a spinner in a row's control, bars in a list), says when it could not be read with "Try again", which stays with its focus while it asks again, and without the database the profiles and the sites are "Not available without the database". A row waits in its own place, so the row Search lit is the one that gets its control.

The dev mocks (`?devMocks=browser…`, and in the reference's world `ref` the pages of the pictures) put a box over the app where the engine's window would be, with the holes as a clip path, so the holes and the freeze show in `ui-snapshot` (`scripts/ui/browser.mjs`: every browser screen of the reference in both themes, measured). The real engine refuses to start under `MONOLITH_DEV_CDP=1`; live checks drive the app through UI Automation.

## fake-claude

W5-01 (SDK MCP scenario).

## Open questions

- One environment per identity, or one with profiles (memory against separation); refusing vendor requests from pages the user builds: docs/reports/w4-08a.md "Decisions".
- The occasional 5 s first start (the pane says "Starting the browser…").
- Not tried: DPI changes between monitors, IME, screen readers, real Ctrl chords by hand, drag and drop.
- Not built: pop-out, "Proceed" for a self-signed certificate on this machine, basic authentication, ranges for local pages.
