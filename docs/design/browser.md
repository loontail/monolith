# Browser: the pane, its identities and tools for agents

Date: 2026-11-24. Status: the engine is built (W4-08a); the pane's UI is W4-08b, agent tools W5-01 and W5-02, cookies W5-03. Decision record: ADR 0023. Threats: ADR 0003 T19-T21, T23, T33-T45. Measurements: `docs/research/discovery-2026-11-22/spike-s8.md`. Research: `browser.md` beside it.

New events of this area are documented here, not in `chat-structured.md` §2.

## Pieces

| Piece | Where | What |
|---|---|---|
| Engine trait, capability flags, errors, events | `crates/dardanus-browser/src/engine.rs` | `BrowserEngine`; nothing platform-specific |
| Windows engine | `src/windows/` (`mod`, `tab`, `process`, `args`, `com`) | own WebView2 controllers; every WebView2 and Win32 call of the pane |
| Other platforms | `src/unsupported.rs` | refuses (`Unsupported`), all capabilities off |
| URL policy | `src/policy.rs` | what loads at all |
| Request guard | `src/guard.rs` | filter patterns and resolver rules made from the policy |
| Site approvals | `src/approvals.rs` | the data model for agents |
| Local pages | `src/local.rs` | host, CSP, start script |
| Identities, data | `src/identity.rs`, `src/data.rs` | folders, wiping |
| Proofs | `src/grant.rs` | `EnvironmentCleared`, `BrowserClick` |
| Host | `apps/desktop/src-tauri/src/browser/` | guard, ports, managed policy, retention, IPC, local files, events |
| Dev pane | `apps/desktop/src/lib/dev/BrowserDevPane.svelte` | development builds with `VITE_DEV_BROWSER` set (`apps/desktop/.env.local`): `1` shows it, an address also opens it; `VITE_DEV_BROWSER_LOCAL=<folder>\|<html file>` opens a local page. Replaced by W4-08b |

## Start

Nothing runs before `browser_open` or `browser_open_file`. Every open, in this order:

1. the start sweep of the data folders has run;
2. `webview_env::check_secondary_environment()`; on a refusal the error is `browserGuard` with every reason, and nothing is created;
3. the engine: the folder is created (refused when it is a link), the first tab of an identity starts its environment with fixed arguments, exclusive folder access, no sign-in with the Windows account, local crash dumps, no extensions, tracking prevention;
4. the environment must use the folder it was asked to use (`browserTampered` otherwise);
5. the browser process and its helpers join a kill-on-close job (`browserNotTied` otherwise), and its command line must carry no debugging switch (`browserTampered`, and the process is ended);
6. settings, event handlers and the request filter; a missing interface fails the tab;
7. only then the first navigation.

A folder another process holds is `browserFolderInUse`: shown, never retried. Every call has a deadline (60 s to open, 10 s, 5 s for a picture) and must come off the UI thread. The first tab of an identity usually takes 0.2 to 0.8 s and sometimes about 5 s (as in S8 2.4; the cause is in the runtime and unknown); the UI does not wait for it.

## Identities

| Identity | Folder in `<DARDANUS_HOME>\browser\` | Data |
|---|---|---|
| `{kind:"account", id}` | `acct-<profile id>` | a normal profile; emptied at exit and at start unless kept |
| `{kind:"clean"}` | `clean` | InPrivate |
| `{kind:"localPages"}` | `local` | InPrivate, offline; never offered, opened by `browser_open_file` only |

- Each identity has its own folder, environment and process tree. With one tab: 6 processes, 177-188 MB private, about 21 MB of components on disk (local pages: none).
- "Keep cookies after Dardanus closes" is `IdentityPrefs.keepData`, off by default, stored as the setting `browser.identity.<folder>`; changing it takes a `BrowserClick` (`BrowserState::set_prefs`, W4-08b's caller). A removed account keeps nothing. Without the database the choice is unknown and account folders are left alone.
- SmartScreen is the setting `browser.smartScreen` (off); it applies when an identity's environment starts. Asking for it is W4-08b.
- **Wiping** deletes everything in the folder except the runtime's components (`data::COMPONENTS`). A name the list does not know is deleted. Links are removed, never followed.
- **Exit.** The window's close (or the app's exit) closes the tabs, gives kept identities up to 3 s to write, ends the others at once, then wipes. What is still held is wiped at the next start.

## URL policy

`UrlPolicy::check(address, kind, scope)` for `Page`, `Frame`, `NewWindow` and `Resource`:

| Refused | Code | For |
|---|---|---|
| Anthropic and OpenAI hosts and subdomains (`VENDOR_HOSTS`, the list the downloads refuse) | `vendor` | everyone, always |
| `tauri.`, `ipc.`, `asset.`, `dardanus-fs.`, `dardanus-view.localhost`, their subdomains, any `dardanus-*.localhost` | `appHost` | everyone, always |
| the app's ports on any host: the bridge; in development builds the dev server and the next port (HMR) | `appPort` | everyone, always |
| schemes other than http and https (`about:blank`, `about:srcdoc`; `data:` and `blob:` below the top level) | `scheme` | everyone, always |
| a user name or password in the address | `credentials` | everyone, always |
| a local page's host from elsewhere; anything but its own host from a local page | `localPage`, `offline` | everyone, always |
| private and public hosts in pages, frames and new windows, while `disableBrowserExternalNavigation` is `true` | `managed` | everyone |

- Classes: `loopback` (`localhost`, `*.localhost`, 127/8, `::1`, `0.0.0.0`, mapped and NAT64 forms), `private` (RFC 1918, link-local, 100.64/10, unique local, `.local`, `.internal`, `.home.arpa`, `.lan`, single labels), `external`.
- `parse_address` turns what the user typed into an address: http for loopback and private hosts, https otherwise, never a search. Invisible characters are refused.
- The engine navigates in one place, which asks the policy: a `javascript:` address runs in the page without any navigation event. `view-source:` is refused there too; past it, the event names the address inside, which is judged.
- The managed policy and the app's ports are read again before every open and navigation.

### Request guard

1. **Filter.** Patterns for what may be refused (a local page: `*`), for every request source (documents, dedicated, shared and service workers). A refused request gets a 403 and never leaves.
2. **Resolver rules.** The same hosts and ports do not resolve in the environment (`--host-resolver-rules`); for local pages nothing resolves. This stops WebSockets, redirects inside a subresource, preconnects and workers. It does not apply to hosts a system proxy handles; the filter does.

Both layers are needed, and the live tests fail without either.

### What a page asks for

Permissions, downloads, saving, certificate errors, client certificates, basic authentication, external programs, notifications and screen capture: refused and reported. `alert`, `confirm` and `prompt` close unaccepted; `beforeunload` is accepted, so a page cannot hold a tab. A new window opens as a tab of the same identity (with its opener) only when the user caused it and the tab is not a local page. At most 12 tabs. W4-08b puts what the user may allow into the pane's UI; W5-01 first records agent actions, because a CDP click looks like the user's (S8 3.11).

## Local pages

`browser_open_file(root, path)`: an `.html`, `.htm` or `.xhtml` file of a workspace root. Its folder and the folders below are served read-only through the workspace guard (ADR 0012) on `https://<32 hex>.dardanus.test`, one host per folder and run, GET and HEAD, at most 32 MiB a file, scripts and styles with their real types. Headers: `local::CSP` (everything from the own origin, `connect-src 'self'`, no forms, no plugins), a permissions policy, `nosniff`, `no-store`, same-origin resource and opener policies. WebRTC and WebTransport are removed at document start. A picked file serves itself only. Ranges, video and PDF, "Load from the web" and the menu entry are W4-08b.

