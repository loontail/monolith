# SEC-01 Dev page CSP, refused folders in Files, Git and Search, and KaTeX fonts

Branch `task/sec-01`, from main at f0d836b, with main at f518036 merged in. The lead added items "Git" and "KaTeX fonts" after the first report (`97381c8` and later). ADR notes: 0003 (T17, T22, T23), 0012, 0022.

## What changed

**The dev page has the shipped CSP.** Vite sends the `csp` of `tauri.conf.json` on every response, plus two things:

- the HMR websocket in `connect-src`: `ws://127.0.0.1:<port+1>` with `DARDANUS_DEV_PORT`, `ws://localhost:1420 ws://127.0.0.1:1420` without it, `ws://<host>:1421` with `TAURI_DEV_HOST`;
- a `sha256` source in `script-src` for each inline script of the page it serves (SvelteKit's start script). Tauri adds the same hashes to the embedded page at build time.

Nothing else is added. `style-src 'unsafe-inline'` is the shipped policy's own, and there is no style nonce, so CodeMirror's style elements apply.

**`devCsp` is gone from `tauri.conf.json`.** Tauri never sends it on desktop. It allowed inline scripts, and `http://localhost:1420` in `connect-src`. Deriving the dev policy from `csp` means the two cannot drift; the brief's §9.2 still names `devCsp`. `tauriDevOverride` now sets only the `devUrl`.

**A refused project folder says why.** `ws_refused_roots(scope)` returns the scope's folders that are not roots, as `{kind, reason}` with no path. The reason is `dataRoot`, `denied` or `unavailable`. Files, Git and Search show one line for it:

| Reason | Text |
|---|---|
| `dataRoot` | This folder is inside Dardanus's data folder, so Dardanus shows no files there. |
| `denied` | Dardanus does not open this folder, so it shows no files there. The folder is protected, or it links to a place Dardanus does not read. |
| `unavailable` | This folder is gone or could not be read, so Dardanus shows no files there. |

The third one is for a missing folder, which used to read "This folder is empty". Git is listed for a refused folder, so that it can say it.

**Git works only where the guard allows (lead decision).** A repository is listed, and gets an id, only if the guard would show four places: its folder, the work tree git resolves for it, its git folder and its common git folder. The last two are what catches a worktree of a refused repository and a `.git` file that points into one.

- A refused project folder: `git_repos` returns `refused` and nothing else, and runs no git. The panel and an open repository tab show the same line as Files.
- A refused repository in an allowed folder: named in `refusedRepos` with its reason, no id. The panel lists it under the others; its tab says why.
- Every git command checks again before it runs git for the action. A folder that has since become a link into a refused one answers `repoRefused`, its id is forgotten, and the UI reads the list again.
- The walk for nested repositories does not enter a denied place.
- Inside an allowed repository (a dotfiles repository of the user's home, for example), files in a denied place, through a link to one, or a folder that holds one, are never diffed, staged or committed from here. Their names may show, as for credential files.
- A repository git cannot open shows its error and gets no id.

**Fonts are files in a build.** `build.assetsInlineLimit` keeps fonts out of the style sheets; other small assets inline as before. The production CSP is unchanged.

| Part | Where |
|---|---|
| The policy, the middleware, the Vite plugin | `scripts/lib/dev-csp.mjs`, `apps/desktop/vite.config.js` |
| Its tests | `scripts/dev-csp.test.mjs` (step script-test) |
| The reason | `roots.rs` `refusal`, `workspace/mod.rs` `ws_refused_roots` |
| The line | `RefusedFolder.svelte`, `lib/workspace/refused.svelte.ts` |
| Git | `git.rs` `access`, `GitView::open`; `roots.rs` `Below`; `discover.rs` `find_repos_except`; `GitPanel`, `RepoTab`, `git/store` |
| Fonts | `vite.config.js` `build.assetsInlineLimit` |

## Why not `server.headers`

W4-01 expected one `server.headers` entry. It does not work here:

1. SvelteKit's dev page does not send `server.headers`, so the page itself would have had no policy.
2. SvelteKit gives the page an ETag and answers 304 **without** a CSP header. The browser then keeps the policy stored with its copy, which is none for a copy from before this change. The middleware drops the conditional headers of page requests, so a page is always sent whole. Seen live: with the plugin switched off, a reload kept the stored copy's policy until the cache was cleared; with it on, a stored copy without a policy got one on a plain reload.
3. The hashes depend on the page.

A response not marked `text/html` before it is written gets the plain policy without hashes, so it fails closed.

## Acceptance

| Line | Evidence |
|---|---|
| The header on the page and every chunk | Live (WebView2 158, Vite 1535, CDP 9335): 734 dev-server responses on one load (737 after the W4-08a merge), none without it. `dev-csp.test.mjs` starts the real dev server of `apps/desktop` on a free port and checks `/`, `/?devMocks=1`, an unknown route, the Vite client, a module, a worker, a style sheet and an asset, directive by directive |
| A check that fails without the header | With the plugin removed from `vite.config.js`, the dev server's 3 tests fail (run, then restored) |
| HMR works | A Svelte component and `app.css` updated in place (the page's marker survived). After a Vite restart the page reloaded itself, so the client's blob `SharedWorker` ping passes the policy |
| No CSP error in the console | A chat, an editor tab (typing, find panel), CSV, Markdown with KaTeX (4 drawn, 5 fonts loaded, 0 failed), PDF, static HTML, PNG and the terminal: 0 `securitypolicyviolation` events and no CSP console line, before and after the W4-08a merge. Dev-mock captures under headless Edge (13 picked, JSON worker included, and the first ones of a `--scenario=mocks` run that was stopped; 37 console files kept): none. Two of them (`activity-stop-chat`, `chat-bg-stop-chat`) time out on a click, with the plugin and without it |
| IPC, files and frames work | Responses came from `ipc.localhost`, `dardanus-fs.localhost` and `dardanus-view.localhost` |
| An inline script and an outside frame are refused | An inline `<script>`, an inline handler and `eval` did not run. Frames to `https://example.com`, the app's own origin, `127.0.0.1`, `dardanus-fs` and `data:` each gave a `frame-src` violation. `fetch` and `WebSocket` to other hosts, and `fetch` to the dev server itself, gave `connect-src` violations |
| The refused-root message | Pictures 1 to 4, viewed. Project folder under the dev data root |
| Git refuses, Rust side | `git/tests.rs`: a refused project folder (also through a junction, and a missing one); each of the nine id-taking paths refused after the folder became a junction into the data root, with nothing staged or committed there; a worktree of a refused main repository as the project, inside the project, as a held id, and as a Dardanus worktree; a `.git` file, `core.worktree`, a split git folder and a bare one in the data root; a worktree in the data root of an allowed repository; a project folder above the data root; a repository that is the data root; denied files. With only the work tree checked, 2 of these fail; with the check at use removed, 2 fail (both run, then restored) |
| Git refuses, live | The repository that was listed with its commit box in the first report now lists nothing, its old id answers `repoUnknown`, and its tab shows the line. A worktree of it outside the data root: refused too (picture 4). An ordinary repository works |
| No `data:` font in the build | `dev-csp.test.mjs` builds every style sheet the app imports with the app's own limit, in memory, and fails on a `data:` source in a `@font-face`. It fails with the limit removed, and its control shows that Vite alone inlines `KaTeX_Size3`. A real `vite build` afterwards: no `data:` font, three `KaTeX_Size3` files |
| Tests for it | Rust: `a_refused_root_says_why` (junctions into the data folder and into worktrees, protected places, gone, a file), `a_project_folder_in_the_data_root_is_left_out_with_the_reason`, the ACL and bindings tests. UI: `refused.test.ts` renders the three views for each reason |

`scripts/frame-probe.mjs --no-record` against the dev app: `navigation-limited` now reports the page CSP as present with six `frame-src` reports (before: absent, zero). 18 of 19 passed; see finding 2.

## Found on the way

1. **Git ignored the refusal.** Fixed on the lead's decision, above.
2. **Open: the frame probe's `hostile-pdf-runs-no-code` fails in the dev app on this base**, with the page CSP on and with it off. The condition that fails is `hostile.listening` (`window.__mark === 1` in the frame that shows the hostile PDF): the probe marks the PDF frames that exist just before it opens the file, and the file then shows in a frame without the mark, so most likely in a new one. The other conditions hold: no `__pwned`, no message to the parent, no dialog, no outbound request, the text drawn. Without the mark, that run's empty `violations` list proves nothing. Not touched.
3. **A probe may read the wrong answer:** CDP's `evaluate` allows `new Function` even under a CSP (W4-01 finding 5), so a check must not use it.
4. **Restarting Vite with `DARDANUS_DEV_PORT` logs `ERR_CONNECTION_REFUSED` lines** before the page reloads, with and without the plugin: HMR's own socket comes back before the server does.
5. **The packaged build lost one KaTeX font** (`Size3`, inlined as `data:`). Fixed on the lead's request, above.
6. The overlay's "open in editor" link in Vite's error page uses `fetch` to the dev server, which `connect-src` now refuses, as in the shipped policy.

## Not verified

- The default port: agents may not use 1420. Its two sources are covered by a unit test and by reading Vite's client.
- `TAURI_DEV_HOST`: unit test only.
- `denied` and `unavailable` on screen: tests only. A folder whose link leads to a share is still a root (STATUS, "Workspace (ADR 0012)").
- LSP was not started (it would download or run a server).
- The KaTeX font in a packaged build on screen: the build output only.
- Git: objects borrowed through `objects/info/alternates` from a refused repository are not checked. The worktree button and dialog (`worktrees.rs`) still read a refused project's branch names and can make a worktree there; Files would show that worktree, Git would not. A repository above the project folder is checked as a whole.
- Each git command now runs one more `git rev-parse` first; not measured.

## For the lead

1. **Follow-up to consider:** "New chat in a worktree" in a project whose folder is refused (see "Not verified").
2. **STATUS:** "Dev CSP (SEC-01)" and "Workspace (refused roots)" can be closed. After the merge, the running daily app restarts Vite by itself (its config changed) and gets the header on the next load. The refused-folder line and the Git change need the Rust rebuild.
3. **Brief §9.2** names `devCsp` for the dev server; it is now the shipped `csp` sent by Vite.
4. A later origin is added to `csp` only; dev follows. W4-08a's `the_apps_own_hosts_are_blocked` read `devCsp`; the merge commit makes it read `csp` plus the HMR socket.

## Pictures (viewed; `docs/reports/sec-01/`)

| File | Shows |
|---|---|
| `01-refused-files.png` | Files: the line for a folder in Dardanus's data folder |
| `02-refused-search.png` | Search: the same |
| `03-refused-git.png` | Git, for a project folder in the data folder that holds a repository |
| `04-refused-worktree.png` | A worktree, outside the data folder, of a repository inside it: the panel and the repository's tab |

## Gate

`scripts/check.ps1 -Skip plugin-validate` on 58b1dd7 (main at f518036 merged): `check: PASSED (11 passed, 0 failed, 0 skipped) in 435.6s`. Earlier runs on bab99ad and c10974d passed too. Only this report changed since.

The CSP, HMR and viewer checks ran live before the last two items, which do not touch them; Git ran live again after.
