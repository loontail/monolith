# Permission rules and the elicitation route

Date: 2026-11-25. §1 is CT-3's ([ADR 0032](../adr/0032-settings-files-edited-on-a-click.md), [redesign/context-tools.md](redesign/context-tools.md) 2.9, 6.8, 6.9); §2 was built in W3-07 (L20, ADR 0016, proposed until V2 Q17).

Hard constraints: C4 (a rule is removed by a click, a card is answered by one), C8 (the organization's rules are listed and never written; `noHookRoute` degrades the elicitation route), C9 (the bridge template only loses a hook), C11 (nothing from a bridge, a hook or the agent reaches a writing command), brief §9.4 (Monolith adds no allow rules).

## 1. Settings, Permissions

**What it lists.** The rules of the files, not of a process: the organization's (`policy::managed_rules`, the managed sources in force), the account's `settings.json`, and `.claude\settings.json` and `.claude\settings.local.json` of every project whose folder exists (at most 100). Each folder is looked at on a thread of its own; one that does not answer within 3 s (a share whose server is gone) is a file problem (`unavailable`, "cannot be opened here") and does not hold the others. No chat, no CLI process and no sign-in is needed. Not listed: the grants of a running chat and Monolith's own launch protections, which end with the process. Nothing asks the CLI for its rules any more (`list_permission_rules` has no request, no call and no fake).

**Order.** Organization, all projects, the projects by name (the shared file before the user's own), each as its file has it; at most 2,000 rules, then `truncated` and one line under the list.

**X and Undo.** X takes that one list entry out of the file it came from ([ADR 0032](../adr/0032-settings-files-edited-on-a-click.md)); the row stays where it stood, struck, with "Removed" and Undo, until the page or the account changes. Undo writes the rule back between its old neighbours, byte for byte where nothing else changed, whatever else changed in the file. Only the user's own click counts (`isTrusted`); the clicks on the rules of one file go one after another, each with what the one before left, and in the core the changes of one list too. A file that changed since it was read is `settingsChanged`: nothing is written, the list is read again and the row says "The file changed. Try again." The organization's rows have the X in its place, disabled ("Set by your organization"). Under `allowManagedPermissionRulesOnly` the other rows are faint with "Not used"; their X works.

**Elsewhere rules are written by the CLI alone**: the user's answer on a card ("Always allow"), chat-structured.md §3. `FlagSettings` still refuses `permissions`, and no command adds a rule: `only_the_settings_page_removes_rules` pins the command list.

### 1.1 Core and IPC

| Part | Where |
|---|---|
| `RuleRow`, `RulesView`, `RuleRef` | `monolith_core::permissions` |
| `SettingsPlace` (user, project, local, managed), `ToolScope`, `FileProblem` | `monolith_core::tools` (shared with Tools and Context) |
| the list | `monolith_adapter_claude::rules::list` |
| the writer | `settings_edit`, `json_edit`, `monolith_workspace::held` |
| around an edit: the file a page means, Git's exclude line, the trust record, `tools-changed` | desktop `settings_files.rs` (`edit`) |
| the commands and the removals of this run | desktop `permission_rules.rs` |

```rust
permission_rules_list(profile_id) -> RulesView
permission_rule_remove(profile_id, rule: RuleRef, own_setup_confirmed) -> RuleRemoved { etag, undo }
permission_rule_restore(profile_id, undo, own_setup_confirmed) -> RuleRestored { before, etag, index }
tools_show_file(profile_id, file: SettingsPlace) -> Option<ShownFile { root, path }>
```

- A rule's `raw` is verbatim, at most 4,000 characters, hidden characters included (the UI shows them as tokens).
- `undo` is the core's name for a removal of this run: at most 500, the account's own, gone with the app. The rule's text and place stay in the core.
- `before` tells the page that something else changed the file: it reads the list again.
- Codes: `settingsChanged`, `settingsInvalid`, `settingsDuplicate`, `settingsTooLarge`, `settingsReadOnly`, `settingsLink`, `settingsBusy`, `settingsVerify`, `managed`, `notFound`, `ownSetup`, `denied`; a file problem may also be `unavailable`; and `signInRunning`, `profileOperationRunning`, `devCdpActive`, `quitting` as elsewhere.
- `tools-changed {profileId, projectId}` after every edit, without content.
- Logs carry the operation's kind, the account and the code; counts for a read. No rule, path or parser message.

### 1.2 UI

`components/settings/permissions/PermissionsPage.svelte`, `RuleRow.svelte`; `stores/rules.svelte.ts` (read when the page opens or its account changes, nothing on a timer), `lib/permissions/model.ts` (the list over removals, Undo and a read in between), `lib/permissions/describe.ts` (a rule in words: only forms whose meaning the words keep, the rest as written; the tooltip has the rule and its file). `lib/tools/file.ts` says which file and why not. Shared with Tools: `components/accounts/AccountSelect.svelte` with `stores/settingsAccount.svelte.ts` (the open chat's account when Settings opens, else the last one picked, else the first) and `OwnSetup.svelte` with `stores/ownSetup.svelte.ts`.

States: the first read is a spinner row in Allow, and nothing is said of Ask and Deny meanwhile. Why the last read failed ("The rules could not be read: …", "Try again") stands in a card above the groups, and what an earlier read found stays below it. A file that cannot be read is a row of a card above the groups (it may hold rules of any list): its reason, which wraps, its file in the tooltip, and "Open" (a project's, in the editor, which cannot save it) or "Show in folder" (the account's). A group says "No rules" only when the last read read every file; else an empty group is left out. No accounts: "No AI accounts", "Add an account". Search lists "Settings: Permissions".

### 1.3 Mocks, fakes and scenes

- Dev mocks `dev/mocks/rules.ts`: `rules-none`, `rules-slow`, `rules-refused`, `rules-problem`, `rules-managed`, `rules-hidden`, `rules-many`, `rules-changed`, `rules-read-only`.
- Scenes `scripts/ui/permissions.mjs`: `ref:sperm`, `sperm-*` (both themes).
- fake-claude reads the rules of the settings files at every Bash call with `FAKE_CLAUDE_SETTINGS_RULES=1` (`src/chat/rules.rs`), as the CLI does; `runtime-tests/settings_rules.rs` removes one under a running chat.

## 2. The elicitation route (ADR 0016)

- **Stdio route (always on).** An `elicitation` control request (`{mcp_server_name, message, mode, url?, elicitation_id?, requested_schema?, property_order?, title?, display_name?, description?}`) becomes the elicitation card (`Route::Elicitation`). The CLI sends it when no Elicitation hook settled the request.
- **Card payload additions:** `route: "elicitation"`, `displayTitle`, `displayName`, `description` (cleaned, capped), `propertyOrder` (only the schema's own names; serde sorts the schema's keys), `urlRefused` (URL mode without an `http(s)` address: no Open option), `hiddenCharacters`, `declinedWhenUnanswered: true`, `elicitationId`. The message is cleaned (ANSI and controls) and capped at 4000 bytes; a schema over 64 KiB or 100 properties, or a request without a server, is declined with an `elicitationDeclined` warning.
- **Answers** (`{action, content?}`): Submit → `accept` with the form's values for the schema's own fields only (strings ≤ 10 000 bytes, numbers, booleans, lists of ≤ 100 strings; ≤ 64 KiB); Open in browser → `accept` (the UI then opens the address through the link dialog); Decline → `decline`; Cancel and `optionId: null` → `cancel`; "Deny and stop" → `invalidAnswer`.
- **Refusals:** a changed runtime folder and an internal error write `{action: "decline"}`; nothing answers on a timer (an open card waits for the user, hard constraint 4). The CLI's `control_cancel_request` closes the card (`cancelled`).
- **Completion:** `system/elicitation_complete {mcp_server_name, elicitation_id}` → stored `elicitationCompleted {mcpServerName, elicitationId}`; a URL card still open for it closes with `interactionClosed {reason: "completed"}` and nothing is written. An answered URL card shows "Waiting for <server> to confirm" until that event, then "confirmed".
- **The hook switch.** `AdapterConfig::elicitation_hook` (default `plugin::ELICITATION_HOOK = true` until V2 Q17). Off, or under the managed `noHookRoute` (W2-12), a structured chat passes no `--plugin-dir`, writes no `enabledPlugins` or `disableAllHooks`, gets no bridge token or `CLAUDE_CODE_PLUGIN_DIR_WATCH`, and cancels any bridge `Elicitation` call. `processStarted.elicitationHook` records it. Debug builds only: `MONOLITH_DEV_ELICITATION_HOOK=0` (allowlisted in `scripts/lib/MonolithDev.psm1`) turns the hook off for the dev app, with a `devElicitationHookOff` runtime warning, so the stdio route can be tried before V2.

## 3. fake-claude (elicitation)

- `elicit` (`scenarios/elicit.rs`): the Elicitation hook first, then the stdio host's `elicitation` control request (form: `color`, `shade`, `property_order: ["shade","color"]`; with `link`, URL mode with a display title and description); without either, decline. After an accepted URL request, `system/elicitation_complete`. `FAKE_CLAUDE_ELICIT_COMPLETE=early` sends it while the request is open and stops waiting. Logged: `elicitation_answer {action, route, keys, content_keys, content}`, `elicitation_complete`, `elicitation_cancelled`.

## 4. Dev mocks and snapshots (elicitation)

- Flag `card-elicitation-stdio` (a URL card with display copy, a form card with `propertyOrder`, a completed one; `dev/mocks/cards.ts`).
- Live scenes of `scripts/ui/live.mjs` (fake-claude, after `live-start`; the dev app with `MONOLITH_DEV_ELICITATION_HOOK=0` and `MONOLITH_DEV_CAPTURE=1`): `live-perm-card`, `live-perm-always`, `live-elicit`, `live-elicit-answer`, `live-elicit-link`, `live-elicit-decline`.
- Scenes: `card-elicitation-stdio`, `card-elicitation-stdio-answered` (`scripts/ui/cards.mjs`).

## 5. V2 must confirm (W3-09)

- That a running CLI picks up a rule removed from a settings file (the documentation says it watches them).
- Q17: with and without the plugin's hook, whether the CLI sends `elicitation` control requests to a stdio host; the request's fields (`property_order`, the display copy); what the CLI does with its open request on `elicitation_complete` (Monolith writes nothing); whether a hook that times out lets the control request through.
- Then `STRUCTURED_ELICITATION_HOOK = false` (ADR 0016).
