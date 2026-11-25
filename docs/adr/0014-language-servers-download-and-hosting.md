---
status: accepted
date: 2026-11-24
decision-makers: the user (U2, 2026-11-24: the app downloads and hosts language servers itself); lead agent (the rules below, docs/design/ide-program.md W4-12); accepted at the W4-12 merge
---

# Language servers: download and hosting

> Amended by [ADR 0031](0031-languages-in-settings.md) (AS-4, 2026-11-25): one server per language (Pyright, Ruff and the Tailwind CSS server left, the Svelte server and gopls came), a switch per language instead of the choices and the first-open prompt, no update checks of any kind, lockfile installs without npm, an installed Node.js used by its file version. The sections below on those points are history.

The number 0014 is the next free one on `main` at 0e041e0 (0012 is file access, 0013 the terminal panel); parallel work packages may take it first, so it may be renumbered at merge.

## Context and Problem Statement

The IDE program needs code intelligence in the editor without an external IDE. On 2026-11-24 the user decided that Monolith itself downloads and hosts the language servers (ide-program U2, "нужно чтобы приложение могло скачивать само и хостить само"). That makes Monolith a downloader and a process host for third-party programs, both new surfaces. This ADR records where servers come from, how they are verified, stored and updated, how they run, and how their licences are handled. The contract is [docs/design/lsp.md](../design/lsp.md).

## Decision Drivers

* C12: no network request without the user's action or an opt-in; never an Anthropic or OpenAI endpoint; no update checks without opt-in.
* The user's rules for U2: a download only on a click or after a one-time prompt per language; official sources only; every download checksum-verified; no automatic update checks.
* C10 and L16: servers run repository code paths and read the workspace, so they start only in folders the user trusted, after a first-start confirmation.
* C3: no first-party markers in child environments (Appendix B).
* C2: the store lives under `MONOLITH_HOME`; nothing touches profile folders.
* Brief §12.4: nothing outside the licence list is shipped, linked or bundled.
* Brief §9.5: no URLs with query strings, paths or contents in logs.
* ADR 0003 T13 by analogy: verify before running. This ADR's own threat rows are ADR 0003 T29-T32.

## Considered Options

* A. Detect installed servers only (the proposed default before U2).
* B. Ship servers in the installer.
* C. A pinned, reviewed catalog; click-only downloads from each server's official source, verified before extraction; hosting in Monolith's job; installed servers used when the user picks them (chosen).
* D. Let the servers' own ecosystems install them (run `npm install -g`, `pip install`, `rustup component add`) on the user's behalf.

## Decision Outcome

Chosen option: C, because it is what the user asked for and every step that touches the network or runs a program stays behind a click, a pinned hash and a reviewed list.

### Sources and the catalog