## Site approvals (agents; data model)

`ApprovalBook::access(policy, request)`:

1. the URL policy refuses: `Blocked`, whatever was approved;
2. a blank page, a local page or the chat's own ports: `SessionLocal`;
3. `browserExternalPageTools: "disabled"` and the host is not loopback: `Blocked(managed)`;
4. an approval of the same identity and origin, with this scope or wider, that is `always` or this chat's: `Approved` (acting while the pane is hidden needs `whileHidden`, else `PaneHidden`);
5. otherwise `NeedsApproval {origin, class, scope}`: a card.

The permission mode is not an input (D4). Scope: `read` or `act`. Lifetime: `once`, `chat`, `always`. `grant` and `revoke` take a `BrowserClick`; today no command makes one (a source scan checks it). `with_stored` takes `always` rows only; the table, the cards and Settings are W5-02. Wildcards (`*.domain`) are not in the model.

## Placing

`browser_place(rect, active)` in CSS pixels, cut to the window. Each tab is a child window of the main window above the main webview. A hidden tab hides only its window and keeps rendering (S8 5.3); `suspend` pauses one (W4-08b). On minimize every controller is turned off and back on. The pane covers whatever the UI draws in its rectangle: W4-08b freezes it with `capture` under overlays, and must hide it (`browser_place(null, null)`) when it leaves the screen.

Chords the app keeps while a page has the focus are `app_chords()` (a test compares them with `lib/keys.ts`); the engine's own accelerators are off.

## Events

`browser-changed` (app event, to the main window, transient): `{events: EngineEvent[], dropped}`, joined for 50 ms so that a page cannot flood the UI (the latest state per tab, each refusal once, at most 256 waiting; `dropped` counts the rest).

| `kind` | Payload |
|---|---|
| `tab` | `tab: TabInfo` (opened or changed): id, identity, opener, local, url, title, loading, canGoBack, canGoForward, error, crashed |
| `closed` | `tab`, `reason`: `host`, `page`, `browserEnded` |
| `refused` | `tab`, `what`, `reason` (a code above, or null), `host` (never a path or query) |
| `accelerator` | `tab`, `chord` |
| `focusLeaves` | `tab`, `forward`: Tab left the page; the UI moves its focus |
| `focused` | `tab` |

`url` and `title` are the page's: cut, without control and bidi characters, and never to be shown as the app's own words. Logs carry tab ids, identity folders and codes only; a refusal kind is logged once per tab.

## IPC

`browser_status`, `browser_open(identity, address?)`, `browser_open_file(root, path)`, `browser_close(tab)`, `browser_navigate(tab, address)`, `browser_history(tab, back|forward|reload|stop)`, `browser_place(rect?, active?)`, `browser_focus(tab)`. Main webview only (app ACL). Errors: `browserGuard`, `browserUnsupported`, `browserRuntimeMissing`, `browserFolderInUse`, `browserFolder`, `browserNotTied`, `browserTampered`, `browserTimeout`, `browserStopped`, `tabLimit`, `noTab`, `browserFailed`, and `blocked<Reason>` for a refused address.

Not yet commands: `capture`, `suspend`, `stop_identity`, `set_prefs`, deleting an identity (`data::delete`).

## MCP route

W5-01 (ADR 0023 "The agent route").

## UI

W4-08b. Development builds have the dev pane above.

## fake-claude

W5-01 (SDK MCP scenario).

## Open questions

- One environment per identity, or one with profiles (memory against separation); refusing vendor requests from pages the user builds: docs/reports/w4-08a.md "Decisions".
- The occasional 5 s first start.
- DPI changes between monitors, IME, screen readers, real Ctrl chords by hand, downloads and drag and drop: W4-08b.
