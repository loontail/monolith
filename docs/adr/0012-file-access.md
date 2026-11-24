---
status: accepted
date: 2026-11-24
decision-makers: lead agent (roadmap L9 and the W3-06a scope, under the user's standing delegation of 2026-11-22); the user may override them
---

# File access: workspace roots, the path guard and the `dardanus-fs` protocol

## Context and Problem Statement

Chat previews (W3-06b) and the IDE (W3-14, W4-01 … W4-05) read project files in the privileged UI webview, which renders hostile content (brief §9.2). Project folders hold what Dardanus must never read: credential and account files (hard constraint 2, brief §3.2), Dardanus's own data, other profiles' config folders. They also hold links that lead elsewhere, including to shares, where an open sends the user's NTLM credentials. This ADR records how every file read for previews and the IDE goes through one Rust service, and how the webview gets bytes. The research is `docs/research/discovery-2026-11-22/ide.md` §4.1, §4.4, §5 and §9, the measurements in `spike-ide.md` (S-IDE-1, S-IDE-2) and roadmap W3-06a and L9. Threat model rows: ADR 0003 T17, T18.

## Decision Drivers

* C2 and brief §3.2: no credential or account file is read, listed, served or watched, wherever it is.
* Brief §9.2: nothing a project ships runs as script in the UI webview.
* Brief §9.5: no paths or file contents in logs.
* C10: no repository code runs; C12: nothing calls the network; C4: external apps open only on a click.
* ADR 0003 T17: on Windows every frame carries the `main` label and the invoke key, and a Tauri-registered host is a local IPC origin.
* The spike's numbers: Range parts of 1 MiB and a 32 MiB whole-body cap; the debouncer's Windows file-ID cache is unusable; storms are 99.9 % noise.

## Considered Options

* A. Tauri's asset protocol and the fs plugin with scopes.
* B. One Rust service, `dardanus-workspace`, with roots, a guard and its own protocol (chosen; L9).
* C. B, with the protocol served by our own WebView2 `WebResourceRequested` handler instead of a Tauri-registered scheme.

## Decision Outcome

Chosen option: B. The asset protocol puts absolute paths in URLs, checks a glob and then opens the path again (a check-then-use window), sends no per-file headers, has no webview-label check and logs requested paths at error level. The fs plugin would hand the webview arbitrary paths. Neither is used: no `protocol-asset` feature, no `tauri-plugin-fs`, no fs permission in any capability.

### Roots

A root is a folder (or one picked file) that Dardanus may serve and watch. Roots are built only in Rust, from store ids or a native dialog; the webview never names a path.

| Kind | Source | Access |
|---|---|---|
| `project` | the stored project | read (writes come with W3-14) |
| `worktree` | the chat's Dardanus worktree, or a project's live worktrees | read |
| `chatCwd` | a worktree chat's folder when it is deeper than the worktree root | read |
| `addedDir` | the chat's `--add-dir` folders | read |
| `attachments` | the chat's `attachments\<profile>\<session>\` | read-only |
| `pick` | one file from the open dialog | read-only |

Each root has a `RootId` (IPC) and a 128-bit random token (URLs), both new every run. Roots belong to a scope (`chat:<id>`, `project:<id>`, `pick`): a link may lead into another root of the same scope, and only the scope's own attachments root is exempt from the data-root rule. A root inside the data root is refused, except an attachments root and anything under `<DARDANUS_HOME>\worktrees\`.

### The guard (`dardanus-workspace::guard`)

Every operation, IPC or protocol, runs these steps:

1. **Input**: a relative path with `/`; no empty, `.` or `..` components, no `:` (drives, alternate data streams), `\`, wildcards, quotes, NUL or control characters, no component ending in a dot or a space, no device names with any extension (`CON.txt`), at most 32 760 characters. A credential name is refused before anything is opened.
2. **Join** to the root's final path, verbatim (`\\?\C:\…`), so long paths work.
3. **Walk** the components without following links. Every symbolic link or mount point on the way has its target read (`FSCTL_GET_REPARSE_POINT`) and checked the same way from its drive root, before anything follows it. A target on a share, on a drive letter that is a mapped share, a WebDAV drive or a `subst` of one (`GetDriveTypeW`, `QueryDosDeviceW`), or in a form that is not a local drive or volume, is refused there, so no request reaches another machine (ide I5). After a link the walk continues at its target, as Windows resolves it. This step is new against ide §5.2, which checked the share only after the open.
4. **Open** for attributes only, with read, write and delete sharing (Dardanus never blocks Claude, git or the user); folders with backup semantics.
5. **Final path** of that handle (`GetFinalPathNameByHandleW`, normalized, which expands 8.3 names): inside this root or another root of its scope, compared component-wise and case-insensitively (upper case one character at a time, as NTFS compares, so `ß` never equals `SS`). Without a link on the way it must name exactly the requested components, so an 8.3 alias is refused.
6. **UNC**: a share path only when the root is on that share.
7. **Deny list**: inside `DARDANUS_HOME` (except the worktrees folder and the scope's attachments root); inside `%APPDATA%\Anthropic`; a protected entry of a profile config folder (`%USERPROFILE%\.claude`, every profile's `CLAUDE_CONFIG_DIR`, a `CLAUDE_CONFIG_DIR` in the environment), using the adapter's skip list (`profiles::is_protected_entry`: credentials, account files, `backups/`, `remote-settings`, `policy-limits`, IDE locks), so skills and agents stay visible (L9); `.config.json` right inside the user's home; any component starting with `.credentials.json`, `.claude.json` or `.oauth_refresh.lock` (the adapter's `CREDENTIAL_NAMES`). `.config.json` elsewhere is an ordinary file (L9). Rule paths are compared in their given and final forms.
8. **Hard links**: a file with more than one link is refused when any of its names (`FindFirstFileNameW`, prefixed with the volume root from `GetVolumePathNameW`) is denied, when the names cannot be listed, or when the checked handle's final path is not among them afterwards (the path was swapped). pnpm's store links pass.
9. **Read from the checked handle**: files through `ReOpenFile` on it; folders, which `ReOpenFile` refuses, by their final path without following, checked to be the same file (volume and index).

Listings never open their entries: protected names and denied paths are left out, junctions and symbolic links are badged and never followed, `.gitignore` matches (the folder chain plus `.git/info/exclude`, read through the guard) are marked. Errors are codes (`denied`, `notFound`, `tooLarge`, `binary`, `inUse`, `invalid`, `unavailable`), never a path or an OS message.

### Reads and watching

Text decodes by BOM, then UTF-8, then a chardetng guess with the user's locale as the hint, through encoding_rs, and returns `TextMeta` (encoding, source, BOM, majority EOL, final newline, lossy) with a `FileVersion` (size, last write, an exact tag, SHA-256). Large text gets a line index (every 1024th line's offset; incremental for growing logs). CSV and TSV pages come from a record index. One notify `RecommendedWatcher` per root, no debouncer (the Windows `FileIdMap` cache walks every root through junctions; spike-ide 21), filtered in the event handler before batching (`node_modules`, the top-level `target`, `.git/objects`, generated folders, protected names; `.git/HEAD`, `index` and refs as a `git` flag), a 100 ms leading-edge throttle, 256-path batches (above that the top-level folders), rescans at most once a second.

### The `dardanus-fs` protocol

`register_asynchronous_uri_scheme_protocol("dardanus-fs")`, served as `http://dardanus-fs.localhost`, answered on the blocking pool:

* `/r/<rootToken>/<percent-encoded path>`, `/t/<rootToken>/<path>?w=16..1024` (PNG thumbnails: `image` with decoder limits; resvg without text or raster decoders, and with an `<image href>` resolver that takes data URLs only, because usvg's default one reads any path an SVG names, a share included), `/c/<capability>` (one file, minted over IPC, revoked with the tab).
* GET, HEAD and OPTIONS, only when `webview_label()` is `main`; other webviews get 404 for everything. Frames inside `main` carry its label too (S-IDE-1 1.4), so tokens and capabilities carry that load; `Sec-Fetch-*` is not used (WebView2 does not pass it).
* Every response: `X-Content-Type-Options: nosniff`, `Cross-Origin-Resource-Policy: same-site`, `Cache-Control: no-cache`, `Referrer-Policy: no-referrer`, `Vary: Origin` and `Content-Security-Policy: default-src 'none'; img-src data:; style-src 'unsafe-inline'; sandbox`. ide §5.3 asked for the sandbox CSP on HTML, SVG, XML and PDF; it goes on every response, because a Tauri-registered host is a local IPC origin (T18) and the header costs nothing on images, media and fonts.
* Content types from a fixed table; code, scripts, styles, XML and other text as `text/plain`; magic bytes only for unknown names, and only for image, media, font and PDF types.
* `ETag` from size and the exact last-write time; `Accept-Ranges: bytes`; Range parts of at most 1 MiB (first part of a multi-part range); whole bodies over 32 MiB get 413; OPTIONS allows `Range`.
* CORS by origin: the app origin, the dev server in `tauri dev`, and the viewer origin for `/c/` only. Refusals are a bare 404 without CORS headers.

Option C (our own `WebResourceRequested` handler, as W4-01 does for viewer pages) would make the origin remote for IPC. It is not needed here because no document from `dardanus-fs` can run a script (the sandbox CSP on every response, `nosniff`, text types for code) and the origin is never in `frame-src` or the navigation allow-list; the Tauri scheme keeps the label check, the off-UI-thread responder and the mock-runtime tests. If a later viewer needs scripts from this origin, it moves to option C first.

The main CSP gains `http://dardanus-fs.localhost` in `img-src`, `media-src` and `font-src` (csp and devCsp); `connect-src` and `frame-src` stay unchanged (bytes for viewers come over IPC; frames are W4-01).

### External apps

`open_external` runs only from a click: VS Code, Cursor and Zed through their URL handlers (`vscode://file/<path>:<line>:<column>`) with `ShellExecuteExW` after checking the handler is registered, the path percent-encoded so no quote reaches the handler's command line, never `code.cmd` or `cmd.exe` (I14); Show in Explorer with `SHOpenFolderAndSelectItems`; the default app only for types outside a block list of executables and scripts (ide §5.6 plus script interpreters) and `AssocIsDangerous`, otherwise `executable` and the UI offers Explorer (I9). The list also holds remote-session, installer, sandbox and Java Web Start files, disk images (they mount and drop the Mark of the Web) and Office files with macros. The path is the guard's final path.

### `%USERPROFILE%\.claude\` and `.config.json` (L9)

The user's config folder is a config folder like any profile's: in a tree of the home folder it is listed and readable with the skip list applied, so skills, agents, commands and `settings.json` are visible and `.credentials.json`, `backups/`, `remote-settings.json`, `policy-limits.json` and IDE locks are not. `.config.json` is denied in config folders and right inside the home folder only; B2 CLM-18 calls it a legacy name, and matching it everywhere would hide ordinary project files.

### Search ranking

When quick open arrives (W4-05) it ranks with `frizbee` (MIT), not `nucleo-matcher` (MPL-2.0): L9 keeps the dependency set to licences without file-level copyleft.

### Logging

The service logs root ids and counts only. notify, ignore and globset log event paths and patterns at debug and trace level, and usvg logs `<image href>` values at warn level, so the shell caps the first three at info and turns usvg and resvg off, after `RUST_LOG` (`dardanus_workspace::LOG_DIRECTIVES`). Watch events with an 8.3-shaped component are dropped, since the handler may not open the file to expand the name.

### Consequences

* Good, because every read path (IPC, protocol, capabilities, thumbnails, listings, watch events) passes one guard, and the hostile corpus runs in the gate.
* Good, because no request goes to a share through a link, and no document from the file origin runs script.
* Good, because the watcher costs nothing idle (0 ms of CPU in 5 s with three roots) and filters storms before they queue.
* Bad, because each path component costs one extra open for the walk (tens of microseconds); stat batches of 512 deep paths take milliseconds.
* Bad, because a swap between the walk and the open (microseconds) is not caught, and the root's own folders are not walked again: if the root or a parent folder is later replaced by a symbolic link to a share, the next request follows it. Both need a same-user process (symbolic links also need Developer Mode or elevation), which can read the files itself. Opening each component relative to its parent handle (`NtCreateFile` with `RootDirectory`) would close both; it is left for the write path (W3-14).
* Bad, because hard-linked credential copies are listed under their innocent name (listings do not open entries); they cannot be read.
* Neutral: the crate's file operations are Windows-only, like the toolchain's targets.

### Confirmation

* `crates/dardanus-workspace/tests/hostile.rs`: junctions out of the root and into the data root, a mount point whose stored target is a share and a chain to one, symbolic links (where the account may create them), hard links to a credential and to the database, 8.3 aliases (where the volume has short names), alternate data streams, device names, traversal, UNC paths from tool output, long and overlong paths, mixed case, config folders, picked files, capabilities.
* `tests/logs.rs` captures TRACE output of every operation and finds no path, name, content or token; `tests/watch.rs` and `tests/idle_cpu.rs` the watcher; `tests/big_log.rs` (ignored by default) the 1 GiB index.
* `apps/desktop/src-tauri/src/fsproto/tests.rs`: label check on the app built with its real config on the mock runtime, headers, CSP on SVG and HTML, Range seeking, caps, refusals.
* The `src/ipc/acl.rs` tests cover the new commands through `acl_commands.rs`.

## Pros and Cons of the Options

### A. Asset protocol and fs plugin

* Good, because they exist.
* Bad, because of the path-in-URL, check-then-open and logging problems above, and no deny list for brief §3.2.

### B. One service and its own protocol

* Good, because roots, guard, headers and logs are ours and tested.
* Bad, because it is more code to keep.

### C. B on our own WebView2 handler

* Good, because the origin would be remote for IPC.
* Bad, because the handler runs on the UI thread with COM streams, has no label check or mock-runtime tests, and gains nothing while no document from the origin can run script.
