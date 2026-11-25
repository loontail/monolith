# Managed policy: detection, the key table and how features degrade

Date: 2026-11-24. Status: core in place (W2-12); W6-04 and the consumers add rows.

Owned by W2-12 (`docs/research/discovery-2026-11-22/roadmap.md` §3; it names this file for the key table) and W6-04 (roadmap §7, the remaining rows). Each later consumer (W2-11, W3-03, W3-07, W4-06, W4-07, W4-08a, W5-01, W5-02) adds its row here with its test (roadmap §2.2). Contract goes here: the key table (key, source, effect, consumer), events (kind, payload, transient or stored), IPC commands, dev mocks (`apps/desktop/src/lib/dev/mocks/policy.ts`), the test fixtures (managed-settings files, a fake registry reader) and the fake-claude scenario. New events of this area are documented here, not in `chat-structured.md` §2.

Hard constraints: C8 (detect per profile and degrade, never work around), C2 (no credential or brief §3.2 file is read; values are never persisted), C5 (nothing here offers another account), C12 (nothing is fetched).

## Sources and ranking

One reader, `crates/monolith-adapter-claude/src/policy.rs` (`read_view`), types in `crates/monolith-core/src/policy.rs`. Everything is read-only; nothing here writes a file, a registry value or a key anywhere.

| Rank | Source (`PolicySourceKind`) | Where | Read |
|---|---|---|---|
| 1 | server-managed (remote) | fetched by the CLI after a Team/Enterprise sign-in | never (C2: `remote-settings.json` is a §3.2 name); the CLI's own refusals show it |
| 2 | `machineRegistry` | `HKLM\SOFTWARE\Policies\ClaudeCode`, value `Settings` (REG_SZ or REG_EXPAND_SZ, JSON) | `RegGetValueW`, 64-bit view, unexpanded, through the `PolicyRegistry` trait |
| 3 | `managedFile` | `C:\Program Files\ClaudeCode\managed-settings.json`, then `managed-settings.d\*.json` in alphabetical order (later files win a key; hidden and non-`.json` files skipped; at most 64) | file read |
| 3 | `managedMcp` | `C:\Program Files\ClaudeCode\managed-mcp.json` | presence only |
| 4 | `userRegistry` | `HKCU\SOFTWARE\Policies\ClaudeCode`, value `Settings` | only when no admin document (2 or 3) is present |
| own | `userSettings` | the profile's `<CLAUDE_CONFIG_DIR>\settings.json` (`~\.claude\settings.json` for the adopted default login) | file read |
| own | `projectSettings`, `localSettings` | the launch folder's `.claude\settings.json`, `.claude\settings.local.json` | file read |

- First wins (`managedSourcesBehavior` default): only the highest present managed source applies. A document counts as present when it has at least one key, or when it exists but cannot be read (too large, not JSON, not an object, access denied). With `"managedSourcesBehavior": "merge"` in an admin document, HKLM and the files combine (HKLM wins a key). The legacy `C:\ProgramData\ClaudeCode` file is not read.
- Caps: 1 MiB per document; a BOM is skipped. A problem with a managed source is a note (`PolicyNote {source, problem}`) and makes the view "policy may apply" (`mayApplyUnknown`); a problem with the user's or the project's own file is a note only.
- Never read: `.claude.json`, `.credentials.json`, `.config.json`, `remote-settings*`, `policy-limits*`, `.oauth_refresh.lock` (`policy::is_never_read`, tested).
- Values are evaluated in memory and dropped. A `PolicyView` holds key names, sources and effects only; logs carry key names, source kinds and problem codes, never values or parser messages (log-capture test).
- Unknown by design: server-managed settings and a `policyHelper`'s output. A view with `policyHelper`, or with an unreadable admin document, says "policy may apply". Any key found in a managed source is "may apply" too, since a server-managed policy outranks it (amendments §A.10, SET-40); Monolith still degrades on it.

## Key table

`PolicyEffect` is what Monolith turns off. Scope: *managed* = the winning managed source; *admin* = HKLM or the managed files only; *any* = every source, the strictest wins.

