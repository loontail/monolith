# Settings

Built by AS-1 from [redesign/accounts-settings.md](redesign/accounts-settings.md) 2.1-2.4, 2.9, 5.1, 6.1, 6.10; Projects and Editor and terminal by AS-4 (2.7, 2.8, 6.8, 6.9). What every area needs to add to it is here.

## The window

`components/settings/SettingsWindow.svelte` on the design system's `Window`: its menu (`SettingsNav`) and the page of the open section. `ui.openSettings(section?, focus?)` opens it, without a section where it was left (`localStorage` `monolith.settings.section`); `ui.showSection` switches. `focus.row` scrolls to `[data-setting-row="<row>"]`, gives its control the focus and lights it for 1.2 s; the other parts of `focus` are read by the page, which calls `ui.focusTaken()`. A page that throws, or cannot be loaded, says so with "Try again"; the menu goes on.

- **A section** is an id in `lib/settings/sections.ts` (the order) and a line in `components/settings/sections.ts` (group, label, view). It is in the menu once it has a line. Every section is drawn anew: Git profiles by GP-3, Tools by CT-4 (`components/settings/tools/`), Browser and Browser profiles by BR-4 (`components/settings/browser/`).
- **A page** is a `SettingsPage { title, actions? }` with groups `CardList density="settings"`. A list with a page per thing is `MasterDetail` with `DetailHead`.
- **A row of one setting** is `SettingSwitch` or `SettingChoice { setting, row, label }`: optimistic, back on a failed save, second line "Not saved: <reason>" until the next change. Rows of General that are settings and nothing else are entries in `lib/settings/general.ts`; a row is there once its effect is.
- **A page about an account** (Tools, Permissions) has `AccountSelect` (`components/accounts`) beside its title and reads `settingsAccount.current`; `focus.account` picks it. What changes the user's own setup (an account without a folder of its own, as `extcli::is_own_setup` says) asks first: `ownSetup.allows(id)`, then pass `ownSetupConfirmed`. Settings files are edited only through the core's `settings_files::edit` (ADR 0032).
- **A row of data the page reads itself** is `RowState`: a spinner after 150 ms, "<what> could not be read" with the reason and "Try again", busy while it reads again; once read, its control, or the first one of its card, takes the focus "Try again" had.
- **Search** reads `lib/settings/index.ts` `settingsIndex(world)`: the sections (with the words of their heads' menus), every row of the pages that are the same for everyone (General, Appearance, each rebindable key of Keyboard, the terminal's shell as `terminal-shell`, About's programs and folders), a row per language the manager reports on this PC (`lsp_overview`, read when Search opens; by its own name with "Languages" beside it), and the cards of AI accounts (Sign-in, Limits, Chats may continue in) and of Projects (Git profile, Copy files, Run, Browser profile, Trust) while some account or project has them. Such a row opens at the account or project shown when it has the card, else at the first that has it (`accountWith`, `projectHas`; whether a project is in a repository is read first). A test opens every row of the reference's world, one finds every row of the pages that are the same for everyone in it. Git profiles are found by their section.

## The values

`stores/settings.svelte.ts`: `load()` reads all in one call (`settings_get_all`), `get(key)` is the value or its default, `set(key, value)` shows it at once, saves the changes of a key one after the other, and puts back what the core has when the last one failed (`failed` says why). `persistent` is false while the core keeps them in memory; every page then says so. The keymap (`ui.keymap`) goes through it.

The core's list is `settings.rs` `SettingKey` (`ALL`, `validate`, `default_flag`): a key is added there, in `SettingValues` and `SETTINGS` of the store. A stored value that is not one of the key's reads as unset. `settings_set` tells who follows a key: `settings::hand_to_chats` (thinking summaries and the checklist, from each chat's next start), the tray, the taskbar count.

| Key | Values | Default |
|---|---|---|
| `ui.theme`, `ui.textSize`, `ui.codeFont`, `ui.keymap` | theme.svelte.ts, keys/actions.ts | `dark`, `normal`, `geistMono`, `{}` |
| `chat.defaultPermission` | `default`, `acceptEdits`, `plan`, `auto`, never bypass | `default` |
| `chat.thinkingSummaries`, `chat.checklist` | bool | off, on |
| `git.pull` (GT-3), `git.backgroundFetch` (GT-3) | `merge` or `rebase`; bool | `rebase`, off |
| `editor.autosave`, `editor.formatOnSave` (AS-4; ADR 0031) | bool | on, off |
| `terminal.defaultShell` | `auto` or a shell kind | `auto` |
| `window.keepInTray`, `notifications.*` | [attention.md](attention.md) | |

A new chat starts in the draft's own mode, else in `chat.defaultPermission`, and asks first where Auto is not to be had (`chat/startMode.ts`).

Keys of one thing are not `SettingKey`s and are written only by their commands: `project.folders.<id>` (project_settings.rs), `chat.bypass.<session>`, `session.trust.mods.<session>`, `lsp.confirm.*`. A language's switch is not a setting: it lives in the language manager's `state.json` ([lsp.md](lsp.md)).

## Projects

`components/settings/projects/`: `ProjectsPage` (the list, `MasterDetail`; Add project) and `ProjectDetail` over `stores/projectSettings.svelte.ts` and `project_settings.rs`.

- **Head**: name and folder (a click copies it), the menu Open folder, Rename (in place, also F2 in the list), Add folder, Remove. Renaming here never renames in the side bar.
- **A folder that moved**: "The folder was moved or deleted" and Locate (`project_relocate`: the same id and chats, its trust gone, idle chats ended); nothing else shows until it is back.
- **Folders** (`project_folder_add/remove`): folders every chat of the project gets as `--add-dir` from its next start, and the folders one chat was granted ("Only in <chat>", removed through the chat). An account's folder is refused.
- **Trust**: Trusted, Not trusted yet, Changed since you trusted it, Blocked: <reason>, or why it could not be read; Review opens the trust dialog over Settings, which offers Stop trusting when the folder is trusted (`project_trust_revoke`; the next start asks again).
- **Removal** (`RemoveProjectDialog`, `project_remove(id, deleteChats)`): the folder stays; the project's chats go with it when it has any; refused while one of them works (only Close).
- **Slots** (`projects/cards.ts`): `PROJECT_CARDS` between the head and the folders and `TRUST_ROWS` under the trust row. An area adds a line. GP-4's (redesign/git-profiles.md 2.5):
  - **Git profile** (`ProjectGitCard`, `lib/git-profiles/projects.svelte.ts` over `git_project_identities`): "Commits" and the profile select for one repository; a row per repository (nested ones and submodules, not worktrees) for several, the path under a name two share. The select (`git-profiles/ProfileSelect`) is the commit button's pick: the compact menu, then "Git's own settings" (under a line only where profiles are listed above it); the dot and the state line of 2.3; a pick that could not be written goes back with its reason and Try again. While the list of profiles is on its way, a repository with a profile waits as an unread one does (a neutral ring, off, busy); where the list failed, the select opens on that failure and its Try again, never on "Git's own settings", whose pick would clear the profile. Looking, no repository, a list that failed and a repository git cannot read each have their row; reasons are in the words of 6.19 where the code has them (`projects/words.ts`).
  - **New worktree** (`ProjectWorktreeCard`, `lib/worktrees/setup.svelte.ts`), only in a repository, and no room taken until that is known: Copy files (the patterns, or "Nothing") and Run (the command in mono at the line's size, or "Nothing"), each on one line cut with its whole text on hover, each with Edit. The Copy files field grows from five lines to ten, then scrolls. `CopyFilesDialog` (Save or Ctrl+Enter; a file changed on disk meanwhile offers "Use the new file" and "Save anyway") and `RunDialog` (Save or Enter) are the only writers ([worktrees.md](worktrees.md)).
  - **Browser profile** (`ProjectBrowserCard`, browser.md 0.1), its own group "Browser": the row "Browser profile", "Last used" or a browser profile for the project's new tabs.
  - **Folders of other Windows users** (`ForeignFolderRow` in the Trust card, `git_trusted_folders`): each with Remove (`git_untrust_folder`), after which Monolith's git refuses the folder again and the Git profile and New worktree cards read again.

## Editor and terminal

`components/settings/editor/`: `EditorPage` with Save automatically, Format on save, `LanguageRow` per language over `lsp_overview` (`lib/workspace/lsp/rows.ts`: `languageRows`), `InstallDialog`, and `ShellRow` (the shells found on this PC by name; one that was chosen and is gone says "Not found"). The rows and their commands are in [lsp.md](lsp.md) §5.

## About

- **Programs** (`programs.rs`, `programs_status`): Claude Code as the launches find it, Git as the Git view does, GitHub's and GitLab's programs in the user's default `PATH` and their installers' folders (plain files of local folders only). `--version` with 5 s, no shell, with an empty settings folder of its own and the tools' update checks off. Read each time the page opens.
- **Updates** (`updates.rs`, `app_update_check`): only in a build with `MONOLITH_UPDATE_FEED`, only on a click, one request; `AppInfo.updateFeed` says whether the button is there. Nothing is downloaded; the page opens behind the link dialog.
- **Licences** (`open_licenses`): `THIRD-PARTY.txt` beside the app, written by `scripts/third-party.mjs` during the installer's build, opened as a read-only file tab. A development build has it once the script ran.
- **Problems** (`stores/problems.svelte.ts`): `strip` (the user's work is affected: a strip over the content with its one action, `components/shell/ProblemStrip.svelte`, closed for this run until what it says goes and comes back), `about` (this page, `ProblemAction`), `dev` (this page, in development builds). A setting that was not saved is a strip whose Try again saves it again (`settings.retry()`); each further failure is a strip of its own, and while Settings is open the strip waits, since the setting's row says it.
