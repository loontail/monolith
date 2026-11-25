# Language servers: the manager, the resolver contract and the host channel

Date: 2026-11-24. Status: built in W4-12 (branch `task/w4-12`). Owners: W4-12 (this document, the manager, the host), W4-10 (the editor's LSP client), W3-14 (the first-open prompt's call site). Decision record: [ADR 0014](../adr/0014-language-servers-download-and-hosting.md) (the number may change at merge).

The user decided on 2026-11-24 (ide-program U2) that Monolith downloads and hosts language servers itself. This note is the contract the later work packages build on. The plan is [ide-program.md](ide-program.md) W4-12 and W4-10.

## 1. Pieces

| Piece | Where | What it does |
|---|---|---|
| Catalog | `crates/monolith-lsp-manager/catalog/servers.toml` (embedded), `catalog/npm/<id>/` | 17 pinned entries with their official sources, hosts, sizes, hashes, publisher checks, licences, runtimes and launches; three npm lockfiles |
| Manager | `crates/monolith-lsp-manager` (`Manager`) | overview, prompt state, choices, installs, removal, update checks, the resolver |
| Network | `net.rs` (`Fetcher`) | the only HTTP client: HTTPS over SChannel, the entry's hosts, redirects checked per hop, caps |
| Host | `host/` (`Host`, `HostRegistry`, `frame`) | one pipe child per server and folder, Content-Length framing with caps, stderr in memory |
| IPC | `apps/desktop/src-tauri/src/lsp_manager.rs` | 17 commands (§5), the trust and confirmation gates for hosting |
| UI | `lib/lsp/*`, `components/settings/languages/*`, `components/workspace/lsp/*` | Settings › Editor and terminal, the prompt, the stores |
| Dev script | `scripts/update-lsp-catalog.mjs` | proposes catalog updates from the publishers' records (dev only, real network) |

## 2. When the network is used

Only these reach the network, each from the user's click in the window:

