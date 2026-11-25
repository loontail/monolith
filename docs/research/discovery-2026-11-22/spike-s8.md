# Spike S8: the browser pane and the in-band MCP route (W3-10, 2026-11-24)

Measurements for W4-08a (engine), W4-08b (pane and "Open in browser") and W5-01 (agents), as
planned in [browser.md](browser.md) §7 and [roadmap.md](roadmap.md) W3-10. Code and how to run
it: [spikes/browser-pane/](../../../spikes/browser-pane/README.md). Raw results stayed in the
scratch folder. Nothing here comes from user data.

**No real `claude` was started: 0 model turns.** What needs one is in "Needs the real CLI".

## Environment

| | |
|---|---|
| OS, hardware | Windows 11 Pro 10.0.26200; the machine of spike-ide.md; display at 150 % and about 165 Hz |
| **WebView2** | Evergreen Runtime **158.0.4370.33**. The spike-ide runs earlier the same day had 157.0.4341.60: the runtime changed under the app within a day |
| Stack | tauri 2.12.7, wry 0.57.3, webview2-com 0.39.1, windows 0.62 |
| Pages | only 127.0.0.1, `localhost`, `*.localhost` and reserved `*.monolith.test` hosts answered inside the process. A navigation policy cancelled everything else |
| Noise | other agents built in parallel; timings are indicative, ±20 % |

"Pass" needs a control where a negative result could also mean a broken check. Two complete
runs of the final build gave the numbers; where they differ, both are shown. The start times
(2.4), the exclusive folder (2.5), the orphan (3.10) and the WebRTC mitigations (section 6) come
from separate short runs.

## Summary

1. **Option C works.** Own controllers in a child HWND gave a page no Tauri bridge, no app IPC
   and no message to the host (rows 1.1-1.5). Option A is not needed.
2. **Raw CDP is too strong to expose.** `Target.createTarget` opened a page that no host
   window owns. It kept the browser process alive after the app exited, and the next start
   failed (rows 3.9, 3.10). W4-08a needs a kill-on-close job and W5-01 a method allowlist.
3. **A hidden tab cannot be photographed.** With `IsVisible=false`, screenshots never answer
   until the tab is shown. Keeping the controller visible and hiding only its HWND works
   (rows 5.1-5.5). This settles L14's mechanics.
4. **`IsWebMessageEnabled=false` does not remove `chrome.webview`.** The object stays and its
   messages go nowhere. W4-08a's acceptance must test delivery, not absence (row 1.2).
5. **The cookie store is DPAPI only**, with no App-Bound key (row 4.5). Any process of the same
   user can unwrap it.
6. **Local HTML needs our own handler.** WebView2's folder mapping served a hard-linked outside
   file and let the page reach loopback services. Our handler plus a CSP plus a request filter
   stopped all of that except WebRTC, which needs a document-start script (section 6).
7. **The in-band MCP route models cleanly offline** (section 7). Whether the CLI accepts a
   `type:"sdk"` server from a raw client is still open and needs two short turns.

## Results

### 1. Isolation

| # | Check | Result | Evidence |
|---|---|---|---|
| 1.1 | No `__TAURI_INTERNALS__` on a page | **pass** | `__TAURI_INTERNALS__`, `__TAURI__`, `isTauri`, `window.ipc` and `__TAURI_POST_MESSAGE__` are undefined in the top page and in a cross-site frame; no global matches `tauri` or `ipc`. Control: the UI page in the same process has `__TAURI_INTERNALS__`. |
| 1.2 | No `chrome.webview` messaging | **pass on effect, fail as worded** | With `IsWebMessageEnabled=false` and `AreHostObjectsAllowed=false`, `chrome.webview` is still an object, `postMessage` a function that does not throw, and `hostObjects` a function. **0 messages arrived.** Control: the same page with messages on delivered 1. |
| 1.3 | Fetches to the app's hosts and schemes fail | **pass** | `http://ipc.localhost`, `http://tauri.localhost`, `http://asset.localhost`, `ipc://` and `tauri://`: all `Failed to fetch`, in the page and the frame. Nothing listened on port 80, so this is a refused connection and not a block: `*.localhost` goes to loopback port 80. W4-08a must still block these hosts. |
| 1.4 | Navigations to the app's hosts | **pass** | Both gave `net::ERR_CONNECTION_REFUSED`. The app command `spike_ping` was called 0 times in every run. |
| 1.5 | Defaults | **pass** | Geolocation asked the host and was denied (`error 1`). `confirm()` raised `ScriptDialogOpening` and returned `false`. Read-back: web messages, host objects, default dialogs, autofill, password saving and the status bar are off. `browserAcceleratorKeys` is still **on**. |

