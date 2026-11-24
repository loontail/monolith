## Tech stack versions

This area holds 77 claims: 51 confirmed, 22 new facts, 2 partially confirmed and 2 that need a CLI run. None is changed, contradicted or not found. Every version the brief pinned on 2026-11-21 is still the newest stable on 2026-11-22. That covers the Tauri crates and npm packages, the specta trio, notify 9 and notify-debouncer-full 0.8, rusqlite 0.43, rmcp 3.11, `windows` 0.62, webview2-com 0.39, xterm.js 6 with addon-webgl 0.19, portable-pty 0.9 and ACP 5.x. The deltas fill in missing detail rather than correcting errors. Four kinds stand out: a scaffold that conflicts with §9.2; a ConPTY layout that can fall back silently in three ways; majors the brief leaves unpinned (SvelteKit 3, TypeScript 7, pnpm 12); and Cargo feature declarations the brief does not spell out.

### Deltas

#### §7 Shell/UI and §10.3 (scaffold)
- **[high] §7 Shell/UI, §10.3 steps 2-3** (STK-21)
  - **Fact:** The scaffold from `pnpm create tauri-app --template svelte-ts` (npm create-tauri-app 4.7.5, crate 4.8.0) does four things:
    - writes `src-tauri/capabilities/default.json` with `core:default` and `opener:default`;
    - sets `"csp": null`;
    - adds `tauri-plugin-opener = "2"` and `@tauri-apps/plugin-opener ^2`;
    - registers a sample `greet` command.
  - In tauri-plugin-opener 2.7.3, `opener:default` lets JS open any `http://*`, `https://*`, `mailto:*` or `tel:*` URL. That conflicts with §9.2: only Monolith's own commands, no open-any-URL permission, a strict CSP. `withGlobalTauri` is not set, so that part already matches. Rust-side `Opener` calls "do not perform any scope check". Tauri injects `csp` in dev too unless `devCsp` is set.
  - **Change:** Add an explicit cleanup to §10.3 step 2 or 3:
    - Remove `opener:default` and decide which `core:*` permissions stay. Nobody inspected what `core:default` contains.
    - Either drop the opener plugin, or keep the crate only for a Rust-side `OpenerExt::open_url`. That call sits inside a Monolith command that runs after the user confirms the full URL, and the command must allow only http/https itself.
    - Delete `greet`.
    - Replace `csp: null` with the §9.2 CSP and set `devCsp`.
  - This is a missing instruction, not a design contradiction: step 3 already lists the "CSP and capability baseline".
  - **Evidence:** `create-tauri-app-4.8.0.crate`, `create-tauri-app-win32-x64-msvc-4.7.5.tgz`, `tauri-plugin-opener-2.7.3.crate`, `schema.tauri.app/config/2`, `brief-2026-11-22.md:388`, `brief-2026-11-22.md:456`.

