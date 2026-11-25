# Accounts: the account of a chat and continuing in another account

Date: 2026-11-24. Status: W3-04 done (the chip, defaults and rules); W4-09 (continuing in another account) adds its part later.

Owned by W3-04 (`docs/research/discovery-2026-11-22/roadmap.md` §4; it names this file) and W4-09 (roadmap §5). Contract goes here: events (kind, payload, transient or stored), IPC commands, dev mocks (`apps/desktop/src/lib/dev/mocks/accounts.ts`), and the fake-claude scenario. New events of this area are documented here, not in `chat-structured.md` §2.

Rules (profiles.md §3.1, hard constraint 5):
- A chat has one account for its whole life. Changing an open chat's account makes a linked copy (W4-09), always after a dialog.
- Nothing chooses, sorts or highlights an account by usage, limits, errors or free slots. Limit, error, refusal, toast and Inbox UI never mention another account.
- An account shows as initials, colour and label together, never colour alone.

## Events

| Kind | Payload | Stored | Notes |
|---|---|---|---|
| `other: accountPlan` | `{ plan }` | stored | From the `initialize` response, once per process: `account.subscriptionType` as a plain word (`stream::account_plan`): the word itself, or the plan's display name that 2.1.331 sends (V1: "Claude" and one to three words), in lower case with `_` between the words; anything else is dropped. Nothing else of `account` is read; its e-mail and organization name never reach an event or a log line (runtime test `secrets.rs`). The desktop keeps the plan per profile (`profile.meta.<id>.plan`); the UI does not parse it. |
| `processStarted` | adds `profileId` | stored | The account the process runs under. |

## Settings keys

Written only through the typed commands below, never through `settings_set`.

| Key | Value |
|---|---|
| `profile.meta.<profileId>` | `AccountMeta { plan, planAt, kind, zdr, hipaa }`. `plan` comes from `accountPlan` (checked again before it is stored). `kind` (`personal` / `organization`), `zdr` and `hipaa` come only from the user; a new plan never changes them. |
| `accounts.rules` | `FolderRule[] { pattern, profileId, warn }`, in the user's order. |
| `accounts.projectDefaults` | `ProjectDefault[] { projectId, profileId }`, one per project; a forgotten project's entry is dropped on read. |

`ui.defaultProfile` (the global default) is unchanged. Only the footer's "New chats use ▸" writes it (C5 source scan).

## IPC

All in `apps/desktop/src-tauri/src/accounts.rs`, block "Accounts" of `collect_commands!` and `ipc/acl_commands.rs`. Errors are `CommandError`.

| Command | Arguments → result | Notes |
|---|---|---|
| `account_settings_get` | `() → AccountSettings { rules, projectDefaults }` | A read. |
| `project_set_default_profile` | `(projectId, profileId \| null) → AccountSettings` | "Use <account> for every new chat in <project>" (null clears it). Refused for an unknown project, an unknown account, or a removed one (`profileRemoved`). |
| `account_rules_set` | `(rules: FolderRule[]) → AccountSettings` | Replaces all rules, at most 100. Each pattern is normalized (`normalize_pattern`); refused with `badPattern`, `duplicatePattern` (case ignored) or `profileRemoved`, and nothing is saved then. |
| `profile_set_kind` | `(profileId, kind, zdr \| null, hipaa \| null) → ProfileView` | A personal account drops `zdr` and `hipaa`. Refused for a removed account. |
| `session_terminal_command` | `(sessionId) → TerminalCommand { conversationId, configDir, commands: ShellCommand[], lockHeld, profileRemoved }` | A read. `commands` holds one line per shell (`powershell`, `cmd`, `posix`): `$env:CLAUDE_CONFIG_DIR = '<dir>'; claude --resume <id>`, `set "CLAUDE_CONFIG_DIR=<dir>" && …`, `CLAUDE_CONFIG_DIR='<dir>' …`. The adopted default login (no folder) gets plain `claude --resume <id>`. The cmd line is left out when the folder has `%`, `"`, `!` or `^`. Only a UUID conversation id is used. Empty without a conversation or for a removed account. `lockHeld`: Monolith's process holds the conversation (the chat id or the conversation id is locked). Nothing is run; there is no credential in the line. |