### 2. Environment, processes and data folder

| # | Check | Result | Evidence |
|---|---|---|---|
| 2.1 | Separate environment and profiles | **pass** | One environment, one browser process, profiles `WV2Profile_acct-a` and `-b`, and an InPrivate one. The main UI has its own browser process and folder. |
| 2.2 | No `--remote-debugging` in command lines | **pass** | None in any process of the pane or of the main UI. **Why the W3-00 guard matters:** with `WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS=--remote-debugging-port=9333` set, a second environment with our own fixed arguments got the port and answered `/json/version` with a WebSocket URL. The guard's rules refused that state and cleared a clean one. |
| 2.3 | The runtime's own requests | **finding** | With only `msSmartScreenProtection` off, a fresh folder received component downloads (`WidevineCdm`, `Trust Protection Lists`, `PKIMetadata`, `CertificateRevocation`, `Subresource Filter`, ...). With `--disable-component-update --disable-background-networking` it received none of them. A single sample of the processes' TCP connections showed 0 outside loopback in both cases, so the sample is not proof of silence. |
| 2.4 | Start time of the first controller | 0.16-0.33 s with the two switches | With plain arguments 4 of 6 starts took 5.2-5.5 s and 2 took 0.16 s. With the switches every start took 0.16-0.33 s (the six option-comparison runs, the two final runs and the full runs between). The cause of the 5 s was not proven. The next two controllers take 70-90 ms together. |
| 2.5 | `ExclusiveUserDataFolderAccess` | **pass** | A second process with the same options got a webview when it was off and `0x8000FFFF` when it was on. Two traps: the environment object is created either way and only the controller fails; and with different options or DPI awareness the error is `0x8007139F`. |
| 2.6 | Crash reports, SSO | not proven | The options were set; `--edge-webview-disable-crash-reporting=1` appears on the pane's command line and not on the main UI's. Reports go to the pane's own folder. No crash was caused. SSO off was not tested. |
| 2.7 | RAM (MB private, sum over processes) | measured | Main UI alone: 172 (one earlier run). Pane, 3 blank tabs: 184-185 (working set 365). One tab on the anim page at 165 Hz plus two idle tabs: 255-260 (the GPU process 115-123 of it). Each further tab with its own site or identity: **+22 to +27**. A new identity costs the same as a new tab. Suspending four tabs with the low target: private 305-307 → 291-300, **working set 597-599 → 446-452**. Tabs of one site can share a renderer. An earlier run with a leaked page (row 3.9) showed 404 and a 237 MB GPU process. |

### 3. CDP without a port

| # | Check | Result | Evidence |
|---|---|---|---|
| 3.1 | Navigate | **pass** | `Page.navigate` plus `NavigationCompleted`: 86-106 ms; `Page.loadEventFired` arrives. |
| 3.2 | Accessibility tree | **pass** | 44 nodes, 17.6 KB of JSON, 6 ms. |
| 3.3 | Click with a hit-test | **pass** | `getContentQuads` → `getNodeForLocation` → `dispatchMouseEvent`: 3 ms and the page counted 1 click. A button under an invisible overlay hit the overlay (`SPAN#shield`) and was refused; 0 clicks. |
| 3.4 | Typing | **pass** | `DOM.focus` + `Input.insertText`. `DOM.describeNode` shows `type=password` and `autocomplete=current-password` without page script. |
| 3.5 | Screenshots | **pass** | PNG 1566×1206 physical px: 109-111 ms for the first, 35-57 ms later, 12-30 KB. JPEG clip at half scale: 10 KB of base64. |
| 3.6 | Console and network events | **pass** | `consoleAPICalled` (log, error, warning, info), `exceptionThrown`, `Log.entryAdded`; requests, responses, finished, failed and `getResponseBody` of `/api/data`. Events carry a session id for child targets. |
| 3.7 | Text without page script; isolated world | **pass**, one caveat | `DOMSnapshot` layout text leaves out `display:none`. It **keeps `aria-hidden` text**, so browser.md §4.4 item 2 needs the accessibility tree for that. Code in an isolated world was unaffected after the page replaced `Array.prototype.map` and `document.querySelector`; the main world was affected. |
| 3.8 | Cross-site frames | **pass** | The frame is absent from the top accessibility tree. With `Target.setAutoAttach {flatten:true}` the event carries a session id, and `CallDevToolsProtocolMethodForSession` reads its tree, clicks (frame coordinates) and evaluates. A click sent from the top target at the frame's offset works too. |
| 3.9 | **What else answers** | **finding** | `Browser.getVersion`, `Target.getTargets` (pages of **all** profiles), `Network.getAllCookies` and `Storage.getCookies` answer from any tab (the jar was empty at that point: whether they cross profiles was not tested); `SystemInfo.getInfo` is refused. **`Target.createTarget` succeeded**, with no `NewWindowRequested`, no navigation event and no owner window; `Target.closeTarget` removes it. |
| 3.10 | **A created page outlives the app** | **finding** | Left open, its browser process was still alive after the app exited in both runs where processes were listed (up to 42 s, when I stopped looking). In all three starts that directly followed such a run, controller creation failed with `0x8000FFFF`; no other start failed. After a failed start the orphan was gone (2 of 2 checked). With the browser process in a kill-on-close job of the host: 0 survivors (2 of 2). `BrowserProcessExited` did not fire within 20 s while such a page was open (2 of 2). |
| 3.11 | **CDP clicks look like the user** | **finding** | The popup click sent by CDP arrived as `IsUserInitiated=true`. Popup, download and permission rules cannot tell agent from user by that flag; they need Monolith's own record of the last agent action. |