#### §7 PTY
- **[high] §7 PTY** (STK-32)
  - **Fact:** The locations in the brief are right. The ConPTY package (1.25.261109001; the 1.26 preview has identical targets) ships one `OpenConsole.exe` per architecture the app can run on. An x64 build needs `x64\` and `arm64\`; an x86 build needs three, an ARM64 build one.
  - conpty.dll looks for the host in this order:
    1. `OpenConsole.exe` in its own folder;
    2. `<native-machine-arch>\OpenConsole.exe`, where the OS architecture (from IsWow64Process2) decides, not the process's;
    3. otherwise inbox `%SystemRoot%\System32\conhost.exe`, with no error.
  - So an x64 Monolith on ARM64 Windows that ships only `x64\OpenConsole.exe` silently runs conhost. winconpty.cpp was read from the main branch, not this package's tag; the strings in the shipped x64 dll fit that logic.
  - **Change:** Bundle `conpty.dll` next to the exe, plus `x64\OpenConsole.exe` and `arm64\OpenConsole.exe` from 1.25.261109001. S1's check that `OpenConsole.exe`, not `conhost.exe`, runs under the app is the only way to catch a wrong layout.
  - **Evidence:** `brief-2026-11-22.md:307`, `microsoft.windows.console.conpty.1.25.261109001.nupkg` (build targets, "x64 can only run on x64 and ARM64"), `microsoft/terminal main src/winconpty/winconpty.cpp`.
- **[medium] §7 PTY** (STK-29) - portable-pty 0.9.0 silently keeps kernel32's inbox ConPTY (conhost) when `conpty.dll` is missing, fails to load or lacks the symbols. There is no error and no API that says which variant is active. **Change:** at startup, detect the active ConPTY (from the loaded conpty.dll module path, or an `OpenConsole.exe` child in the Job Object), log it, and show it in Settings → Performance. **Evidence:** `portable-pty-0.9.0.crate` (src/win/psuedocon.rs).
- **[medium] §7 PTY** (STK-33) - conpty.h 1.25 declares only `Conpty*` functions. The x64 conpty.dll still exports both the classic and the `Conpty*` names (14 exports), so portable-pty's lookup by classic name works today. **Change:** on every package bump, check in S1 or CI that `CreatePseudoConsole`, `ResizePseudoConsole` and `ClosePseudoConsole` are still exported. Otherwise portable-pty falls back silently, as in STK-29. **Evidence:** `microsoft.windows.console.conpty.1.25.261109001.nupkg` (conpty.h, PE export table).
- **[medium] §7 PTY** (STK-31) - The brief names no version. The latest stable is 1.25.261109001 (files dated 2026-11-09). The other lines are 1.24.261001001 (stable) and 1.26.261109003-preview. The license is MIT and the package supports Windows 10.0.17763.0 and later. **Change:** pin 1.25.261109001, and record its version and MIT license in THIRD_PARTY_NOTICES. **Evidence:** `nuget microsoft.windows.console.conpty/index.json`, `microsoft.windows.console.conpty.nuspec` (1.25.261109001).
- **[medium] §7 PTY** (STK-30)
  - **Fact:** portable-pty always passes `INHERIT_CURSOR | PSEUDOCONSOLE_RESIZE_QUIRK | PSEUDOCONSOLE_WIN32_INPUT_MODE`, and its API cannot pass other flags.
  - conpty.h 1.25 adds `PSEUDOCONSOLE_GLYPH_WIDTH_*` (0x08/0x10/0x18) and `AMBIGUOUS_IS_WIDE` (0x20). portable-pty's unused `PASSTHROUGH_MODE = 0x8` now has the same value as `GLYPH_WIDTH_GRAPHEMES`. It is never passed, so this is harmless.
  - **Change:** S1 records how the fixed WIN32_INPUT_MODE flag behaves with xterm.js, which has no win32-input-mode support (STK-26). If other flags are needed, plan a small fork or a direct ConPTY wrapper on the `windows` crate.
  - **Evidence:** `portable-pty-0.9.0.crate`, `microsoft.windows.console.conpty.1.25.261109001.nupkg` (conpty.h).
- **[medium] §7 PTY / §10.2 S1 fallback** (STK-34) - The docs say ConPTY-backed hosts may coalesce incremental writes and leave stale fragments on screen. `CLAUDE_CODE_ALT_SCREEN_FULL_REPAINT=1` repaints every cell on every frame. Claude Code turns it on by itself for background sessions and agent view on Windows. **Change:** add it to the S1 fallbacks next to `CLAUDE_CODE_NO_FLICKER=1` (`brief-2026-11-22.md:441`), and note that S9 background sessions already get it. **Evidence:** `pages/fullscreen.md:283`, `pages/fullscreen.md:285`, `pages/env-vars.md:205`.

#### §7 Terminal
- **[medium] §7 Terminal** (STK-26)
  - **Fact:** xterm.js 6.0.0 has a public `windowsPty?: { backend?: 'conpty' | 'winpty', buildNumber?: number }` option.
    - **Row growth:** when the option is set, growing the row count appends blank lines at the bottom and leaves scrollback in place, which matches ConPTY's reprint. Only when it is unset does xterm pull rows back from scrollback. The verifier corrected the reader's reversed reading (Buffer.ts:184-191).
    - **Reflow:** with `buildNumber` set, reflow is on only when backend is `'conpty'` and `buildNumber` ≥ 21376. With no `buildNumber`, reflow stays on.
    - **Wrap heuristic:** the "last character is not whitespace" heuristic is on only when backend is `'conpty'` and `buildNumber` < 21376. The typings' doc comment describes a broader rule than the code implements.
    - **DEC 2026:** synchronized output is implemented, with a 1000 ms safety flush, and exposed as `modes.synchronizedOutputMode`.
    - **Missing:** there is no win32-input-mode (DECSET 9001), and `windowsMode` is now internal only.
  - **Change:** create every Terminal with `windowsPty: { backend: 'conpty', buildNumber }`, with `buildNumber` ≥ 21376 or omitted. S1 picks the value for the bundled OpenConsole and records the effect on resize and reflow.
  - **Evidence:** `@xterm/xterm@6.0.0 typings/xterm.d.ts`, `src/common/buffer/Buffer.ts`, `src/common/CoreTerminal.ts`, `src/common/InputHandler.ts`, `src/browser/services/RenderService.ts`, `brief-2026-11-22.md:306`.
- **[low] §7 Terminal** (STK-24) - addon-webgl 0.19.0 declares no peerDependencies. 0.18.0 peered xterm ^5, and the 0.20 betas peer ^6.1.0-beta.338, so pnpm will not flag a mismatched pair. **Change:** pin `@xterm/xterm 6.0.0` and `@xterm/addon-webgl 0.19.0` exactly and upgrade them as a pair. **Evidence:** `registry.npmjs.org/@xterm%2Faddon-webgl`.

#### §7 UI
- **[medium] §7 UI** (STK-15) - tauri-specta rc.29 enables no features by default: `derive` and `typescript`/`javascript` must be turned on explicitly. It already enables tauri's `specta` feature itself. It also pulls specta-serde ^0.0.15 and specta-util ^0.0.15, and both pin specta =2.0.0-rc.28. **Change:** declare `tauri-specta = { version = "=2.0.0-rc.29", features = ["derive", "typescript"] }`. The brief's "upgrade together" covers six crates: specta, specta-typescript, specta-serde, specta-util, tauri-specta and tauri-specta-macros. **Evidence:** `crates.io index tauri-specta`.
- **[medium] §7 UI** (STK-19)
  - **Fact:** The brief does not pin the SvelteKit major.
    - `@sveltejs/kit` latest is 3.4.0; the 2.x line continues under the `version-2` tag (2.70.4).
    - `adapter-static` latest is 4.0.1, which requires kit ^3.0.0-next.0. Its 3.0.x line is the one for kit 2.
    - Kit 3.4.0 needs vite ^8.0.12, svelte ^5.57.1, typescript ^6.0.0, vite-plugin-svelte ^7 and Node >=22.17.
    - The scaffold pins kit ^2.65.1 and adapter-static ^3.0.10, so Phase 1 starts on kit 2.
  - **Change:** record the SvelteKit major in an ADR. Either stay on kit 2.70.x with adapter-static 3.0.x, or move to kit 3.x with adapter-static 4.x, which needs Node ≥ 22.17. Never pair adapter-static 4 with kit 2.
  - **Evidence:** `registry.npmjs.org/@sveltejs%2Fkit`, `@sveltejs%2Fkit/latest`, `@sveltejs%2Fadapter-static/latest`, `create-tauri-app-4.8.0.crate`.
- **[medium] §7 UI / §12.1** (STK-20) - `typescript` latest is 7.0.2. TypeScript 7 is outside the declared ranges of svelte-check 4.7.8 (^5 or ^6), typescript-eslint 8.73.0 (>=4.8.4 <6.1.0) and kit 3.4.0 (^6). The scaffold pins `~6.0.3`. **Change:** pin `typescript ~6.0.3`, and do not move to TypeScript 7 until those three declare support. **Evidence:** `registry.npmjs.org/typescript`, `svelte-check/latest`, `typescript-eslint/latest`, `create-tauri-app-4.8.0.crate`.

#### §7 Code/diff
- **[medium] §7 Code/diff** (STK-38) - @pierre/diffs supports the highlighters `'shiki-js'` (the default), `'shiki-wasm'` and `'highlights'`. The last two need WebAssembly, which a CSP without `wasm-unsafe-eval` blocks, and the §9.2 CSP has none. The package depends on shiki ^3 or ^4. **Change:** keep `preferredHighlighter: 'shiki-js'` and never select the other two. **Evidence:** `diffs-1.6.4.tgz`, `@pierre%2Fdiffs/latest`.
- **[low] §7 Code/diff** (STK-36) - gix 0.90.0 depends on gix-diff ^0.70. gix-diff uses its own fork, gix-imara-diff ^0.3.2 (latest 0.3.3), under the name `imara-diff`, and re-exports it together with `UnifiedDiff`. A direct `imara-diff` 0.2 dependency would put a second diff engine in the tree. **Change:** prefer `gix::diff::blob` over a separate `imara-diff` 0.2, or accept two copies. **Evidence:** `crates.io index gix-diff`, `gix-diff-0.70.0.crate`, `crates.io index gix-imara-diff`.

#### §7 Rust core
- **[medium] §7 Rust core** (STK-58) - `rmcp::transport::stdio()` sits behind the `transport-io` feature, which is off by default. A pending read on tokio Stdin cannot be cancelled, so runtime shutdown can wait for stdin input or EOF. On Windows, `stdio_pipes()` falls back to the same blocking handles. **Change:** declare `rmcp = { version = "3.11", features = ["server", "transport-io"] }` for `monolith-relay mcp`, and exit explicitly on stdin EOF. **Evidence:** `crates.io index rmcp`, `rmcp-3.11.0.crate`.
- **[medium] §7 Rust core** (STK-59) - The docs say that on Windows, Claude Code closes a stdio MCP server's stdin and ends its process tree if it is still running 300 ms later. Before v2.1.296 it killed the tree at once. **Change:** `monolith-relay mcp` flushes and closes its named-pipe connection within 300 ms of stdin EOF, and the app treats a relay disconnect without a goodbye as normal. **Evidence:** `pages/mcp.md:150`, `pages/mcp.md:152`.
- **[medium] §7 Rust core** (STK-61) - opentelemetry-proto's default feature is `full`: gen-tonic (tonic with channel), trace, zpages, with-serde and internal-logs. Listing only the three wanted features still builds all of that. `metrics` and `logs` also activate opentelemetry and opentelemetry_sdk 0.33.1. **Change:** declare `opentelemetry-proto = { version = "0.33", default-features = false, features = ["gen-tonic-messages", "metrics", "logs"] }` and `prost = "0.14"`. **Evidence:** `crates.io index opentelemetry-proto`.
- **[low] §7 Rust core** (STK-47) - The bundled SQLite is built with `-DSQLITE_DEFAULT_FOREIGN_KEYS=1`, so foreign keys are enforced. It also enables JSON1, FTS3, RTREE and STAT4 and sets THREADSAFE=1. **Change:** migrations and tests assume foreign keys are enforced, or set `PRAGMA foreign_keys` explicitly. **Evidence:** `libsqlite3-sys-0.40.0.crate`.
- **[low] §7 Rust core** (STK-53) - notify 9.0.0 and notify-debouncer-full 0.8.0 add optional `tokio` (tokio ^1.49.0 with `sync`) and `futures` features. The defaults are still only `macos_fsevent`. **Change:** consider enabling `tokio` so events reach the runtime without a bridge thread. **Evidence:** `crates.io index notify`.
- **[low] §7 Rust core** (STK-62) - The docs say Claude Code sends every `http/protobuf` and `http/json` OTLP export with a `Content-Length` header. **Change:** the axum OTLP receiver can reject requests without Content-Length, or above the size cap, before reading the body. **Evidence:** `pages/monitoring-usage.md:135`.

#### §12.4 and the §12.7 gate (licenses)
- **[medium] §12.4, §12.7 gate** (STK-74)
  - **Fact:** pnpm's current line is 12 (latest 12.21.0; latest-11 is 11.28.13, latest-10 is 10.34.9). `pnpm licenses list --prod --json` still exists, but its scope has changed:
    - **Since 12.7.0:** a run inside a workspace project, the root included, lists only that project. The gate runs it bare (`brief-2026-11-22.md:527`; the claim calls this §12.6, but the gate is in §12.7). With the planned root `package.json` and `packages: ['apps/*']`, it likely checks only the root and returns `{}`, so the gate passes with nothing checked.
    - **Since 12.15.0:** `--prod` includes optional dependencies, transitive ones too, and the command errors when `pnpm-lock.yaml` is missing.
    - **Since 12.8.0:** the `paths` array lists every installed copy of a package.
  - `--prod` checks only `dependencies` and `optionalDependencies`. The template keeps `svelte` and `@sveltejs/kit` in devDependencies, so the bundled frontend runtime is missing from the "pnpm report" behind THIRD_PARTY_NOTICES. pnpm is not installed yet.
  - **Change:**
    - Run `pnpm -r licenses list --prod --json`, or `pnpm --filter ./apps/desktop licenses list --prod --json`, and fail on `{}`.
    - Pin `packageManager` to `pnpm@12.21.0` and confirm the JSON shape once.
    - For the notices, cover bundled devDependencies: either a dev-inclusive run or moving those packages to `dependencies`.
  - **Evidence:** `brief-2026-11-22.md:512`, `brief-2026-11-22.md:527`, `brief-2026-11-22.md:455`, `registry.npmjs.org/pnpm`, `pnpm-12.21.0.tgz#package/CHANGELOG.md:2327`, `CHANGELOG.md:968`, `CHANGELOG.md:1951`, `CHANGELOG.md:4462`, `pnpm.io docs/cli/licenses.md`, `create-tauri-app template-svelte-ts/package.json.lte`.
