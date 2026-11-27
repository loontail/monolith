# Accounts: linking, limits, the chip and the menus

Date: 2026-11-25. Status: AS-2 and AS-3 of the redesign (`docs/design/redesign/accounts-settings.md` 2.5, 2.6, 2.10-2.14, 6.3-6.7; [ADR 0033](../adr/0033-a-chat-continues-in-another-account-in-place.md)).

Contract of this area: events, IPC commands, settings keys, dev mocks (`apps/desktop/src/lib/dev/mocks/accounts.ts`, `usage.ts`, `continue.ts`) and the fake-claude knobs. The spec wins where this file is shorter.

Rules (hard constraint 5, accounts-settings.md 5.6):
- A chat has one account at a time. Only the user's "Continue in" in the chat's account menu changes it.
- Nothing chooses, sorts or highlights an account by usage, limits, errors or free slots. Limit, error, refusal, toast and Inbox UI never name another account or offer an account action (c5 tests R1-R5, `apps/desktop/src/lib/accounts/c5.test.ts`).
- An account shows as letter, colour and label together, never colour alone.

## Linking (`apps/desktop/src-tauri/src/link.rs`)

An account is stored only after the CLI reported a usable sign-in. One link runs at a time.

1. `profile_link_start(label, mode, cols, rows, onOutput, onEvents)`: the name is checked (`labelInvalid`: empty, over 40 characters or unprintable; `labelTaken`, case ignored, removed accounts aside), the colour is the first free one of `identity.ts`, the folder `profiles\<id>\` is made with the marker `link-pending.json` before anything else, and the CLI's own sign-in runs for it (browser or console, as `profile_login_start`).
2. The sign-in ends: `auth status` decides. Signed in with a subscription and a pin: the row is written in one transaction (`Store::insert_profile`), the marker goes, `TerminalEvent::linked { profile }` and `account-changed` follow. Anything else is `TerminalEvent::linkEnded { code, message }` with `code` one of `notFinished`, `wrongKind`, `refused`, `failed`; nothing is stored.
3. `profile_link_retry(linkId, …)`: the sign-in again in the same folder.
4. `profile_link_cancel(linkId)`: first the marker says `cancelled: true` (a new file, synced, renamed over it), then the sign-in ends; a folder the CLI reports signed in is signed out, then the folder goes. Where that cannot be done now, folder and marker stay and the next start finishes the job (`linkCleanupLater`; the UI says so in a notice).
5. The first `profiles_list` after a start sweeps leftovers: a marked folder whose sign-in had worked becomes an account unless its marker says it was cancelled; any other is signed out and goes, or stays for the next start where that cannot be done.
6. `profile_link_status()` returns the running link (`PendingLinkView { linkId, label, phase, terminalId, end, message }`) so a reloaded UI picks it up.

Signing in again (`profile_login_start`) keeps the account; a signed-out account is never replaced or dropped. Sign out (`profile_logout(profileId, stopChats)`), Remove (`profile_remove(profileId, stopChats)`) and Sign in again (`profile_login_start(…, stopChats, …)`) stop the account's running chats only when the dialog's answer says so, and only after everything else that would refuse them was checked under the operation's guard (an MCP server's sign-in, a chat being started, a check, a library command); no chat of the account starts between the stop and the operation.

## Limits (`apps/desktop/src-tauri/src/sessions/usage.rs`, `limits.rs`)

| Key | Value |
|---|---|
| `profile.limits.<profileId>` | `PlanLimits { windows: PlanWindow[], usingExtra, extraAt }`, one row per window, from `rateLimitUpdated`, the plan-usage answer of a running chat, or a check. |
| `profile.meta.<profileId>` | `AccountMeta { plan: AccountPlan, planAt }`; `AccountPlan { word, label, kind: personal \| organization \| unknown }` is the adapter's mapping of `subscriptionType` (pro, max, free personal; team, enterprise organization). |
| `project.account.<projectId>` | The account the last chat of the project started under; written only by `session_start` (R4), dropped with the project. |

| Command | Arguments → result | Notes |
|---|---|---|
| `profiles_limits` | `() → Record<ProfileId, PlanLimits>` | A read. |
| `profiles_limits_refresh` | `(profileIds) → ()` | A view opened (menu, Settings): asks a running chat of each account, at most once a minute per account; no process is started. |
| `profile_limits_check` | `(profileId) → PlanLimits` | The user's click: a running chat, else a short `usage_probe` process in the account's folder (10 s). |
| `project_accounts` | `() → Record<ProjectId, ProfileId>` | A read of the keys above. |
| `profile_rename` | `(profileId, label) → ProfileView` | The same name checks as linking. |

Events: `limits-changed { profileId }` and `account-changed { profileId }`. `ProfileView` carries `plan` and `wrongKind`.

The UI's state of an account's limits (`$lib/accounts/limits.ts` `limitState`): unknown without figures; ok; low above 80 % ("9% left"); reached when the CLI refuses or all is used, until the last refusing window resets ("Limit until 21:00", "Fri 09:00", "Dec 1"). A model's window, "other apps" and extra usage never make a word; while extra usage is in use nothing is reached. The same state feeds Settings, the chip, the menu and New chat.

## The account of a new chat (`$lib/accounts/resolve.ts`, A9)

1. The draft's pick, for its project only; it ends when the project changes or the chat starts.
2. The project's memory (`project.account.<id>`).
3. The account of the project's latest open chat that is still there.
4. The account of the latest open chat anywhere.
5. The first signed-in account, else the first one.

Only a removed account is skipped. Signed out, at a limit or busy, an account stays chosen; usage, limits, errors and running chats are no input (R5).

## Continue in another account (`sessions/continue_in.rs`, `handoff.rs`; adapter `stage.rs`)

| Command | Arguments → result | Notes |
|---|---|---|
| `session_continue_preview` | `(sessionId, target) → ContinuePreview { from, allowed, block, kind: fork \| fresh \| summary, warnings, model, token }` | A read: the account the continue starts from (a pending move's source, else the chat's own), the dialog's lines (`resent`, `toPersonal`, `intoOrganization`, `otherOrganization`, `modelDropped`, `sameSignIn`) or why not. `fresh` shows no dialog: the UI moves at once and shows only a refusal. |
| `session_continue` | `(sessionId, target, token) → { profileId, seq, modelDropped }` | The dialog's Continue. Copies the conversation into the target's folder and moves the row in place; launches nothing. A pending move goes back first; back into its source is the undo alone. A pending move whose source account was removed stays: the continue starts from the chat's account and its copy there. |
| `session_continue_undo` | `(sessionId) → seq` | While no message followed, or for a move the CLI refused; never back into a removed account (`cannotUndo`). All or nothing: the pictures first (`picturesOpen` while one is open), then the row and its event, then the rest from the crash record. |
| `account_continue_set` | `(profileId, targetId, on) → ProfileId[]` | "Chats may continue in" of an organization's account (`notOrganization` otherwise). `ProfileView.continueTo` lists the targets on. |
| `session_handoff_draft` | `(sessionId, target) → { text, working }` | "Goal: … Done: … Next: …" from the stored events; `session_start(…, handoffFrom)` starts it. |

Refusals (6.6.6): `sourceBusy`, `backgroundWork`, `conversationOpen`, `noTranscript`, `ambiguousTranscript`, `notSignedIn`, `identityChanged`, `signInRunning`, `programMissing`, `policyVersionBlocked`, `continueNotAllowed`, `continueStale`, `stageFailed`, `picturesOpen` ("A picture of this chat is open in another program.", Try again), `cannotUndo`, `providerMismatch`, `profileRemoved`.

Events: `accountMoved { from, to, modelDropped, fresh }` (the divider with Undo; the view's Bypass opt-in is off), `accountMoveUndone { of, to, refused, bypassOptIn }` (the opt-in the chat has again), `handedOff { to: { sessionId, name } }` on the source, and `turnFailed { subtype: "continueFailed", account }` when the CLI kept the source's id; that move is taken back at once and the line offers "New chat with a summary".

| Key | Value |
|---|---|
| `accounts.continueTo` | `{ "<organization account>": ["<target>", …] }`, all off at first; an unknown plan counts as personal for the gate (A6). A removed account whose chats stay readable keeps its own switches and its plan (`profile.meta.<id>`), so its chats stay an organization's; it leaves every other account's list. |
| `move.pending.<sessionId>` | The crash record of a move under way: accounts, source, what a copy is about to write and then what it copied, the options and the Bypass opt-in before it, the pictures (recorded before they move). |
| `move.staged.<sessionId>` | Copies a move left in an account's folder; they go with the chat (or once `STAGED_COPY_SELF_CONTAINED` is true, after S4). |

Mocks (`mocks/continue.ts`): `cont-off`, `cont-busy`, `cont-notranscript`, `cont-stale`, `cont-failed`, `cont-signedout`, `cont-fresh`, `handoff-failed`, `moved-pending`. Scenes (`scripts/ui/accounts.mjs`): `ref:cont`, the `cont-*` (with `cont-fresh`, `cont-plain`, `cont-pending-off`), `handoff*` and `moved-pending` states, and `accounts-continue-in`, in both themes.

## UI

- **Settings › AI accounts** (`components/settings/accounts/AccountsPage.svelte`): master list in link order with "Link account"; detail with name (rename), plan, ⋯ menu (Rename, Sign out, Remove), Program card when the CLI is missing or old, Sign-in card, Limits card (bars, "Resets …", "Last seen …", Check), Organization rules (policy).
- **Link dialog** (`LinkAccountDialog.svelte`): provider tile, Name, Sign in; then browser, console, checking, not finished, wrong kind, refused and failed states, each with its own action.
- **Chat chip** (`AccountChip.svelte`, chat header): the chat's account; a note only for low, signed out or removed (a reached limit is said by the chat's own line, 2.13). Its menu lists the current account, then the "Continue in" group: every other live account of the provider in link order, a row the gate keeps off dimmed with "Off for <account> chats" (it opens the switch; a removed account's cannot be reached, so the row is only off). The gate is the account the continue starts from: a pending move's source. In a removed account's chat each row says "New chat with a summary" (after a limit, which comes first) and opens that dialog. The Continue dialog (`ContinueDialog.svelte`, 520 wide) and "New chat with a summary" (`HandOffDialog.svelte`) follow from it; the divider of a move carries Undo.
- **Draft chip** (`DraftAccountChip.svelte`, composer of New chat): the resolved account with "9% left", "Limit until 21:00" or "Signed out"; the menu lists every live account in link order, then "Link an AI account". A signed-out choice turns Send into "Sign in".
- **Dialogs** (`AccountDialogs.svelte`): Sign out, Remove, signing in again over running chats, and over the login the terminal shares.

## Dev mocks

`mocks/accounts.ts`: `acc-none`, `acc-one`, `acc-signedout`, `acc-apikey`, `acc-changed`, `acc-expiring`, `acc-nodate`, `acc-noplan`, `acc-running`, `acc-same`, `acc-long`, `acc-loading`, `acc-failed`, `acc-refused`, `memory`; `link-wait`, `link-checking`, `link-notfinished`, `link-apikey`, `link-refused`, `link-fail` and `link-taken` drive the link dialog's states (the program's states are `cli-missing` and `cli-old` of `mocks/settings.ts`). `mocks/usage.ts`: `acc-limits-none`, `-old`, `-all`, `-loading`, `-failed`, `-checking`. The `ref` world gives Personal (Max), Work (Team, at its limit) and Client.

Scenes: `scripts/ui/accounts.mjs` (`ref:sai`, `ref:slink`, `ref:acc` and the `accounts-*`, `limits-*`, `link-*`, `chip-*`, `draft-*` states in both themes).

## fake-claude

- `FAKE_CLAUDE_PLAN` (default `max`) sets `subscriptionType` as its display name.
- `FAKE_CLAUDE_AUTH=folder` keeps the sign-in per config folder (`FAKE_CLAUDE_LOGIN_AS` the method a sign-in leaves), so links, cancels and sign-outs can be checked end to end (`crates/runtime-tests/tests/profiles.rs`, `apps/desktop/src-tauri/src/link/tests.rs`).

## Deviations

- Only the Claude tile is drawn in the link dialog (Codex is postponed).
- The chat menu has no account items: "Continue in" is the account chip's menu (CH-4, chat-structured.md §25).
- Continue in another account ships before the real-CLI run S4 (plan R11): every move is checked at its first launch, mechanism A (the path form) is not built, and copies stay until the chat goes (`STAGED_COPY_SELF_CONTAINED` is `false`).
- There is no migration of earlier account data: kinds, folder rules, project defaults and the default for new chats are gone, and so is adopting the terminal's login.