`ProfileView` gains `account: AccountMeta`.

Folder patterns: an absolute drive folder (`D:\work\**`) or share (`\\server\share\**`); `/` becomes `\`; a trailing `\` goes; the drive letter is upper-cased. `*` stands for any part of one folder name, and `**` for any number of folders, the folder itself included. Refused: empty, over 260 characters, relative, an empty / `.` / `..` name, control characters or `<>"|?:`, `**` inside a name, wildcards in the drive or share.

## The precedence (`resolveAccount`, `$lib/chats.ts`)

| # | Step | Reason line |
|---|---|---|
| 1 | The draft's pick in the home chip | "Picked for this chat" |
| 2 | The project's own default | "Project default" |
| 3 | The longest matching folder rule: most characters other than `*`; the first listed on a tie | "Folder rule D:\work\**" |
| 4 | The account of the project's most recently active chat (not archived) | "Last used in this project" |
| 5 | `ui.defaultProfile` | "Default for new chats" |
| 6 | The first signed-in account in display order, else the first one left | "First signed-in account" |

- **Skipping:** at each step only a removed (or unknown) account is skipped, and the step falls to the next. A signed-out account stays chosen.
- **Inputs:** views, pick, project, project defaults, rules, chats and the saved default. There is no usage, limit, error or running input; the C5 test checks that the result is the same for any such state.
- **The contradiction line:** a pick whose account differs from what steps 2-6 give, where that answer came from the project default or from a rule with `warn`.

## UI

- **Home chip** (`components/composer/HomeAccountChip.svelte`).
  - The chip's name is "Account: <label>, <reason>".
  - The menu lists the live accounts with plan and sign-in state; the chosen row shows the reason line.
  - The menu also has "Use <account> for every new chat in “<project>”" (a checkbox that sets or clears the project default), "Folder rules…" (opens Settings › Accounts) and "Add account…".
  - A pick is stored in `HomeStore.accountPick` and ends with the draft's start.
  - A signed-out choice shows its sign-in mark, and Send becomes "Sign in to <account>" (`PromptBox.sendAction`, click only; Enter does nothing then). It runs that account's sign-in and keeps the draft.
  - A model the chosen account's catalog does not offer falls back to the default with a note (T13).
- **Contradiction line** (`composer/AccountContradiction.svelte`): above the box, with [Use <expected>] and [Keep <picked>]. Keep hides it for that project and pick.
- **Open chat's chip** (`composer/AccountChip.svelte`, composer chip slot). "This chat runs under" with plan and state, then "Its history lives in <account>'s folder." Below that:
  - "Continue in another account…", disabled with "Coming soon" until W4-09;
  - "Account settings…".
- **Chat menu** (header slot): the same disabled "Continue in another account…", and "Continue in a terminal…". The second opens `accounts/TerminalDialog.svelte`, mounted in AppShell:
  - shell tabs and the command line, shown before it is copied;
  - a note that Monolith chats are not in `/resume`;
  - the sticky-variable note for PowerShell and cmd;
  - a note that terminal turns do not show here;
  - while `lockHeld`, a warning with [Stop this chat].
- **Sidebar.**
  - The leading chat-row slot holds `sidebar/AccountAvatar.svelte`: a 14 px square with the initial. It is hidden while at most one account is in sight (`showsAccountAvatars`: the live accounts plus the accounts of non-archived chats).
  - Rows are named by `aria-labelledby`: "title, account, state", then the glyph and trailing slots' own text.
  - The old trailing account dot is gone.
- **Footer** (`AccountMenu.svelte`).
  - The trigger is unchanged ("Default for new chats").
  - The menu is the overview: "Accounts" lists each live account with its plan, sign-in state and "N working · N need you", from the sidebar's row states. A row opens Settings › Accounts.
  - "New chats use ▸" is a submenu that writes `ui.defaultProfile`.