- **[low] §12.4** (STK-39) - @pierre/diffs declares `"apache-2.0"` in lowercase, and DOMPurify declares `"(MPL-2.0 OR Apache-2.0)"`. A literal, case-sensitive match rejects both, although both are allowed. **Change:** the pnpm-side check compares SPDX ids case-insensitively and evaluates OR/AND expressions. **Evidence:** `@pierre%2Fdiffs/latest`, `dompurify/latest`.
- **[low] §12.4** (STK-72) - In cargo-deny 0.22.0, `unused-allowed-license` defaults to warn, so unused ids such as 0BSD or BSL-1.0 print warnings. `include-build` defaults to true and `include-dev` to false. **Change:** set `unused-allowed-license = "allow"` in deny.toml if CI fails on warnings. **Evidence:** `cargo-deny-0.22.0.crate`.

#### §12.1 and §10.2 B1 (toolchain)
- **[medium] §12.1 / §10.2 B1** (STK-71) - cargo-deny 0.22.0 (2026-11-19) declares rust_version 1.95.0, so building it from source needs rustc ≥ 1.95. 0.21.0 (2026-11-16) declares 1.89.0. B1 only requires rustc ≥ 1.91. **Change:** install cargo-deny with the current stable toolchain (≥ 1.95), use a prebuilt binary, or pin 0.21.0. The project MSRV of 1.91 is unaffected. **Evidence:** `crates.io index cargo-deny`.