### 4. Cookies and storage

| # | Check | Result | Evidence |
|---|---|---|---|
| 4.1 | Host-only or domain | **pass** | `CreateCookie(domain="app.localhost")` is host-only and `".app.localhost"` is a domain cookie. `sub.app.localhost` got only the two domain cookies; `app.localhost` got all four. CDP and the cookie manager report the same dot convention for page-set cookies. This closes browser.md §5.4's `[verify]`. |
| 4.2 | Profiles are separate jars | **pass** | `acct-b` and the InPrivate profile saw none of `acct-a`'s cookies, and a page in `acct-b` sent no `Cookie` header. |
| 4.3 | Clearing one profile | **pass** | `ClearBrowsingData(COOKIES)` on `acct-b` left `acct-a`'s four. |
| 4.4 | InPrivate on disk | **pass, with a correction** | The marker cookie and the visited page are in no file. Control: `acct-a`'s marker is in 1 file and normal profile `b` names the page in 1. **But the profile folder exists**: 110 files, 877 KB. W4-08a's "InPrivate leaves nothing on disk" should read "no browsing data". |
| 4.5 | `Local State` encryption | **DPAPI only** | `os_crypt` holds `encrypted_key` (prefix `DPAPI`) and no `app_bound_encrypted_key`. The same user unwraps the key (32 bytes; only the length was kept). Every row in the cookie database (version 24) is `v10`. Only the spike's own folder was read and no cookie value was decrypted. |
| 4.6 | Localhost OAuth popup | **pass** | `window.open` → `NewWindowRequested` with a deferral → a controller in the same environment and profile (24 ms) → `SetNewWindow` → redirect across sites → `window.opener.postMessage` → `window.close()` → `WindowCloseRequested`. The provider's cookie landed in the opener's profile. |

### 5. Rendering, airspace and focus

Page: an animation counter. Two states were proven independently: `IsIconic` was true while
minimized, and the screen pixel over the pane was the cover's grey while occluded. The other
states rest on the call that set them.

| # | State of the tab | `visibilityState` | rAF/s | CDP screenshot | `CapturePreview` | CDP click |
|---|---|---|---|---|---|---|
| 5.1 | shown | visible | 160-166 | 37-49 ms | 36-44 ms | works |
| 5.2 | controller `IsVisible=false` | hidden | 0 (timers 1-2/s) | **no answer** (4 s) | **no answer** (4 s) | works |
| 5.3 | container HWND hidden, controller visible | visible | 165 | 44 ms | 46-51 ms | works |
| 5.4 | container moved off the window | visible | 165-167 | 35-43 ms | 37-50 ms | works |
| 5.5 | under another visible tab | visible | 163-165 | 40-42 ms | 39-52 ms | works |
| 5.6 | window covered by a topmost window | visible | 165-166 | 41-42 ms | 35-58 ms | works |
| 5.7 | main window minimized | visible | 167 | 36-57 ms | 39-43 ms | works |
| 5.8 | suspended (`TrySuspend` ok) | | timers 0 in 3 s | not tried | not tried | not tried |

