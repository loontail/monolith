# FE-4: viewers and language servers in the editor (report)

Date: 2026-11-25. Branch `task/fe-4` from `main` b79d66a9 with `task/fe-1` (b68ca916) and `task/as-4` (42dd3694) merged, `main` 838fa2db (GP-1, BP-1) merged before the end. Spec: [redesign/files-editor.md](../design/redesign/files-editor.md) FE-4 (2.11, 2.12 fallback, 2.14 use, 2.15, 5.5, 6.3; strips 12 to 14).

## What is built

- **Start rule** (`lsp_manager.rs`, ADR 0020 amended, ADR 0031, lsp.md): a language's switch or Install is the consent; in a trusted folder its server starts at once. Only a program inside the folder asks, once per exact command line (`LaunchPreview.needsConfirm`); `lsp_confirm_start` is `notNeeded` otherwise and records nothing. The first-start card, Not now and `LspCard` are gone.
- **Strips 12 to 14** (`strips.ts`, `FileStrip`): "{server} stopped." (Output, Restart), "Code intelligence needs trust in this folder." (Trust this folder, the trust dialog; any trust of the project starts its servers, `sessions.onTrusted`), "{server} would run a program from this folder." (Review: "Start {server}?", program and folder, 700 ms settle, `ServerReview`). The popover's server row says the server, Starting, Stopped, Off, Not installed or Folder is not trusted, with Restart, Stop, Output, Trust this folder, Review, Install or Settings (at the language's row).
- **Client** (`LspClients`): states `off`, `notConfigured`, `untrusted`, `needsReview`, `error`, `server`; every action takes the user's event; server messages stay with Output (no notice without a click); the features' texts are i18n (`lsp.msg.*`). Shift+F12 fills the Files panel's References list (FE-2's `ResultList`, through the features' `ReferenceSink`; an interim list of this package served until FE-2 landed). Pull diagnostics (`diagnostics.ts`): asked after each change where a server offers them, shown beside the pushed ones (the Svelte compiler's errors, AS-4's open point). Output, edit preview and code actions use DS `Dialog`, `DiffRows`, `Menu`.
- **Viewers** moved to `components/viewers/`, all off the debt list: one `ViewerBar` (40, radius 12, over the frames, 72 px of room) per 2.11's table, facts in the popover (`onfacts`, `FileDoc.facts`), one `ViewerNote` line, 220 px left lists on `side` (archive tree with the tree's keys, document and book contents, PDF pages in the frame), DS states with one action. A changed file is read again in the same viewer (scroll kept); the line viewer's own watcher is gone. New: JSON expand all and filter (worker), wrapped and go-to lines, byte order, inspector and offset, PDF zoom menu, sheet picker, font sizes, model view menus.

## How it was checked

| What | Result |
|---|---|
| `cargo test -p monolith-desktop --lib` (gates: trusted start without a record, project-local refused before its Review and after its program changes, untrusted refused, switch off never asks) | 470 passed |
| `cargo test -p fake-lsp`, clippy of touched crates | pass, clean |
| `pnpm -C apps/desktop test` (new: `clients`, `diagnostics`, `e2e` pull and references with fake-lsp, `strips`, `serverStrips.dom`, `preview.dom`, `previewData`, `documents`, sanitize room) | 2212 + 93 viewer-page tests pass |
| `svelte-check --fail-on-warnings`, eslint, `ui-debt` (147, viewers and lsp dialogs out) | clean |
| `viewer-*` (32 in each theme) and `lsp-*` (9 in each theme) over Vite, `ref:file` both themes | all reach their state, bar sizes hold; screenshots looked at in Black and Fog |
| `check.ps1 -Fast` after the last merge; `git grep` of the old product name | 8 passed, 0 failed, 0 skipped; empty |

## Deviations

1. The References list lived in the interim Files panel (`ReferencesList`) until FE-2's `ResultList`; since the integration gate below, FE-2's list and `ReferenceSink` carry them and the interim list is gone.
2. `lsp_confirm_start` refuses a launch from outside the folder (`notNeeded`) instead of recording an unused confirmation.
3. Font "size" is a pick of the sample's size (or all); EPUB and document Contents are switches of the 220 px column; the PDF's zoom value opens a pick menu.
4. Viewer states keep a second action where 2.11 names it (CAD and external: app, Explorer, bytes; a large model: Show anyway).
5. `delimiterName`, `PreviewNotes`, `OfficePages.svelte` and 28 footer words are gone (unused).

## Not verified

- Frame viewers' bars (PDF, EPUB, static HTML, 3D) on screen: the dev mocks have no viewer origin, so their scenes show the unavailable state; the bars are wired as before to the same frame commands.
- A real rust-analyzer or Svelte server (fake-lsp and the mock host only); the dev app with fake-claude was not run.
- macOS and Linux.

## On main with its dependencies