### Needs CLI or spike
- STK-55 (§12.1) - The MSRV of the full transitive graph needs the lockfile. Spot checks found nothing above 1.91: wry 0.57.3 and tao 0.37.3 are 1.85, muda and tray-icon 1.90, syn 3 1.71, darling 0.24 1.88. No spike settles this; it is settled in Phase 1 by `cargo +1.91 check --workspace --all-targets` (or cargo-msrv) in `check.ps1`/CI.
- STK-73 (§12.4) - Every direct crate checked has a license on the allow list (notify is CC0-1.0). Two things remain open:
  - the transitive licenses;
  - the RustSec state of portable-pty's old Windows dependencies (winapi 0.3, winreg 0.10, shared_library 0.1.9 from 2018, lazy_static).
  Both are settled by `cargo deny check` on the Phase 1 lockfile, with any exceptions recorded in an ADR. The S1 `spikes/pty-probe` lockfile can give an early read on portable-pty.
- STK-74 (residual) - The `pnpm licenses list --json` shape is not documented. Settle it with one run on the pinned pnpm 12.21.0 in B1/B2, once pnpm is installed (no spike).
- S1 ConPTY follow-ups carried by the deltas above:
  - STK-26: which `windowsPty.buildNumber` to use;
  - STK-30: how WIN32_INPUT_MODE behaves with xterm.js;
  - STK-32: OpenConsole.exe, not conhost.exe, under the app, and the arm64 layout;
  - STK-33: conpty.dll exports on each package bump;
  - STK-34: the full-repaint fallback (S9 for background sessions).