- Two consequences of 5.6 and 5.7: the runtime does not throttle by itself here, so the host
  must hide tabs on minimize; and an unseen pane stays fully drivable.
- A screenshot asked while hidden answered when the tab was shown again (2.0 s later).
- `Runtime.evaluate` on a suspended tab still answered (`1 + 1`) and the tab stayed suspended.

| # | Check | Result | Evidence |
|---|---|---|---|
| 5.9 | Airspace | **confirmed** | With a UI overlay over the live pane, the screen pixel stayed the pane's green. |
| 5.10 | Freeze-frame | **pass** | `CapturePreview` (37-42 ms) → `<img>` in the UI → hide the HWND: 64-70 ms in all. The overlay pixel became magenta and the rest of the pane stayed green. Back to live: 3 ms to issue, live after 0.5 s. |
| 5.11 | Focus | **pass** | `MoveFocus(PROGRAMMATIC)` raised `GotFocus` and `document.hasFocus()` was true. |
| 5.12 | Accelerators | **pass for keys sent to the pane's window** | Keys posted to the pane's own Chromium window raised `AcceleratorKeyPressed`. With `Handled=true` (F6) the page got no `keydown`; without it (Escape, F9) it did. **Keys sent by CDP never raise it**, so an agent cannot trigger Monolith's chords. Chords with Ctrl or Shift were not sent: that needs real keyboard input. |
| 5.13 | Leaving the page by Tab | **finding** | A CDP Tab from the last field raised `MoveFocusRequested`. The host must ignore it when an agent caused it, or the agent moves focus into Monolith's UI. |
| 5.14 | A hole in the pane's window (2026-11-25, BR-2; `S8_RUN=cutouts`) | **pass** | `SetWindowRgn` on the container without a 330x185 CSS px rounded rectangle, 150 % DPI, 165 Hz, the same runtime. Inside the hole: the UI's overlay on the screen and the topmost window there is not the pane's, up to 3 px from each edge; 3 px outside and in its rounded corners: the page. rAF 165/s with and without it, set in 2.5 ms. A resized pane keeps the region in its own coordinates until it is set again. 20 times open and closed: the overlay showed 20 times, the page came back 20 times, and 1194 samples of two points outside the hole never had another colour. Control: without the hole the overlay is not visible. |

## 6. "Open in browser" for local HTML (for W4-08b)

A hostile page opened from `site-a` tried to leave its folder, read `site-b`, and reach
services. `site-a` held a junction and a hard link to files outside; a file symlink could not
be created without Developer Mode. Control: Rust reads the secret through the junction.

| What the page tried | Folder mapping (`DENY_CORS`) | Own handler | + filter on `*` | + CSP | + both |
|---|---|---|---|---|---|
| `..`, `%2e%2e`, `..%2f`, `..%5c`, `..\` | no | no | no | no | no |
| absolute drive path, `\\?\`, UNC path | no | no | no | no | no |
| junction to outside | no | no (404) | no | no | no |
| **hard link to an outside file** | **read** | no (404) | no | no | no |
| `index.html::$DATA`, `index.html.` | served (a name check would miss them) | no (404) | no | no | no |
| `fetch('file:///…')` | no | no | no | no | no |
| read another folder's page (CORS, or its DOM in a frame) | no | no | no | no | no |
| request to another folder, opaque | sent | sent | sent | no | no |
| `fetch`, `POST`, image or beacon to 127.0.0.1 | **arrives** (cannot be read) | **arrives** | no | no | no |
| WebSocket to 127.0.0.1 | **arrives** | **arrives** | **arrives** | no | no |
| WebRTC (STUN packet to a loopback UDP socket) | **arrives** | **arrives** | **arrives** | **arrives** | **arrives** |
| page navigates itself to 127.0.0.1 | **arrives** | **arrives** | no | **arrives** | no |

- **Origin.** Each folder host is its own `https://` origin: a secure context with its own
  local storage and cookies. Two folders cannot read each other.
- **`file://`.** WebView2 raises `NavigationStarting` for a `file:` navigation and loads it
  unless the host cancels it. The policy must keep cancelling it.
- **No permission prompt** appeared for loopback requests. Do not count on one.
- **WebRTC.** `webrtc 'block'` in the CSP and
  `--force-webrtc-ip-handling-policy=disable_non_proxied_udp` had **no effect**. A
  document-start script that deletes `RTCPeerConnection` worked, also in fresh `about:blank`
  and `srcdoc` frames read at once (2 of 2 runs).