- **Settings › Accounts.**
  - Each row has a kind line: "Organization · Team · zero data retention", or "Kind not confirmed · Detected: Max".
  - A signed-in account without a kind gets [Confirm kind]; the row menu gets "Account kind…". Both open `accounts/AccountKindDialog.svelte`: Personal / Organization, with "Suggested by the plan"; for an organization, the ZDR and HIPAA questions (Yes / No / I don't know).
  - `accounts/FolderRules.svelte` is the rules editor: folder, account (removed ones marked), warn, remove, and Save with inline problems.
- **Colours (T8):** the swatches `#e0a94a`, `#4fb39c` and `#e07a55` are replaced by `#c26fd6`, `#3fb6b6` and `#7c86e8`. Every chromatic swatch stays at least 30° from the needs-you, done and error hues (test). Stored profile colours are not changed. Since DS-1 the swatches are `lib/identity.ts` `ACCOUNT_COLORS` (white letters at 4.5:1, at least 20° from the state hues of both themes); a colour stored before shows as its new one (`identityColor`), the database keeps what it has.
- **`chatIdentityChanged`:** the refusal names the chat's own account: "This chat started under another sign-in of <account>". It still has no action.

## Dev mocks

Flags in `mocks/accounts.ts`:
- `one-account`: Work only, and every chat is Work's.
- `work-signedout`.
- `account-rules`: `C:\src\monolith\**` to Work with warn, and `C:\src\**` to Personal.
- `project-default`: loontail-launcher uses Personal.

The mock views carry plans (Work: Team and Organization; Personal: Max, kind unconfirmed). `sessions.terminalCommand` builds the same lines as the core, with `lockHeld` while the mock session runs.

Snapshot scenarios (`scripts/ui-snapshot.mjs`): `account-home-chip`, `account-home-signedout`, `account-project-default`, `account-contradiction`, `account-folder-rules`, `account-kind`, `account-chat-chip`, `account-chat-menu`, `account-terminal`, `account-sidebar-avatars`, `account-sidebar-one`, `account-footer`.

## fake-claude

- `initialize.account` now also carries `"organization": "Example Org (fake)"` beside the e-mail.
- `FAKE_CLAUDE_PLAN` (default `max`) sets the plan of `subscriptionType`, sent as its display name (`Claude Max`), as the real CLI does (V1).

## Deviations from profiles.md

- **Project default storage:** it lives in the settings table (`accounts.projectDefaults`), not in a new `Project.default_profile_id` field. Adding a field to the core `Project` would break every `Project { … }` literal in other work packages' tests at merge time.
- **Typed keys:** there are no `accounts.movePolicy` or `accounts.order` yet (W4-09; display order by drag is not built). `profile.meta` has no `models` (the catalog stays at `profile.models.<id>`).
- **Commands:** `account_rules_get` is `account_settings_get` and returns the project defaults too.
- **Terminal command:** it is given for PowerShell, cmd and POSIX shells, not only in the brief's POSIX form. PowerShell is the default on Windows.
- **Sign-in from the menu:** the chip's account rows have no inline [Sign in]. A signed-out pick signs in through Send ("Sign in to <account>").
- **Project row:** it shows no default-account avatar yet, and the project ⋯ menu has no "Default account ▸". The chip's checkbox is the one control.
- **Footer trigger:** it keeps W2-07b's single default account. The overview is in its menu.

## Open questions

- The real `subscriptionType` values per plan are unverified (V2); V1 saw the display form. `suggestedKind` reads the plan's first word: `free`/`pro`/`max` are personal, `team`/`enterprise` organization; anything else suggests nothing.
- Should "Continue in a terminal" offer the CLI's absolute path (the one Monolith runs) instead of `claude` from PATH?
- Avatars use the first letter only (14 px); two-letter initials remain in the chips and the footer.
