# Redesign: AI accounts and Settings

Date: 2026-11-24. Area spec for the Monolith redesign. Covers AI accounts, linking, limits, the account chip and menu, Continue in another account (W4-09), hand-off, the New chat pickers, the Settings window and its sections General, Appearance, Keyboard, AI accounts, Projects, Editor and terminal, About. The sections Git profiles, Tools, Permissions and Browser belong to other areas; only their frame is here.

Screens: `set slook skeys sai slink sproj sedit sdata acc cont moved limit new`.

**After the quality round** (2026-11-27): what the code does differently on purpose is written into the sections. Lines that name Codex, another provider, PC or the provider registry describe nothing that is built (plan R12, [ADR 0037](../../adr/0037-one-ai-provider-codex-postponed.md)): the accounts are Claude accounts on today's adapter. Lines that name a migration or old data are void (R20, [ADR 0036](../../adr/0036-no-migrations-while-in-development.md)); the terminal command and "Archive after" are gone (R29, [ADR 0034](../../adr/0034-chats-stay-in-the-app-until-the-user-deletes-them.md)).

Sources: the design reference (a folder outside the repository: `index.html`, `screens/`, `mock.css`, `tokens.json`, `icons.json`, `prototype.html`) and the code of branch `rebrand` at b6edab5 (line numbers may move). Paths without a prefix are relative to `apps/desktop/src/lib/`; `tauri/` = `apps/desktop/src-tauri/src/`; `adapter/` = `crates/monolith-adapter-claude/src/`; `store/`, `core/` likewise. Colours are token names of `tokens.json`. Sizes are CSS px at 1440 x 900. Text 13.5/20.25 px weight 400, "bold" = 600, second lines 12.5, nothing under 12. Icons are keys of `icons.json`. `DS` = design-system area.

Aligned with the sibling specs as they stood when this one was closed. Theirs, used here: `shell.md` the keymap (`ui.keymap`, `keys/actions.ts`), `ui.settings {open, section, focus?}`, `APP_DIALOGS`, `COMMANDS`, `FirstSteps`, the problem store, the mock world `ref`; `agents-inbox.md` (AI-4) the rows "Window" and "Notify when", tray, start with Windows, limit toast (`limits.rs` LimitWatch), `window.keepInTray`, `notifications.*`; `design-system.md` every primitive (`Window`, `CardList density="settings"`, `SettingRow`, `MasterRow`, `AddRow`, `NavRow`, `Switch`, `Select`, `Segmented`, `ChoiceTiles`, `Dialog`, `ConfirmDialog`, `Menu`, `Keys`, `ProgressBar`, `AccountAvatar`, `Divider`), `ui.textSize`, `ui.codeFont`, the overlay registry; `providers-codex.md` (PC) the provider registry (`Provider`, `ProviderInfo`, `AccountPlan`), modes, the words of provider states, the code step, the Windows sandbox, Codex itself; `git-profiles.md` Git profiles and the cards "Git profile" and "New worktree" of Projects; `context-tools.md` Tools, Permissions; `chat.md` the New chat composer, the limit line and its cause in the events, the header, archive, `chat.defaultPermission`, `chat.archiveAfterDays`, `chat.checklist`; `files-editor.md` the editor side of languages, autosave and format on save. Section 7 lists what each side builds and the points where two specs said different things, with the ruling used here.

**Decisions taken here** (the lead may overrule each)

| # | Decision | Why |
|---|---|---|
| A1 | A chat changes its account **in place**: the same row, title, tabs, draft, worktree and events. `Session.profile_id` changes in one transaction together with the divider event. No linked copy. | `moved`: "The chat stays one chat". Replaces profiles.md §4 and the store rule `store/lib.rs:400-426` |
| A2 | Same provider: the transcript is **copied into the target account's own `projects` folder** and the first launch there is `--resume <id> --fork-session --session-id <new>` (mechanism B of profiles.md §2). Resuming the source file by path (A) stays behind one constant. | Both are documented; B keeps every process inside its own account folder and the deny rules intact |
| A3 | Continue launches nothing and writes nothing to a CLI. The user's next message does. Until then the divider has Undo. | HC 4; the wrong click costs nothing |
| A4 | Other provider: hand-off, a **new** chat whose first message is a summary built from stored events (no model call), edited by the user, sent on the same click. Built here for every pair of providers. | `index.html` "Codex"; another CLI cannot open the conversation |
| A5 | "Chats may continue in" exists for organization accounts only, is off for every target, is enforced in Rust and covers hand-offs. A row that is off is dimmed in the account menu and opens Settings at its switch. | `sai` (Work) draws the switches off; a UI-only rule would not be a rule |
| A6 | Organization = `AccountPlan.kind == organization` as the provider maps its own plan (PC 2.0). Unknown: organization for the amber line, personal for the gate. No question is ever asked. | "The CLI reports the plan" |
| A7 | An account row is written only after the CLI reported a usable sign-in. Until then there is a folder with a marker file, nothing else. | Ghost account |
| A8 | The terminal's existing sign-in is no longer offered for adoption; an account adopted before keeps working. | Not drawn; link is one step |
| A9 | Account of a new chat: the draft's pick (until the project changes), the project's memory, the project's latest chat, the latest chat anywhere, the first signed-in. Only `session_start` writes the memory; Continue does not. | "The project remembers the last account"; after Continue the latest chat's account is no longer what the user chose for the project |
| A10 | Limit state is one pure function (2.10). The header chip shows "N% left" only when low and nothing at the limit; menu rows show "Limit until …" or "N% left". | Lead's ruling, `acc` |
| A11 | Numbers come from the chats' own rate-limit events (2.1.331 carries every window). An account nobody used lately gets [Check]: a short probe process that asks `get_usage` and ends. | No teaser, no polling |
| A12 | The limit line (`chat.md` 2.7) names only its own time; nothing near it names or offers an account. | HC 5 |
| A13 | Drawn switch positions are the defaults of a new install, except **Format on save** (off: it rewrites files). Stored choices are kept. | `set`, `sedit` |
| A14 | Eleven sections, no tabs inside. Ids: `general appearance keyboard aiAccounts gitProfiles projects tools permissions editor browser about`. | `set` |
| A15 | Keyboard lists exactly the drawn actions (rebindable); every other shortcut is fixed and not listed. | `shell.md` 2.14 |
| A16 | Colours and letters of accounts are assigned, not chosen. Rename is the only edit. Labels are 1-40 printable characters, one rule in TS and Rust (PC `check_label`). | No picker is drawn |
| A17 | Languages: one row and one server per language; server choice, per-feature switches, update-on-start, the first-open prompt and the first-start card go. The switch or Install is the consent. | `sedit`; `files-editor.md` 2.14-2.15 |
| A18 | "Check for updates" exists only in a build that has a feed address compiled in; it asks on the click and downloads nothing. | HC 12; there is no release channel yet |
| A19 | Removing a project may remove its chats from Monolith after a dialog that says so (today it is refused while chats exist). | "remove" is drawn in the menu |
| A20 | "Thinking summaries" and "Checklist" stay settings, for all accounts together. | Both are drawn in `set` |
| A21 | New chats start in the mode of General › Permissions (`chat.defaultPermission`); model and effort come from the provider's last choice. | `set` draws the mode |
| A22 | Copy files is the list of the repository's `.worktreeinclude` (one source, the CLI honours it too); Run is stored in the app. | `git-profiles.md` 2.5 |

**Undrawn additions, each with its reason**: (U1) Undo on the divider of a move that has not been used (asked by the task). (U2) Limits: a last row "Last seen …" + Check, only when the figures are unknown or old. (U3) About, Folders: "Third-party licenses". (U4) Projects: card "Folders", only when there are some (the reference moves the Folders tab here). (U5) About: card "Problems", only when there are some (`shell.md` 2.16). (U6) Projects: "Locate" for a moved folder. (U7) Languages: "Remove" while a downloaded server is switched off. (U9) Sign-in: second line "Same sign-in as …" when one sign-in is linked twice. Undrawn parts of other specs on these screens (code sign-in, program and sandbox cards, "Choose a file" on a program, setup tab) are theirs.

---

## 1. Current state

### 1.1 Frontend

| File (LOC) | Responsibility today | Fate |
|---|---|---|
| `components/SettingsDialog.svelte` (81) | 880 x 600 dialog, 11 sections | Replace: `SettingsWindow` |
| `components/settings/sections.ts` (86) + test (44) | `SETTINGS_SECTION_VIEWS` record | Rewrite |
| `settings/GeneralSection` (100), `ChatsSection` (87), `NotificationsSection` (79, AI-4) | Theme; thinking, cost; toasts | Remove (pages of section 2) |
| `settings/ProjectsSection` (76), `TerminalSection` (99), `CliSection` (128), `AboutSection` (69), `SectionHeading` (9) | Lists | Remove |
| `settings/languages/`: `ServersPanel` (110), `ServerRow` (203), `FeaturesPanel` (168), `LanguagesSection` (11), `panels.ts` (13) | Servers, per-feature switches | Remove; rows in `EditorPage` |
| `components/accounts/AccountsSection` (394) | List, rename, colour, kind, badges, checklist | Replace |
| `accounts/AddAccountDialog` (463), `accounts/flow.svelte.ts` (397) | Steps identity → sign-in → result; adoption | Replace: `LinkAccountDialog`, `SignInDialog`, `SignInSteps`, `stores/link.svelte.ts` |
| `accounts/AccountKindDialog` (141), `FolderRules` (188), `ChecklistSwitches` (67), `AccountSignIn` (29), `ContinueAccountItem` (21), `slots.ts` (14) | Kind, rules, per-account checklist, dead item, badge slot | Remove |
| `accounts/TerminalDialog` (184), `TerminalItem` (27) | Copy a resume command | Deleted (plan R29) |
| `accounts/model.ts` (180), `accounts/rules.ts` (125) | Labels, plans, colours, states; folder patterns | Split into `accounts/{names,signin,limits,resolve}.ts`; rules removed |
| `components/AccountMenu.svelte` (183) | Side-bar footer, "New chats use" | Remove (shell) |
| `composer/AccountChip` (96), `HomeAccountChip` (123), `AccountContradiction` (49), `accountReason.ts` (21) | Chat chip with a dead item; home chip with reasons; warning line | Replace: `accounts/AccountChip`, `DraftAccountChip`, `AccountMenu` |
| `components/Home.svelte` (86), `Composer.svelte` (239) | New chat | Chat area (CH-3); this area gives `DraftAccountChip` |
| `components/policy/{AccountPolicyBadge 57, PolicyBadge 57, PolicyDetails 111}`, `policy/model.ts` (126) | Policy badges | Badges removed; the model gains `orgRules()` |
| `components/statusbar/*` (441), `StatusBar` (38) | Limits, sign-in expiry, CLI | Remove (shell); `attention/model.ts` helpers move to `accounts/{signin,limits}.ts` |
| `components/ProfileAvatar` (26), `sidebar/AccountAvatar` (26) | Round initials | Replace: `AccountAvatar` (square, one letter) |
| `components/RemoveProjectDialog` (44), `RenameDialog` | From Settings and the side bar | Replace: inline rename, new dialog |
| `components/chat/TrustDialog.svelte` (318) | What a folder runs, "Trust this folder" | Chat area (CH-2) restyles; AS-4 adds "Stop trusting" |
| `components/worktrees/WorktreeChip`, `CreateWorktreeDialog` | Home chip, create dialog | Both removed: the chip (2.14), the dialog for GT-2's `NewWorktreeDialog` |

### 1.2 Stores and state

`stores/accounts` (333: list, views, resolve, kind, rules, defaults, flow), `home` (264: draft, options, `accountPick`, `keptPick`), `settings` (156: nine `settings_get` calls at start), `usage` (83: plan windows per account), `policy` (60), `projects` (104), `worktrees` (321), `attention` (140), `ui` (230: `SETTINGS_SECTIONS`, `openSettings` with about 25 callers), `workspace/lsp/settings.svelte.ts` (`editor.languages`), `workspace/autosave.ts` (`Autosave.enabled`, no switch yet).

Settings keys (`tauri/settings.rs`): `ui.theme`, `ui.defaultProfile`, `chat.thinkingSummaries` (on), `chat.showCostEstimate` (off), `terminal.defaultShell`, `editor.languages`, `notifications.needsYou|finished|badge` (on), `attention.cliVersionSeen`. Rust-owned: `accounts.rules`, `accounts.projectDefaults`, `profile.{state,meta,features,limits,models,cli}.<id>`, `project.trust.<id>`, `worktree.trust.<id>`, `session.trust.mods.<id>`, `chat.options.<session>`.

