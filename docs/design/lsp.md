# Language servers: the manager, the resolver contract and the host channel

Date: 2026-11-25. Status: built in W4-12, reshaped by AS-4 (one server per language, a switch, installs without npm, no update checks). Decision records: [ADR 0014](../adr/0014-language-servers-download-and-hosting.md), amended by [ADR 0031](../adr/0031-languages-in-settings.md); the editor's side is [ADR 0020](../adr/0020-language-server-trust-and-hosting.md).

The user decided on 2026-11-24 (ide-program U2) that Monolith downloads and hosts language servers itself. The page is Settings, Editor and terminal ([redesign/accounts-settings.md](redesign/accounts-settings.md) 2.8, 6.9).

## 1. Pieces

| Piece | Where | What it does |
|---|---|---|
| Catalog | `crates/monolith-lsp-manager/catalog/servers.toml` (embedded), `catalog/npm/<id>/` | 16 pinned entries, one server per language, with their official sources, hosts, sizes, hashes, publisher checks, licences, runtimes and launches; four npm lockfiles; Node.js as a runtime |
| Manager | `crates/monolith-lsp-manager` (`Manager`) | the overview by language, the switches, installs, removal, the resolver |
| Network | `net.rs` (`Fetcher`) | the only HTTP client: HTTPS over SChannel, the entry's hosts, redirects checked per hop, caps |
| Host | `host/` (`Host`, `HostRegistry`, `frame`) | one pipe child per server and folder, Content-Length framing with caps, stderr in memory |
| IPC | `apps/desktop/src-tauri/src/lsp_manager.rs` | 11 commands (§4, §5), the trust gate for hosting and the Review of a program inside the folder |
| UI | `lib/lsp/*` (port, store), `lib/workspace/lsp/rows.ts`, `components/settings/editor/*`, `components/workspace/lsp/*` | Settings, Editor and terminal; the editor's client |
| Dev script | `scripts/update-lsp-catalog.mjs` | proposes catalog updates from the publishers' records (dev only, real network) |

Languages and their servers: Rust (rust-analyzer), C and C++ (clangd), Python (basedpyright), TypeScript and JavaScript (TypeScript Language Server), Svelte (Svelte Language Server), HTML, CSS, JSON (vscode-langservers-extracted), YAML, shell (Bash Language Server), Go (gopls), Lua, Markdown (Marksman), Typst (Tinymist), Zig (ZLS), LaTeX (TexLab), Java (Eclipse JDT LS). `tests/catalog.rs` refuses a second server for a language.

## 2. When the network is used

Only `lsp_install(language)` reaches the network: Install (after its dialog), Update, Try again, each the user's click in the window.

There is no update check, at start or on a click: Update installs the catalog's pinned version when an older one is installed, and a newer Monolith brings a newer catalog. Everything else is local: opening Settings, detection, the switches, the resolver, hosting.

How it is enforced:
- Every network function in the crate takes a `grant::UserClick`.
- `UserClick::clicked` appears only in the desktop's `#[tauri::command]` handlers of the five click commands (`lsp_manager::tests::clicks_come_only_from_command_handlers`).
- The UI store refuses install, switch, cancel and remove whose event is not `isTrusted`; a source scan keeps those calls in click handlers (`lib/lsp/lsp.test.ts`), and `components/settings/pages.dom.test.ts` clicks through the page.
- The fixture tests count requests on the server side: starts, overviews and switches make none; a click makes them (`tests/downloads.rs`).

## 3. The resolver contract (W4-10)

```rust
pub struct ServerLaunch {
    pub server: String,                       // catalog id
    pub name: String,
    pub program: PathBuf,                     // absolute; started by path, never searched
    pub args: Vec<String>,
    pub env_additions: Vec<(String, String)>, // added to the server environment
    pub version: Option<String>,
    pub source: LaunchSource,                 // Managed | Found
}
impl ServerLaunch { pub fn fingerprint(&self) -> String }  // what the Review of a program in the folder records

Manager::resolve(language, root, user_default_env) -> Result<ServerLaunch, ManagerError>
```

