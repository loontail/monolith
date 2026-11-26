---
status: accepted
date: 2026-11-24
decision-makers: lead agent (roadmap L9 and the W3-06a scope, under the user's standing delegation of 2026-11-22); the user may override them
---

# File access: workspace roots, the path guard and the `monolith-fs` protocol

## Context and Problem Statement

Chat previews (W3-06b) and the IDE (W3-14, W4-01 … W4-05) read project files in the privileged UI webview, which renders hostile content (brief §9.2). Project folders hold what Monolith must never read: credential and account files (hard constraint 2, brief §3.2), Monolith's own data, other profiles' config folders. They also hold links that lead elsewhere, including to shares, where an open sends the user's NTLM credentials. This ADR records how every file read for previews and the IDE goes through one Rust service, how the webview gets bytes, and (since W3-14) how the editor's saves and the Files view's operations write. The research is `docs/research/discovery-2026-11-22/ide.md` §4.1, §4.4, §5 and §9, the measurements in `spike-ide.md` (S-IDE-1, S-IDE-2) and roadmap W3-06a and L9. Threat model rows: ADR 0003 T17, T18.

## Decision Drivers

* C2 and brief §3.2: no credential or account file is read, listed, served or watched, wherever it is.
* Brief §9.2: nothing a project ships runs as script in the UI webview.
* Brief §9.5: no paths or file contents in logs.
* C10: no repository code runs; C12: nothing calls the network; C4: external apps open only on a click.
* ADR 0003 T17: on Windows every frame carries the `main` label and the invoke key, and a Tauri-registered host is a local IPC origin.
* The spike's numbers: Range parts of 1 MiB and a 32 MiB whole-body cap; the debouncer's Windows file-ID cache is unusable; storms are 99.9 % noise.

## Considered Options

* A. Tauri's asset protocol and the fs plugin with scopes.
* B. One Rust service, `monolith-workspace`, with roots, a guard and its own protocol (chosen; L9).
* C. B, with the protocol served by our own WebView2 `WebResourceRequested` handler instead of a Tauri-registered scheme.

## Decision Outcome

Chosen option: B. The asset protocol puts absolute paths in URLs, checks a glob and then opens the path again (a check-then-use window), sends no per-file headers, has no webview-label check and logs requested paths at error level. The fs plugin would hand the webview arbitrary paths. Neither is used: no `protocol-asset` feature, no `tauri-plugin-fs`, no fs permission in any capability.

### Roots

A root is a folder (or one picked file) that Monolith may serve and watch. Roots are built only in Rust, from store ids or a native dialog; the webview never names a path.

| Kind | Source | Access |
|---|---|---|
| `project` | the stored project | read and write (writes through W3-14's write path, below) |
| `worktree` | the chat's Monolith worktree, or a project's live worktrees | read and write |
| `chatCwd` | a worktree chat's folder when it is deeper than the worktree root | read and write |
| `addedDir` | the chat's `--add-dir` folders | read and write |
| `attachments` | the chat's `attachments\<profile>\<session>\` | read-only |
| `pick` | one file from the open dialog | read-only |

Each root has a `RootId` (IPC) and a 128-bit random token (URLs), both new every run. Roots belong to a scope (`chat:<id>`, `project:<id>`, `pick`): a link may lead into another root of the same scope, and only the scope's own attachments root is exempt from the data-root rule. A root inside the data root is refused, except an attachments root and anything under `<MONOLITH_HOME>\worktrees\`.

### The guard (`monolith-workspace::guard`)

Every operation, IPC or protocol, runs these steps:

1. **Input**: a relative path with `/`; no empty, `.` or `..` components, no `:` (drives, alternate data streams), `\`, wildcards, quotes, NUL or control characters, no component ending in a dot or a space, no device names with any extension (`CON.txt`), at most 32 760 characters. A credential name is refused before anything is opened.
2. **Join** to the root's final path, verbatim (`\\?\C:\…`), so long paths work.
3. **Walk** the components without following links. Every symbolic link or mount point on the way has its target read (`FSCTL_GET_REPARSE_POINT`) and checked the same way from its drive root, before anything follows it. A target on a share, on a drive letter that is a mapped share, a WebDAV drive or a `subst` of one (`GetDriveTypeW`, `QueryDosDeviceW`), or in a form that is not a local drive or volume, is refused there, so no request reaches another machine (ide I5). After a link the walk continues at its target, as Windows resolves it. This step is new against ide §5.2, which checked the share only after the open.
4. **Open** for attributes only, with read, write and delete sharing (Monolith never blocks Claude, git or the user); folders with backup semantics.
5. **Final path** of that handle (`GetFinalPathNameByHandleW`, normalized, which expands 8.3 names): inside this root or another root of its scope, compared component-wise and case-insensitively (upper case one character at a time, as NTFS compares, so `ß` never equals `SS`). Without a link on the way it must name exactly the requested components, so an 8.3 alias is refused.
6. **UNC**: a share path only when the root is on that share.
7. **Deny list**: inside `MONOLITH_HOME` (except the worktrees folder and the scope's attachments root); inside `%APPDATA%\Anthropic`; a protected entry of a profile config folder (`%USERPROFILE%\.claude`, every profile's `CLAUDE_CONFIG_DIR`, a `CLAUDE_CONFIG_DIR` in the environment), using the adapter's skip list (`profiles::is_protected_entry`: credentials, account files, `backups/`, `remote-settings`, `policy-limits`, IDE locks), so skills and agents stay visible (L9); `.config.json` right inside the user's home; any component starting with `.credentials.json`, `.claude.json` or `.oauth_refresh.lock` (the adapter's `CREDENTIAL_NAMES`). `.config.json` elsewhere is an ordinary file (L9). Rule paths are compared in their given and final forms.
8. **Hard links**: a file with more than one link is refused when any of its names (`FindFirstFileNameW`, prefixed with the volume root from `GetVolumePathNameW`) is denied, when the names cannot be listed, or when the checked handle's final path is not among them afterwards (the path was swapped). pnpm's store links pass.
9. **Read from the checked handle**: files through `ReOpenFile` on it; folders, which `ReOpenFile` refuses, by their final path without following, checked to be the same file (volume and index).

Listings never open their entries: protected names and denied paths are left out, junctions and symbolic links are badged and never followed, `.gitignore` matches (the folder chain plus `.git/info/exclude`, read through the guard) are marked. Errors are codes (`denied`, `notFound`, `tooLarge`, `binary`, `inUse`, `invalid`, `unavailable`), never a path or an OS message.

### Writes (W3-14)

The editor's save (`fs_write_text`) and the Files view's New File, New Folder, Rename and move, Duplicate and Delete (`fs_create`, `fs_rename`, `fs_copy`, `fs_trash`) go through `monolith-workspace`'s write path (`write.rs`, `ops.rs`). `fs_access` reports what a save would decide (`writable`, `readOnlyAttribute`, `readOnlyRoot`, `guarded`, `viewOnly`, `linked`), so the editor can open such files read-only. Amended by ADR 0035 (FE-3): the guarded files below are written by the user's own save, and `ws_save_as` saves an unsaved new file into a writable folder of its project through this path.

1. **Input**: the guard's step 1 and the credential names; never the root itself; never in a read-only root (attachments, a picked file).
2. **The chain. Writes never follow a link.** The root's own folders and the target's parent folders are opened from the volume root (a drive that passes the step 3 drive check, or the root's own share), one component at a time by path with `FILE_FLAG_OPEN_REPARSE_POINT`, and **held without delete sharing** until the write is done (the handle asks for `FILE_TRAVERSE`: one that asks for attributes alone takes no part in share modes). A held folder cannot be renamed, deleted or swapped for a link meanwhile, so each next prefix opened by path passes only folders that are held and checked. A symbolic link or junction in the root's own chain is refused before anything follows it (a mount point of a local volume, `\??\Volume{…}\`, is the one exception: it is how a root under a mounted folder got its final path); a link below the root refuses the write too, even where the read guard lets reads through (`linked`). The last folder's final path must name exactly the requested components (no 8.3 alias). A sharing violation on a chain open is retried for about 250 ms, then `inUse`.
3. **The target**: the deny list (step 7) on its path; it is opened without following: a link is refused, a folder is `invalid`, a hard-linked file with a denied name is refused (step 8).
4. **Guarded and managed files** are refused in Rust for every create, rename (from or to), copy (to) and delete, and for every write but one: `.mcp.json` at any depth, `.claude/settings.json` and `.claude/settings.local.json` at any depth (guarded), `managed-settings.json`, `managed-mcp.json`, anything in a `managed-settings.d` folder, and the machine's managed-settings folder (`C:\Program Files\ClaudeCode`, the `view_only_trees` rule; managed). The one write: `fs_write_text` with `guardedOk` (the user's own save, never autosave, replace or a language server) over the version that was read of a guarded file; a managed one never. Skill, agent, command and hook files stay editable.
5. **The version check**: the save names the version it was edited from (`expected`: size and SHA-256; the exact tag when there is no hash). Another size or hash is `conflict` and nothing is written; `expected: null` means the file must not exist. A read-only file is `readOnly` until the user agrees; then the attribute is cleared (the file stays writable, as in VS Code).
6. **The write**: the text is encoded first with the file's encoding and BOM (UTF-16 by hand; a character the encoding cannot store is `lossy` and nothing is written). Line breaks are written exactly as the text carries them. A temp file `.<name>.<hex>.monolith-tmp` in the same folder is written and flushed, then `ReplaceFileW` swaps it in (keeping the ACL, attributes, creation time and streams) or, for a new file, `MoveFileExW` without replacing. A sharing violation on the replace is retried about 5 times over 250 ms, then `inUse`; any failure removes the temp file. The returned version is read from the file now at the target.
7. **File operations**: moves stay in one root (the call names one root, and a target through a junction into a sibling root is refused, as every link is) and never replace (`exists`); a folder never moves into itself. A folder neither moves nor goes to the Recycle Bin when it is named `.claude`, holds `.mcp.json` or a `.claude` folder right inside it, is or holds a protected place (the data root, a config folder, a denied or view-only tree), or holds a protected name anywhere (a scan without following links, at most 20 000 entries, `tooLarge` beyond). A link entry may be renamed but is not deleted from here. Duplicate reads the source from the guard's checked handle after the target's chain is held.
8. **Delete** goes to the Recycle Bin in one `IFileOperation` (`FOF_ALLOWUNDO`, `FOFX_RECYCLEONDELETE`, `FOF_WANTNUKEWARNING`, the main window as owner), so Explorer's Undo brings the items back. A volume without a Recycle Bin (`SHQueryRecycleBinW`) refuses it with `unavailable`, so nothing is deleted for good from here without the shell's own warning.
9. **Held files** (`held.rs`, CT-3): the same chain and swap for one file outside the roots, the settings files of [ADR 0032](0032-settings-files-edited-on-a-click.md). The caller's type says which files; below the caller's folder no link is followed, a file with a second name is refused, and the bytes on disk are compared with those that were read right before the swap.

The new codes are `readOnly`, `lossy` and `exists`. Logs carry the root id and counts only.

### Reads and watching

Text decodes by BOM, then UTF-8, then a chardetng guess with the user's locale as the hint, through encoding_rs, and returns `TextMeta` (encoding, source, BOM, majority EOL, final newline, lossy) with a `FileVersion` (size, last write, an exact tag, SHA-256). Large text gets a line index (every 1024th line's offset; incremental for growing logs). CSV and TSV pages come from a record index. One notify `RecommendedWatcher` per root, no debouncer (the Windows `FileIdMap` cache walks every root through junctions; spike-ide 21), filtered in the event handler before batching (`node_modules`, the top-level `target`, `.git/objects`, generated folders, protected names; `.git/HEAD`, `index` and refs as a `git` flag), a 100 ms leading-edge throttle, 256-path batches (above that the top-level folders), rescans at most once a second.

### The `monolith-fs` protocol

`register_asynchronous_uri_scheme_protocol("monolith-fs")`, served as `http://monolith-fs.localhost`, answered on the blocking pool:

* `/r/<rootToken>/<percent-encoded path>`, `/t/<rootToken>/<path>?w=16..1024` (PNG thumbnails: `image` with decoder limits; resvg without text or raster decoders, and with an `<image href>` resolver that takes data URLs only, because usvg's default one reads any path an SVG names, a share included), `/c/<capability>` (one file, minted over IPC, revoked with the tab).
* GET, HEAD and OPTIONS, only when `webview_label()` is `main`; other webviews get 404 for everything. Frames inside `main` carry its label too (S-IDE-1 1.4), so tokens and capabilities carry that load; `Sec-Fetch-*` is not used (WebView2 does not pass it).
* Every response: `X-Content-Type-Options: nosniff`, `Cross-Origin-Resource-Policy: same-site`, `Cache-Control: no-cache`, `Referrer-Policy: no-referrer`, `Vary: Origin` and `Content-Security-Policy: default-src 'none'; img-src data:; style-src 'unsafe-inline'; sandbox`. ide §5.3 asked for the sandbox CSP on HTML, SVG, XML and PDF; it goes on every response, because a Tauri-registered host is a local IPC origin (T18) and the header costs nothing on images, media and fonts.
* Content types from a fixed table; code, scripts, styles, XML and other text as `text/plain`; magic bytes only for unknown names, and only for image, media, font and PDF types.
* `ETag` from size and the exact last-write time; `Accept-Ranges: bytes`; Range parts of at most 1 MiB (first part of a multi-part range); whole bodies over 32 MiB get 413; OPTIONS allows `Range`.
* CORS by origin: the app origin, the dev server in `tauri dev`, and the viewer origin for `/c/` only. Refusals are a bare 404 without CORS headers.

Option C (our own `WebResourceRequested` handler, as W4-01 does for viewer pages) would make the origin remote for IPC. It is not needed here because no document from `monolith-fs` can run a script (the sandbox CSP on every response, `nosniff`, text types for code) and the origin is never in `frame-src` or the navigation allow-list; the Tauri scheme keeps the label check, the off-UI-thread responder and the mock-runtime tests. If a later viewer needs scripts from this origin, it moves to option C first.

The main CSP gains `http://monolith-fs.localhost` in `img-src`, `media-src` and `font-src`; `connect-src` and `frame-src` stay unchanged (bytes for viewers come over IPC; frames are W4-01).

### Repositories (W4-04, SEC-01, ADR 0028)

The Git views run `git.exe`, not the guard, so the guard decides before git does. A repository is listed, and answers by its id, only while the guard would let Monolith show the folder, the work tree git resolves for it (`core.worktree`, a repository above the folder), its git folder (a `.git` file) and its common git folder (a worktree's main repository). A refused project folder lists nothing; a refused repository is named with its reason (`dataRoot`, `denied`, `unavailable`) and answers to no command. Every command checks again, because the folder may have become a link; the repository of a file (`git_locate`) and the one a worktree is made in are checked the same way. The walk for nested repositories does not enter a denied place. Inside an allowed repository, files in a denied place, through a link to one, or a folder that holds one, are never diffed, shown, staged or committed from here; their names may show in a list, as for credential files. A diff, a picture and a blame are of one file, never of a folder: git would show everything in it. Not covered: objects borrowed through `objects/info/alternates`.

### External apps

`open_external` runs only from a click: VS Code, Cursor and Zed through their URL handlers (`vscode://file/<path>:<line>:<column>`) with `ShellExecuteExW` after checking the handler is registered, the path percent-encoded so no quote reaches the handler's command line, never `code.cmd` or `cmd.exe` (I14); Show in Explorer with `SHOpenFolderAndSelectItems`; the default app only for types outside a block list of executables and scripts (ide §5.6 plus script interpreters) and `AssocIsDangerous`, otherwise `executable` and the UI offers Explorer (I9). The list also holds remote-session, installer, sandbox and Java Web Start files, disk images (they mount and drop the Mark of the Web) and Office files with macros. The path is the guard's final path.

### `%USERPROFILE%\.claude\` and `.config.json` (L9)

The user's config folder is a config folder like any profile's: in a tree of the home folder it is listed and readable with the skip list applied, so skills, agents, commands and `settings.json` are visible and `.credentials.json`, `backups/`, `remote-settings.json`, `policy-limits.json` and IDE locks are not. `.config.json` is denied in config folders and right inside the home folder only; B2 CLM-18 calls it a legacy name, and matching it everywhere would hide ordinary project files.

### Quick open and find in files (W4-05)

Quick open ranks with `frizbee` (MIT), not `nucleo-matcher` (MPL-2.0): L9 keeps the dependency set to licences without file-level copyleft. Find in files uses ripgrep's `grep-searcher` 0.1.17, `grep-regex` 0.1.14, `grep-matcher` 0.1.9 and `globset` (Unlicense OR MIT), the last releases before their MSRV went to 1.96.

1. **The walk** (`walk.rs`) feeds the index and the search. The start folder is resolved by the guard; each folder below is opened by path without following it and refused when it turned into a link. Links are entries and are never entered. It leaves out what a listing leaves out (protected names; the deny list, by path wherever a path can be denied, `may_deny_below`), plus `.git`, `.hg`, `.svn` and save temp files. `.gitignore` files are read through the guard, not by the `ignore` crate's own walker, which would open a `.gitignore` that links to a credential file. Ignored entries, and the folders the watcher drops, are left out unless the user asks; the protected ones always.
2. **The index** (`index.rs`) is names only, per folder, in memory: at most 500 000 entries and 6 folders. Its answers are checked against the current rules again, and it is dropped when a protected place changes. A hard link to a credential keeps its innocent name in it, as in a listing.
3. **Contents** are read only from the guard's checked handle, one file at a time: a hard link to a credential, or a link out of the roots, is refused there. Binary files, files over 16 MiB and cloud placeholders (reading one would download it) are skipped.
4. **Replace** runs on the user's click. Each file is read again and refused with `conflict` unless it is the version (size and SHA-256) the search showed, refused with `lossy` when it decoded with errors, and written by W3-14's write path, which checks the version again and refuses view-only files.
5. **The same window as other reads:** the walk opens a folder by path after it was listed, so a parent swapped for a link in between would be followed by the open of its child. Only a same-user process can do that.

### Previews of office files, data, archives and fonts (W5-05)

`crates/monolith-preview` turns bytes into plain models (text, tables, names of parts) and does no IO; `monolith-workspace`'s `preview.rs` opens the file through the guard, reads it from the checked handle under the format's cap, and hands the bytes over. The UI shows the models as text nodes, tables and `<img>`.

1. **Caps before allocation.** Input 64 MiB (SQLite 256 MiB, notebooks 32 MiB, trees 8 MiB; archives and Parquet are read in parts, so any size). A package unpacks 256 MiB in all and 64 MiB a part, measured and not declared, so overlapping entries and lying sizes stop too. A sheet has 2 000 000 cells, 64 MiB of text, 512 columns; a document 40 000 blocks (table rows and cells count) and 8 MiB of text. Tar streams walk 1 GiB or 8 s; a SQLite query runs 3 s.
2. **Own readers where a library takes sizes from the file.** zip (the `zip` crate reads a whole directory and unpacks to whatever an entry holds), tar (the `tar` crate reads a GNU long name of any length), XLS (calamine builds dense grids from the claimed size and clones shared strings), ODS, the compound file, Parquet, PSD, DOCX, PPTX, ODT, ODP and EPUB. calamine reads XLSX and XLSB through its streaming cell readers, after every part was measured.
3. **XML has no DTD.** A `DOCTYPE` is skipped and an entity it would declare stays as its name: no XXE, no expansion.
4. **SQLite opens no path.** The file is read through the checked handle into memory and attached with `sqlite3_deserialize(READONLY)`: no journal, WAL or lock file appears, and the file can be deleted meanwhile. One fixed `SELECT` per table; an authorizer refuses everything but reads and a list of pure functions. No command takes SQL.
5. **Archives are listed, never extracted.** One entry at a time is unpacked into memory, at most 16 MiB. A path that climbs out of its folder is marked. Entries with a credential name (step 7's `CREDENTIAL_NAMES`) are neither listed nor unpacked.
6. **Pictures** Chromium does not draw come as PNG through `/t/`, at most 4096 pixels a side, decoded under `image`'s limits (16 384 pixels a side, 512 MiB). The `/t/` thumbnails of other files still accept PNG, JPEG, GIF and WebP only, whatever features the `image` crate has in the tree.
7. **Panics** in a reader are damaged files. The panic hook logs the place only, since a message may quote the file.
8. **LibreOffice** (`src-tauri/src/office.rs`) runs on a click only: a copy named `document.<ext>` in a temp folder of its own, a throwaway profile with macros, active content and link updates off and a proxy that answers nothing, the default environment without Claude's and Monolith's names, a kill-on-close job, 90 s. The PDF becomes a read-only `pick` root of its own for the PDF frame and is deleted with its tab.

HEIC, camera RAW and JPEG XR stay with their own app: the open decoders are LGPL (U5), and the Windows codecs would parse hostile files inside the process that holds every command.

### Logging

The service logs root ids and counts only. notify, ignore and globset log event paths and patterns at debug and trace level, and usvg logs `<image href>` values at warn level, so the shell caps the first three at info and turns usvg and resvg off, after `RUST_LOG` (`monolith_workspace::LOG_DIRECTIVES`). grep-regex logs the search pattern at debug and trace level; the grep crates are capped at info the same way (W4-05). Watch events with an 8.3-shaped component are dropped, since the handler may not open the file to expand the name.

### Consequences

* Good, because every read path (IPC, protocol, capabilities, thumbnails, listings, watch events) passes one guard, and the hostile corpus runs in the gate.
* Good, because no request goes to a share through a link, and no document from the file origin runs script.
* Good, because the watcher costs nothing idle (0 ms of CPU in 5 s with three roots) and filters storms before they queue.
* Bad, because each path component costs one extra open for the walk (tens of microseconds); stat batches of 512 deep paths take milliseconds.
* Good, because writes close both gaps the reads leave (W3-14). The write path opens the root's own folders from the volume root without following them and holds every folder of the chain without delete sharing until the write is done. A root or parent folder replaced by a link (to a share or anywhere) is refused before anything follows it, and nothing on the way can be swapped while the write runs. Writes never pass a link at all.
* Bad, because reads keep two windows: a swap between the guard's walk and its open (microseconds) is not caught, and the root's own folders are not walked again, so a read after the root or a parent folder was replaced by a symbolic link to a share follows it. Both need a same-user process (symbolic links also need Developer Mode or elevation), which can read the files itself. Holding the chain on every read would cost an open per path component for each path of a 512-path stat batch; the write path's chain is the fix to reuse if a later package needs it for reads.
* Bad, because a write holds the chain's folders without delete sharing for its few milliseconds: renaming or deleting one of those folders in that moment fails for the other program.
* Bad, because hard-linked credential copies are listed under their innocent name (listings do not open entries); they cannot be read.
* Neutral: the crate's file operations are Windows-only, like the toolchain's targets.

### Confirmation

* `crates/monolith-preview` (W5-05): unit tests per reader with hostile files and byte-by-byte damage, and `tests/hostile.rs`, a seeded fuzz run over every reader; `crates/monolith-workspace/tests/preview.rs`: the guard, protected names in archives, what a preview keeps, the caps.
* `crates/monolith-workspace/tests/hostile.rs`: junctions out of the root and into the data root, a mount point whose stored target is a share and a chain to one, symbolic links (where the account may create them), hard links to a credential and to the database, 8.3 aliases (where the volume has short names), alternate data streams, device names, traversal, UNC paths from tool output, long and overlong paths, mixed case, config folders, picked files, capabilities.
* `crates/monolith-workspace/tests/write.rs` (W3-14): byte-exact round trips in CP1251, CP866, UTF-16LE and UTF-16BE with a BOM, and UTF-8 with and without one; mixed CRLF, LF and CR written as given, one edited line changing only its bytes; a lossy save refused; conflicts (an outside change, the same size with other bytes, a file that appeared or went away) and Keep mine; the read-only attribute; view-only files and the managed tree refused for every operation; protected names never created, renamed or copied to, and folders holding them kept; junctions out of the root, inside it and into a sibling root; the root and its parent replaced after registration by a mount point with a share target, refused with `denied` by every write and by `fs_access`; Delete found in the Recycle Bin.
* `crates/monolith-workspace/tests/search.rs` (W4-05): protected files never indexed, offered or searched, in a project and in the user's home, with a hard link to a credential and junctions into the data root and the home; ignored and generated files; the index after creates, removes, moves and a changed `.gitignore`; options, encodings, caps; cancel under 100 ms; replace only of the kept lines of the version the search showed. `tests/search_perf.rs` (ignored by default) holds the 200k-file numbers.
* `tests/logs.rs` captures TRACE output of every operation (W3-14's writes and W4-05's searches included) and finds no path, name, content or token; `tests/watch.rs` and `tests/idle_cpu.rs` the watcher; `tests/big_log.rs` (ignored by default) the 1 GiB index.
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