Date: 2026-11-26. `main` 93e93169 (FE-1 and AS-4 as they landed, with SH-2, GT-2, AS-2, BR-3, CT-3 and GP-2), then `main` 67c3dfa7 (SH-3) and `main` 92f50768 (SH-4) merged; SH-3 and SH-4 met this package only in `ui-debt.json`.

- **Where both sides met.** The viewers stay in `components/viewers/`. FE-1's default-app rule (`default_app_allowed`, `defaultAppAllows`) replaces `isExecutable` in `PreviewProblem` and `ExternalViewer`; the other viewers offer the default app only for kinds the core never blocks. The large-text line viewer keeps FE-1's loading, failure and retry states. The popover's server row and strips 12 to 14 sit beside FE-1's default-app answer, tried encoding and read-only file root. The clients take AS-4's batched language switches (shared servers) under this package's start rule; its new tests no longer ask for a confirmation. `ui-debt.json` holds 110 files.
- **Trust given once.** AS-4's Projects page restarted every server of the project after a Review, beside this package's trust listener, so a waiting server started, stopped and started again. `sessions.onTrust` now tells of a trust given and of one taken back, wherever it was clicked: the clients start what waited for the first and end the project's servers on the second; the page only reads its settings again.
- **Found on the way (FE-1's file).** A file tab's git effect read the repository list through `git.ensure`, so every new list ended its watch and started the next one, which read the list again, without end. Over the dev mocks a text file's Preview froze the page (every `viewer-*` scene of a text file failed, on `main` too). The list is asked for untracked, and the effects follow whether the file has a Diff (`file.dom.test.ts`).
- **Still waiting.** References still go to the interim Files panel's References list: FE-2 has not landed.

| What | Result |
|---|---|
| `MONOLITH_UPDATE_BINDINGS=1 cargo test -p monolith-desktop bindings` | no change after any of the merges |
| `cargo test -p monolith-desktop --lib` after the last merge; `-p fake-lsp -p monolith-lsp-manager` | 592 passed (1 ignored); all passed |
| `pnpm -C apps/desktop test` after the last merge | 2550 tests in 200 files and 93 of the viewers pass |
| `check.ps1 -Fast` after the last merge | 8 passed, 0 failed, 0 skipped |
| `viewer-*` (60), `lsp-*` (18), `ref:file` in both themes over Vite on 1600, after the last merge | all reach their state and their sizes; looked at in Black and Fog |
| `file-*`, `preview-*` (before SH-4) | all reach their state except `file-diff-none` and `file-diff-norepo` (FE-1's), which fail the same way on `main` 67c3dfa7: the mocks' `README.md` has a change there |
| `git grep` of the old product name | empty |

## Review fixes

Date: 2026-11-27. `main` 5314e26a merged first (STATUS only). Each finding of the review was checked against the code; all but one part were confirmed and fixed.

- **Large texts in Edit follow their file.** A text over 20 MB opens in Edit with the line viewer; its facts were read only when the tab showed, so a growing log never showed new lines and Follow did nothing. A change on disk reads them again while it shows (the same version is not indexed again), and its lines and encoding reach the popover.
- **`window/showMessage`** goes to the server's Output; lsp-client's own handler put a panel over the editor with no click behind it. fake-lsp has a `fake/say` hook for the test. The `.cm-lsp-message` style stays: lsp-client still reports a failed F12, Ctrl+F12 or Shift+Alt+F in that panel, after the user's key, and the style keeps it at 12 px.
- **Hostile archives**: rows are keyed by a unique id (a file's entry index, a folder's path), so a path that is there twice, or a file and a folder of one name, no longer throws `each_key_duplicate`.
- **Office pages** follow the file's version: a new version goes back to the outline and gives the copy back; converting again stays a click.
- **Bytes**: a page read again moves to the end of the kept order (`keepPage`); a new version drops the pages out of view.
- **Notes**: a data file's notes are merged by code (counts added), the line keys its notes by place, and a cut line gives all of it as its tooltip.
- **Strip 12** is only for a server that ran: a Start after the Review that failed is looked at anew (Off, Not installed) or said once in a notice. The popover's row says Stopped for a server that waits for the Review (`serverRowText`).
- **Grid**: the rows' window is reckoned under the header, and the scroll ends with the bar's room under the last row.
- **Words and extras**: the EPUB position counter and the Format fact of data and models are gone; the EPUB unavailable state is centred; the viewers' actions say "Open in the default app" and "Show in Explorer" as the popover does; the CAD block has no default-app button; References says "References" with the name, "Looking", "No references." and offers Try again; sizes over 1 GB read in GB; five unused icons go.
- **Tests and scenes**: JSON Expand all and filter, `keepPage`, `mergeNotes`, archive ids, the grid's end, office pages, the notes line, the server row, a failed Start, Try again; `viewer-html` (with the mock flag `browser-off`) in both themes.

| What | Result |
|---|---|
| `pnpm -C apps/desktop exec vitest run` over viewers, file, workspace, lsp, i18n, dev mocks, chat, browser, shell (88 files) | 875 pass (one highlighting test timed out under load and passes alone) |
| `cargo test -p fake-lsp`, clippy and fmt of it | pass |
| `check.ps1 -Fast` | 8 passed, 0 failed, 0 skipped |
| `viewer-html` (both themes), `viewer-epub`, `viewer-sqlite`, `viewer-sheet`, `viewer-csv`, `viewer-archive`, `viewer-cad`, `lsp-references`, `lsp-stopped`, `lsp-review` over Vite on 1600 | reach their state; people.sqlite scrolled to the end: row 320 ends 72 px above the grid's bottom, above the picker, and the area no longer grows |

## Integration gate on main 9202139f (FE-2, GP-3 and CH-1 landed)

Date: 2026-11-27. `main` a3a44263 (GT-3) was merged already; the first full gate on it failed only `cargo-test`, on two load flakes below. `main` then moved twice: 74d35b4e (FE-2, GP-3) merged in 6f24c35f with 12 conflicts, 9202139f (CH-1) in 2b49df43 with 3.

- **References are FE-2's.** FE-2 built 2.3's lists with its own Shift+F12 path (`features.ts` `ReferenceSink` and `placesOf`, `filesPanel.looking`, `ResultList` reading lines as their file comes into view, as 2.3 asks), and deleted the shell's `FilesPanel` this package's interim list lived in. FE-2's path stays; this package's `references.svelte.ts`, `ReferencesList.svelte`, `LspClients.references` with its eager line reads, the `references(title, ask)` host member, the `references.*` words and their clients tests are gone. What those tests checked (places outside the roots left out, the server's order, one guard call per file, the 2,000 cap) is now tested on `placesOf` (`pure.test.ts`); the newest request and Try again are FE-2's tests. The fake-lsp e2e test of references is FE-2's, with this package's check that nothing is said beside it.
- **One mock server.** Both packages had grown the dev mocks' language host. It keeps this package's shape (Review of a program in the folder, references always answered, texts per host) with FE-2's problems: one flag `lang-problems` reports the problems drawn in session.rs (clippy's `expect`, rustc's cast) on open and on every change; FE-2's `lsp-problems` flag is gone and `files-problems` uses `lang-problems`. The `lsp-problems` and `lsp-references` scenes look at FE-2's lists (`[data-files-panel] [data-problems]`, `[data-references]`).
- **Other meeting points.** fake-lsp keeps one `textDocument/references` handler beside pull diagnostics. `scripts/ui/files.mjs` is FE-2's panel scenes, CH-1's step selectors and the chat preview scenes; the viewers' scenes stay in `viewers.mjs`. The intel words keep `lsp.msg.*` and drop FE-2's removed Problems words and the unused `intel.output.close`; the layout words lose FE-2's `layout.files*`, CH-1's link words and this package's viewer Loading. CH-1's Markdown image resolver answers `{ src }`; the moved `MarkdownViewer` takes the change. `rules.test.ts` excuses neither FE-2's deleted views nor the old PDF viewer. `ui-debt.json` holds 73 files.
- `bindings.ts` regenerated after each merge, unchanged; store migrations (0001, 0003 to 0007) and ADR numbers have no doubles; the old product name does not appear in the tree.

| What | Result |
|---|---|
| `check.ps1` (full) on a3a44263 | 11 passed; `cargo-test` failed: `monolith-pty` `output_is_coalesced_and_complete` (both hosts, "flood did not finish" within 120 s); a `--no-fail-fast` run then failed only `monolith-browser` `identities_are_apart_and_wiped_at_exit` (`Os("0x800700AA")`, the family BR-2 and GT-3 list); each passed alone three times out of three (5.5 to 82 s for the flood, 4.7 to 8.3 s for the browser), and `check.ps1 -Only cargo-test` passed next (2,248 tests) |
| `pnpm -C apps/desktop check`; vitest over lsp, `filesPanel`, `fileFacts`, rules, i18n, dev mocks, `components/files`, viewers, markdown after the merges | clean; 166 and 102 pass (the fake-lsp e2e suite ran) |
| `check.ps1` (full) on 2b49df43 | 12 passed, 0 failed, 0 skipped (cargo 2,268 tests; js-test 2,762 in 222 files, viewers 93) |
| `lsp-problems`, `lsp-references` (both themes), `files-problems`, `files-references`, `lsp-running`, `lsp-review` over Vite on 1600 | all reach their state; the Problems list shows the cast and the `expect` of session.rs, References lists FALLBACK's four places |

The two load flakes are recorded and not changed: this package touches neither `crates/monolith-pty` nor `crates/monolith-browser`.