A language resolves only while its switch is on (`state.json` `switches`):
- **Managed**: the newest install of the language's server. A native program, `node <script> <args>` for npm servers, or `java <args>` for Eclipse JDT LS (`${install}`, `${data}`, `${glob:…}` expanded; Java comes from `JAVA_HOME` or `PATH`). Node.js is an installed one whose `node.exe` file version meets the server's minimum, else Monolith's pinned download.
- **Found**: the program detection found when the user turned the switch on (PATH, named folders, rustup's toolchains, global npm). It must still be the one detection finds; another one is off until the switch is turned on again.
- Otherwise `notConfigured`.

Before a managed launch's first start in each app run, the program (and, for npm servers, the script and `node.exe`) is hashed against `install.json`; a mismatch is `tampered`, and the UI offers Reinstall.

Per-language launches: an entry may start a different program of the same install for some languages (`[server.launches]`: the CSS and JSON servers of `vscode-langservers-extracted`).

**Notes for W4-10.**
- `typescript-language-server` resolves `tsserver` from the workspace's `node_modules` first. A project's own TypeScript is repository code (C10). Pass `initializationOptions.tsserver.path` pointing at the pinned `node_modules/typescript/lib` of the install unless the user confirmed the project's own.
- `bash-language-server` starts with `start` (not `--stdio`); `tinymist` with `lsp`; `marksman` with `server`. The catalog carries these.
- `svelte-language-server` is started with `initializationOptions.isTrusted: false`: the project's own Svelte compiler and `svelte.config.js` are not loaded (C10); its own Svelte is 5.59.1 by the lockfile's override. Untrusted, it pushes TypeScript's diagnostics (script and markup expressions) but not the compiler's (syntax, a11y); those come only in pull mode (`textDocument/diagnostic`), which the editor's client asks for a moment after each change wherever a server offers it, beside what the server pushes (`lib/workspace/lsp/diagnostics.ts`).
- The archive layouts were not inspected (no real download ran). The launch finds a program by exact relative path, else by its unique file name in the install (`clangd_23.1.0/bin/clangd.exe`). The opt-in live test (`MONOLITH_LSP_LIVE=1 [MONOLITH_LSP_LIVE_SERVER=<id>] cargo test -p monolith-lsp-manager --test live`) shows a server's real layout.

## 4. Hosting (the channel W4-10's transport uses)

```text
lsp_launch_preview(language, projectId, worktreeId?) -> { launch, fingerprint, folder, trusted, confirmed, projectLocal, needsConfirm }
lsp_confirm_start(language, projectId, worktreeId?, fingerprint)   // click; the Review of a program inside the folder
lsp_start(language, projectId, worktreeId?, onMessage: Channel<ArrayBuffer>, onEvent: Channel<HostEvent>)
    -> { hostId, launch, attached }
lsp_send(hostId, message: string)
lsp_stop(hostId)
lsp_output(hostId) -> string                                      // stderr, in memory only
```

- **Gates** (ADR 0020 as amended by FE-4). `lsp_start` needs the folder's Monolith trust (the chats' gate, `trust::require_trusted_in`). The language's switch, or its Install, is the consent to run its server: in a trusted folder it starts without a further question. Only a launch whose program, or a path among its arguments, lies inside the folder itself (`projectLocal`, repository code, C10) needs a recorded confirmation of exactly that launch fingerprint, server and folder (`lsp.confirm.project.<id>.<server>` or `lsp.confirm.worktree.<id>.<server>` in the settings table), made by the editor's Review (strip 14) through `lsp_confirm_start`. A changed command line asks again (`launchChanged`); `lsp_confirm_start` for a launch from outside the folder is `notNeeded` and records nothing. Errors: `trustRequired`, `confirmationNeeded`, `switchedOff`, `tampered`, `notInstalled`, `runtimeMissing`.
- **One server per (launch, folder).** A second `lsp_start` for the same language and folder attaches the new channels to the running server (`attached: true`). The check and the spawn are one step under a lock. W4-10's client stops an attached server and starts it again: `initialize` runs once per process, so a new client cannot take over the old one's session.
- **Messages.** One LSP body per `ArrayBuffer` on `onMessage`, in order; the transport decodes UTF-8 and hands the string to `@codemirror/lsp-client`. `lsp_send` takes one JSON string; Rust adds the `Content-Length` header. Rust neither reads nor rewrites messages.
- **Caps.** 16 MiB per message in either direction (`host::MAX_MESSAGE`, to calibrate), 8 KiB of headers, 256 queued messages (a full queue is `queueFull`, not growth). An oversize or malformed frame from the server ends it with `HostEvent::Failed { code: "messageTooLarge" | "badHeader" | … }`.
- **Lifecycle.** `HostEvent::Exited { code }` when the process ends. `lsp_stop` closes stdin, then ends the job after 2 s. Every server ends with the app (its kill-on-close job, and `LspState::shutdown` on exit). W4-10's client adds `initialize`/`shutdown`, the idle stop and the one automatic restart (`lib/workspace/lsp/server.svelte.ts`; ADR 0020). A language's switch off and Remove end its servers; Stop trusting a project ends the servers in its folders (`LspState::stop_in`) and deletes its `lsp.confirm.*` keys.
- **Environment.** The user's default environment block (`CreateEnvironmentBlock`, never Monolith's own) without the Appendix B families (Claude, Anthropic, OTEL, VSCODE, `TERM_PROGRAM`, tracing, …), without other AI services' `CODEX_*`, `OPENAI_*`, `AZURE_OPENAI_*` and `CHATGPT_*`, and without `MONOLITH_*`; plus the launch's `env_additions`, which cannot bring a removed name back. A desktop test checks the lists cover the chats' (`servers_lose_every_name_a_chat_loses`).
- **Process.** `monolith_pty::process::PipeConfig`: absolute program, complete environment, the folder as the working directory, its own kill-on-close job, no console window.