- **Not tested:** file symlinks, 8.3 names, a mapped folder that is itself a link, swaps
  between check and open, service workers, downloads, and loads the runtime makes by itself
  (`dns-prefetch`, `preconnect`).

**Recommendation.** Serve local pages with our own `WebResourceRequested` handler, never with
`SetVirtualHostNameToFolderMapping` (no headers, no per-file check, hard links served) and
never with `file://`.

1. **Host:** one synthetic `https://<random>.monolith.test` host per opened folder and run. A
   random name keeps storage from carrying over. `.test` is reserved and never resolves.
2. **Files:** reuse `monolith-workspace::guard` (ADR 0012), read-only, GET and HEAD only. Its
   deny list, link walk, hard-link rule and handle-based read already cover this table and the
   cases not tested here. Add `nosniff`, `no-store` and
   `Cross-Origin-Resource-Policy: same-origin`.
3. **CSP** on every response: everything `'self'` (`data:` and `blob:` for media),
   `connect-src 'self'`, `frame-src 'self'`, `form-action 'none'`, `object-src 'none'`,
   `base-uri 'none'`. Scripts stay on: that is the difference from W4-01's static preview.
4. **Filter on `*`** for the tab: refuse every request outside its own host. The CSP and the
   filter are both needed: the CSP stops WebSocket, the filter stops navigations.
5. **Navigation policy** for the tab: cancel everything outside its host, and offer links as
   "Open in a normal tab". Deny new windows, downloads and all permissions.
6. **Document-start script** that removes `RTCPeerConnection` and `webkitRTCPeerConnection`.
7. **Profile:** a dedicated InPrivate profile, so a local page never sees an identity's cookies.
8. **Remote resources off by default.** "Load from the web" reopens the page with its own
   normal tab policy, after a click that names the hosts.

## 7. The in-band MCP route, offline

`fake-cli` plays the CLI side in an **assumed** order: `tool_use`, then `can_use_tool`, then
`tools/call` in an `mcp_message`. It is not Claude Code, so this shows that our side works, not
that the CLI does this.

| # | Check | Result |
|---|---|---|
| 7.1 | Handshake: `initialize`, `notifications/initialized`, `tools/list` | **works** in the model; 6 tools |
| 7.2 | Navigate, snapshot, click, screenshot, console, end to end | **works**: 31 / 3-4 / 4 / 51-55 / 0-1 ms host time; the screenshot is 33 KB of base64 |
| 7.3 | A slow call blocks nothing | **pass**: `tools/list` answered in 0 ms while `wait_for` ran for 1.4-1.5 s |
| 7.4 | Cancellation | **works** in the model: 2-3 ms after `notifications/cancelled` the call ended with `-32800` |
| 7.5 | A client that skips `can_use_tool` | **pass**: `https://example.com/`, `http://tauri.localhost/` and a `file:` URL were refused by our own gate before any navigation |
| 7.6 | Unknown tool or stale ref | `-32602` / an `isError` result |
| 7.7 | Correlation without a tool-use id | **pass** in the model: 12 of 12, two identical parallel calls included (same name and arguments, oldest first) |

Design notes for W5-01:

- One reader of stdout, one writer of stdin, one task per call. The product refuses
  `mcp_message` today (`structured/control.rs`, "Monolith does not serve").
- The gate runs in the tool, not in the permission answer, so it holds on both routes.
- In the model the host answered `can_use_tool` for local pages by itself. That stands in for
  the user's click. The product must not do it (C4, C11).

## Needs the real CLI

Not run. Budget: 2 short haiku turns; items R1 and R2 need none.