### Confirmed
- **§7 Shell:**
  - `tauri =2.12.7` is still the newest 2.x; there is no 2.13, only the 3.0 alphas (STK-01).
  - `tauri-build =2.7.6` is the version tauri 2.12.7 expects (STK-03).
  - `@tauri-apps/api 2.12.5` and `@tauri-apps/cli 2.12.6` are npm latest (STK-04, STK-05).
  - All three are on the 2.12 minor; the patch numbers differ only because they ship independently (STK-06).
  - The plugin twins match: opener 2.7.3 and notification 2.8.1 (STK-07, STK-08).
  - `unstable` gates `Window::add_child` and is unified crate-wide (STK-09).
  - Tauri 3 is at 3.0.0-alpha.6 with tauri-runtime-cef 3.0.0-alpha.7 (`cef =154.5.0`) and Rust 1.95; the runtime is chosen by adding a separate crate (STK-10).
- **§7 UI:**
  - tauri-specta 2.0.0-rc.29, specta 2.0.0-rc.28 and specta-typescript 0.0.15 are each the newest release (STK-11, STK-12, STK-13).
  - The three are mutually compatible and work with tauri 2.12.7 (STK-14).
  - A bare `cargo add tauri-specta` resolves to 1.0.2, which needs tauri ^1 (STK-16).
  - The svelte-ts template is SPA mode: adapter-static with `fallback: "index.html"`, `ssr = false`, svelte ^5.56.3 and TS `strict` (STK-17).
  - Svelte latest is 5.59.1 and there is no Svelte 6 (STK-18).
  - The ts-rs fallback is at 12.0.1 (STK-76).