| Key | Value that counts | Scope | Effect | Consumer |
|---|---|---|---|---|
| `permissions.disableBypassPermissionsMode` | `"disable"` | any | `bypassUnavailable`: the Bypass row is disabled with "Turned off by policy", the opt-in is refused, a launch passes no bypass flag and an opted-in chat runs in Manual with a notice, in any folder (ADR 0011) | W3-03, W3-03b |
| `disableAutoMode`, `permissions.disableAutoMode` | `"disable"` | any | `autoUnavailable`: Auto disabled with "Turned off by policy"; a chat launched in Auto runs in Manual with an `autoOffByPolicy` warning | W1 (fixed forward here), W2-06 |
| `allowManagedPermissionRulesOnly` | `true` | managed | `noRememberRules`: no rule-saving options on cards (setMode and directory options stay); deny rules travel in `--disallowedTools`; Settings, Permissions says "Not used" at the other rules | W1 (fixed forward here), W2-06, W2-11 |
| `permissions.denyInsteadOfPrompting` | `true` | managed or the profile's settings | `noPrompts`: a chat notice that no cards appear; AskUserQuestion and plan tools unavailable | W2-05, W2-06 |
| `allowManagedHooksOnly` | `true` | managed | `noHookRoute`: no Elicitation hook route; a structured chat loads no plugin (no `--plugin-dir`, no bridge address or token) and takes MCP elicitations as `elicitation` control requests (ADR 0016) | W3-07 |
| `disableAllHooks` | `true` | managed | `noHookRoute` (as above) | W3-07 |
| `strictPluginOnlyCustomization` | `true` or a non-empty list | managed | `extensionsReadOnly`: plugins and skills read-only in a chat; every plugin and marketplace change of the library refused (`policyLocked`) before anything runs. `true` or with `"mcp"`: no MCP server is added either (`pluginsOnly`, below) | W3-02b, W4-06, W4-07 |
| `enabledPlugins` | an object | managed | `extensionsReadOnly` | W3-02b, W4-06 |
| `managed-mcp.json` | the file exists | managed folder | `mcpRestricted`: `--mcp-config` blocked or filtered | W4-07, W5-01, W5-06 |
| `managedMcpServers` | set | managed | `mcpRestricted` | W4-07, W5-01, W5-06 |
| `allowedMcpServers`, `deniedMcpServers` | a list | managed | `mcpRestricted` | W4-07, W5-01, W5-06 |
| `disableBrowserExternalNavigation` | Boolean `true` only | managed | `browserRestricted`: the browser pane mirrors it | W4-08a, W5-02 |
| `browserExternalPageTools` | `"disabled"` or `"disable"` | managed | `browserRestricted` | W4-08a, W5-02 |
| `requiredMinimumVersion`, `requiredMaximumVersion` | a version `x.y.z` (invalid values fail open) | managed | `versionRestricted` (shown); `versionBlocked` when the installed CLI is outside the range or the ceiling is below the 2.1.330 gate: the launch is refused with `policyVersionBlocked`, no sessions, never another version installed | W2-12 |
| `enforceAnthropicSignIn` | `true` | admin | `signInEnforced`: shown | W2-12 |
| `policyHelper` | set | managed | `unknownManaged`: policy may apply | W2-12 |

Tests: one per key in `policy.rs` over fixture files in a temporary managed folder and a fake registry; the ranking, drop-ins, merge, caps, the never-read names, "reading writes nothing" and the log capture beside them. Spawn behaviour in `crates/runtime-tests/tests/structured_policy.rs`; the library's refusals in `tests/library.rs` (W4-06) and `tests/library_mcp.rs` (W4-07).

## MCP servers, one at a time (W4-07)

`policy::mcp_verdict(config, inputs, candidate)` says whether the library may add one server, with the same reader, sources and ranking; the values stay in memory. A view's `mcpRestricted` only says that some rule exists. In the order the CLI checks (pages/managed-mcp.md):

| Code | When |
|---|---|
| `exclusive` | `managed-mcp.json` is deployed |
| `pluginsOnly` | `strictPluginOnlyCustomization` is `true` or names `"mcp"` (the applied managed source) |
| `denied` | a `deniedMcpServers` entry of any admin source (also one below the selected source), of the user's or of the project's settings matches by name, command or URL |
| `notAllowed` | an `allowedMcpServers` list exists and nothing in it matches. The managed list (all of them under `merge`) plus the user's and the project's own; with `allowManagedMcpServersOnly` in any admin source, only the highest-ranked managed one. A `serverName` counts only when the list has no entry of the server's own kind |

- URL patterns as documented: `*` anywhere, the host without case, no port means the default port (every port when the host has a `*`), no path means any path. A deny entry also matches the path without the query.
- A `${VAR}` in an entry is not expanded: in a deny entry it matches anything, in an allow entry nothing. A server whose own URL or argument has one is denied by any entry of its kind and allowed by none.
- `managedMcpServers`: does not block an add (theirs wins; a note says so), and a server of such a name is not removed from here (`managed`).
- An admin document that cannot be read, or a `policyHelper`, makes the verdict unknown: the dialog says so and the CLI decides.
- A block by the user's own or the project's settings is named as theirs, not as the organization's.

## When the policy is read

- Before every launch: `ClaudeAdapter::prepare` reads the view for the profile and the launch folder after resolving the CLI (so `versionBlocked` uses the version that would run). A blocked version refuses the launch before anything is locked or spawned.
- Chats keep the view of their latest launch (`ChatShared.policy`): it decides the launch mode and whether cards drop rule-saving options.
- For the UI: `policy_view` reads on demand, and every view the UI asked for (the latest 32) is read again every 3 s; a change is sent as `policy-changed`. This is how a settings-file edit reaches the badge and the disabled options while the app runs. The watch resolves each view's folders once (when the UI asks) and looks up the CLI's version only for views with a version range, at most once a minute.

## Events

