# QA-CORE-B Adversarial review of the workspace side

Branch `task/qa-core-b` from main a9426121 (main did not move; no dependencies). Scope: `docs/design/redesign/quality.md` section 1 and its row qa-core-b: monolith-store, -git, -browser, -workspace, files, LSP, terminals and profiles against hostile repositories, files and pages; secrets; credentials. No reference screens belong to this package.

## Fixed

| Commit | What |
|---|---|
| c63344bf | **A path too long for Windows was shown deleted, and staging took it out of the repository.** Git for Windows turns `core.fscache` on in its own settings; without `core.longpaths` that cache reads a tracked path over 260 characters as missing. Seen live in a hostile repository: Changes listed `D docs/…/file.txt`, and `add -A` removes it. Reads now always run with `core.longpaths=true` (a read makes no file); a write without "Allow long paths" runs with `core.fscache=false` (such writes lose the cache's speed in very large work trees), and a write that left such a path out with exit 0 is the failure `longPath`. Test: `index::tests::a_path_too_long_for_windows_is_never_taken_for_a_deleted_one` (fails without the fix). Spec 6.3 says so (6868459f). |
| 0dc826af, 9bffbdf0 | **Names with a right-to-left override or a zero-width character were drawn as is** (Trojan Source): `invoice<U+202E>txt.exe` read as "invoiceexe.txt" in the + menu's File list (Ctrl+P, seen live). `PickListItem` (every pick list: files, Search, branches, symbols), `TreeRow` (Files tree, archive entries), the find and replace results (names, folders, found lines), the problem and reference lists now show them as tokens through `visibleText`, as the Git views did (G12). Two design-system rows changed, APIs kept. DOM tests for each. |
| 362a314a, 86d5d885 | **A file whose name starts with `-`** (`-p.txt`) was listed in Changes but its diff, blob, blame, history, stage, unstage and discard said "not a file of the repository". Every command takes paths after `--`, as `<rev>:<path>` or on stdin with literal pathspecs (checked call by call), so `plain_path` now takes such a name; refs and revisions still refuse a leading dash. |
| 9a807703, 6a6f03ed, d73515de, 3c45cf54 | Raw direction characters in sources: the Git profile field pattern, the log viewer's control pattern and this round's own tests held them raw. Escaped, and `scripts/hidden-chars.test.mjs` (step script-test) now fails on any raw U+061C, U+200B-200F, U+202A-202E, U+2066-2069 in a tracked source (tests, fixtures and spikes left out). |
| d95c12fd | New acceptance test `git::tests::hostile`: a repository and its submodule name a program in every setting git could run one from (fsmonitor, pager, editors, ssh, askpass, credential helper, gpg, external diff, textconv, clean, smudge and process filters through an include, merge driver, upload-pack, an `ext::` remote), have every hook, refs and tree entries that look like options or patterns (`--output=x`, `-x`, `-t`, `*`, `:(top)a`, `con.txt`) and messages with terminal sequences. Every read the views make runs none of it, before and after the project's trust. |
| 371f40ea | Leftover: literal NUL bytes in `crates/monolith-workspace/tests/preview.rs` written as escapes. |
| d49363dd | Leftover: git-profiles.md 6.16 now says that `worktree_create` marks a new worktree as due and `shell_open_setup` refuses `noSetup` (GP-4's deviation 5). |

## Checked, nothing to fix

- Git invocation: scrubbed environment, fixed `-c` pins, filter drivers blanked until accepted, no protocol for reads, `--literal-pathspecs`, `--end-of-options`, `--no-ext-diff --no-textconv` on every diff, blame and history; remote addresses redacted in views, IPC and logs (live: `https://user:<secret>@…` shows as `https://example.invalid/r.git`). The push and stage dialogs list the hooks and unpinned config programs; credential helper, `core.sshCommand` and `core.askPass` of the repository are pinned away until accepted.
- Live, dev app with fake-claude (`MONOLITH_HOME=…\qa-core-b`, ports 1620/9312) over a hostile repository in the scratch folder: project added, Git tab, diff, blame, history, commit views, odd names, stage and push questions (cancelled), Ctrl+P, terminal, a restart. The trap log stayed empty, the window console had no error, the app log no ERROR line, and neither the log nor the data root holds the remote's secret, `.env` or `.credentials.json` text.
- Store: SQL from constants only; no token, password or remote secret stored (git profiles keep author, signing key reference, namespaces). Credential Manager is only enumerated by name under `monolith-<id>:` and deleted, never read. Terminals get the user's block plus `TERM_PROGRAM` and the profile's `GH_CONFIG_DIR`/`GLAB_CONFIG_DIR`. Language servers never come from a project's own folder without a confirmed record. The workspace walk never follows links; external opening refuses executable and script types.
- Tests run: `cargo test -p monolith-git` (293; the two that still named a dash path refused were updated and run again), `-p monolith-desktop --lib git` (209, Git profiles included), `-p monolith-store -p monolith-workspace -p monolith-browser -p monolith-hosts -p monolith-lsp-manager -p monolith-preview` (all pass), `scripts\check.ps1 -Only lint,script-test,js-test` and `-Fast`.

## Kept, with the reason

- A path with `:` (a repository made on Linux) in a commit or stash view still says "not a file of the repository": `plain_path` refuses `:` because the same check guards file system joins (drive-relative paths, streams). Such a file cannot exist in a Windows work tree.
- The trust dialog says "Nothing in this folder runs or loads on its own" for a folder whose `.git/hooks` Monolith's own git runs on the next click after that trust (plan R24, hooks accepted at first sight). Not changed (a ruling, and the chat area's dialog); named in followups.

## Not verified

- The browser pane with a hostile page in the running app (the engine does not start under CDP); covered only by `monolith-browser`'s live tests, which pass.
- The frame probe (`scripts/frame-probe.mjs`) and the PDF and 3D viewers over hostile files; a language server over a hostile project (rust-analyzer build scripts after trust).
- A real SSH or HTTPS host; macOS and Linux (the long-path settings are Windows-only and ignored elsewhere).
- The tokens in Fog: the live walk ran in Black only; the change is text in the rows' own styles.