* A catalog embedded in the binary (`crates/monolith-lsp-manager/catalog/servers.toml`) lists each server with: id, languages and file kinds; the pinned version; per-platform assets (Windows x64 and arm64, or platform-independent) with the exact size and the SHA-256 or npm `integrity`; the publisher's own checks (GitHub's asset `digest`, a checksum file, a minisign signature with the key pinned, the npm registry's record); the licence (SPDX) with a link; the runtime; the launch; where detection looks; where "Check for updates" asks.
* The first catalog (17 entries, read on 2026-11-24 from the publishers' records; no server binary was downloaded to fill it): rust-analyzer, clangd, basedpyright, Pyright, Ruff, the TypeScript server with TypeScript 6.0.3, the HTML/CSS/JSON/ESLint servers, the YAML and Bash servers, the Tailwind CSS server, the Lua server, Marksman, Tinymist, ZLS, TexLab, Eclipse JDT LS, and Node.js as a runtime.
* Official hosts only: each entry lists the hosts a click may reach, redirects included (GitHub: `github.com`, `api.github.com`, `release-assets.githubusercontent.com`, `objects.githubusercontent.com`; npm: `registry.npmjs.org`; `nodejs.org`; `download.eclipse.org`). A catalog test checks every entry against that table; the loader refuses any URL that is not HTTPS or not on the entry's hosts; Anthropic and OpenAI hosts are refused by the loader and by the fetcher whatever a catalog says.
* The catalog changes only through a reviewed commit. `scripts/update-lsp-catalog.mjs` (dev only, real network, not in the gate) proposes new versions with the publishers' digests and sizes, regenerates the npm lockfiles from metadata, and lists off-list licences in them.

### When the network is used

* Downloads (`lsp_install`, `lsp_install_update`) and update checks (`lsp_check_updates`) run only on a click. The crate's network functions take a `UserClick` (made only in the desktop's command handlers, checked by a source scan) or a `ScheduledCheck` (made only by the opt-in schedule).
* "Check for language-server updates when Monolith starts" is off by default, checks at most once a day and never installs. It is the only request without a click, and only after the user turned it on.
* Opening Settings, the first-open prompt, detection, the resolver and hosting make no request.
* The fetcher: `ureq` 3.5.2 over native-tls (SChannel, the system's roots; no webpki bundle, no C build), HTTPS only, no cookies, no compression, a plain `Monolith/<version>` user agent, redirects followed by the manager hop by hop (each checked like the first URL, at most 5), the exact catalog size or a metadata cap, a time cap. Logs name the host and the grant, never a URL.

### Verify and store

* Downloads go to `<MONOLITH_HOME>\lsp\.partial\`. Before anything is extracted: the catalog's SHA-256 or npm integrity, then each publisher check the catalog lists.
* Extraction refuses absolute, drive and `..` paths, alternate data streams, device names, trailing dots and spaces, links and special files, and duplicates (`create_new`); it caps entries and sizes on the bytes written and checks the tree for reparse points afterwards.
* npm packages without dependencies are single tarballs, verified by integrity; npm never runs. Packages with dependencies install with the pinned Node.js's own npm from a lockfile shipped in the catalog: `npm ci --ignore-scripts --no-audit --no-fund --no-update-notifier --omit=dev` with the catalog's registry and empty user and global configs, so no install script runs and every tarball is integrity-checked.
* `install.json` records the server, version, origin (`catalog` or `update`), the assets with their URLs, hashes and passed checks, and every file's SHA-256; then one rename makes `<MONOLITH_HOME>\lsp\<server>\<version>\`. Any failure, a cancel included, removes the staging folder: nothing installed, nothing in `.partial`.
* `lsp\` has the protected DACL of the data root. Before a managed server's first start in each app run, its launch files are hashed against `install.json`; a mismatch refuses to start (`tampered`) and the UI offers Reinstall.

### Runtimes and installed servers

* Node.js is the only runtime Monolith downloads (a pinned LTS from nodejs.org, checked with `SHASUMS256.txt`), used only to run servers. An installed Node.js is used when the user picks it and its version meets the server's `engines`. Java (Eclipse JDT LS) comes only from the user's install. Other runtimes are not downloaded.
* Detection (PATH entries, named folders, rustup's toolchains, the global npm folder) only reads the file system; a found server is used only when the user picks it ("Use installed"). Custom servers are an absolute `.exe` with arguments. Project-local binaries (`node_modules\.bin`) are never detected: they are repository code (C10).

### Updates

* Never automatic (above). A check asks each entry's source. A newer version is offered only when the publisher publishes a digest for every asset (GitHub `digest`, npm `integrity`, Node.js's checksums) and is labelled "Not in Monolith's reviewed catalog"; npm packages with dependencies are not offered. Installing it is its own click, verified against those digests, which stay in Rust (the webview never supplies a hash).

### Hosting

* Each server is a pipe child (`monolith_pty::process::PipeConfig`): an absolute program, a complete environment, its own kill-on-close job, no console window. One server per launch and folder.
* The environment is the user's default environment block without the Appendix B families and without `MONOLITH_*`, plus the launch's additions, which cannot bring a removed name back.
* `lsp_start` runs only in a folder with the user's Monolith trust (the chats' gate) and after the user confirmed that exact launch for that folder (L16; a changed command line asks again). W4-10's ADR "Language-server trust and hosting" owns the confirmation dialog and the lifecycle.
* Messages cross the IPC as one `ArrayBuffer` per LSP body (a `Channel`), with Content-Length framing in Rust, 16 MiB per message, 8 KiB of headers, a bounded queue; a malformed or oversize frame ends the server. Rust neither reads nor rewrites messages. stderr stays in memory (256 KiB) and is never logged.

### Licences

* Every entry carries its SPDX licence. The UI shows it with a link in Settings and in the prompt, before any download.
* A licence outside brief §12.4's list gets the notice "<server> is licensed under <licence>, which is not one of the licences Monolith itself ships under. It is downloaded from <source> and runs as a separate program." Today: TexLab (GPL-3.0-only), Eclipse JDT LS (EPL-2.0), and the Bash Language Server through one dependency in its lockfile (minimatch, BlueOak-1.0.0).
* Such servers are downloaded by the user from their publishers and run as separate programs over stdio; Monolith neither redistributes nor links them (the lead's reading, not legal advice). They never go into an installer, an offline bundle or THIRD_PARTY_NOTICES; bundling them would need the licence-exception route (brief §12.4, L12). Monolith never modifies them.
* Never offered: servers whose licence ties them to a publisher's products (Pylance, the Microsoft C/C++ extension's server) and servers without a clear licence until reviewed (wgsl-analyzer).

### Consequences

* Good, because code intelligence works without installing anything by hand, from the publishers' own builds, and nothing reaches the network until the user clicks.
* Good, because a tampered, truncated or substituted download, a redirect elsewhere, a zip-slip entry or a changed executable is refused with nothing left behind.
* Good, because the catalog is reviewable text and the fetcher cannot reach anything the catalog does not name.
* Bad, because the catalog must be maintained: publishers change asset names, stop publishing digests (taplo publishes none), or retag releases. The dev script and the update check's "not verifiable" status surface it.
* Bad, because Node.js plus a server is tens of MB, and the TypeScript server brings its own TypeScript.
* Bad, because a third HTTP stack joins the graph (ureq and native-tls on Windows); W4-07's registry client should share it.

### Confirmation

* `crates/monolith-lsp-manager/tests/downloads.rs` against a local HTTPS fixture with a test CA made at runtime (no internet): good, tampered, truncated, oversize, zip-slip, links, duplicates, bad signature, publisher mismatch, redirect to `http://` (the plain server sees no request), redirect to another host, cancel, a changed executable, a week of starts without a request, the opt-in daily check, updates only with a publisher digest, the prompt asked once with "Never" kept across restarts.
* `tests/host.rs`: order (a 10 MB message between two small ones, a 500-message flood), caps, stderr, the environment without Claude or Monolith names, and the Installed and Custom sources starting a fake server found on a fixture PATH.
* `tests/catalog.rs`: official hosts only, no Anthropic or OpenAI host (a poisoned catalog is refused), a licence on every entry with the off-list ones exactly flagged, the lockfiles from the registry with integrity and their off-list licences declared.
* Unit tests: `npm ci` always carries `--ignore-scripts` (an argument test), the licence list equals `deny.toml`'s, SPDX expressions, framing, extraction names.
* Desktop: clicks only in command handlers, servers lose every name a chat's environment loses, opening the manager fetches nothing; every command in the ACL list.
* UI (vitest): no network action without a trusted click, a source scan over `src/lib`, the prompt's answers, the licence notice.
* `MONOLITH_LSP_LIVE=1 cargo test -p monolith-lsp-manager --test live`: one real download (ZLS), never in the gate.

## Pros and Cons of the Options

### A. Detect installed servers only

* Good, because Monolith downloads nothing.
* Bad, because it is not what the user decided (U2): code intelligence would need manual installs.

### B. Ship servers in the installer

* Good, because it works offline from the first start.
* Bad, because it redistributes third-party binaries (GPL-3.0 TexLab, EPL-2.0 JDT LS) and their notices, grows the installer by hundreds of MB, and needs a release for every server update.

### C. The pinned catalog with click-only, verified downloads (chosen)

* Good, because of the consequences above.
* Bad, because the catalog needs upkeep.

### D. The ecosystems' own installers

* Good, because no catalog is needed.
* Bad, because install scripts run (npm, pip), versions and sources are whatever the user's configuration says, and nothing is verified against a reviewed hash.

## More Information

* Threat-model rows: ADR 0003 T29-T32 (proposed): T29 tampered or substituted server downloads; T30 the manager as a network surface; T31 npm install scripts and dependency trees; T32 language servers running in folders (with W4-10). The mitigations are the sections above.
* Revisit when a publisher stops publishing digests for an entry, when an entry's licence changes, or when W4-07 picks its HTTP client.