### 1.3 Backend

| File (LOC) | Responsibility |
|---|---|
| `tauri/accounts.rs` (728) | `AccountMeta {plan, planAt, kind, zdr, hipaa}`, folder rules, project defaults, `session_terminal_command` |
| `tauri/profiles.rs` (1045) | Profile views, create, sign-in (browser and console), check, adopt, update, feature, logout, remove |
| `adapter/signin.rs` (548), `auth.rs` (537), `identity.rs`, `profiles.rs` (342) | Profile folders, `claude auth login/status/logout`, pins; `auth.rs` ignores `subscriptionType` although the real output carries it (test at :392) |
| `tauri/sessions/usage.rs` (322) | `profile.limits.<id>` (`PlanWindow`), `session_check_plan_usage` |
| `tauri/sessions/branch.rs` (710), `lifecycle.rs` (582), `mod.rs` (478), `attach.rs` | Branch (the model for Continue), start/send/reopen, registry with `waiting` channels, `persist` |
| `adapter/adapter.rs` (1608), `structured/lifecycle.rs` (1512), `structured/init.rs` (377), `vendor.rs` | `check_fork_source` :608 (same account only), `fork_args` :1158, `fork_into` :1400 refuses; `launch_now` :361; init guard; transcript paths |
| `store/lib.rs` (937), migrations 0001-0004 | `upsert_session` refuses a changed profile (:418-426) |
| `tauri/{settings 268, projects 426, trust 555, worktrees 997, policy 316, lsp_manager 866, runtime 818, ops, notifications 717}.rs`, `registry.rs` (740: `Fetcher` + click grant), `shells/` | As named |

### 1.4 IPC of the area

`settings_get|set`, `app_info`, `list_profiles`, `profiles_list`, `profile_create`, `profile_login_start`, `profile_check_sign_in`, `profile_adopt_default_detect`, `profile_adopt_default`, `profile_update`, `profile_set_feature`, `profile_logout`, `profile_remove`, `terminal_write|resize|close|attach`, `terminals_list`, `account_settings_get`, `project_set_default_profile`, `account_rules_set`, `profile_set_kind`, `session_terminal_command`, `profile_plan_limits`, `session_check_plan_usage`, `session_usage_view`, `policy_view`, `cli_status`, `runtime_status`, `projects_list`, `project_add|rename|remove|reveal`, `pick_folder`, `project_trust_status|accept`, `worktree_*`, `lsp_*`, `shells_detect`, `open_logs_folder`, `open_external_url`. Events: `policy-changed`, `attention-activated`, `quit-requested`; per sign-in a `TerminalEvent` channel. Every command is listed in `ipc.rs` and `ipc/acl_commands.rs`.

### 1.5 Tests that pin behaviour

TS: `accounts/{accounts 437, c5 203, home 115, resolve 319}.test.ts`, `attention/{attention 483, c5 154}.test.ts`, `lib/c5.test.ts`, `chats.test.ts` (`defaultProfile`, `resolveAccount`), `stores/stores.test.ts`, `components/settings/sections.test.ts`, `components/sidebar/state.test.ts`, `chat/branch/branch.test.ts` (regex that lists `setDefaultProfile`), `chat/usage.test.ts` (cost switch), policy and lsp tests. Rust: unit tests in `accounts.rs`, `profiles.rs`, `settings.rs`, `branch.rs`, `usage.rs`, `trust.rs`, `worktrees.rs`, `store`; source scans `user_actions_come_only_from_click_handlers` (`sessions/mod.rs`), ACL list; runtime tests `structured_branch.rs` (367), `profiles.rs`, `secrets.rs`. Snapshot scenes: `settings-*`, `add-account-*`, `account-*`, `policy-account`, `home-account-rows`, `account-menu*`.

### 1.6 What the CLI gives (2.1.331)

| Fact | Evidence | Used for |
|---|---|---|
| `--resume <id> --fork-session --session-id <new>` in one account: init reports the new id, the parent file is unchanged by hash, the fork's file appears with the first message | fixture b4-fork:7, spike-v1 | Continue |
| `--resume` takes an id, or an absolute `.jsonl` path; "copy `<id>.jsonl` into any folder under `projects`" is the documented way to move a session to another host | cli-reference, agent-sdk sessions | A2 |
| `-p --resume <file>` **without** `--fork-session` adopts the id in the file (2.1.261) | CHANGELOG | Never done: the same id would live in two accounts |
| `rate_limit_event.rate_limit_info.unifiedWindows` = every window with `utilization` (fraction), `resetsAt`, `status`; also `overageStatus`, `isUsingOverage` (dropped today, `result.rs:6`) | b1-main:21 | Limits after every turn |
| `initialize` reports the plan ("Claude Max"); `auth status` JSON has `subscriptionType` | V1; `auth.rs:392` | Plan known at link time |
| `get_usage` is implemented and answers with 0-100 figures | code, fake-claude | **Not run against the real CLI** |
| A fork under **another** account (spike S4) | - | **Not run.** `spikes/s3-s4/run-s4.ps1` exists (path form); both dev accounts are signed in |

---

## 2. Target

### 2.1 The Settings window (all `s*` screens)

| Part | Size, colour, words |
|---|---|
| Scrim, window | DS `Window`: scrim over the whole window, title bar too; 1040 x 720 centred, `min(1040px, 100vw - 48px)` x `min(720px, 100vh - 48px)`; `ground`, border 1 `lineStrong`, radius 14, shadow `0 24px 70px rgb(0 0 0/45%)`; appears without motion; overlay kind `sheet` (the browser freezes) |
| Menu | 216 wide, `side`, right border 1 `line`, padding 18 10. "Settings" 17/600, -0.01em, padding 2 10 16. Rows 30, radius 6, padding 0 10, gap 9, icon 15, `textNav`; hover `hover`; open section `selected` + `text`. Rows 1 px apart, groups 15 px apart (14 and the 1 px between rows, as drawn) |
| Groups | General `gear`, Appearance `sun`, Keyboard `list` / AI accounts `spark`, Git profiles `branch` / Projects `folder`, Tools `plug`, Permissions `shield` / Editor and terminal `term`, Browser `globe`, About `book` |
| Head of the content | 48 high, padding 0 12, right: X 30 x 30, icon 17, `textMuted`, "Close settings" |
| Page | padding 0 34 10, own scroll, inner gap 22, padding-bottom 30. h3 21/600, -0.015em; actions of the page right of it, the head as high as the tallest of them (26 or 32, `actionSize`), also while they are not there yet |
| Group | `CardList density="settings" labelTone="plain"`: label 13.5/400, gap 8, card border 1 `line`, DS card radius, `card` |
| Row | `SettingRow`: padding 11 14, gap 13; 42 high, 48 with a small button, 52 with an icon button, 61-62 with a second line (12.5 `textMuted`); control right, named by the label |
| List + detail | list column 224, padding 0 10, right border 1 `line` (from under the head to the bottom), own scroll; `MasterRow` 48 (avatar 28 or `folder` 19), add row 40, `plus` 17, `textMuted`. Detail: page padding; head: avatar 44 (or `folder` 30), gap 12, h3, sub line 13.5 `textMuted`, dots 30 x 30 icon 16 right |
| Controls | DS `Switch`, `Select`, `Segmented`, small `Button`: below `se` = quiet, `gh2` = ghost, `pr` = primary, `dg` = danger, all `sm` (26) unless said |
| Inner dialog | DS `Dialog` / `ConfirmDialog` (440 `sm`, 520 `lg`) over the window |

Behaviour:
- Opens from the side bar's Settings (a second click closes), Ctrl+, , Search, and links with a focus: `ui.openSettings(section?, focus?)`, `focus = { row?, account?, project?, gitProfile?, dialog?: 'linkAccount' }`. Without a section the last one (localStorage `monolith.settings.section`). A `row` focus scrolls to the row, focuses its control and paints it `selected` for 1.2 s.
- Closes on X, Esc, a click outside. Esc order: open menu or select → inner dialog → rename field, recorder or editor row → window. A click outside an inner dialog cancels it, except while a sign-in or a removal runs. Focus returns to the opener. The chat and tabs stay as they are.
- `role=dialog aria-modal`, label "Settings". Menu = vertical tablist (Up/Down/Home/End switch at once, Enter or Right goes into the page); list column the same; Tab order is menu, list, page, X. F2 in a list renames.
- Under 700 px of content width the list column turns into one row on top (current item, chevron) that opens the same list as a popover. Nothing scrolls sideways at 900 x 560.
- Values apply at once, no Save button (except editor rows with their own). **Loading**: values come with `settings_get_all` at app start, so pages never wait; data a page reads itself (limits, programs, trust) shows the row with a 14 px spinner in the control's place after 150 ms; lists show three `selected` bars. **Save failed**: the control goes back, second line "Not saved: <reason>" `errorText` until the next change. **Read failed**: row "<what> could not be read" + reason + `gh2` "Try again". **Memory storage**: one row above the first group "Settings are not saved in this run. The database could not be opened." + "Open logs".
- A section whose view throws shows "This page could not be shown" + "Try again"; the menu keeps working.

### 2.2 `set`: General

| Group | Row | Control | Key, default | Effect built by |
|---|---|---|---|---|
| Window | Open when Windows starts; Keep working in the tray | `WindowRows` | `agents-inbox.md` 2.5 | AI-4 |
| Notify when | A chat needs you; A chat finished; A limit resets | `NotifyRows` | same | AI-4 |
| Chats | Permissions | select with the second lines of `chat.md` 2.10: Ask first, Accept edits, Plan, Auto; Bypass is never listed | `chat.defaultPermission`, `default` | CH-3 |
| Chats | Thinking summaries | switch | `chat.thinkingSummaries`, off | exists; from each chat's next start |
| Chats | Checklist | switch | `chat.checklist`, on | CH-3; from each chat's next start |
| Git | Pull | segmented Merge, Rebase | `git.pull`, `rebase` | Git area |
| Git | Fetch in the background | switch | `git.backgroundFetch`, off | Git area |

"Thinking summaries" and "Checklist" apply to every account of a provider that has the capability (`thinkingText`, `checklist`); with none of them signed in they stay usable. In a build whose CLI lacks the flag: disabled, second line "Needs Claude Code 2.1.330 or newer". A row whose effect has not landed yet is not registered (no teasers).

### 2.3 `slook`: Appearance

- `ChoiceTiles` with previews, 3 columns, gap 12; tile padding 8 8 10, radius 8 (drawn 10), preview 92 high radius 6: Black `#0a0a0a | #000`, Fog `#e2e6e9 | #eef0f2`, System split at 115 degrees; left strip 30 %. Chosen: border `text` + 1 px ring. Arrows move and apply. Key `ui.theme` `dark|light|system`, default `dark`; System follows `prefers-color-scheme` live.
- Text, Size: segmented Small, Normal, Large → `ui.textSize` (DS 2.5: geometry stays, text changes, never under 12).
- Text, Code font: select → `ui.codeFont` (DS: Geist Mono, Cascadia Mono, Cascadia Code, JetBrains Mono, Fira Code, Consolas; only installed ones, each in its own face). A stored font that is gone: its name with second line "Not installed, Geist Mono is used". Applies at once to chat code, diffs, editor, terminal.

### 2.4 `skeys`: Keyboard