A minimal TypeScript transport for W4-10:

```ts
const onMessage = new Channel<ArrayBuffer>();
const onEvent = new Channel<HostEvent>();
const decoder = new TextDecoder();
const handlers = new Set<(m: string) => void>();
onMessage.onmessage = (buf) => { const text = decoder.decode(buf); for (const h of handlers) h(text); };
const { hostId } = unwrap(await commands.lspStart(language, projectId, worktreeId, onMessage, onEvent));
const transport = {
  send: (message: string) => void commands.lspSend(hostId, message),
  subscribe: (h: (m: string) => void) => handlers.add(h),
  unsubscribe: (h: (m: string) => void) => handlers.delete(h),
};
```

## 5. Settings, Editor and terminal

| Command | Network | What |
|---|---|---|
| `lsp_overview` | no | the languages: state (`notInstalled`, `found`, `installed`), switch, version, the catalog's version when another is installed, what was found, disk use, what it needs, the offer (version, licence, off-list licences, source, size, Node.js, the Go command) |
| `lsp_language_set(language, on)` | no, click | the switch; for a found server, the consent to run the program found now |
| `lsp_install(language, onProgress)` | click | download or build, verify, unpack, install, switch on; Node.js first when needed |
| `lsp_cancel_install(language)` | no, click | nothing stays in `.partial` |
| `lsp_remove(language)` | no, click | stops its servers, removes every version and the switch; Node.js when no other server needs it |

Progress: `{ phase: downloading | verifying | installing | done, received, total }`. A row is the switch where a server is there ("Found: rust-analyzer from rustup", "2026-11-23 is available" with Update, "Stopped after 2 crashes" with Try again, the size with Remove when off, before an Update; an update keeps the switch); else Install, which opens "Install basedpyright for Python" with what comes, or "Needs Go 1.27 or newer" with How to install (go.dev behind the link dialog). The rows keep their order while the page is open.

## 6. Store and verification

`<MONOLITH_HOME>\lsp\` has the protected DACL (paths.rs). Layout: `.partial\` (in-flight installs, swept at start), `.trash\`, `.data\<id>\<folder hash>\` (JDT LS's `-data`), `<id>\<version>\` with `install.json`, `state.json` (`{ schema, switches }`).

An install: download each asset into `.partial` (exact catalog size, 30 min cap), check the catalog's SHA-256 or npm integrity, then each publisher check (`githubDigest`, `sha256File`, `minisign`, `npmRegistry`), then extract (no absolute or `..` paths, no streams, no device names, no links, `create_new`, caps), then `install.json` (every file's SHA-256), then one rename into place, then the other versions of that server go. Any failure removes the staging folder.

- **Lockfile entries** (`npm = { package, registry, size }`): every package of `catalog/npm/<id>/package-lock.json` is fetched from the registry, checked against its `sha512` integrity, and unpacked by Monolith at the lockfile's path (`node_modules/a/node_modules/b`). npm never runs; no install script runs.
- **Go entries** (`go = { module }`): `go install -modcacherw <module>@v<version>` with the user's Go (1.27 or newer, by its `VERSION` file) and Monolith's own Go environment: the proxy and checksum database, no toolchain switch, no version control, no cgo, `GOPATH`, `GOCACHE`, `GOMODCACHE` and `GOBIN` in the staging folder, the user's `GO*` dropped (`install::go_env`). The built program is hashed into `install.json` like a download.

## 7. Open points

- **Real-layout check.** rust-analyzer (W4-10) and svelte-language-server (AS-4) were installed for real. The other entries stay unverified until one real install each: `MONOLITH_LSP_LIVE=1 MONOLITH_LSP_LIVE_SERVER=<id>` runs one.
- **Signatures for npm.** The registry's ECDSA `signatures` are not verified in Rust. The pinned integrity in the reviewed lockfile is checked for every package.
- **More entries.** taplo (no published digest), PowerShell Editor Services, elixir-ls, OmniSharp, csharp-ls come with later catalog updates, one server per language.
