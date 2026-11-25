# Settings

Built by AS-1 from [redesign/accounts-settings.md](redesign/accounts-settings.md) 2.1-2.4, 2.9, 5.1, 6.1, 6.10. What every area needs to add to it is here.

## The window

`components/settings/SettingsWindow.svelte` on the design system's `Window`: its menu (`SettingsNav`) and the page of the open section. `ui.openSettings(section?, focus?)` opens it, without a section where it was left (`localStorage` `monolith.settings.section`); `ui.showSection` switches. `focus.row` scrolls to `[data-setting-row="<row>"]`, gives its control the focus and lights it for 1.2 s; the other parts of `focus` are read by the page, which calls `ui.focusTaken()`. A page that throws, or cannot be loaded, says so with "Try again"; the menu goes on.

- **A section** is an id in `lib/settings/sections.ts` (the order) and a line in `components/settings/sections.ts` (group, label, view). It is in the menu once it has a line; Git profiles gets its line from GP-3. The files in `components/settings/hosted/` show what sections of areas that are not drawn anew had, and go with their packages: `AccountsHost` (AS-2), `ProjectsHost`, `EditorHost` (AS-4), `ToolsHost` (CT-4), `PermissionsHost` (CT-3), `BrowserHost` (BR-4).
- **A page** is a `SettingsPage { title, actions? }` with groups `CardList density="settings"`. A list with a page per thing is `MasterDetail` with `DetailHead`.
- **A row of one setting** is `SettingSwitch` or `SettingChoice { setting, row, label }`: optimistic, back on a failed save, second line "Not saved: <reason>" until the next change. Rows of General that are settings and nothing else are entries in `lib/settings/general.ts`; a row is there once its effect is.
- **A row of data the page reads itself** is `RowState`: a spinner after 150 ms, "<what> could not be read" with the reason and "Try again".
- **Search** reads `lib/settings/index.ts` `SETTINGS_INDEX`; a test opens every row of it.

## The values

`stores/settings.svelte.ts`: `load()` reads all in one call (`settings_get_all`), `get(key)` is the value or its default, `set(key, value)` shows it at once, saves the changes of a key one after the other, and puts back what the core has when the last one failed (`failed` says why). `persistent` is false while the core keeps them in memory; every page then says so. The keymap (`ui.keymap`) goes through it.

The core's list is `settings.rs` `SettingKey` (`ALL`, `validate`, `default_flag`): a key is added there, in `SettingValues` and `SETTINGS` of the store. A stored value that is not one of the key's reads as unset. `settings_set` tells who follows a key: `settings::hand_to_chats` (thinking summaries and the checklist, from each chat's next start), the tray, the taskbar count.

| Key | Values | Default |
|---|---|---|
| `ui.theme`, `ui.textSize`, `ui.codeFont`, `ui.keymap` | theme.svelte.ts, keys/actions.ts | `dark`, `normal`, `geistMono`, `{}` |
| `chat.defaultPermission` | `default`, `acceptEdits`, `plan`, `auto`, never bypass | `default` |
| `chat.thinkingSummaries`, `chat.checklist` | bool | off, on |
| `chat.archiveAfterDays` (CH-4) | 0, 7, 30, 90 | 30 |
| `git.pull` (GT-3), `git.backgroundFetch` (GT-3) | `merge` or `rebase`; bool | `rebase`, off |
| `window.keepInTray`, `notifications.*` | [attention.md](attention.md) | |

A new chat starts in the draft's own mode, else in `chat.defaultPermission`, and asks first where Auto is not to be had (`chat/startMode.ts`).

## About

- **Programs** (`programs.rs`, `programs_status`): Claude Code as the launches find it, Git as the Git view does, GitHub's and GitLab's programs in the user's default `PATH` and their installers' folders (plain files of local folders only). `--version` with 5 s, no shell, with an empty settings folder of its own and the tools' update checks off. Read each time the page opens.
- **Updates** (`updates.rs`, `app_update_check`): only in a build with `MONOLITH_UPDATE_FEED`, only on a click, one request; `AppInfo.updateFeed` says whether the button is there. Nothing is downloaded; the page opens behind the link dialog.
- **Licences** (`open_licenses`): `THIRD-PARTY.txt` beside the app, written by `scripts/third-party.mjs` during the installer's build, opened as a read-only file tab. A development build has it once the script ran.
- **Problems** (`stores/problems.svelte.ts`): `strip` (the user's work is affected: a strip over the content with its one action, `components/shell/ProblemStrip.svelte`, closed for this run until what it says goes and comes back), `about` (this page, `ProblemAction`), `dev` (this page, in development builds). A setting that was not saved is a strip whose Try again saves it again (`settings.retry()`); each further failure is a strip of its own, and while Settings is open the strip waits, since the setting's row says it.