| Kind | Payload | Stored | Emitted |
|---|---|---|---|
| `policyViewChanged` | the `PolicyView`: `{profileId, projectId, keys[{key, source{kind, location}, effect}], mayApplyUnknown, notes[{source, problem}]}` | yes | at a chat launch whose policy differs from the chat's previous launch (the first launch only when something applies) |
| `warning` `autoOffByPolicy` | `{code, message}` | yes | at a launch in Auto under `autoUnavailable` (the chat runs in Manual) |

App event (not in the chat log): `policy-changed` `{view: PolicyView}` (tauri-specta `PolicyChanged`).

## IPC

```rust
// apps/desktop/src-tauri/src/policy.rs
#[tauri::command] async fn policy_view(profile_id: ProfileId, project_id: Option<ProjectId>)
    -> Result<PolicyView, CommandError>        // ts: commands.policyView(profileId, projectId)
#[derive(tauri_specta::Event)] struct PolicyChanged { view: PolicyView }   // "policy-changed"
```

Refusal code: `policyVersionBlocked` (`AdapterError::PolicyVersionBlocked`, kind `refused`) from `session_start` and from a send that resumes; the message names the keys, never their values.

## Consuming PolicyView

- Rust, at a launch: `Prepared.policy` (`crate::adapter`) inside the adapter; `ChatShared::rules_only()` for cards. Anything else: `ClaudeAdapter::policy_view_blocking(&profile, Some((&project_id, &folder)), cli_version)`, then `view.has(PolicyEffect::…)` / `view.keys_with(…)`. A new row goes into `policy::RULES` with its test, never a second reader.
- Desktop: `crate::policy::target(rt, &profile_id, project_id)?.read(&rt.adapter.config().policy, cli)`.
- UI: `policy` store (`$lib/stores`): `await policy.ensure(profileId, projectId)` in an effect, then `policy.view(profileId, projectId)`, `policy.autoOff(…)`, `policy.rulesOff(…)` (an account-level view counts for its folders). Pure helpers in `$lib/policy/model` (`hasEffect`, `shown`, `groups`, `modeOff`); labels in `lib/i18n/en/policy.ts`.

## Managed permission rules

`policy::managed_rules(config)` reads the rules of the managed documents in force (the same ranking) for Settings, Permissions: each document's place, its `permissions.allow|ask|deny`, and `allowManagedPermissionRulesOnly`. They are listed and never written; a document that cannot be read is named. The view itself still carries no value.

## UI

- Title bar: the Policy badge (`components/policy/PolicyBadge.svelte`, title-bar slot `policy`) for the open chat's account and folder, or the home composer's account and folder. Amber when keys are in force, red when blocked, grey when policy may apply. Its popover (`PolicyDetails.svelte`) lists each source (kind, location, "Managed by your organization" or "Your settings") with its keys and what they turn off, the unreadable sources, and the "policy may apply" note. No actions, no other account (C5; vitest).
- Settings › AI accounts: the same badge per account (`AccountPolicyBadge.svelte`, account-row slot `components/accounts/slots.ts`, `ACCOUNT_ROW_BADGES`), for the account in any folder.
- Mode menu (`OptionChips.svelte`, `autoPolicy`): Auto disabled with "Turned off by policy"; a chat whose stored mode is Auto shows Manual.
- Cards (`cards/model.ts` `optionGroups(request, { rulesOff })`): options that save rules left out, with "Options that save rules are turned off by policy."
- Refusal card: `policyVersionBlocked` → "Blocked by your organization's policy", no action.

## fake-claude and fixtures

- Rust: temporary managed folders and a `FakeRegistry` in `policy.rs` tests; the runtime-tests harness points `AdapterConfig.policy` at `<tmp>\managed` with no registry (`Harness::managed_dir`). Tests never read the real registry or `C:\Program Files`; `AdapterConfig::new` reads no managed sources, only the app sets `PolicyConfig::system()`.
- fake-claude needs no scenario: the policy is Monolith's own reading; the CLI's refusal texts are V1's (Q5).
- Dev mocks (`?devMocks=`): `policy` (managed `disableAutoMode`, `allowManagedPermissionRulesOnly`, `allowedMcpServers` in a drop-in, `managed-mcp.json`; the Work account's own `permissions.disableBypassPermissionsMode`), `policy-unknown` (`policyHelper` and an over-cap HKLM value), `policy-blocked` (`requiredMaximumVersion`, starts refused). Snapshot scenarios: `policy-badge`, `policy-mode-menu`, `policy-home-mode-menu`, `policy-card`, `policy-account`, `policy-unknown`, `policy-blocked`.

## Open questions

- Which keys the CLI reads "from every admin source" under first-wins (SET-40) is undocumented; the reader applies first-wins to all of them.
- Whether `allowedMcpServers` / `deniedMcpServers` and `disableBrowserExternalNavigation` count from non-managed scopes; read as managed-only for now.
- Whether a mid-session policy change (server-managed polled hourly, MDM re-checked every 30 min) should end or warn a running chat; today the next launch picks it up and the badge follows within seconds.
- Nothing of a policy is stored with a profile; key names and effects persist in the `policyViewChanged` events.
