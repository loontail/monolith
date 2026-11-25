# browser-pane spike (W3-10: S8)

Throwaway measurements for the browser pane (W4-08a, W4-08b) and the agent route (W5-01).
Nothing here is product code. Results, recommendations and the proposed ADR:
[docs/research/discovery-2026-11-22/spike-s8.md](../../docs/research/discovery-2026-11-22/spike-s8.md).

- **The pane** (Tauri 2.12.7, installed WebView2): own WebView2 controllers in a child HWND of
  the main window, in an environment with its own data folder and one profile per identity.
- **Agent control**: CDP through `CallDevToolsProtocolMethod` and `…ForSession`. No port.
- **The in-band MCP route, offline**: `mcp_message` control requests from `fake-cli` (a
  stand-in, not Claude Code) answered by a `monolith-browser` server that drives the pane.
- **Local HTML**: a mapped folder against our own request handler.

It is a standalone Cargo project (its own empty `[workspace]`), outside the main workspace and
the pnpm workspace. It needs no npm packages.

## Layout

| Path | What |
|---|---|
| `src/main.rs` | the Tauri shell and shared state; `spike_ping` counts IPC that reaches Rust |
| `src/pane.rs` | the container HWND, environment, controllers, settings, events, cookies, capture; every COM object stays on the main thread |
| `src/cdp.rs` | CDP calls and events, with a deadline on every call |
| `src/runner.rs` | the checks, in order; writes the results |
| `src/localfs.rs`, `src/localstep.rs` | the guarded local-file handler and its checks |
| `src/mcp.rs`, `src/bin/fake_cli.rs` | the host and the CLI side of the MCP model |
| `src/guard.rs` | a copy of W3-00's guard rules, to show what it refuses |
| `src/procs.rs`, `src/screen.rs`, `src/server.rs`, `src/udfprobe.rs` | own process tree and memory, screen pixels, the loopback server, the second-process check |
| `ui/` | the privileged page: the pane slot, an overlay, the freeze-frame |
| `pages/` | test pages; `pages/local/` is copied into a scratch folder |
| `scripts/inspect_cookies.py` | names, hosts and prefixes of the spike's own cookie store (a copy) |

## Build and run

Needs Rust 1.91+, the WebView2 runtime and Python 3 (cookie-store check only).

```powershell
cargo build
$env:S8_EXIT = '1'; $env:S8_JOB = '1'
.\target\debug\browser-pane.exe
```

A full run takes about two minutes. All data goes to
`%LOCALAPPDATA%\Monolith-dev\scratch\w3-10\` (`S8_SCRATCH` overrides): the two WebView2 data
folders, test folders and `out\results-<time>.json` with user paths scrubbed. The main window
is on top of other windows during the airspace step; it never takes the keyboard focus.

| Variable | Effect |
|---|---|
| `S8_RUN` | steps to run, e.g. `cdp,hidden` (default `all`): isolation, cmdline, udf, cdp, oopif, cookies, popup, hidden, airspace, cutouts, focus, memory, localfiles, mcp |
| `S8_EXIT` | quit when done |
| `S8_JOB` | put the pane's browser process into a kill-on-close job |
| `S8_ARGS` | `plain`: without the two network switches; `webrtc`: plus the WebRTC IP policy |
| `S8_EXCLUSIVE=0` | without `ExclusiveUserDataFolderAccess` (control) |
| `S8_KEEP` | keep the pane's data folder from the last run |
| `S8_LEAVE_TARGET` | do not close the page that `Target.createTarget` made. **It leaves a browser process behind**; use it with `S8_JOB` |

## Safety

- Pages come from 127.0.0.1 only. A navigation policy cancels everything that is not loopback,
  `about:`, `data:` or a `*.monolith.test` folder host, so no vendor page can load.
- The WebView2 runtime makes requests of its own (component updates, variations). The runs use
  `--disable-component-update --disable-background-networking`; spike-s8.md row 2.3.
- The `cmdline` step opens a debugging port on 127.0.0.1:9333 for about two seconds, on a blank
  InPrivate page in an environment of its own, to show why W3-00's guard exists.
- Cookies: only the spike's own data folder is read, only synthetic cookies are in it, and
  values are never decrypted. The key check keeps a length.
- Only this process's own descendants are opened for memory and command lines.
- No real `claude` is started. In the MCP model the host answers `can_use_tool` by itself for
  the local test pages; that stands in for the user's click and is not a design.