| # | Question | Steps |
|---|---|---|
| R1 | Does the CLI accept `type:"sdk"` from a raw client? | Start a session through `clean-env.ps1 -ProfileId <dev-id> -Harness`, cwd under `scratch\`, with `-p --input-format stream-json --output-format stream-json --verbose --permission-prompt-tool stdio --model haiku --strict-mcp-config --mcp-config <json>`, where the JSON holds `{"type":"sdk","name":"monolith-browser","timeout":900000}`. Send `initialize` and no user message. Expect `mcp_message` `initialize` and `tools/list`; send `mcp_status` and record the server's status. |
| R2 | Is `initialize.sdkMcpServers` needed, instead or as well? | R1 three times: the flag only, the field only, both. Also `sdkMcpServerManifests` (capability `sdk_mcp_manifests`). |
| R3 | Order of `tools/list`, `can_use_tool`, `tools/call`; contents of `_meta` | **Turn 1**: ask to open the spike's `ax.html` with the browser tool and click Save. Record the wire log. Does `tools/call` carry a tool-use id? What does `can_use_tool.mcp_server` hold? |
| R4 | `timeout` and `tools` policy | In turn 1's config: `"tools":[{"name":"browser_click","permission_policy":"always_ask"}]` and an allow rule for the server. Does `can_use_tool` still arrive? Is a call that waits 70 s (longer than the default) kept? |
| R5 | Cancellation | **Turn 2**: a long `browser_wait_for`, then `interrupt`. Is it `notifications/cancelled`, `control_cancel_request` or nothing, and does the CLI want an answer? |
| R6 | `tools/list_changed` from the host | In turn 2's session: send the notification, record whether `tools/list` follows and which wire shape works. |
| R7 | Large results | In turn 1: a 33 KB image block and a `structuredContent`; see both in `tool_use_result`. |
| R8 | Managed policy | A `managed-mcp.json` fixture needs administrator rights: ask first, or use a VM. |

The harness is `spikes/browser-pane`: `src/mcp.rs` needs the command above instead of
`fake-cli`, plus **Allow and Deny buttons in the spike's window**. With a real CLI the answer
must come from the user. The wire log (`out\mcp-wire.ndjson`) is ready. If R1 fails, W5-01
takes the relay fallback; sections 1-6 do not change.

## macOS and Linux

Desk notes from the platform APIs and wry 0.57.3's sources; nothing was run.

| Feature | macOS (WKWebView) | Linux (WebKitGTK) |
|---|---|---|
| Own pane in the window | An `NSView` beside the UI. It composites normally: no airspace, so no freeze-frame | A GTK widget: no airspace. Wayland and X11 differ for pop-out |
| Profiles, InPrivate | `WKWebsiteDataStore(forIdentifier:)` (macOS 14+; wry uses it) and `nonPersistent()` | A website data manager per folder, and an ephemeral one (wry has both) |
| CDP | **None**, and no public in-process protocol (`isInspectable` only opens Web Inspector) | **None**. WebDriver automation through a separate program |
| Accessibility tree, refs | No API for the page tree; a fixed script in a `WKContentWorld` | The same, in a named script world |
| Click and type | No trusted input API; view events need a visible window, DOM events are `isTrusted=false` | The same, or WebDriver |
| Screenshot | `takeSnapshot` | `get_snapshot` |
| Console, network | Page hooks only; no bodies | Page hooks; load events; no CDP-style log |
| Cookies | `WKHTTPCookieStore`; no same-user DPAPI-style store | Cookie manager per data manager; SQLite or text store, not encrypted |
| Local HTML | Scheme handlers for **custom** schemes only (not https); rule lists block requests | Custom URI schemes; content filters |
| Popup with opener | `createWebViewWith` must use the given configuration | The `create` signal must return a related view |
| Hidden tab | Throttled when not visible; to be measured | To be measured |
| In-band MCP route | Unchanged: no platform code | Unchanged |

**Hide the engine from the start: yes.** A `BrowserEngine` trait in `monolith-browser` with
tab, identity, navigation-policy and capture calls, plus **capability flags** (`trustedInput`,
`axTree`, `networkLog`, `responseBodies`, `isolatedWorld`). The MCP tools call neutral
operations (snapshot, click a ref, type, screenshot, console). CDP JSON stays inside the
Windows implementation. A tool whose flag is off is not listed. This costs little now and
avoids a rewrite, but agent control on WebKit will be weaker, not equal.

**One engine everywhere** means shipping Chromium, in practice CEF:

| | Cost |
|---|---|
| Gain | The same engine and the same in-process CDP on all three platforms |
| Size | Roughly 200 MB or more unpacked per platform (about 100 MB compressed), against 0 for WebView2 today |
| Licence | CEF is BSD-3 plus Chromium's third-party notices: compatible, with a long notice file. H.264 and AAC are not in the standard builds |
| Updates | **The real cost.** Chromium gets security fixes every week or two. Today Microsoft ships them. With CEF Monolith must, and C12 allows no update check without opt-in |
| Platform work | macOS needs helper bundles with signing and notarization. Tauri's own CEF work exists upstream; its maturity was not checked |

Recommendation: do not ship CEF now. Keep the trait, so a CEF implementation can be added for
macOS and Linux if WebKit's limits prove unacceptable.

## Recommendations

### W4-08a (engine)

1. **Accept option C.** The main-thread model of `pane.rs` worked without pumping messages:
   COM objects stay in a thread-local, work is posted, results come back through channels.
2. **Call W3-00's guard right before creating the environment**, off the UI thread, and keep
   the fixed arguments in code.
3. **Put the browser process in a kill-on-close job** once its pid is known (row 3.10). Treat
   `0x8000FFFF` at the first controller as "the folder is in use": show it, never retry alone.
4. **Arguments:** `--disable-features=msSmartScreenProtection` (D4) and, if the user agrees,
   `--disable-component-update --disable-background-networking` (decision 3).
5. **Give every CDP and capture call a deadline.** A hidden tab never answers, and the pending
   call completes later.
6. **Visibility:** hide tabs on minimize yourself (row 5.7). For an agent's tab, keep the
   controller visible and hide or move only the container (rows 5.3-5.5), only while needed.
7. **Block `tauri.`, `ipc.`, `asset.`, `monolith-fs.` and `monolith-view.localhost`** in
   `NavigationStarting`, `FrameNavigationStarting` and a request filter. `*.localhost` reaches
   port 80 on loopback.
8. **Turn off `AreBrowserAcceleratorKeysEnabled`** and forward chords from
   `AcceleratorKeyPressed`.
9. **Reword two acceptance lines:** "no page reaches IPC and no web message is delivered"
   (row 1.2) and "InPrivate leaves no browsing data" (row 4.4).
10. **Say in Settings** that kept cookies are readable by any program of the same Windows user.
11. **Left for W4-08a:** DPI changes, dragging between monitors, screen readers, IME, touch,
    pop-out (`put_ParentWindow`), real Ctrl chords and dark mode.

### W4-08b (pane)

12. "Open in browser" as in section 6. W4-01 keeps the scripts-off preview.
13. **Freeze only for overlays that intersect the pane.** It costs about 70 ms, so do it on
    open; a tooltip should avoid the pane's rectangle instead.
14. **Popups** as in row 4.6, always in the opener's profile, with a visible origin.
15. **Memory:** plan for about 185 MB with three blank tabs and 22-27 MB per extra tab.
    Suspension mostly frees working set.

### W5-01 (agents)

16. **Allowlist CDP methods in one place.** Never reach `Target.*` (except `setAutoAttach` with
    `flatten`), `Browser.*`, `Storage.*`, `Network.*Cookie*`, `Network.getAllCookies`, `Fetch.*`
    or `Page.setDownloadBehavior`. No tool takes a method name.
17. **Record the last agent action per tab** and use it for popups, downloads and permissions:
    `IsUserInitiated` is true for CDP clicks (row 3.11).
18. **Ignore `MoveFocusRequested` after an agent key** (row 5.13).
19. **Snapshots from the accessibility tree**, not layout text, so `aria-hidden` text drops out.
20. **Cross-site frames:** `setAutoAttach`, one session per frame, refs carry the session.
21. **Run R1-R7 first**, then choose between the in-band route and the relay.

## Threat rows proposed (from T33)

Text only; ADR 0003 is unchanged. T19 (pages reach Monolith) and T20-T21 (debugging, guard)
already exist: this spike confirms their mitigations (rows 1.1-1.5, 2.2). T17-T24 of
browser.md §4.7 are renumbered here.

| # | Threat | Mitigations | Residual risk |
|---|---|---|---|
| T33 | Page text steers the agent | browser.md §4.4; the origin in every result; text from the accessibility tree (row 3.7) | The model's judgement |
| T34 | Data leaves through navigation, typing or uploads | Approval per origin with the full URL; a secret check; upload cards | An approved origin can carry data |
| T35 | CDP reaches beyond the tab: it creates pages, lists other profiles' pages, reads cookies (row 3.9) | One allowlist in Rust; no tool with a method name; no raw CDP | A method on the list that gains power in a later runtime |
| T36 | A page without an owner keeps the browser alive after exit and locks the profile (row 3.10) | Kill-on-close job; `Target.createTarget` unreachable; a clear error instead of a retry | The job call fails: the app then refuses to start the pane |
| T37 | The cookie store is stolen by a same-user process (row 4.5) | Folder DACL and deny rules, exclusive folder, "this session only", text in Settings | Same-user DPAPI and memory reads stay possible |
| T38 | Vendor credentials in the pane | Vendor hosts cancelled in every navigation event; vendor cookies never imported; no cookie tools | None known |
| T39 | Agent input passes as the user: popups, downloads, permissions, focus (rows 3.11, 5.13) | Monolith's own record of agent actions; permissions denied by default; focus requests after agent keys ignored; CDP keys cannot raise accelerators (row 5.12) | Actions the user approved |
| T40 | Local services attacked through the agent or a page | Approval for other loopback and private ranges; Monolith ports and app hosts blocked; no reliance on a browser prompt | A wrong approval |
| T41 | A local HTML page reads outside its folder, another folder, or reaches services (section 6) | The workspace guard, its own origin and InPrivate profile, CSP, request filter, navigation policy, WebRTC removed at document start | WebRTC depends on one script; runtime prefetches not tested; check-then-open window of the guard (T18) |
| T42 | The runtime's own traffic leaves the machine (row 2.3) | Two switches if the user chooses; SmartScreen per D4; disclosed in Settings | Other services of the runtime; with the switches, older certificate and tracking lists |
| T43 | The in-band MCP route is used to approve, or a client skips the CLI's question | The gate inside every tool; approvals only from UI commands; `mcp_call` never used | The CLI's side is undocumented (R1-R8) |
| T44 | A page imitates Monolith, or a frozen picture hides a live change | Origin and state in the UI's own header, outside the pane; the freeze ends with the overlay | Users who do not read the header |
| T45 | Runtime updates change behaviour under the app (157 → 158 in one day) | These checks as tests in W4-08a; the spike kept for re-runs | A change between two releases |

## ADR draft (proposed)

For `docs/adr/` at the merge, where the lead assigns the number. It amends brief §7, §9.3 and
§9.6 as browser.md §4.8 proposes.

> **Browser embedding and the in-band MCP route.** Status: proposed, W3-10; to be accepted by
> W4-08a.
>
> *Context.* The pane shows untrusted pages next to the privileged UI and is driven by agents.
> L13 asked S8 to confirm the embedding and the agent route.
>
> *Options.* A: Tauri child webview. B: a separate Tauri window. C: own WebView2 controllers in
> a child HWND. D: a bundled Chromium (CEF).
>
> *Decision.* C, behind a platform-neutral `BrowserEngine` trait. Own environment under
> `browser\wv2\`, one profile per identity, InPrivate for "this session only". The browser
> process is tied to the app by a kill-on-close job. CDP only in-process, through a method
> allowlist. Local HTML through our own guarded handler. Agents use an in-band `type:"sdk"` MCP
> server if R1 shows that it works from a raw client, else the relay of brief §9.3; the gates
> are in the tools on both routes.
>
> *Consequences.* Good: no Tauri bridge in the pane; profiles and environment options; no port.
> Bad: airspace needs a freeze-frame; we own focus, DPI and lifecycle; WebKit platforms get
> weaker agent control.
>
> *Confirmation.* The rows of this spike become W4-08a's tests; R1-R8 before W5-01.

## Decisions needed

| # | Decision | Recommendation |
|---|---|---|
| 1 | Option C and the ADR draft; file it under `docs/adr/` | Yes, accept in W4-08a |
| 2 | The 2 haiku turns for R1-R7, and who runs them | Run before W5-01; W4-08a does not need them |
| 3 | The two network switches. They stop the runtime's component downloads (C12) but also its certificate-revocation, certificate-transparency and tracking-prevention lists | Ask the user. Suggested: on by default, with the trade-off in Settings |
| 4 | A hidden agent tab may keep rendering (L14) | Only on session-local origins, only while a tool needs it, shown in Activity |
| 5 | "Open in browser" is offline by default | Yes, with a per-page "Load from the web" |

## Not verified, and why

- **One machine, one runtime.** Other GPUs, remote desktop, several monitors, 60 Hz and other
  runtime versions were not tried.
- **Real keyboard and mouse.** The spike never took the foreground and never used `SendInput`,
  so as not to disturb the user. Ctrl and Shift chords, IME, clicks by hand and Tab from the UI
  into the pane are open.
- **Registry policy overrides.** The guard read them (none set). None was written, so the
  registry path of T21 was not exercised here.
- **Real sites.** No internet page was loaded: Google sign-in refusals, large pages,
  SmartScreen and real dev servers are open.
- **RAM** is one sample per state after 1.5 s; the GPU process varied most.
- **Start time** of 5 s without the switches: cause not proven.
- **Not built:** downloads, context menu, certificate errors, basic auth, external schemes,
  favicon, devtools window, `Profile8::Delete`, partitioned cookies.