- Head action `gh2` small "Reset" (disabled without changes; back to defaults at once, notice "Shortcuts reset" + Undo).
- Cards "Everywhere" (New chat, Search, Left side, Right side, Terminal, Git, Browser, Find a file, Next chat that needs you) and "In a chat" (Send, New line, Allow once, Deny, Stop): the groups of `keys/actions.ts`, in its order. Caps: 12/500, 20 high, padding 0 7, min-width 22, r4, `selected`, inset bottom line `lineStrong`, gap 4, labels from `keyboard.getLayoutMap()` (physical key, the user's letter).
- A click (or Enter) on the caps starts recording: "Press keys" in `textMuted` with a 1 px `lineStrong` border; Esc ends, Backspace clears ("None"), any other chord goes to `keymap.set`. Conflict: second line "Used by Terminal" `attentionText` + `gh2` "Replace" (the other becomes None) and "Cancel"; the caps show the keys that were pressed until then, Cancel brings the old ones back. Refused: "Needs Ctrl or Alt" / "Windows keeps this one". Changed rows show no mark; Reset is the one way back.
- While recording nothing else acts on keys (`keymap.recording = true`).
- Terminal rule and fixed aliases are the shell's; not shown.

### 2.5 `sai`: AI accounts

List: accounts by creation (avatar 28, name), then "Link account". Detail of the chosen one (first: the open chat's account, else the last looked at).

| Part | States |
|---|---|
| Head | avatar 44; label; sub line "Claude Max" (provider and plan; provider alone while the plan is unknown); dots menu: Rename, Sign out, Remove. Rename edits the h3 in place, at its size (Enter or blur saves, Esc cancels; "There is already an account with this name" or "Not saved: <reason>" in `errorText` in the place of the sub line, the field staying open with it until the next change) |
| Sign-in | "Signed in until Dec 24" (a date in another year with its year, "Nov 24, 2027"; the earlier of the CLI's date and that date minus 3 days; from 10 days before in `attentionText`), "Signed in" without a date (Codex); `se` "Sign in again". Second line (U9) "Same sign-in as Claude Work". Signed out or never: "Signed out" `attentionText` + `pr` "Sign in". Wrong kind: "Signed in with an API key, not a subscription" `attentionText` + "Sign in again". Other person: "This is another account now" `attentionText` + `se` "Use it" (dialog: "Claude Personal is signed in as another account now. Its earlier chats stay readable and cannot continue here." Cancel, "Use it") and `gh2` "Sign in again". Running: the steps of 2.6 inside the card. Check failed: "The sign-in could not be checked" + reason + "Try again". Program missing or too old: PC's card "Program" (2.7.4). Adopted default: second line "Shared with your terminal" |
| Limits | one row per window in the order 5 hours, Week, then scoped ones ("Week, Opus"), "Extra usage". `ProgressBar` 120, fill `textMuted`, over 80 % `attentionFill`; value 42 px right, tabular. Second line only over 80 % or at the limit: "Resets at 21:00" (today), "Resets on Friday" (within 6 days), "Resets on Dec 24". No figure but allowed: bar empty, value "-". Reset passed since: bar empty, "-", second line "Reset on Friday". Nothing stored: two skeleton rows while reading, then "Not reported yet" + `se` "Check". Figures older than 6 h or with a passed reset add a last row "Last seen at 19:40" + `gh2` "Check" (spinner while asking). Failed: "Limits could not be read: <reason>" + "Try again". Signed out: the card is hidden. Provider without limits: "Not reported by <program>" |
| Program, Windows sandbox | only while something is wrong or not set up: PC 2.7 (4, 5) |
| Organization rules | only when a managed policy applies: one row per rule, words of 6.5 (5), e.g. "Auto mode and bypass are off"; sources as tooltip (a row with sources is a stop of Tab that shows it on focus); a blocked version in `errorText` |
| Chats may continue in | only for organization accounts: the other accounts (avatar 22, name, switch, off); none: row "No other account" |

States: no account at all: list has only "Link account", detail shows "No AI account yet" `textMuted`. A signed-out account has "Signed out" 12.5 under its name in the list. While a chat of the account runs, opening the page reads fresh figures through it, at most once a minute (Codex: its app-server, by view proof).

Dialogs (520): **Sign out** "Sign out of Claude Client?" / "Its MCP sign-ins go too. Skills, settings and chats stay." + "2 chats are running and will stop."; buttons Cancel, `dg` "Sign out". **Remove** "Remove Claude Client?" / "It is signed out and its folder is deleted: skills, settings, memory. Its chats stay readable." + the running line; Cancel, "Remove". **Sign in again** with running chats: "2 chats of Claude Personal run. They stop while you sign in." Cancel, "Stop and sign in". Adopted default: Sign out and Remove only forget it ("The sign-in of your terminal stays."); Sign in again: "This replaces the sign-in your terminal uses." Failures stay in the dialog: reason + "Try again".

### 2.6 `slink`: Link an AI account (440 wide)

Frame: `Dialog sm`; tiles (`ChoiceTiles`, 2 columns, gap 8, padding 10 12, gap 12, `spark` 20, the provider's short name; chosen border `text`), one per registered provider; Name card: row "Name", field 200 x 32. Buttons Cancel (ghost), "Sign in" (primary). Focus in the name, selected; Enter signs in; Esc cancels. Suggested name: the first free of "Claude Personal", "Claude Work", "Claude 3", …; changing the tile changes it until the user edits it. Errors under the field: empty, over 40 characters, "Another account has this name". The steps take the place of the Name card; tiles are disabled meanwhile.

| State | Content |
|---|---|
| Program looked for, missing, too old | in place of the Name card: PC 2.5 ("Codex is not installed" + `se` "How to install", "Choose a file"); Sign in disabled |
| Waiting | spinner 16, "Finish signing in in your browser"; after 20 s a second line "The browser did not open?" with `gh2` "Open again" and "Use a console" (Claude) or "Use a code" (Codex). Button: Cancel |
| Console | dialog 820 wide, terminal 776 x 420 (DS terminal theme), "Finish the sign-in here"; never recorded or parsed; Cancel. The console has the focus and every key but Esc, which cancels as Cancel does |
| Code, port taken, timed out | PC 2.5 |
| Checking | spinner, "Checking the sign-in"; Cancel |
| Not finished | "The sign-in did not finish" + `pr` "Try again", `gh2` "Use a console" / "Use a code" |
| Wrong kind | "That is an API key sign-in. Monolith needs a subscription." `attentionText` + "Try again" |
| Refused by the organization | "Your organization does not allow this sign-in"; Cancel |
| Failed | reason (`errorText`, selectable) + "Try again" |
| Done | the dialog closes; the new account is the open row of AI accounts; opened from a new chat it is picked there. Opened from a menu or first steps, Settings stays open on AI accounts |

Cancel, Esc, closing the window or a crash leaves **no** account and no signed-in folder (6.4). After a UI reload the dialog re-opens on its running sign-in. A click outside does nothing while a sign-in runs. The same sign-in linked twice is allowed and shown (U9): some people keep two folders for one account.

### 2.7 `sproj`: Projects

List: projects by name (`folder` 19; missing folder: name in `textFaint`), "Add project" (folder picker; adding an existing one selects it). Detail:

| Part | Content | Built by |
|---|---|---|
| Head | `folder` 30, name, path mono 12.4 `textMuted` (click copies); dots: Open folder, Rename (the h3 becomes a field), Remove | AS-4 |
| Missing | one row "The folder was moved or deleted" + `se` "Locate" (picker; not the folder of another project); Git profile, New worktree and Trust are hidden | AS-4 |
| Git profile | one repository: "Commits" + profile select (ring 18); several: one row each (`git` 16, name, select); looking, none, failed: `git-profiles.md` 2.5 | GP-4 (`ProfileSelect`) |
| New worktree | "Copy files" (second line the patterns or "Nothing") + `gh2` "Edit"; "Run" (the command or "Nothing") + "Edit"; only in a repository. Dialogs, storage (`.worktreeinclude`; `project.worktree.<id>.run`) and the setup tab: `git-profiles.md` 2.5, 6.16: after the worktree's own trust one terminal tab opens with the command as the shell's argument, the chat does not wait | GP-4 |
| Folders (U4) | the project's extra folders (path, `x`) and per chat grants (path, second line "Only in <chat title>", `x`), `AddRow` "Add folder"; the card shows when there is at least one; the head's dots menu has "Add folder" | AS-4 |
| Trust | "Trusted" / "Changed since you trusted it" `attentionText` / "Not trusted yet" / "Blocked: <reason>" `errorText`; `gh2` "Review" → TrustDialog: what runs, "Trust this folder" or, when trusted, `dg` "Stop trusting" | AS-4 |

Remove dialog (520): "Remove atlas?" / "The folder and its files stay." and, with chats, "Its 12 chats are removed from Monolith.". Cancel (focused), `dg` "Remove". Running chats: "2 chats are running" and only Close. Empty list: "No project yet" + primary "Add project" in the detail.

### 2.8 `sedit`: Editor and terminal

| Group | Row | Key, default | Notes |
|---|---|---|---|
| Editor | Save automatically | `editor.autosave`, on | `Autosave.enabled`; off: files show the unsaved dot, Ctrl+S saves, close and quit ask (`files-editor.md` 2.13) |
| Editor | Format on save | `editor.formatOnSave`, off (A13) | on Ctrl+S and when focus leaves the file, never on the idle autosave; only languages that are on |
| Languages | one row per language: installed ones first (drawn order Rust, TypeScript, Svelte, Python, Go, then by name) | `editor.languages.<id>.enabled` | states below; row id = language id (`ui.openSettings('editor', { row })`) |
| Terminal | Shell | `terminal.defaultShell`, auto | detected shells by name ("PowerShell 7", "Windows PowerShell", "Command Prompt", "Git Bash", "Ubuntu (WSL)"); the stored one is gone: "Not found" `attentionText` in the select |

Language row: not installed → `se` "Install" → dialog (440) "Install basedpyright for Python": version, licence, size, "from the npm registry"; Cancel, Install. Downloading: `ProgressBar` 120, "4.2 of 18 MB", `gh2` "Cancel"; then Verifying, Installing. Failed: second line reason + "Try again". Installed: switch. Found on this PC: switch, off until switched on (that click is the consent of ADR 0020), second line "Found: rust-analyzer from rustup". A newer pinned version: second line "2026-12-01 is available" + `gh2` "Update". Off and downloaded: second line "48 MB" + `gh2` "Remove" (U7). Needs something missing: "Needs Go" + "How to install". A server that keeps failing: "Stopped after 3 crashes" + "Try again". List loading: three bars; failed: "Languages could not be read" + "Try again".

### 2.9 `sdata`: About

- Head row, gap 16: mark 46; "Monolith 0.1.0" 17/600; "Not affiliated with the AI providers it works with" `textMuted`; `se` 32 "Check for updates". Debug builds add "Development build" to the sub line. Check: spinner + "Checking"; sub line becomes "This is the newest version" / "0.2.0 is available" (button "Open the download page" → link dialog) / "No answer: <reason>" `errorText` (button "Try again"). No feed in the build: no button (A18).
- Programs: Claude Code, Codex, Git, GitHub CLI, GitLab CLI (48 px rows with a button, else 42). Version right, `textMuted` tabular, tooltip = path (the version is a stop of Tab that shows it). Missing: `se` "How to install" (link dialog with the vendor's page). Too old: "0.160.0, needs 0.171.0" `attentionText` + "How to update". Found but silent: "Version unknown". Provider rows have a dots menu "Choose a file", "Use the found one", "Show in folder" (PC 2.7). Read again each time the page opens (spinner in the value's place).
- Folders: "Chats and settings", "Logs", "Third-party licenses" (U3); `gh2` "Open".
- Problems (U5): one row per problem of `stores/problems` level `about` (and `dev` in debug builds), with its one action.

### 2.10 Names, limits, chip and menu (`acc`)

**Names** (with PC 2.0). The label is what the user typed (new ones start with the provider's word); the header chip, menus and lists show it whole. Short name (New chat chip): the label without its provider word when that is unique ("Personal"); for a provider other than Claude its short name while it has one account ("Codex"), else the label. Letter: the provider's own (Codex "X") or the first letter of the short name. Colours in order of linking `#8457c9`, `#2f6fd0`, `#12877d`, then DS's list; the first Codex account `#3d4450`. `AccountAvatar` square, radius 6, 16 side bar, 18 chips, 26 menu, 28 list, 34 dialogs, 44 head.

**Limit state** (`accounts/limits.ts`, pure; only general windows whose reset is not past; a model-scoped window and extra usage never make a badge):

```ts
type LimitState =
  | { kind: 'unknown' } | { kind: 'ok' }
  | { kind: 'low'; left: number; resetsAt: number | null }      // fullest window > 80 %, left = max(1, floor(100 - used))
  | { kind: 'reached'; until: number | null };                  // status 'rejected' or used >= 100, unless the CLI reports extra usage in use
```

`until` = the latest reset of the windows that are reached. Text: "Limit until 21:00" (today), "Limit until Fri 21:00" (within 6 days), "Limit until Dec 24", "Limit reached" (no time); "9% left". One function for chip, menu, New chat and Settings; AI-4's `blocked_until` (Rust) has the same table of cases in its test.

**Chip, chat header** (right of the title, `se` small 26 high, padding 0 9, gap 7, max 260): avatar 18, display name 12.5/500, then one of: "9% left" `attentionText` (low) / "Signed out" `attentionText` / "Removed" `textMuted` / nothing (also at the limit: the line in the transcript says it); chevron 13. Narrow header (< 420): avatar and chevron only, name as tooltip. `aria-label` "Account: Claude Personal, 9% left". New chat: `DraftAccountChip` (`Button outline chip`, 30 high), short name, "9% left" or "Limit until 21:00" or "Signed out" in `attentionText`.

**Menu** (344 wide, radius 12, padding 6, `card`, border `lineStrong`, right edge 11 px past the chip's, 6 px under the header line; overlay kind `menu`): label rows 12.5 `textFaint` padding 8 10 4. "Account": the current row (avatar 26, name + plan `textMuted`, second line, `check` 16). "Continue in": every other live account. Rows padding 8 10, gap 12, r6, hover `hover`; 57 high with a second line. Last row, border-top 1 `line`: `plus` 16 "Link an AI account" → `ui.openSettings('aiAccounts', { dialog: 'linkAccount' })`.

| Row state | Second line | Click |
|---|---|---|
| current, fine | none | closes |
| at the limit / low | "Limit until 21:00" / "9% left" `attentionText` | other account: as below |
| other account, same provider | limit text or none | Continue dialog (2.11) |
| other provider, or same provider without `continueInAccount` | "New chat with a summary" `textMuted`; with a limit the limit text in `attentionText` first | hand-off dialog (2.11) |
| any account, signed out or another person | "Signed out" | the sign-in dialog of that account, then back to the menu |
| program missing or too old | "Codex is not installed" / "… is too old" | Settings › About |
| being linked or checked | spinner 12, "Signing in" | brings the dialog back |
| switched off for this organization | "Off for Claude Work chats" `textMuted`, dimmed (its words muted, not faded: it still acts, so it keeps its contrast) | Settings at the switch |
| busy chat | the label reads "Continue in, after this answer"; rows that continue in place are disabled, hand-off rows stay usable | - |
| nothing saved by the CLI any more | "New chat with a summary" | hand-off dialog, same provider |

New chat: the same menu with one label "Account", check on the picked one, "Link an AI account"; no "Continue in". Keyboard: Enter, Space or Down opens; Up, Down, Home, End, type-ahead; Esc closes and returns the focus. Opening with figures older than 60 s asks for fresh ones (`profiles_limits_refresh`; no Claude process is started for it); rows update in place. Order: same provider first, each in order of linking; no account is sorted, marked or hidden by its limits (HC 5). Chats from the terminal days no longer exist (`chat.md` H18).

### 2.11 `cont`: the dialogs (520)

**Continue in Claude Personal.** Card: from → to (border `line`, r8, padding 13 16; avatars 34, name, plan `textMuted`, `arrow` 20 with 10 px sides). List (padding-left 18, gap 5): "The whole conversation is sent again." Then, when they apply: "Work conversation moves to a personal plan and its data terms." (`attentionText`; from an organization or unknown plan to a personal one), "Claude Work's organization can see this conversation." (`attentionText`; into an organization), "This conversation moves to another organization." (`attentionText`), "Opus 5.5 is not offered there, the default model answers." , "Both accounts are the same sign-in.". Buttons Cancel, "Continue". Focus on Cancel when an amber line is there, else on Continue. While it works: "Continuing…", Esc off. Refused: the reason under the list (`errorText`) and one action (6.6 table); `continueStale` re-reads the preview and keeps the dialog open. Nothing has been said yet in the chat: no dialog, the account changes at once (kind `fresh`).

**New chat with a summary** (the hand-off, between Claude accounts; "Hand off to <short>" for another provider is not built, R12): textarea min 84, max 320, padding 11 13, `ground`, border `lineStrong`, focused at the end; Cancel, "Start in {account}", e.g. "Start in Claude Personal" (disabled while empty; Ctrl+Enter). Loading: three skeleton lines; draft failed: empty textarea + "The summary could not be built: <reason>". Line under it, 12.5, only when true: "The chat is still working. The summary covers what is done so far." `textMuted`; the amber organization line of A6. The gate (A5), the target's program, sign-in and trust are checked before the dialog opens; refused: the one reason and its action in place of the textarea. The source chat stays as it is and can go on; it gets the divider "Handed off to Claude Personal, 19:42" (the target account's name, a link that opens the new chat; `handoff.rs` `record_handed_off` stores it as `to.name`), the new chat starts with "Handed off from Fix flaky migration" (opens the source). A failed start keeps the dialog and the text.

### 2.12 `moved`

Divider in the transcript at its place in time: 12.5 `textMuted`, 1 px `line` left and right, gap 14: "Continued in Claude Personal, 19:42" (yesterday and before: "Dec 23, 19:42"). Chip, side bar avatar, tab and sidebar row follow at once. While the move is unused: `gh2` small "Undo" after the text; it goes with the first message. Undo removes the divider; it never reappears on reload. Dividers of removed accounts keep the stored name. The composer, draft, model chip (or its "default" note), effort and folders stay; extension switches and the bypass opt-in start over. DS `Divider label`, drawn by the transcript from the timeline item of 5.2; there is no parent chat and no link.

The CLI did not continue (6.6.5): row like a failed turn "Claude Code did not continue this chat in Claude Personal" + `se` "Undo" (it names no other account: c5 R1).

### 2.13 `limit`

Line, words and backend cause: `chat.md` 2.7, 6.2 (`turnFailed.cause = limit`, `limit { resetsAt, window }`). This area's part: the chip shows nothing beside the line (2.10), the menu shows "Limit until 21:00" on the current row, Settings the bar and the reset, the toast is AI-4's. The line is drawn from the turn's own event, never from the account's record, so it keeps its text when the account changes or the limit resets. c5 test R1 covers it.

### 2.14 `new`

Screen, composer, project menu and Send: `chat.md` 2.1 and `shell.md` 2.10-2.11. This area's part is `DraftAccountChip` and `resolveAccount` (A9):

| Part | Behaviour |
|---|---|
| Choice | A9; computed for the project of the draft; a pick is the draft's only and ends when the project changes or the chat starts. The chosen account never changes by itself when figures, sign-ins or errors change |
| Signed out | stays chosen; chip "Signed out", Send becomes "Sign in" (opens the sign-in dialog of that account; the draft stays) |
| At its limit | chip "Limit until 21:00"; Send works |
| No account | no chip; `FirstSteps` has the action |
| Removed while chosen | resolves again, notice "<account> was removed" |
| Another provider picked | model, mode and effort chips follow PC 2.3 |

Nothing warns about pairs of project and account any more.

### 2.15 Same names everywhere

"AI account", "Link", "Sign in", "Continue in", "Limit until". Never "profile" (Git profiles only), "switch account", "default account", "kind". No string of limit, error, refusal, toast or Inbox UI names another account or an account action (c5 tests).

---

## 3. Remove

Proof = what `rg` over `apps/desktop/src`, `apps/desktop/src-tauri/src` and `crates` must find afterwards. Where another area removes the same thing, the first to land deletes it.

| What | Where | Proof |
|---|---|---|
| Account kind, zero data retention, HIPAA: `AccountKindDialog`, `AccountKind`, `kind/zdr/hipaa` of `AccountMeta`, `profile_set_kind`, `setKind`, `suggestedKind`, i18n `account.kind.*` (19), `account.error.kind` | `AccountsSection`, `accounts/model.ts`, `stores/accounts`, `runtime/{index,ipc,ports,types}`, `accounts.rs:46-72,105-127,438`, `ipc.rs`, `acl_commands.rs`, mocks, `accounts.test`, `resolve.test:302` | `rg -i "hipaa\|zdr\|AccountKind\|set_kind\|setKind"` empty |
| Folder rules: `FolderRule(s)`, `normalize_pattern`, `account_rules_set`, `accounts/rules.ts`, `matchRule`, `rulesNote`, i18n `account.rules.*` (22), `account.chip.folderRules`, key `accounts.rules` | `FolderRules.svelte`, `chats.ts:3,5,189-240`, `accounts.rs:130-310`, `resolve.test:70-260`, `ProjectsSection:76` | `rg "FolderRule\|folderRule\|accounts.rules\|rulesNote\|normalizePattern\|normalize_pattern"` finds only `monolith-git`'s `FolderRules` (another meaning: Git's folder settings, `git/state.rs`); there is no migration, plan R20 |
| Project default account: `ProjectDefault`, `project_set_default_profile`, `account_settings_get`, `setProjectDefault`, i18n `account.chip.projectDefault`, `account.error.projectDefault` | same files, `HomeAccountChip` | `rg "ProjectDefault\|projectDefault\|account_settings"` finds no use (there is no migration, plan R20) |
| Default for new chats: `ui.defaultProfile`, `setDefaultProfile`, `defaultProfile()`, `defaultView`, "New chats use", `account.footer.*` | `settings.rs`, `stores/settings`, `chats.ts:172`, `AccountMenu`, `Composer:63`, `PolicyBadge:19`, `FolderRules:66`, `AccountsSection:48` | `rg "defaultProfile\|DefaultProfile"` finds no use (there is no migration, plan R20) |
| Contradiction line and reasons: `AccountContradiction`, `accountReason.ts`, `accountContradiction`, `AccountReason`, `keptPick`, `account.contradiction.*`, `account.reason.*` | `chats.ts`, `home.svelte.ts`, `Composer`, `resolve.test:174`, `home.test:57` | `rg -i "contradiction\|AccountReason\|keptPick"` empty |
| Dead items: `ContinueAccountItem`, `account.chat.comingSoon`, `continueElsewhere` (with CH-4) | `chat/header/slots.ts`, `AccountChip:79-89` | `rg "comingSoon\|ContinueAccountItem"` empty |
| Adoption: `adoptDefault*`, `profile_adopt_default(_detect)`, `DefaultLoginView`, `detect_default_login`, `default_profile()`, `addAccount.adopt.*` | `flow.svelte.ts:106-133`, ports, `profiles.rs:587-650`, `signin.rs:259-325`, mocks (`no-existing`), `accounts.test:129-160` | `rg -i "adopt(Default\|_default)\|DefaultLogin"` empty (the id `default` stays readable: `is_default`) |
| Per-account checklist: `ProfileFeature(s)`, `profile_set_feature`, `ChecklistSwitches`, key `profile.features.*`, `account.checklist.*` | `profiles.rs:79-137`, `ChecklistSection:57`, ports, `accounts.test:404`, scene `settings-checklist` | `rg "ProfileFeature\|profile.features\|set_feature"` finds no use (there is no migration, plan R20) |
| Create before sign-in: `profile_create`, port `create`, step `identity`, `AddAccountDialog`, `accounts/flow.svelte.ts`, `addAccount.*` | `profiles.rs:327-362`, `flow.svelte.ts:148` | `rg "profile_create\|profileCreate\|AddAccountDialog\|addAccount\."` empty |
| Colour pick: `ACCOUNT_COLORS` (DS gives the list), `addAccount.color*`, `color` of `profile_update` | `accounts/model.ts`, `AddAccountDialog`, `AccountsSection` | `rg "ACCOUNT_COLORS"` empty |
| `chat.showCostEstimate` (with CH-1), `notifications.badge`, `attention.cliVersionSeen` (with AI-4 and the shell) | `settings.rs`, `ChatsSection`, `TurnFooter`, `NotificationsSection`, `CliItem` | `rg "showCostEstimate\|notifications.badge\|cliVersionSeen"` finds no use (there is no migration, plan R20) |
| `SettingsDialog`, `SettingsSection` ids `chats`, `notifications`, `accounts`, `terminal`, `commandLine`, `languageServers`, the files `General-, Chats-, Notifications-, Projects-, Terminal-, Cli-, AboutSection`, `SectionHeading`, `AccountsSection` | `components/settings`, `stores/ui.svelte.ts`, callers of `openSettings` | `rg "openSettings\('(accounts\|chats\|notifications\|terminal\|commandLine\|languageServers)'"` empty |
| Account row badges `ACCOUNT_ROW_BADGES`, policy badges `PolicyBadge`, `AccountPolicyBadge`, `PolicyDetails`, `policy.badge.*`, `policy.title.*`, `policy.intro.*`; menu item of `AccountsSection:232` (extension library) | `accounts/slots.ts`, `components/policy/*` | `rg "PolicyBadge\|ACCOUNT_ROW_BADGES"` empty |
| `list_profiles` IPC (duplicate of `profiles_list`), `viewFromProfile` | `ipc/app.rs:77`, `accounts/model.ts` | `rg "list_profiles\("` only in the store |
| Scenes `add-account-*`, `account-*`, `settings-*`, `policy-account`, `home-account-rows`, `account-menu*` | `scripts/ui-snapshot.mjs` | replaced (8) |
| Language extras: per-feature switches (`FeaturesPanel`), server choice, `lsp_set_choice`, `lsp_check_updates`, `lsp_set_check_on_start`, `lsp_use_installed_node`, `lsp_prompt(_answer)`, `lsp.prompt.*`, `lsp.checkOnStart*` (list for the proof: `files-editor.md` 3.3) | `settings/languages/*`, `lsp_manager.rs`, `crates/monolith-lsp-manager`, mocks | `rg "lsp_prompt\|lsp_set_choice\|check_on_start\|use_installed_node"` empty |

i18n keys go with their last user; AS-2 adds a test that every key of `accounts.ts` and `settings.ts` is used somewhere.

## 4. Keep and restyle

| What | Note |
|---|---|
| `claude auth login` in the browser and in the console, `terminal_*` for the console, `after_sign_in` | re-login as today, linking with a pending target (6.4) |
| Identity pins, `pendingIdentity` + accept, `chatIdentityChanged` (T10), `sameAccountAs`, login expiry re-read from results | shown in 2.5 |
| `ProfileOps`, `SessionLocks`, `CliLocks`, protected `profiles` folder, deny rules against other accounts | unchanged; Continue takes guards of both accounts |
| Policy reading, `policy-changed`, Auto off by policy in the chips | rows "Organization rules" |
| Managed shells (`shells_detect`), language-server catalog with hashes and licences, ADR 0014 and 0020 | fewer controls |
| `profile.limits.<id>` record, `mergeWindows`, `sortWindows`, `isPast`, `formatWhen` | moved to `accounts/limits.ts` |
| `attention/model.ts` `loginExpiry`, `headlineWindow`, `windowTone`, `windowShort` | moved to `accounts/{signin,limits}.ts` |
| `session_branch`, lineage, `LineageDivider` | Branch stays same-account |
| Trust gate and fingerprints | `project_trust_revoke` is new (6.8) |
| `pick_folder`, `project_reveal`, removal checks of worktrees | |
| `Fetcher` + click grant, `open_external_url` behind the link dialog | updates, How to install |
| `c5` tests | rewritten rules R1-R5 (5.6) |

## 5. Build, frontend

### 5.1 Settings window

| File | Content |
|---|---|
| `components/settings/SettingsWindow.svelte` | DS `Window` + menu + page host, Esc and outside rules, focus return; mounted by `APP_DIALOGS` while `ui.settings.open` |
| `SettingsNav.svelte` `{ section, onselect }`, `SettingsPage.svelte` `{ title, actions?, actionSize?, children }`, `MasterDetail.svelte` `{ items, selected, onselect, add: { label, run }, item, detail, empty }`, `DetailHead.svelte` `{ media, title, sub?, mono?, rename?: { value, max, validate, save }, menu }`, `RowState.svelte` (busy, failed + "Try again" in a `SettingRow`) | on DS primitives; used by Git profiles, Projects, AI accounts |
| `components/settings/sections.ts` | `SETTINGS: readonly { id, group: 0 \| 1 \| 2 \| 3, icon, label, view: () => Promise<Component>, list?: boolean }[]` (lazy; other areas replace one line); test: order, ids, every id has a view |
| `lib/settings/index.ts` | `settingsIndex(world): { section, row?, label, name?, place?, words? }[]` for Search: every row of the pages that are the same for everyone (General, Appearance, Keyboard, the terminal's shell as `terminal-shell`, About's programs and folders), a row per language the manager reports, and the cards of AI accounts and Projects while some account or project has them, each opened at one that has it |
| `components/settings/{general/GeneralPage, AppearancePage, KeyboardPage, KeyRecorder, accounts/AccountsPage, projects/ProjectsPage, EditorPage, LanguageRow, AboutPage, ProgramRow}.svelte` | 2.2-2.9 |

`stores/settings.svelte.ts`:

```ts
class SettingsStore {
  load(): Promise<void>;                                   // settings_get_all, once; again after 'core reachable again'
  get<K extends SettingKey>(key: K): SettingValue<K>;      // value or SETTING_DEFAULTS[key]
  set<K extends SettingKey>(key: K, v: SettingValue<K>): Promise<boolean>;   // optimistic, reverts, fills `failed`
  readonly failed: ReadonlyMap<SettingKey, string>;
  readonly persistent: boolean;
}
```

Getters that other specs name (`theme`, `textSize`, `codeFont`, `autosave`, `formatOnSave`, …) stay as thin wrappers. A failed save also reports to `stores/problems` (shell), which shows its strip only while Settings is closed.

### 5.2 Accounts

| File | Content |
|---|---|
| `lib/accounts/signin.ts` | `signInRow(view, now): { text, tone, until, action }`, `signedInUntil(view)` (earlier date) |
| `lib/accounts/limits.ts` | `LimitState`, `limitState(windows, now)`, `limitText(state, now)`, `windowRows(windows, now)`, moved helpers |
| `lib/accounts/resolve.ts` | `resolveAccount({ views, pick, project, memory, chats })` (A9); no usage, limit, error or running input |
| `lib/accounts/names.ts` | `displayName(view)`, `shortName(view, all)`, `letter(view, all)`, `planText(view)`, `planKind(view)` (the provider's word and kind), `defaultLabel(provider, used)`, `labelProblem(label, used)` |
| `components/accounts/AccountSelect.svelte` `{ value, onchange }` | a `Select` (`sm`) with the avatar as its `mark`, 18 on the button and 26 in the rows, and the name; rows with the plan (Tools, Permissions) |
| `components/accounts/AccountChip.svelte` `{ sessionId }`, `DraftAccountChip.svelte` `{ projectId, value, onpick }`, `AccountMenu.svelte` `{ current, mode: 'chat' \| 'new', onpick }` | 2.10 |
| `LinkAccountDialog.svelte`, `SignInDialog.svelte` (re-login in the same frame), `SignInSteps.svelte` (both, and the Sign-in card; PC adds its steps), `AccountDialogs.svelte` (sign out, remove, "Use it"), `LimitsCard.svelte`, `ContinueRules.svelte` | 2.5, 2.6 |
| `ContinueDialog.svelte`, `HandOffDialog.svelte` | 2.11; the only importers of `continueChat` and `handOff` |
| `stores/accounts.svelte.ts` | `list`, `live`, `view(id)`, `rename`, `signOut(id, stop)`, `remove(id, stop)`, `signInAgain(id)`, `openLink(provider?)`, `continueTo(id)`, `setContinue(from, to, on)`, `memory`; reloads on `account-changed` |
| `stores/link.svelte.ts` | `LinkStore`: `open(provider?)`, `state: 'form' \| 'browser' \| 'console' \| 'checking' \| 'notFinished' \| 'wrongKind' \| 'failed'` (PC adds `code`, `timedOut`), `signIn()`, `useConsole(size)`, `openAgain()`, `tryAgain()`, `cancel()`, `resume()` (after a reload), `again(profileId)` |
| `stores/limits.svelte.ts` | `of(profileId)`, `state(profileId)`, `refresh(ids)` (menu and page open), `check(profileId)` (click), listens to `limits-changed`; one clock tick per minute while a chip, menu or page is on screen |
| `stores/continue.svelte.ts` | `preview(chat, target)`, `continueChat(chat, target, token)`, `undo(chat)`, `handOffDraft(chat, target)`, `handOff(chat, target, text)`; a move resets that chat's caches (extensions, models, usage, policy) |
| `stores/projectSettings.svelte.ts` | folders, trust summary, relocate, remove of one project |

Timeline item `{ kind: 'accountMove', seq, name, at, undoable }`: `undoable` = the chat's last move is pending and no `userPrompt` follows; a move named by a later `accountMoveUndone` is dropped. Item `{ kind: 'handOff', seq, name, at, sessionId }` from `handedOff`. CH-1 draws both as dividers (the first with the Undo slot, the second as a link).

### 5.3 Keyboard page

Reads `keymap.caps(id)`, sets `keymap.recording`, calls `keymap.set(id, chord | null)` and shows `conflict` / `invalid`; no storage of its own.

### 5.4 Editor page

`LanguageRow` over `lsp_overview` grouped per language (`lib/workspace/lsp/rows.ts`: `languageRows(overview, settings)`); `LANGUAGE_NAMES` (with Svelte and Go). Autosave and the formatter read the settings store (`files-editor.md`).

### 5.5 i18n

`settings.ts` (rewritten, prefix `settings.`: `nav.*`, `general.*`, `look.*`, `keys.*`, `projects.*`, `editor.*`, `about.*`, `state.*`), `accounts.ts` (rewritten, prefixes `account.`, `link.account.`, `limit.`, `continue.`). Words exactly as in section 2; strings that name the agent or its program take `{agent}` / `{program}`.

### 5.6 Tests and mocks

- `accounts/limits.test` (past windows, extra usage, model window ignored, rejected without time, 99.6 %, day change, DST), `resolve.test` (A9 table; same answer for any limit, usage, running or error state), `link.test` (no account before `linked`; cancel at every step, late events, reload), `continue.test` (preview words, stale token, undo window, caches reset), `signin.test`, `settings/{sections,store,index,keyboard}.test`, projects page test, `lsp/rows.test`.
- `accounts/c5.test` R1-R5: (R1) limit line, refusals, notices, toasts, Inbox render no account name but their own and no account action; (R2) `continueChat` and `handOff` are called only in their dialogs, which only `AccountMenu` (and the one refusal "New chat with a summary") opens; (R3) the menu's order and enabled state do not depend on limits; (R4) nothing but `session_start` writes the project memory; (R5) no source picks an account by usage, limits, errors or free slots.
- Mocks: `dev/mocks/accounts.ts` on the `ref` world (P Max 38/91, W Team 100/34 with policy, C Pro 4/12, X Codex Plus -/20): flags `acc:none|one|signedout|changed|expiring|nocli|limits-none|limits-old|limits-failed`, `link:wait|console|notfinished|apikey|same|fail`, `cont:org|busy|off|notranscript|stale|failed`, `moved`, `moved:pending`, `proj:missing|many|untrusted|folders`, `lang:installing|failed|found|needs`, `about:missing|old|update|offline`, `memory`. PC's flags (5.7) live in the same file.
- Scenes in `scripts/ui/settings.mjs` and `scripts/ui/accounts.mjs`, both themes: `ref:set slook skeys sai slink sproj sedit sdata acc cont moved` and every state named in section 2; `sizes.mjs`: settings window 1040 x 720, menu 216, list column 224, row 528 x 42, switch 34 x 20, account chip 206 x 26, account menu 344, its row 330 x 57, dialog 520. No computed font size under 12 px; nothing scrolls sideways at 900 x 560.

## 6. Build, backend

### 6.1 Settings

`settings.rs` whitelist after the redesign (owner of the effect in brackets): `ui.theme`, `ui.textSize`, `ui.codeFont` [DS], `ui.keymap` [shell], `window.keepInTray`, `notifications.needsYou|finished|limitResets` [AI-4], `chat.defaultPermission`, `chat.thinkingSummaries`, `chat.checklist` [chat], `git.pull`, `git.backgroundFetch` [Git], `editor.autosave`, `editor.formatOnSave`, `editor.languages`, `terminal.defaultShell` [files]. Each area adds its keys; AS-1 adds the ones whose owner has not landed, so that the rows of 2.2 work. `settings_get_all() → Map<SettingKey, Value>` (invalid values left out) replaces the nine reads at start; `settings_get` stays. `settings_set` applies side effects from one table (`thinkingSummaries`, `checklist` → providers; `window.keepInTray` → AI-4; `ui.keymap` → shell).

### 6.2 Migration (void)

Not built (plan R20, ADR 0036): there is no `settings_migrate.rs`, no `app.settingsVersion` and no step at start. A key the whitelist of 6.1 does not know is never read, and a stored value that does not read is its default.

### 6.3 Names and plans

`accounts.rs` shrinks to `AccountMeta {plan: AccountPlan, planAt}`, `note_plan`, `display_name(&Profile, &ProviderInfo)`, continue rules and memory (`session_terminal_command` is deleted, plan R29). `AccountPlan { word, label, kind }` is the provider's (PC 6.1); Claude's adapter parses `subscriptionType` of `auth status` (the checked plan word only, `auth.rs`) and hands it over with the sign-in check, so the kind is known before any chat ran. Keys: `accounts.continueTo` = `{ "<from>": ["<to>", …] }`; `project.account.<projectId>` = profile id, written by `session_start` after the launch succeeded, deleted with the project or the account.

### 6.4 Linking without ghosts (`link.rs`)

`PendingLink { id, provider, profile: Profile (unsaved), terminal: Option, state }` in memory, one at a time; every step goes through `Provider` (PC 6.2).

1. `profile_link_start`: checks the label (1-40 printable, unique case-insensitively among live accounts), assigns the colour, `new_profile` (folders under the protected `profiles`), writes `profiles\<id>\link-pending.json` `{ provider, label, color, createdAt }` **before** anything else runs, then `sign_in` for the pending profile.
2. The sign-in ends → `check_sign_in(&profile)`: signed in with a pin → one write transaction: profile row (with pin), `profile.state`, plan; marker removed; channel event `linked { profile }` and `account-changed`. Not signed in → `linkEnded { code: "notFinished" }`; wrong method → `wrongKind`; a check that failed or could not run → `failed` + message (today the dialog waits for ever, S15). No row is written in those cases.
3. `profile_link_retry` reuses the folder. `profile_link_cancel`: ends the sign-in (job), asks for the status; signed in → `sign_out` first; then `remove_profile_files`. A status that cannot be read keeps folder and marker (the sweep decides) and returns `linkCleanupLater`.
4. Sweep (first `profiles_list` after start, off the main thread, never while a link runs): every `profiles\<id>` with a marker and no row: that provider's status; signed in → finish step 2 (the sign-in had worked, the app died); signed out → delete the folder; unreadable → leave.
5. Sign-out and `remove_profile_files` keep their guards (own folder only, never `default`). Removing an account also deletes `profile.*.<id>`, its entries in `accounts.continueTo` and `project.account.*`.

Sign out and remove take `stopChats: bool`: with true the account's chats are ended on this click (`close_idle`, then `stop`) before the guard is taken; without, `sessionsRunning` as today.

### 6.5 Limits

1. `stream/result.rs`: keep one flag `usingExtra` (`isUsingOverage`), drop the rest as today. `PlanLimits` gains `usingExtra: bool`. Adapters send fractions only (the `<= 2.0` guess goes); other providers fill the same record (windows with `minutes`, `name`, PC 6.7).
2. The failed turn's `cause` and `limit` are `chat.md` 6.2; every provider fills them.
3. `limits-changed { profileId }` after every `remember_limits` that changed something; AI-4's LimitWatch reads the same record.
4. `profiles_limits_refresh(profileIds)` (PC 6.6, a view): a running chat of the account, or a provider with `limitsOnDemand`; never starts a Claude process. `profile_limits_check(profileId)` (a click): `read_limits(LimitsBy::Click)`; Claude: a running chat → `check_plan_usage`; else `usage_probe(&by, &profile)`: a chat opened in the account's own folder as `ext_probe` does (no plugins, hooks or project), `launch`, `get_usage {skip_behaviors: true}`, stdin closed, job-killed after 10 s; no user message, so no model call. `ProfileOp::Check` + CLI lock; at most once a minute per account. Refusals: `notSignedIn`, `signInRunning`, `profileBusy`, `policyVersionBlocked`, `usageUnavailable` (the CLI said `rate_limits_available: false`), `notSupported`.
5. Organization rules (`policy/model.ts` `orgRules(view): { text, tone, sources }[]`, managed sources of the provider's `PolicyView` only): auto and bypass off → "Auto mode and bypass are off" (alone: "Auto mode is off", "Bypass is off"); `noRememberRules` → "Approvals cannot be remembered"; `noPrompts` → "<program> denies instead of asking"; `noHookRoute` → "Only the organization's hooks run"; `extensionsReadOnly` → "Plugins are set by the organization"; `mcpRestricted` → "MCP servers are limited"; `browserRestricted` → "The browser stays off external pages"; `versionRestricted` → "<program> versions are limited"; `versionBlocked` → "This <program> version is not allowed" (`errorText`); `signInEnforced` → "The sign-in is set by the organization"; `unknownManaged` or an unreadable source → "Rules may apply that Monolith cannot read"; PC adds "Only these modes: …".

### 6.6 Continue in another account (`tauri/sessions/continue_in.rs`, `adapter/stage.rs`)

The steps below are the capability `continueInAccount`, the file part behind `Provider::stage()` (PC 6.2, `StageConversation`); Claude is the first with it. A provider without it (Codex until its area verifies a fork from another home) shows same-provider rows as "New chat with a summary".

#### 6.6.1 Data

```rust
// core/model.rs (all serde default; no SQL migration, `data` is JSON)
pub struct VendorSessionRef { vendor_session_id, transcript_path, started_at,
    pub profile_id: Option<ProfileId> }            // None: the session's account when the row was written
pub enum MoveState { Pending, Done, Failed }
pub struct AccountMove { pub from: ProfileId, pub to: ProfileId, pub from_name: String, pub to_name: String,
    pub at: Timestamp, pub seq: u64,               // seq of the accountMoved event
    pub source_vendor_session: Option<String>,     // None: nothing had been said (kind fresh)
    pub vendor_session: String,                    // the id assigned in `to`
    pub from_identity: Option<String>, pub state: MoveState }
pub struct Session { …, pub moves: Vec<AccountMove> }
impl Session {
    pub fn pending_move(&self) -> Option<&AccountMove>;   // last, Pending
    pub fn assigned_vendor(&self) -> Option<&str>;        // last move's vendor_session, else the first ref
    // pending_fork(): None for kind HandOff and whenever a move exists
}
pub enum ForkKind { Branch, Account /* never written any more */, HandOff }
```

`adapter.is_resumable`: "assigned" compares with `assigned_vendor()` and only refs whose `profile_id` is None or this account count. Without this rule `resume_target` (`adapter.rs:567`) would fall back to the **old** account's id in the new account and resume the staged copy without a fork, the one thing F4 forbids. `adopt_vendor` and `record_vendor_session` use the same two helpers and stamp `profile_id`.

Store: `move_session(&Session, expected: &ProfileId, event: &mut Event) → u64`: one write transaction: the row's account must be `expected`, the target account must exist, `write_session`, `append_event`. `upsert_session` keeps refusing a changed account.

#### 6.6.2 Transcript: what is read and written

Read: names in `<source CLAUDE_CONFIG_DIR>\projects\*`, then exactly `<folder>\<id>.jsonl`, `<folder>\<id>\subagents\**`, `<folder>\<id>\tool-results\**`. Written: the same relative paths under `<target CLAUDE_CONFIG_DIR>\projects\<same folder name>` (the folder name encodes the cwd, which is the same). Nothing else in either account folder is opened; credentials, `.claude.json`, settings, memory, mods and history are never touched. An account adopted before (its folder is the user's own) follows the same rules, as source and as target.

```rust
// adapter/stage.rs (implements StageConversation)
pub fn find_transcript(config: &Path, id: &str) -> Result<PathBuf, FindError /* None, Many */>;
pub fn stage(source: &Path, target: &Path, id: &str) -> Result<Staged, StageError>;
pub fn unstage(target: &Path, staged: &Staged) -> UnstageReport;     // only files this staging created, unchanged since
pub struct Staged { pub folder: String, pub files: Vec<StagedFile /* rel, sha256, bytes, created */> }
```

Rules: regular files only, no reparse point in any component (`GetFileAttributes` on each, as `plain_file`), names checked against the §3.2 skip list, at most 512 MiB for the transcript, 1 GiB and 5,000 files for the side folders, depth 3; temp name in the target folder, flush, rename without replace; a target file that exists with the same hash counts as staged, with another hash → `Conflict`; the source is hashed before and after copying (a writer → `sourceBusy`). Every step is in `by: &UserAction`.

#### 6.6.3 `session_continue(sessionId, target, token)`

1. `check_cdp`; `ProfileOp::Launch` on both accounts (in id order); provider equal, else `providerMismatch`.
2. Gate: `continueNotAllowed` (A5); target live, program ready, signed in, pin matches (`notSignedIn`, `identityChanged`, `profileRemoved`, `signInRunning`, `programMissing`); target policy not `versionBlocked`.
3. Source quiet: `source_busy` as in Branch, no queue, no background task, no schedule, no terminal of the chat (`sourceBusy`, `backgroundWork`, `conversationOpen`).
4. `token` = hash of (session, target, last seq, target pin fingerprint, policy fingerprint, continue rule): differs → `continueStale`.
5. A pending move exists: undo it first (same click), then go on from its source.
6. `close_idle(by)`, `wait_exited(close_wait)`; still running → `sourceBusy`. Source conversation = the chat's own, else the newest resumable of this account, else the pending branch's parent; none and no `userPrompt` → kind `fresh`; none otherwise → `noTranscript`; two files → `ambiguousTranscript`.
7. `move.pending.<session>` = `{ from, to, staged: null, options, attachments: false }` (crash record), then `stage`, then the record again with its files.
8. Rename `attachments\<from>\<session>` → `attachments\<to>\<session>`; record.
9. Options: model not in the target's catalog → None (`modelDropped`); Bypass mode → `default`, opt-in row deleted (ADR 0011: never copied); Auto refused by the target's policy → `default`; extension choices cleared; folders, effort, Ultracode stay.
10. Remove the `LiveSession`, put its timeline channel into `waiting` (as an attached closed chat); `move_session` with the new account, a fresh assigned id appended, `started_identity` = target's, `moves.push`, and the event `accountMoved { from: {id, name}, to: {id, name}, modelDropped, fresh }` at its seq; send it on the waiting channel.
11. `session_continue` returns `{ profileId, seq, modelDropped }`. A failure in 7-10 undoes what was done in reverse order and reports `stageFailed`.

Nothing is launched. The first `session_send` → `open_or_reopen` (accepts a pending move instead of `nothingToResume`; stages again when the copy is gone or the source's hash differs from the record, e.g. the user went on in a terminal) → `launch_now`: `resume` none (no own transcript), `fork = pending_move().source_vendor_session` → `--resume <source id> --fork-session --session-id <assigned>` with the target's `CLAUDE_CONFIG_DIR`. `check_fork_source` accepts a source named by a pending move when its file is in **this** account's `projects`. `fresh`: `--session-id` only. The init guard is reused: Assigned or Adopted → `MoveState::Done`.

#### 6.6.4 Undo, clean-up, crash

- `session_continue_undo(sessionId)`: last move Pending without a later `userPrompt`, or Failed (else `cannotUndo`); ends an idle process, `unstage`, attachments and options back, account, identity and refs back, the move leaves `moves`, event `accountMoveUndone { of: seq, to: {id, name} }`. For a Failed move whose message was written the UI keeps the message and offers "Send again" after going back.
- Clean-up of the copy: only after Done **and** after `STAGED_COPY_SELF_CONTAINED` was set from the S4 run (the fork's file resumes without its parent); until then copies stay and go with the chat or the undo. Deleting a chat deletes its staged files and crash record.
- Startup: each `move.pending.<session>`: row still at `from` → undo the staging and attachments, delete; row at `to` and Done → delete; row at `to` and Pending → keep.

#### 6.6.5 The CLI did not fork

`KeptSource` (or an init under the source id): process ended through the job (as `refuse_fork`), `MoveState::Failed`, `turnFailed { subtype: "continueFailed", cause: "start" }`. Unlike a failed branch the chat is not dead: launches are refused with `continueFailed` and the row offers "Undo". `forkFailed` of branches stays as it is.

#### 6.6.6 Refusals

| Code | Words | Action |
|---|---|---|
| `sourceBusy` | Wait for the answer, or stop it. | Close |
| `backgroundWork` | Something still runs in this chat. | Stop (existing stop) |
| `noTranscript`, `ambiguousTranscript` | Claude Code no longer has this conversation. | New chat with a summary |
| `notSignedIn`, `identityChanged`, `signInRunning` | Claude Personal needs a sign-in. | Sign in |
| `continueNotAllowed` | Off for Claude Work chats. | Open the switch |
| `policyVersionBlocked` | Claude Personal's organization does not allow this Claude Code version. | Close |
| `continueStale` | Something changed, check again. | re-read |
| `stageFailed` | The conversation could not be copied: <reason>. | Try again |
| `conversationOpen` | This chat is open in a terminal. | Close |
| `programMissing` | <program> is not installed. | Open About |
| `providerMismatch`, `profileRemoved` | not offered in the menu | - |

#### 6.6.7 What does and does not come along

Comes: the conversation as the CLI replays it, worktree and folders, title, draft, model (when offered), effort, the stored timeline. Does not: prompt cache (the first answer re-reads everything), session approvals, checkpoints, the checklist, memory, skills, MCP servers and plugins of the other account, persisted tool outputs by absolute path (they point into the source account's folder, which deny rules close; the agent sees a denied read). Branch children keep their parent's old conversation in the old account. Retention: the shortest retention of all accounts in `moves` applies to the whole chat. Per-account token sums split at the move's seq.

#### 6.6.8 Before AS-3 ships: the S4 run

Under the agent rules (`scripts/clean-env.ps1`, dev accounts `spike-a`, `spike-b`, scratch folder, logged in `spikes.md`), extend `spikes/s3-s4/run-s4.ps1`, haiku, about eight short turns: (1) conversation in A with a code word, **thinking on and one tool call** (signed thinking blocks may be refused under another organization); (2) staged copy into B, `--resume <id> --fork-session --session-id <new>` in stream-json mode: init id, code word answered, A's file unchanged by hash, new file under B; (3) delete the staged copy, resume the new id: sets `STAGED_COPY_SELF_CONTAINED`; (4) the path form as today; (5) `get_usage` before any message in an empty chat; (6) back from B to A. Pass 2: B ships. Fail 2, pass 4: the constant flips to A. Both fail: same-provider rows become "New chat with a summary" and 6.6 ships as hand-off only.

### 6.7 Hand-off (`tauri/sessions/handoff.rs`)

`session_handoff_draft(sessionId, target) → { text, working }`, deterministic, from stored events of the chat (and its lineage): Goal = the title when renamed, else the first user message's first sentence (200 characters), plus the latest user message when different; Done = completed checklist items, else files written ("Changed 4 files: …", paths relative to the project), then the last answer's first paragraph (400); Next = open checklist items, else the last unanswered user message. One paragraph "Goal: … Done: … Next: …", 1,800 characters at most, then "Branch: <branch>". Cleaned with `clean_text`; no tool output, thinking, attachment or path outside the project.

`session_start(…, handoffFrom)`: refuses `continueNotAllowed` when the source account is an organization's and the target is not switched on (A5; the draft command refuses the same way); same project and worktree; options from the target provider's last choice; stores `fork: { kind: HandOff, parent, parent_profile, parent_vendor_session: "", fork_point_seq: 0, … }` and the event `handedOff { to: {sessionId, name} }` on the source (its divider). The UI sends the text with `session_send` on the same click, as a new chat does. Lineage returns the link without events. A hand-off writes the project memory like any started chat.

### 6.8 Project settings (`project_settings.rs`)

`project.folders.<id>` = `string[]` (canonical, existing, outside the §3.2 folders; passed as `--add-dir` with the chat's own list on every launch; `session_remove_folder` stays for chat grants). `project_relocate` checks the new folder like `project_add`, keeps the id, clears trust. `project_trust_revoke` deletes `project.trust.<id>` and the trust of its worktrees and mods; open chats finish, the next launch asks. `project_remove(projectId, deleteChats)`: refused while a chat runs (`chatsRunning`) or, without the flag, while chats exist (`hasChats`); deletes chats with their attachments, staged copies and every `project.*.<id>` key. Copy files, Run and the setup tab: `git-profiles.md` 6.16.

### 6.9 Languages

Catalog (`crates/monolith-lsp-manager/catalog/servers.toml`): add **Svelte** (`svelte-language-server`, MIT, npm with the lockfile scheme of `catalog/npm/`, languages `svelte`) and **Go** (`gopls`, BSD-3-Clause): new source kind `goInstall` (pinned module version, `go install <module>` with `GOBIN`, `GOPATH`, `GOCACHE`, `GOMODCACHE` in Monolith's server folder, `GOTOOLCHAIN=local`, `GOFLAGS=`, job object, cancel, on the click; the dialog names the command); without a `go.exe` on this PC (PATH, the default install folder): row "Needs Go". One default server per language (`default = true`: rust-analyzer, typescript-language-server, svelte-language-server, basedpyright, gopls, clangd, …); a stored choice of another catalog server is kept until the user removes it. `lsp_overview` gains per language `{ server, state, found, version, available, sizeOnDisk, needs }`; `lsp_language_set(language, on)` replaces `lsp_set_choice` and the prompt. Node: a system Node of at least 20 is used when found, else the managed one is part of the same install dialog. `start_host` and the project-local question: `files-editor.md` 6.3. ADR 0014 (Go source, no startup check) and 0020 amended.

General rows: archive `chat.md` 6.5, checklist `chat.md` 6.6, pull and background fetch `git.md` 6.4, 6.14; until their packages land the rows are not registered.

### 6.10 Programs, updates, licences

- `programs_status() → ProgramRow[] { id, state: ok|missing|old|silent|failed, version, required, path, problem, page, pane }`: Claude Code as the launches find it (`cli_status`; `failed` with `problem`, the reason it cannot start, where the state does not say it already), Git from `monolith-git`'s finder (`locate`), `gh` and `glab` by name in the user's default `PATH` (absolute local folders only), then in their installers' folders; a link or a file that is not regular is passed over; `--version` with 5 s, no shell, output cleaned (`programs.rs`). Pages are fixed constants; opening goes through the link dialog, which offers Monolith's browser only where `pane` is true (never for an AI vendor's page, whose host the browser refuses).
- `updates.rs`: `option_env!("MONOLITH_UPDATE_FEED")` (https). `app_update_check()` [click] → `{ current, latest, page }` or errors `noFeed`, `offline`, `badFeed`; `Fetcher`, 64 KiB, same host, JSON `{ version, page }`, semver compare, `page` must be https on the feed's host. `AppInfo.updateFeed: bool`. Vendor hosts stay refused (`banned_host`).
- `open_data_folder`, `open_licenses` (`<resources>\THIRD-PARTY.txt`, opened as a read-only file tab), built by `scripts/third-party.mjs` from `cargo metadata` and the npm licence step (fonts, the viewers' `THIRD-PARTY.md`, crates, npm); the release build fails without it.

### 6.11 Commands (each also in `ipc.rs` and `ipc/acl_commands.rs`)

PC 6.6 adds `profile_link_open`, `profile_link_method` and the `code` mode to these. Signing an existing account in again keeps `profile_login_start` and `profile_check_sign_in(profileId, acceptFingerprint)` until PC-3 replaces them with `profile_sign_in_*`.

| Command | Arguments → result | Errors besides `storage` |
|---|---|---|
| `settings_get_all` | `() → Record<SettingKey, Value>` | - |
| `profile_link_start` | `(provider, label, mode, cols, rows, onOutput, onEvents) → { linkId, terminalId: string \| null }` | `labelTaken`, `labelInvalid`, `programMissing`, `programTooOld`, `linkRunning`, sign-in codes |
| `profile_link_retry` / `_cancel` / `_status` | `(linkId, …) → { terminalId }` / `(linkId) → null` / `() → PendingLinkView \| null` | `noLink`, `linkCleanupLater` |
| `profile_rename` | `(profileId, label) → ProfileView` (replaces `profile_update`) | `labelTaken`, `labelInvalid` |
| `profile_logout`, `profile_remove` | `+ stopChats: bool` | as today |
| `account_continue_set` | `(profileId, targetId, on) → string[]` | `notOrganization` |
| `profiles_limits` | `() → Record<ProfileId, PlanLimits>` | - |
| `profile_limits_check` | `(profileId) → PlanLimits` [click] | 6.5.4 |
| `project_accounts` | `() → Record<ProjectId, ProfileId>` | - |
| `session_continue_preview` | `(sessionId, target) → { allowed, block, kind: fork \| fresh \| summary, warnings[], model: {from, to} \| null, token }` | - |
| `session_continue`, `session_continue_undo` | 6.6 | 6.6.6, `cannotUndo` |
| `session_handoff_draft` | `(sessionId, target) → { text, working }` | `continueNotAllowed`, `notSignedIn`, `programMissing`, `trustRequired` |
| `session_start` | `+ handoffFrom: SessionId \| null` | `continueNotAllowed` |
| `project_settings_get` | `(projectId) → { folders, chatFolders: {sessionId, title, path}[], trust, missing }` | - |
| `project_folder_add`, `project_folder_remove` | `(projectId, path) → ProjectSettings` | `folderInvalid`, `protectedName` |
| `project_relocate`, `project_trust_revoke`, `project_remove` | `(projectId, path)` / `(projectId)` / `(projectId, deleteChats)` | `alreadyProject`, `chatsRunning`, `hasChats` |
| `lsp_language_set` | `(language, on) → Overview` | - |
| `programs_status`, `app_update_check` [click], `open_data_folder`, `open_licenses` | 6.10 | 6.10 |

Events (tauri-specta): `limits-changed`, `account-changed`. Channel: `TerminalEvent::{linked, linkEnded}` (PC adds `signInPrompt`). Stored session events: `accountMoved`, `accountMoveUndone`, `handedOff`; `turnFailed` subtype `continueFailed`.

Click guard list (`user_actions_come_only_from_click_handlers`): add `stage_conversation(`, `usage_probe(`, `stop_for_account(`, `fetcher.get(` in `updates.rs`.

### 6.12 Tests (Rust)

- Unit: settings whitelist, link (cancel before, during, after sign-in; crash after sign-in finishes on sweep; crash before deletes; unreadable keeps; a check that fails; duplicate label), limits (fraction, `usingExtra`, refresh bounds), continue gate (moves and hand-offs), store `move_session` (wrong expected account refused, event in the same transaction), session helpers (`pending_move`, `assigned_vendor`, `is_resumable` per account: the old id is **never** resumed in the new account), stage (reparse point, §3.2 names, caps, existing same / other hash, writer during copy, undo removes only its own files), handoff draft (hostile text, long chats, no checklist), programs and update parsing, project settings (relocate, revoke, remove with and without chats).
- `crates/runtime-tests/tests/continue_in_account.rs` against fake-claude with two account folders that hold canary credential files: continue → nothing launched and nothing written to a CLI; first message launches with the target's `CLAUDE_CONFIG_DIR` and exactly the flags of 6.6; source transcript unchanged by hash; canaries neither copied, changed nor listed in the target; init guard: assigned, adopted, kept (`FAKE_CLAUDE_FORK_KEEPS_ID`); undo before the first message, refused after; A → B → A; a chat that was itself a pending branch; crash between staging and the row; attachments follow; org gate; target signed out; model dropped; bypass opt-in gone; a `/clear` before the move; `FAKE_CLAUDE_FORK_TRANSCRIPT=first-message`; cap reached in the target evicts only its own idle chat.
- `secrets.rs`: nothing of the new paths logs names of folders, e-mails or prompt text.

Docs with the code: ADR "A chat continues in another account in place" (supersedes profiles.md §4, brief 5.5's "a move is a new session"), ADR 0011 note, `docs/design/accounts.md` rewritten, `policy.md`, brief 5 and 8, CLAUDE.md HC 5 unchanged; `STATUS.md`.

## 7. Shared files and order

### 7.1 Who builds what on these screens

| Part | Words and behaviour | Built by |
|---|---|---|
| Settings window, menu, registry, index, settings store, About, Appearance and Keyboard pages, General's frame and Chats/Git rows | here | AS-1 |
| General: Window, Notify when | `agents-inbox.md` 2.5 | AI-4 (`WindowRows`, `NotifyRows`) |
| General: effects of Chats rows; Git rows | `chat.md` 6.5, 6.6; `git.md` 6.4, 6.14 | CH-3, CH-4; Git area |
| `sai`, `slink`, `acc` chip and menus, `DraftAccountChip`, `AccountSelect`, pending link, limits record, state and card, `orgRules` | here | AS-2 |
| Provider registry, code sign-in, program and sandbox cards, Codex limits and login, words by capability | PC | PC-1 to PC-4, inside AS-2's components |
| Limit line and cause; divider rows; New chat | `chat.md` 2.1, 2.7, 2.17, 6.2 | CH-1, CH-3 |
| Continue, Undo, hand-off, gate, S4 | here | AS-3 |
| Projects page: list, head, missing, folders, trust, removal; Editor and terminal with the language manager | here | AS-4 |
| Projects cards Git profile, New worktree; setup tab | `git-profiles.md` 2.5, 6.16 | GP-4 |
| Editor side of languages, autosave, format | `files-editor.md` 2.13-2.15, 6.3 | FE-3, FE-4 |
| Git profiles / Tools, Permissions / Browser pages | their specs | GP-3 / CT-3, CT-4 / BR-4 |

### 7.2 Points where two specs differ, and the ruling used here

| Point | Ruling |
|---|---|
| `git-profiles.md` GP-4 and this spec both have `sproj` | Page and everything but two cards: AS-4; the cards "Git profile" and "New worktree" with their data: GP-4 |
| `git.md` 6.16 `project.worktree.<id> { copy, run }`; `git-profiles.md` edits `.worktreeinclude` | `.worktreeinclude` for the patterns, `project.worktree.<id>` for Run (A22) |
| `chat.md` 2.7 "Back to {from}" on a move the CLI did not follow | "Undo": the same act without another account's name on an error line (c5 R1) |
| `context-tools.md` (chat that moved "keeps its choices") | choices are cleared on a move (6.6.3 step 9): plugin and server names belong to the other account |
| Card radius and group label in Settings (10 and 600 in the mock's CSS) | DS: one card radius, label weight 400 as rendered |
| PC 6.6 `profiles_limits_refresh` and `profile_limits_check` | both stay: view and click |

### 7.3 Hot spots

| File | With | Agreement |
|---|---|---|
| `stores/ui.svelte.ts` | shell | shell keeps `settings {open, section, focus?}`; this area supplies `SettingsSection`, `SettingsFocus`; old ids map until the last caller moved: `accounts→aiAccounts`, `chats, notifications→general`, `commandLine→about`, `terminal, languageServers→editor` |
| `stores/keymap.svelte.ts`, `keys/actions.ts` | shell | page reads and sets; needs `recording` and stable `caps()` |
| `components/settings/sections.ts` | every area with a page | one line each |
| `components/accounts/*`, `stores/{accounts,link,limits}.svelte.ts`, `dev/mocks/accounts.ts` | PC-3, PC-4 | AS-2 lands first with the names of 5.2; PC adds steps and cards |
| `lsp_manager.rs`, `lib/lsp/*`, `lib/workspace/lsp/*`, `crates/monolith-lsp-manager` | FE-4 | AS-4: manager, commands, rows; FE-4: `start_host` rule, editor client, texts, after AS-4 |
| `components/chat/TrustDialog.svelte` | CH-2 | CH-2 restyles, AS-4 adds "Stop trusting" |
| `chat/timeline.svelte.ts`, `chat/events/*`, chat header slot | chat | item `accountMove`; `AccountChip { sessionId }`, `DraftAccountChip { projectId, value, onpick }`, `accounts.signInAgain` |
| `core/model.rs` (`Session`, `VendorSessionRef`, `ForkKind`), `store/lib.rs`, `sessions/{mod,lifecycle,branch,attach}.rs`, `adapter.rs`, `structured/{lifecycle,init}.rs`, `stream/result.rs`, `auth.rs`, `signin.rs` | PC-1 (moves the adapter's files), chat (6.2), agents (6.1) | PC-1 first; field list agreed (`moves`, `VendorSessionRef.profile_id`, `ForkKind::HandOff`); one owner per file at a time |
| `settings.rs`, `ipc.rs`, `ipc/acl_commands.rs`, `bindings.ts`, `lib.rs`, `profiles.rs`, root `Cargo.toml` | all Rust areas | own blocks; bindings regenerated by the integrator |
| `i18n/en/{settings,accounts,policy}.ts`, `scripts/ui/*`, `c5.test.ts` | all | own prefixes and files |

Landing order: DS-1 to DS-3 and PC-1 → SH-1, SH-2 → **AS-1** → **AS-2** and **AS-4** in parallel (GP-4, CT-4, BR-4, GP-3 add their pages as they land; FE-4 after AS-4) → CH-1 (timeline) → **AS-3**, after the S4 run → PC-3, PC-4 (the Codex tile and rows appear only then). AI-4 and SH-3 join after AS-1.

## 8. Work packages

### AS-1 Settings window, General, Appearance, Keyboard, About (L; Rust)
- Scope: 2.1-2.4, 2.9; 5.1, 5.3 (settings), 6.1, 6.2, 6.10; hosts AI-4's rows when they exist (a build without them shows the groups it has).
- Files: `components/settings/*`, `lib/settings/index.ts`, `stores/settings.svelte.ts`, `tauri/{settings,programs,updates}.rs`, `tauri/ipc/{app,folders}.rs`, `scripts/{third-party.mjs,ui/settings.mjs}`.
- Accept: `ref:set slook skeys sdata` and the state scenes pass `sizes.mjs` in both themes; 900 x 560 without sideways scroll; Esc order, outside click, focus return, arrow keys and row focus from Search tested; every row of 2.2/2.3 survives a restart and has a test of its effect or is not registered; a failed save reverts and says why; rebind, conflict, replace, clear, reset; programs rows for missing, old, silent; the update check makes no request without the click and none at all without a feed (request counter); no `openSettings` with an old id left; gate green.
- Depends: DS-3 (`Window`, `SettingRow`, …), SH-1 (`ui.settings`, keymap).

### AS-2 AI accounts: linking, limits, chip and menus (XL; Rust)
- Scope: 2.5, 2.6, 2.10 (the group "Continue in" is registered with AS-3), 2.13, 2.14; section 3 (account and policy rows); 6.3-6.5; `AccountSelect`; c5 tests.
- Files: `lib/accounts/*`, `components/accounts/*`, `policy/model.ts`, `stores/{accounts,link,limits,policy}.svelte.ts`, `tauri/{link,accounts,profiles}.rs`, `sessions/usage.rs`, `adapter/{signin,auth,probe}.rs`, `stream/result.rs`, `dev/mocks/accounts.ts`, `scripts/ui/accounts.mjs`.
- Accept: every `rg` of section 3 (account rows) as stated; link cancelled at each step leaves no row and no folder, a crash after sign-in is finished on the next start, a check that fails is shown (Rust tests + one run with the dev app and fake-claude); the same figures show in Settings, chip, menu and New chat; a signed-out account is never replaced; a pick ends with its project; sign out and remove with running chats stop them only after the dialog; c5 R1-R5; `ref:sai slink acc` and state scenes in both themes.
- Depends: AS-1, PC-1, SH-2 (header place). Until PC-3 only the Claude tile shows.

### AS-3 Continue in another account, Undo, hand-off, organization gate (L; Rust)
- Scope: 2.10 (Continue rows), 2.11, 2.12; 6.6, 6.7; S4 run; ADR.
- Files: `core/model.rs`, `store/lib.rs`, `adapter/{stage,adapter,vendor}.rs`, `structured/{lifecycle,init,mod}.rs`, `tauri/sessions/{continue_in,handoff,mod,lifecycle,attach}.rs`, `tauri/attachments.rs`, `stores/continue.svelte.ts`, `ContinueDialog.svelte`, `HandOffDialog.svelte`, `ContinueRules.svelte`, `chat/timeline.svelte.ts` (items), `runtime-tests/tests/continue_in_account.rs`, `spikes/s3-s4`.
- Accept: all tests of 6.12; S4 logged in `docs/research/spikes.md` with its verdict and the constants set by it; in the dev app with two fake accounts: continue, undo, continue and send, back again, restart in between, with attachments and a worktree chat; a chat stays one row, tab and title; transcripts and canary files of the source are byte-identical; nothing is sent before the user's message (bytes on stdin counted); the switch off refuses in Rust too, for hand-offs as well; a hand-off starts a chat only from its dialog and works while the source runs; `ref:cont moved` + state scenes; continue of a 50 MB transcript under 1 s.
- Depends: AS-2, CH-1; hand-off rows to another provider show with PC-3.

### AS-4 Projects, Editor and terminal (L; Rust)
- Scope: 2.7 without GP-4's cards, 2.8; 6.8, 6.9; "Stop trusting" in TrustDialog; project removal with chats; slots for GP-4's cards.
- Files: `components/settings/{projects/*,EditorPage,LanguageRow}.svelte`, `stores/{projects,projectSettings}.svelte.ts`, `lib/workspace/lsp/rows.ts`, `lib/lsp/*`, `tauri/{project_settings,projects,trust,lsp_manager}.rs`, `crates/monolith-lsp-manager/*`, `scripts/update-lsp-catalog.mjs`, `components/chat/TrustDialog.svelte`.
- Accept: revoke asks again at the next launch and not before; relocate keeps chats and clears trust; removal with chats only after the dialog, never while one runs; folders reach every launch as `--add-dir` and leave it when removed; rename stays in Settings; Svelte and Go files get diagnostics after Install (Go: with and without `go`); update and remove of a server; no request without a click (`clicks_come_only_from_command_handlers`); `ref:sproj sedit` + states; `rg` row of section 3 (languages).
- Depends: AS-1; GP-4 for the two cards (hidden until then).

## 9. Bugs and risks

Audit items of this area, checked again at b6edab5:

| Item | Result |
|---|---|
| Ghost account | Confirmed: `flow.svelte.ts:148` calls `create` before the sign-in, `profiles.rs:329-358` stores the row, `cancel` (:319) ends the login but removes nothing; each retry from step 1 makes another. Fixed by 6.4 |
| A personal account follows into a work project | Confirmed: `home.svelte.ts:59,127` one pick for the draft, `Composer.svelte:60` feeds it for any project, `:188` changes the project without clearing it; the warning shows only for a project default or a "warn" rule. Fixed by A9 |
| Dead items | Confirmed: `AccountChip.svelte:79-89`, `ContinueAccountItem.svelte:19`, `ProjectsSection.svelte:76` |
| "Other account" button in the limit message | Not built, stays out (R1) |

Found here:

| # | Where | Problem | Fixed by |
|---|---|---|---|
| S1 | `adapter.rs:555-575`, `core/model.rs:263` | "Assigned" means the first vendor id of the row, whatever account it ran in: after any change of account the old id would be resumed in the new one | AS-3 (6.6.1) |
| S2 | `signin.rs:94`, `accounts/model.ts:78` | Label limit is 64 in Rust and 40 in the UI | AS-2 |
| S3 | `profiles.rs:757-795` | Removing an account leaves `profile.meta/features/limits/models/cli.<id>` for ever | AS-2 |
| S4 | `profiles.rs:783-791` | A removed account with chats keeps its row; the duplicate-name check must skip it | AS-2 |
| S5 | `usage.rs:82` | `u <= 2.0` guesses fraction or percent | AS-2 |
| S6 | `result.rs:6,258` | Extra usage (`isUsingOverage`) is dropped, so an account that goes on with extra usage would read "Limit until …" | AS-2 |
| S7 | `assistant.rs:90-98`, `result.rs:190` | A limit shows as a red failed turn plus an "assistantError" warning | CH-1 |
| S8 | `auth.rs` (test :392) | `subscriptionType` is ignored: the plan is unknown until a chat ran, so an organization is not known when it matters first | AS-2 |
| S9 | `ProjectsSection.svelte:15` `renameFromSettings` | Renaming a project closes Settings | AS-4 |
| S10 | `store/lib.rs:290`, `projects.rs:284` | A project with chats cannot be removed at all | AS-4 |
| S11 | `stores/settings.svelte.ts:70-78` | Nine IPC calls at start; a value that fails to save stays changed on screen (`stores.test.ts:61` pins it) | AS-1 |
| S12 | `AppShell.svelte:160-208` | Global shortcuts act behind the open Settings (shell B1) | SH-1 |
| S13 | `sessions/mod.rs:276`, `attachments.rs:65` `index_event` | Attachments are keyed by account: a moved chat would lose its pictures without step 8 of 6.6.3 | AS-3 |
| S14 | `init.rs:106-125` `adopt_vendor` | `assigned` compares with the first id of the row (same root as S1) | AS-3 |
| S15 | `profiles.rs:418-430` `after_sign_in` | When the check after a sign-in fails, only the log says so: the dialog waits for ever | AS-2 (6.4) |
| S16 | `workspace/lsp/languages.ts`, `crates/monolith-lsp-manager/catalog/servers.toml:17-21` | Svelte has no server and Go is "use Custom" only, although both are drawn | AS-4 |
| S17 | `accounts/model.ts:83`, `signin.rs:94` | Nothing keeps two accounts from having the same name | AS-2 |

Risks:
- **S4 unknown.** A fork under another account was never run on a real CLI; signed thinking blocks or account-bound ids may be refused. The run decides before AS-3 merges; the fallback is the hand-off, which needs nothing of it.
- **Copied conversation.** A staged copy puts one account's conversation into another account's folder (that is what the user asked for, after a dialog); it is never done without the click, never for a target that is switched off, and removed on undo and deletion.
- **Persisted tool outputs** referenced by absolute path stay behind the deny rules of the new account: the agent may see denied reads of old outputs. Not rewritten: a transcript is never edited.
- **`get_usage` in an empty chat** was never run on the real CLI; without it "Check" reports `usageUnavailable` and figures come with the first answer.
- **Plan words** may change; an unknown word is shown as it is and treated by A6.
- **The gate covers moves and hand-offs made by Monolith**: the CLI itself can be pointed at a file by hand; the setting says where Monolith's chats may continue, nothing more.
- **Go** builds from source on the user's PC (network through `go`, minutes of work); the dialog says so and it can be cancelled.
- **Update feed** does not exist; the button must not ship before it does.
- **Two specs, one screen** (7.1): the lead confirms the owner before a package starts; components keep the names of 5.2 so a late owner change costs an import.
- **Parallel edits** of `core/model.rs` by the Codex area and AS-3.
