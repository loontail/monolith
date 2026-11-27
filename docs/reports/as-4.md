# AS-4: Settings, Projects and Editor and terminal (report)

Date: 2026-11-25. Branch `task/as-4` on `main` (b79d66a9) with `task/as-1` (ce9e8d17, not on main yet) merged. Spec: [accounts-settings.md](../design/redesign/accounts-settings.md) 2.7 (without GP-4's cards), 2.8, 6.8, 6.9, package AS-4; plan R12, R17, R20, R22, R27. Contracts: [settings.md](../design/settings.md), [lsp.md](../design/lsp.md), [ADR 0031](../adr/0031-languages-in-settings.md).

## What is built

- **Projects** (`components/settings/projects/`, `stores/projectSettings.svelte.ts`, `project_settings.rs`): the list and the chosen project's page; Rename in place (menu, F2), Open folder, Add folder, Remove; a moved folder with Locate (same id and chats, trust cleared, idle chats ended); the project's folders, which every launch of its chats passes as `--add-dir` (adapter `ProjectFolders`), and the folders one chat was granted; Trust with Review over Settings, where the trust dialog offers Stop trusting (trust, worktrees, chats' mods, the project's language servers and confirmations go; the next start asks). Removal asks, removes the chats with the project when there are any, is refused while one would lose work, and the Git view forgets the project. Slots `PROJECT_CARDS`, `TRUST_ROWS` for GP-4.
- **Editor and terminal** (`components/settings/editor/`): Save automatically and Format on save (with their effect in the editor), a row per language over the manager (switch, Install with its dialog, Update, Remove, Try again, Needs Go 1.27 or newer, Found: ... from ...), the shell of new terminals by name (WSL with its distribution, "Not found").
- **Language manager** (`crates/monolith-lsp-manager`): one server per language; Svelte (0.18.6, Svelte 5 by its lockfile) and gopls (0.24.0, `go install` with the user's Go and Monolith's Go environment) added; Pyright, Ruff, Tailwind removed; switches in `state.json` set only by a click; lockfile installs without npm; an installed Node.js used by its file version; update checks, the opt-in, offers outside the catalog, Custom and the first-open prompt removed; old versions pruned. `scripts/update-lsp-catalog.mjs` knows the Go proxy.
- **Removed** (grep empty): `lsp_prompt*`, `lsp_set_choice`, `lsp_set_check_on_start`, `lsp_use_installed_node`, `lsp_check_updates`, `lsp_install_update`, `updates.rs` of the manager, `editor.languages`, the Languages, Projects and Terminal sections, their hosts, `ServerPrompt*`, `notices/slots.ts`, `lib/lsp/model.ts`, the `lsp.*` strings. No migration (R20).
- **Fixed on the way:** the tsserver path was never passed (mixed separators); deleting a chat left its bypass and trust keys; rustup's stand-in counted as a found rust-analyzer; `fake-lsp`'s tests still used Custom.

## How it was checked

| What | Result |
|---|---|
| `ref:sproj ref-light:sproj ref:sedit ref-light:sedit` beside the pictures (sizes checked) | the same but for GP-4's cards and the deviations below |
| every scene of `scripts/ui/settings.mjs` after the merge of main: AS-1's and the 60 new `settings-project-*`, `settings-editor-*` (states in both themes, menus, rename, removal, trust, installs, failures, autosave off), every section at 900 x 560, the `ref:` twelve | 116 of 116 |
| `pages.dom.test.ts` (no install, switch, removal, revocation or folder change without the click on its control), `autosaveSwitch.svelte.dom.test.ts`, store, rows, lsp, sessions tests | pass |
| `pnpm -C apps/desktop test` | 2010 vitest tests and 92 of the viewers, after the merge |
| `cargo test -p monolith-desktop --lib`; `-p monolith-lsp-manager -p monolith-store -p monolith-adapter-claude`; `runtime-tests --test structured_cards`; `-p fake-lsp` | 438; 430; 11 (with the `--add-dir` test); 9 passed, 0 failed |
| `check.ps1 -Fast`; `node --test scripts/*.test.mjs` | 8 passed, 0 failed, 0 skipped; 78 passed |
| Real network (crate's live test) | svelte-language-server installed from the registry in 8.7 s with the system Node.js 24 |
| Dev app with fake-claude (1610, 9311, `MONOLITH_HOME` as-4) | a project folder reached the launch (`additional_directories` of fake-claude's init) and was gone from the next launch after its removal in Settings; `project_remove` during a reply: `chatsRunning`; Stop trusting in Settings: the running chat went on without asking, the next new chat asked; removal from the dialog took the project and its 2 chats, the folder stayed; Svelte installed from Settings (system Node.js), started after the L16 card, TypeScript diagnostics in a `.svelte` file |

## Deviations

1. A language's switch lives in the manager's `state.json` (one owner, click only), not in a setting; `editor.languages` is gone.
2. One server per language: second servers removed rather than marked default. No update check of any kind: Update reinstalls the catalog's pinned version. npm never runs (ADR 0031).
3. The Svelte server runs untrusted (no project compiler or config): it pushes TypeScript's diagnostics, not the compiler's (needs pull diagnostics in the client, FE-4).
4. The effects of Save automatically and Format on save (FE-3, FE-4 in the plan) and the removal of the prompt UI (FE-4) are here, since their settings and commands are; the L16 card stays for FE-4.
5. "Stopped after N crashes" counts real crashes (one automatic restart: 2).
6. "Running" for removal and Locate is the quit's notion (would lose work); idle processes are ended.
7. Project folders are roots of the chats only, not of Files.
8. The WSL distribution name is read from the registry (`platform::wsl_distribution`).
9. Merge with main: `git.pull`/`git.backgroundFetch` existed in AS-1 and in GT-1a; one definition kept, GT-1a's test kept.

## After its dependencies landed

`main` e4866d66 merged (AS-1 as it landed, DS-3, BP-1, GP-1, BR-2). Conflicts and what came of them:

- `settings.rs`: AS-1 declares every key once (`setting_keys!`); `editor.autosave` and `editor.formatOnSave` went into it, `editor.languages` with its check stays gone.
- `projects.rs`: `main`'s `project_remove` (with GP-1's `forget_seen`) gave way to this package's in `project_settings.rs`, which now forgets the repositories Git profiles only saw in the project's folder too; Locate does the same for the old folder. Both are tested (`a_project_goes_with_its_chats_only_when_asked_for`, `a_located_project_keeps_its_chats_and_loses_its_trust`; each fails without the call).
- `RowState.svelte`: AS-1's busy "Try again" (the button stays while it reads again) with this package's empty reason as a failure.
- `portability.md`: GP-1's Git row, this package's Shells row. `bindings.ts` regenerated.

BP-1's `browser.projectProfile.<id>` goes with the store's `delete_project`, so removal needs nothing more. Nothing of this package waited for them; GP-4's two cards and its "Browser profile" row (R27) still fill `PROJECT_CARDS`, and the L16 card stays for FE-4.

| What (after the merge) | Result |
|---|---|
| `check.ps1 -Fast` | 8 passed, 0 failed, 0 skipped |
| `cargo test -p monolith-desktop --lib`; `-p monolith-lsp-manager -p monolith-store -p monolith-adapter-claude`; `runtime-tests --test structured_cards` | 492 (1 ignored); 438; 11 |
| `pnpm -C apps/desktop test`; `node --test scripts/*.test.mjs` | 2112 vitest tests and 92 of the viewers; 79 |
| the 64 `settings-project-*`, `settings-editor-*`, `ref(-light):sproj`, `ref(-light):sedit` scenes over Vite, looked at | 64 of 64; the `ref:` four as the pictures but for GP-4's cards |

## Not verified

- gopls installed for real and Go diagnostics: no Go on this PC; a stand-in `go` covers the job in the tests.
- The Svelte compiler's own diagnostics (deviation 3); the other catalog entries' real layouts.
- macOS and Linux (typed errors only).

## After the review

Nine findings, all confirmed against the code and fixed (none rejected):

- **Languages that share a server** (TypeScript/JavaScript, CSS/SCSS/Less, C/C++, LaTeX/BibTeX): switching one back on stopped the shared server through the entry left from the switch-off and orphaned the sibling's files. The switch-off drops its entries with their files; a re-evaluation looks again at every entry of a server it stops, an entry without files never stops a shared server; one change of the languages arrives in one call (`languageSettings.listen` hands a list), so a shared server restarts once. `clients.test.ts` covers both directions, a new version and a trust change on a shared server.
- **Update of a language that is off**: `install_with` keeps the switch on an update or a repair; only a first install turns a language on (ADR 0031 and `lsp.md` say so). A language that is off, whose downloaded server no other language uses, shows its size and Remove before Update.
- **Language switches by keyboard**: the DS `Switch` hands `onchange` the click or key that moved it (`onchange(on, event)`; a script's is not `isTrusted`); the language row passes it to `lsp.set`. The stale captured click is gone.
- **Rename focus**: after Enter or Esc the focus goes back to the list's row (F2) or the More button (menu). AI accounts does not use `DetailHead`, so only Projects needed it.
- **"Not found" shell**: the DS `Select` gets `tone: 'attention'` (attentionText, and the value in the button's name); deviation 8's note is gone.
- **Trust review of a trusted folder**: the first section says `trust.section.nowHintTrusted` ("… in every chat in this folder."); Stop trusting is the DS Button, `danger`, with `busy`.
- **Remove dialog**: new read-only command `project_running(projectId) -> u32` (ACL entry, bindings) counts the project's chats as `project_remove` refuses on (`quit::busy_now`: turn, card, background, watcher, schedule, a pending answer). The dialog asks it when it opens and when a chat starts or stops working; a `chatsRunning` refusal turns it into the running state ("2 chats are running", only Close); other failures read "Not removed: <reason>". The dev mocks refuse a removal while a chat runs.
- **Projects list that could not be read**: the app store keeps the reason (`projectsFailed`); the page shows loading during its own re-read, then the failure with the reason. New mock flag `projects-locked`; the `settings-projects-unread` scene now shows that state and checks its words.

| What (after the review) | Result |
|---|---|
| `check.ps1 -Fast` | 8 passed, 0 failed, 0 skipped |
| `pnpm -C apps/desktop exec vitest run` | 2122 passed |
| `cargo test -p monolith-desktop --lib`; `-p monolith-lsp-manager` | 490 + 2 timing tests of Git (launcher hook, write identity) that failed under the machine's load and pass alone; 56 |
| scenes over Vite: `settings-projects-unread`, `settings-project-{running,remove,remove-refused,removed,rename-refused}`, `settings-editor-{states,found,removed,shell-gone(-light)}` | all ran; looked at the unread, running, states and shell-gone pictures |

`main` 32815627 (SH-2) merged after the review: the old side bar files main deleted stay deleted, main's in-place rename in the old `ProjectsSection` goes with that file, `chatCounts` and `projectChatCount` lost their last users and went, the projects list keeps the core's order with this package's read error, `ui-debt.json` is 183. After the merge: `check.ps1 -Fast` 8 passed; vitest 2189 passed; `node --test scripts/*.test.mjs` 79 passed; `cargo test -p monolith-desktop --lib` 532 passed (1 ignored); `-p monolith-lsp-manager -p monolith-store -p monolith-adapter-claude` all passed.

Full gate on aab499bd (`main` 32815627 merged, nothing newer on `main`): `check.ps1` 12 of 12 passed (fmt, clippy, cargo-test, deny, lint, svelte-check, js-test, script-test, npm-licenses, gitleaks, scan-sensitive, plugin-validate with claude 2.1.331); cargo 2036 passed (8 ignored), vitest 2189 and 92 of the viewers. No ADR or migration number is taken twice.