- `lsp_install` ("Download", "Reinstall", the prompt's "Download and use");
- `lsp_install_update` ("Install <version>" after a check found a verifiable one);
- `lsp_check_updates` ("Check for updates").

And one opt-in: "Check for language-server updates when Monolith starts", off by default, at most once a day, checks only (installing stays a click). Everything else is local: opening Settings, the prompt, detection, the resolver, hosting.

How it is enforced:
- Every network function in the crate takes a `grant::UserClick` (downloads) or a `grant::CheckGrant` (checks: a click, or the `ScheduledCheck` that only `updates::due` creates while the setting is on).
- `UserClick::clicked` appears only in the desktop's `#[tauri::command]` handlers (`lsp_manager::tests::clicks_come_only_from_command_handlers`).
- The UI store refuses network actions whose event is not `isTrusted`; a source scan keeps those calls in click handlers (`lib/lsp/lsp.test.ts`).
- The fixture tests count requests on the server side: a simulated week of starts, Settings and the prompt make none; a click makes one (`tests/downloads.rs`).

## 3. The resolver contract (W4-10)

```rust
pub struct ServerLaunch {
    pub server: String,                       // catalog id, or "custom"
    pub name: String,
    pub program: PathBuf,                     // absolute; started by path, never searched
    pub args: Vec<String>,
    pub env_additions: Vec<(String, String)>, // added to the server environment
    pub version: Option<String>,
    pub source: LaunchSource,                 // Managed | Installed | Custom
}
impl ServerLaunch { pub fn fingerprint(&self) -> String }  // what L16's confirmation records

Manager::resolve(language, root, user_default_env) -> Result<ServerLaunch, ManagerError>
```

Sources, per language (`state::Choice`):
- **Managed**: the newest install of the chosen catalog server. A native program, or `node <script> <args>` for npm servers (Node.js is Monolith's pinned download unless the user picked an installed one with a high enough version), or `java <args>` for Eclipse JDT LS (`${install}`, `${data}`, `${glob:…}` expanded; Java comes from `JAVA_HOME` or `PATH`).
- **Installed**: a path detection found for a catalog server (PATH, named folders, rustup, global npm). The path must still be one detection finds.
- **Custom**: an absolute `.exe` and arguments the user entered (no `.cmd`/`.bat` shim: CreateProcess starts the program by path).
- **No choice**: a managed install of one of the language's servers in catalog order, else `notConfigured`.

Before a managed launch's first start in each app run, the program (and, for npm servers, the script and `node.exe`) is hashed against `install.json`; a mismatch is `tampered`, and the UI offers Reinstall.

Per-language launches: an entry may start a different program of the same install for some languages (`[server.launches]`: the CSS and JSON servers of `vscode-langservers-extracted`).

**Notes for W4-10.**
- `typescript-language-server` resolves `tsserver` from the workspace's `node_modules` first. A project's own TypeScript is repository code (C10). Pass `initializationOptions.tsserver.path` pointing at the pinned `node_modules/typescript/lib` of the install unless the user confirmed the project's own.
- `bash-language-server` starts with `start` (not `--stdio`); `ruff` with `server`; `tinymist` with `lsp`; `marksman` with `server`. The catalog carries these.
- The archive layouts were not inspected (no real download ran). The launch finds a program by exact relative path, else by its unique file name in the install (`clangd_23.1.0/bin/clangd.exe`). The opt-in live test (`MONOLITH_LSP_LIVE=1 cargo test -p monolith-lsp-manager --test live`) shows ZLS's real layout.

## 4. Hosting (the channel W4-10's transport uses)

```text
lsp_launch_preview(language, projectId, worktreeId?) -> { launch, fingerprint, folder, trusted, confirmed }
lsp_confirm_start(language, projectId, worktreeId?, fingerprint)   // click; L16 confirmation
lsp_start(language, projectId, worktreeId?, onMessage: Channel<ArrayBuffer>, onEvent: Channel<HostEvent>)
    -> { hostId, launch, attached }
lsp_send(hostId, message: string)
lsp_stop(hostId)
lsp_output(hostId) -> string                                      // stderr, in memory only
```

- **Gates.** `lsp_start` needs the folder's Monolith trust (the chats' gate, `trust::require_trusted_in`) and a recorded confirmation for exactly that launch fingerprint, server and folder (`lsp.confirm.project.<id>.<server>` or `lsp.confirm.worktree.<id>.<server>` in the settings table). A changed command line asks again (`launchChanged`). Errors: `trustRequired`, `confirmationNeeded`, `tampered`, `notConfigured`, `runtimeMissing`.
- **One server per (launch, folder).** A second `lsp_start` for the same language and folder attaches the new channels to the running server (`attached: true`). The check and the spawn are one step under a lock. W4-10's client stops an attached server and starts it again: `initialize` runs once per process, so a new client cannot take over the old one's session.
- **Messages.** One LSP body per `ArrayBuffer` on `onMessage`, in order; the transport decodes UTF-8 and hands the string to `@codemirror/lsp-client`. `lsp_send` takes one JSON string; Rust adds the `Content-Length` header. Rust neither reads nor rewrites messages.
- **Caps.** 16 MiB per message in either direction (`host::MAX_MESSAGE`, to calibrate), 8 KiB of headers, 256 queued messages (a full queue is `queueFull`, not growth). An oversize or malformed frame from the server ends it with `HostEvent::Failed { code: "messageTooLarge" | "badHeader" | … }`.
- **Lifecycle.** `HostEvent::Exited { code }` when the process ends. `lsp_stop` closes stdin, then ends the job after 2 s. Every server ends with the app (its kill-on-close job, and `LspState::shutdown` on exit). W4-10's client adds `initialize`/`shutdown`, the idle stop and the one automatic restart (`lib/workspace/lsp/server.svelte.ts`; ADR 0020).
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

## 5. Settings and the prompt (W3-14, W4-10)

| Command | Network | What |
|---|---|---|
| `lsp_overview` | no | catalog, installs, disk use, detection, choices, the update setting |
| `lsp_install(serverId, onProgress)` | click | download, verify, extract, install |
| `lsp_install_update(serverId, onProgress)` | click | the offer the last check found |
| `lsp_cancel_install`, `lsp_remove` | no | cancel (nothing stays in `.partial`); remove all versions, stopping running servers first |
| `lsp_check_updates(serverIds?)` | click | each entry's update source |
| `lsp_set_check_on_start(enabled)` | no | the opt-in (off by default) |
| `lsp_set_choice(language, choice?)` | no | Managed, Installed (a detected path), Custom |
| `lsp_use_installed_node(path?)` | no | runs that `node.exe --version` once, records it |
| `lsp_prompt(language)` | no | whether to ask, with the default server's facts and detected installs |
| `lsp_prompt_answer(language, answer, installedPath?)` | no | `download`, `useInstalled`, `notNow`, `never` |

**The first-open prompt.** W3-14 calls `lspPrompts.fileOpened(language)` when a file opens. The store asks `lsp_prompt`; if `ask` is true, `ServerPrompt` shows "Install the Rust language server (rust-analyzer, MIT OR Apache-2.0, 17 MB)?" with Download and use, Use installed (when detection found one), Not now and Never for <language>. Today it appears in the notices column (`NOTICE_CARDS`); W3-14 may mount `ServerPrompt` in the editor instead.

Prompt rules (asked once, remembered in `lsp\state.json`):
- **Download and use** records Managed and starts the download from the same click.
- **Use installed** records Installed with the detected path.
- **Not now** stops the prompt; Settings, and any passive offer the editor shows, stay.
- **Never for <language>** stops the prompt and the passive offer. It sticks across restarts.
- **Close (×)** records nothing and keeps quiet for the rest of the run.

Languages are catalog ids (`rust`, `python`, `typescript`, `c`, `cpp`, `json`, `shell`, …). W3-14 maps file kinds to them; each entry lists its `file_kinds`.

## 6. Store and verification

`<MONOLITH_HOME>\lsp\` has the protected DACL (paths.rs). Layout: `.partial\` (in-flight installs, swept at start), `.trash\`, `.data\<id>\<folder hash>\` (JDT LS's `-data`), `<id>\<version>\` with `install.json`, `.npm-cache\`, `state.json`.

An install: download each asset into `.partial` (exact catalog size, 30 min cap), check the catalog's SHA-256 or npm integrity, then each publisher check (`githubDigest`, `sha256File`, `minisign`, `npmRegistry`), then extract (no absolute or `..` paths, no streams, no device names, no links, `create_new`, caps), then for lockfile entries `npm ci --ignore-scripts --no-audit --no-fund --no-update-notifier` with the pinned Node and empty user and global configs, then `install.json` (every file's SHA-256), then one rename into place. Any failure removes the staging folder.

Updates: a version newer than the catalog's is offered only with the publisher's own digest for every asset (GitHub `digest`, npm `integrity`, Node.js `SHASUMS256.txt`), labelled "Not in Monolith's reviewed catalog". npm packages with dependencies are not offered (they need a reviewed lockfile). The digests stay in Rust; the webview never supplies a hash.

## 7. Open points

- **Real-layout check.** rust-analyzer 2026-11-23 was installed for real and its launch path is right (W4-10; docs/research/spikes.md). The other zips stay unverified until one real install each: `MONOLITH_LSP_LIVE=1 MONOLITH_LSP_LIVE_SERVER=<id>` runs one.
- **ADR 0003 rows.** The threat-model rows for W4-12 are ADR 0003 T29-T32 (numbered at the W4-12 merge; the browser pane's rows take T33 onward).
- **Signatures for npm.** The registry's ECDSA `signatures` are not verified in Rust. The pinned integrity in the reviewed catalog, and the registry's own `dist.integrity` at install time, are checked.
- **More entries.** taplo (no published digest), PowerShell Editor Services, elixir-ls, OmniSharp, csharp-ls, gopls and the others in ide-program's table come with later catalog updates; Custom covers them now.