- **§7 Terminal:**
  - `@xterm/xterm` 6.0.0 is latest (STK-22).
  - addon-webgl 0.19.0 was released with it and exposes `onContextLoss` (STK-23).
  - The DOM renderer is the only fallback, because addon-canvas 0.7.0 supports only xterm 5 (STK-25).
- **§7 PTY:**
  - portable-pty 0.9.0 (MIT) is the newest release (STK-27).
  - It loads `conpty.dll` by bare name through LoadLibraryW, so the exe's own folder comes first (STK-28).
- **§7 Code/diff:**
  - gix 0.90.0 and imara-diff 0.2.0 exist (STK-35).
  - @pierre/diffs 1.6.4 has `parsePatchFiles` and a `./worker` WorkerPoolManager, and its React peers are optional (STK-37).
  - CodeMirror is still on 6: merge 6.12.3, view 6.43.15 (STK-40).
- **§7 Timeline:**
  - virtua 0.55.0 has a `./svelte` entry (STK-41).
  - @tanstack/svelte-virtual 3.13.52 supports Svelte 5 (STK-42).
  - shiki 4.6.0's JavaScript engine calls no eval or `Function(`, so it fits a CSP without unsafe-eval (STK-43).
  - DOMPurify 3.4.18 is `(MPL-2.0 OR Apache-2.0)`, both on the allow list (STK-44).
- **§7 Rust core:**
  - rusqlite 0.43.0 bundles SQLite 3.54.1 with FTS5; WAL is a runtime PRAGMA (STK-46).
  - `windows` 0.62.2 matches Tauri, wry and webview2-com and has the JobObjects, Environment, Authorization and Pipes features (STK-48).
  - notify 9.0.0 and notify-debouncer-full 0.8.0 need Rust 1.91 (STK-51, STK-52).
  - rmcp 3.11.0 is the latest 3.x, with defaults base64, macros and server (STK-56).
  - rmcp has no WebSocket transport (STK-57).
  - opentelemetry-proto 0.33.1 has the three features, with prost 0.14.6 (STK-60).
  - axum 0.8.9 is the latest (STK-63).
- **§7 Browser (Phase 4):**
  - webview2-com 0.39.1 is the version tauri-runtime-wry 2.12.5 and wry 0.57.3 use (STK-49).
  - The `with_webview` and `controller()` signatures match the brief. `!Send` is consistent with the source but was not compiled to prove it (STK-50).
- **§7 Later:**
  - agent-client-protocol 5.5.1 is the latest; there is no 4.x (STK-64).
  - ACP v1 is stable and v2 is "Preview" behind `unstable_protocol_v2`. The umbrella `unstable` feature does not include it, so it must be enabled by name (STK-65).
- **§12.1:**
  - Tauri 2.12 needs Rust 1.90 (STK-02).
  - The highest direct-crate MSRV is 1.91 (STK-54).
  - ESLint 10.15.0, Prettier 3.10.1, svelte-check 4.7.8 and Vitest 5.1.1 fit the Svelte 5 / Vite 8 / TS 6 stack (STK-77).
- **§12.4:**
  - Every allow-list id is valid SPDX 3.29.0. MPL-2.0 is flagged weak copyleft, which the GPL/AGPL/LGPL exclusion does not cover (STK-66).
  - The `Apache-2.0 WITH LLVM-exception` entry parses (STK-67).
  - `CDLA-Permissive-2.0` is valid, and the exception entry format is as described (STK-68).
  - cargo-deny has no deny list (STK-69).
  - `cargo deny check` runs all four checks (STK-70).
  - cargo-about 0.9.3 is the latest, and the ConPTY files are MIT (STK-75).
- **§12.7:** devDependency `playwright-core` 1.65.1 needs Node >=20 (STK-45).
