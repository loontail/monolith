---
status: accepted
date: 2026-11-25
decision-makers: the user (the redesign's Settings, Editor and terminal as drawn; R12, R20 of the redesign plan); lead agent (docs/design/redesign/accounts-settings.md 2.8, 6.9, package AS-4); accepted at the AS-4 merge
---

# Languages in Settings: one server per language, a switch, installs without npm

The number 0031 is the next free one across the branches at the time of AS-4; it may be renumbered at merge. It amends [ADR 0014](0014-language-servers-download-and-hosting.md) (catalog, updates, npm, runtimes, the prompt), [ADR 0020](0020-language-server-trust-and-hosting.md) (format on save) and [ADR 0018](0018-autosave-and-agent-edits.md) (the autosave switch). Where they disagree, this one wins.

## Context and Problem Statement

The approved Settings › Editor and terminal draws one row per language: a switch where a server is there, else Install, with "Rust", "TypeScript", "Svelte", "Python", "Go". W4-12 had built a list of servers with a choice per language (Managed, Installed, Custom), a first-open prompt, update checks with an opt-in at start, and npm running lockfile installs. Svelte had no server and Go only "use Custom" (accounts-settings.md S16). This ADR records what changed to get the drawn page and keep its promise that only a click does anything.

## Decision Drivers

* The picture and its words: a language is on or off, installed or not; nothing else to choose.
* C12 and the user's U2 rules: no request without a click; official sources; every download checked.
* C10: a program the repository brings is repository code.
* No migration of old data (R20): old state and settings are not read.

## Considered Options

* A. Keep the server list and its choices, and draw the rows over them.
* B. One server per language, a switch, Install by language (chosen).

## Decision Outcome

Chosen option: B, because the picture has no place for a choice, and every choice it removes is a way a request or a program could start without the user meaning it.

### The catalog

* One server per language; the catalog loader refuses a second. Pyright, Ruff and the Tailwind CSS server leave it (basedpyright stays for Python; Tailwind had no row of its own). Two come: the Svelte language server 0.18.6 from a reviewed lockfile, and gopls 0.24.0.
* The Svelte server depends on Svelte 4; its lockfile overrides it with Svelte 5.59.1 (and TypeScript 6.0.3), so Svelte 5 files are checked by a Svelte 5 compiler. It is started with `isTrusted: false`: the project's own `svelte.config.js` and compiler are not loaded (C10). The server then reports TypeScript's diagnostics of a component (its script and the expressions of its markup) but not the Svelte compiler's own (syntax errors, accessibility warnings): it gives those only to a trusted workspace or to a client that pulls diagnostics, and the editor's client pulls them (FE-4).
* gopls is built by the user's Go, 1.27 or newer, found on `PATH` or in Go's install folder, read from its file without running it: `go install -modcacherw golang.org/x/tools/gopls@v0.24.0` with an environment of Monolith's own (`GOPROXY=https://proxy.golang.org`, `GOSUMDB=sum.golang.org`, `GOTOOLCHAIN=local`, `GOVCS=*:off`, `GOFLAGS=`, `GOENV=off`, `CGO_ENABLED=0`, `GOPATH`, `GOCACHE`, `GOMODCACHE` and `GOBIN` in the staging folder; the user's own `GO*` names are dropped). Without Go the row says "Needs Go 1.27 or newer" and "How to install" opens go.dev behind the link dialog. Monolith does not download Go.

### A switch per language, and its consent

* A language's switch lives in the manager's `lsp\state.json` (`switches: { <language>: { on, found } }`), written only by `lsp_language_set`, a click. The setting `editor.languages` is gone.
* Install (`lsp_install(language)`) first shows what comes and from where (version, licence, size, source, Node.js when it comes along, the `go install` line); its Install is the click that downloads, installs and turns the language on.
* A server found on the PC (PATH, named folders, rustup's toolchains; a rustup stand-in that only forwards to a missing component is not one) is "Found: <server> from <where>". Its switch on is the consent to run exactly the program found then; a different program later is off again.
* The L16 confirmation per folder is gone with FE-4 (ADR 0020, amended): the switch or Install is the consent; only a program inside the folder is reviewed (`lsp_confirm_start`).

### No update checks

* `lsp_check_updates`, the opt-in check at start, `lsp_install_update`, offers outside the catalog and the Custom choice are gone, with the first-open prompt and its commands. Nothing reaches the network unless the user clicks Install, Update or Try again.
* Update installs the catalog's pinned version when an older one is installed; a newer Monolith brings a newer catalog. After an install, other versions of that server are removed. An update or a repair keeps the language's switch as it was: only a first install turns it on. A language that is off, whose downloaded server no other language uses, offers Remove rather than Update.

### npm never runs

* A lockfile install fetches every package of the reviewed lockfile from the registry, checks each tarball against the lockfile's `sha512` integrity before anything is unpacked, and unpacks it into `node_modules` itself, with the extraction rules of ADR 0014. No install script runs (the lockfiles' packages need none; one that has one is listed by `scripts/update-lsp-catalog.mjs --lockfiles`).
* Node.js: an installed one is used when its version, read from `node.exe`'s file version without running it, meets the server's minimum; else Monolith's pinned Node.js is installed with the first npm server and removed with the last.

### Format on save, autosave

* Format on save is one switch (`editor.formatOnSave`, off by default) for every language. It runs for Ctrl+S, Save All and a file that is left, never for the autosave of a pause.
* Save automatically (`editor.autosave`, on by default). Off, nothing saves itself, and closing an edited tab asks. On again, what was edited meanwhile saves after the pause.

### When a language stops

* Its switch off, Remove, or the project's trust taken back (Settings, Projects, Stop trusting) ends the servers concerned. Stop trusting also removes the project's L16 confirmations.

### Consequences

* Good, because a language is one control, and every request comes from a button that says what it does.
* Good, because no third-party installer runs: npm and its scripts are out of the path, and Go builds from the module proxy with the checksum database.
* Good, because Svelte and Go files get diagnostics.
* Bad, because a server not in the catalog cannot be used any more (Custom is gone), and there is no second server for a language.
* Bad, because a newer server comes only with a newer Monolith.
* Bad, because gopls needs the user's Go, and Go builds it (about 30 s on a first install).
* Good, because the Svelte compiler's own errors and warnings still show: they come by pull (`textDocument/diagnostic`), which the editor's client asks for since FE-4.

### Confirmation

* `crates/monolith-lsp-manager/tests`: a second server for a language refused, the lockfile packages fetched and checked without npm (a swapped tarball, an escaping path and another host refused, nothing left), gopls built by a stand-in `go` with the job's arguments and environment, an install without Go or with one too old refused, a failed or cancelled build leaving nothing, Node.js coming and going with the servers that need it and an installed one used by its file version, a switch holding only for what it was made for, an update removing the old version, no request without a click. `live.rs` installs one catalog server for real when asked (`MONOLITH_LSP_LIVE=1 MONOLITH_LSP_LIVE_SERVER=<id>`); AS-4 ran it with `svelte-language-server`.
* `lsp_manager::tests::clicks_come_only_from_command_handlers`: `UserClick` only in the five click commands.
* `lib/lsp/lsp.test.ts` and `components/settings/pages.dom.test.ts`: no install, switch, removal or cancel without the user's click; opening the page changes nothing.
* `workspace/autosaveSwitch.svelte.dom.test.ts`, `workspace/lsp/formatOnSave.test.ts`.

## More Information

[docs/design/lsp.md](../design/lsp.md) is the contract; accounts-settings.md 2.8 and 6.9 the page.
