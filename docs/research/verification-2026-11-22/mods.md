## Plugins and the mod API

This area has 84 claims: 45 confirmed, 26 new facts, 7 partially confirmed, 1 changed, 2 not found, 2 that need a CLI run and 1 that needs a spike. The mod API the bridge relies on matches the brief. The events, the allowed calls, the absence cases the brief names, `claude plugin validate` and the test harness all exist as described, and the >= 2.1.327 gate covers every version the bridge needs. The corrections are about mechanisms the brief never mentions, and several of them touch hard constraints:
- Claude-written mods and `--plugin-dir` code hot-load into a running session.
- `http.fetch` hooks can see Claude Code's own model traffic.
- `userConfig` secrets land in `.credentials.json`.
- A repository setting or an organization policy mod can remove the bridge.
- `register.js` is placed in the wrong directory.

The allow and never lists also need to make the allowlist the rule that is enforced, and the validate check has to parse more of the output.

### Deltas

#### §0.6 Skills

- **[high] §0.6** (MOD-02) - The built-in `plugin-authoring` workflow ('make a mod') writes the mod into the session's own mods folder, `~/.claude/dev-mods/<session-id>/<mod>/` (or `dev-mods/` under `CLAUDE_CONFIG_DIR`). That folder is a protected path. The workflow then offers to hot-load the mod into the same running session. Permission mode decides what happens:
  - `default` and `acceptEdits` ask for each file.
  - `auto` sends each write to the classifier.
  - `bypassPermissions` allows the writes.
  - `auto` and bypass can also turn hot reload on without asking, and the mod loads at turn end. Since 2.1.321 this happens even under managed `allowUnsandboxedCommands: false` or `allowManagedDomainsOnly`.

  'Not now' only postpones loading. The files stay and load when that session next starts or resumes. Deleting the directory is the only documented way to stop it.

  Add the mechanism to §0.6, with these rules:
  - Use the skill as reference only.
  - Never ask the lead session to make, write or hot-load a mod.
  - Deny every `dev-mods/` write prompt.
  - If a mod directory gets written anyway, do not resume that session, and ask the user before deleting the directory (it is under `%USERPROFILE%\.claude`).
  - Write the template only in the repo.
  - Check it with `claude plugin validate` and `claude plugin test` through `scripts/clean-env.ps1 -ProfileId <dev-id>`.
  - Load it only with `--plugin-dir` in dev-profile sessions, pointed at a fixed copy because that directory is hot-reloaded.

  Evidence: `pages/plugins__mods__create.md:22,28,32,41,62,64,246`, `pages/permission-modes.md:763,765,796`, `external/changelog-2.1.300-2.1.330.md:838,1510`.

#### §A.1 Per-process injection

- **[high] §A.1** (MOD-09; the same point appears in MOD-70) - `modules` paths resolve relative to `hooks/hooks.json`, and every documented layout puts the module at `hooks/register.js`. The brief lists `register.js` next to items given relative to the plugin root, so read literally it sits at `<runtime>\plugin\register.js`. There `"modules": ["./register.js"]` does not find it, and the mod does not load. A `../` path in `modules` is undocumented. Change the bullet to `hooks/register.js` (the `modules` path resolves relative to `hooks/hooks.json`) and keep `"modules": ["./register.js"]`. Evidence: `pages/plugins__mods__reference.md:22,23`, `pages/plugins__mods__create.md:128,143`.
- **[high] §A.1** (MOD-60) - A `--plugin-dir` plugin has the id `<manifest name>@inline`. It is on unless `"<name>@inline": false` appears in a settings file, and any settings file counts, including a repository's `.claude/settings.json` or `.claude/settings.local.json`. No trust gate is documented for `enabledPlugins`. Once disabled, the copy stops shadowing a same-named marketplace or skills-directory plugin. Sources merge per id, with precedence `--add-dir` < user < project < local < flag (`--settings`) < managed.

  Changes:
  - Add `"enabledPlugins": {"<bridge-manifest-name>@inline": true}` to the per-session `--settings`, for the same reason as the existing `disableAllHooks: false`.
  - Give the manifest a distinctive name.
  - A managed `true` or `false` for any id whose name part equals that name makes the CLI ignore the `--plugin-dir` copy (`plugin is locked by managed settings`). Detect that line and degrade.

  Evidence: `pages/plugins__loading.md:53,57,165,166,168,425,445`, `pages/settings.md:295`.
- **[high] §A.1, §A.10** (MOD-61) - On v2.1.326+, a policy mod in `prependPlugins` can return `{ refuse }` from `plugin.register`, directly or through a fail-closed `.catch` fallback. That keeps out the whole plugin, including its `hooks/hooks.json` hooks and its MCP servers. Returning `provides.modules: []` drops only the module, and `allowManagedModsOnly` and `disableAllHooks` stop only the mod. `plugin.register` also fires for plugins that have no module. So splitting the plugin protects only against policies aimed at the mod's events or calls; a blanket refusal of user-tier plugins removes both halves.

  Changes:
  - Generate two `--plugin-dir` plugins (the flag can be repeated) with distinct names unique to Dardanus.
  - The hooks-only plugin holds the HTTP hooks, the exec-form `SessionStart`/`Setup` relay and the optional `.mcp.json`.
  - The mod-only plugin holds `modules` plus `hooks/register.js`.
  - Add an §A.10 row for an organization policy mod (v2.1.326+), detected by `refused by <policy-mod>:` or `hooks module left out by <policy-mod>` in the debug log. On a blanket refusal, fall back to terminal-only mode.
  - Do not claim that a module load error also drops the `hooks.json` hooks; that is undocumented.

  Evidence: `pages/plugins__mods__admin.md:438,477`, `pages/plugins__mods__reference.md:195,471`, `pages/plugins__mods__overview.md:110`.
- **[medium] §A.1, §12.7, §3.6** (MOD-07) - `claude plugin validate` fails a name that starts with `claude-`, `anthropic-`, `anthropics-` or `cc-plugin-`. It warns when `claude` appears as a whole word, when the name is not kebab-case, and when `version`, `description` or `author` is missing; `--strict` turns these warnings into failures. Generate `plugin.json` with an explicit name such as `dardanus-bridge`, plus `version`, `description` and `author.name`. Consider renaming `plugins/claude-bridge/` to `plugins/bridge/`, so that falling back to the directory name cannot hit the error. Evidence: `pages/plugins__manifest-reference.md:111,174,177`.
- **[medium] §A.1, §6.4** (MOD-71) - In interactive `--plugin-dir` sessions the CLI writes TypeScript declarations into the plugin's `.claude-plugin/types/`. It also adds a `tsconfig.json` at the root if there is none. Since 2.1.295 this does not happen in `-p` or SDK runs. The runtime-dir sweep and the 'runtime files contain no tokens' test must expect these files. Evidence: `pages/plugins__mods__create.md:266,276`, `external/changelog-2.1.260-2.1.299.md:352`.
- **[medium] §A.1 (task item 12)** (MOD-19, not found) - The docs describe no load-time consent prompt for a `--plugin-dir` plugin or mod:
  - in an untrusted folder, no mod loads until the trust prompt is answered;
  - the `userConfig` dialog is not shown for `--plugin-dir`;
  - `/plugin` shows a line such as `1 mod active · <name>`.

  Record this and confirm in S2 that the TUI shows no prompt. Evidence: `pages/plugins__mods__admin.md:102`, `pages/plugins__create.md:281`, `pages/plugins__mods__overview.md:120`.
- **[low] §A.1** (MOD-68) - Hook `command`/`args` get `${CLAUDE_PLUGIN_ROOT}`, `${CLAUDE_PLUGIN_DATA}` (which creates `<config>/plugins/data/<id>/` on first reference) and `${CLAUDE_PROJECT_DIR}`. On Windows, substituted paths keep backslashes only in exec-form and PowerShell hooks. Keep exec-form hooks with absolute relay paths, and never reference `${CLAUDE_PLUGIN_DATA}`. Evidence: `pages/plugins__manifest-reference.md:569,606`, `pages/plugins__loading.md:258`.
- **[low] §A.1** (MOD-79) - The `engines` field in `plugin.json` (`{"claude-code": "<semver range>"}`, v2.1.323+) makes a CLI outside the range skip the whole plugin, the mod and the `hooks.json` hooks alike. A range that cannot be parsed is ignored and validate reports an error. `network.hosts` (v2.1.328+) neither allows nor blocks hosts. Optional changes:
  - Omit `engines`, or set only a lower bound equal to the §A.12 gate (`>=2.1.327`), never an upper bound.
  - Do not rely on `network.hosts`.
  - Spike the `--plugin-dir` behaviour before relying on `engines`.

  Evidence: `external/changelog-2.1.300-2.1.330.md:1117`, `pages/plugins__manifest-reference.md:143,145`, `pages/plugins__troubleshooting.md:1091`.

#### §A.4 The bridge mod

- **[high] §A.4, §3.2, §3.9** (MOD-63) - Every mods API method is also an event that can be hooked. Since v2.1.321 an `http.fetch` hook also receives Claude Code's own requests, model requests included. These are marked by `next.origin` = `{ plugin: 'engine', tier: 'core' }`, and the uncompressed body is in `e.init.body`. The hook can return `next(e)`, `{ deny }` or `{ value }`, and `'*'` matches these events too. Where the built-in guard does not load, any user or `--plugin-dir` mod gets them. That covers Pro/Max `/login`, API keys, cloud providers and `CLAUDE_CODE_OAUTH_TOKEN` on a machine with no managed files.

  The existing allowlist check already rejects such a hook. Changes:
  - Name `http.fetch`, every other API-call event and every wildcard in the Never-hooks list, and record why.
  - Add a unit test that the `hooks:` output contains no `http.fetch` and no `*`.
  - Note that other mods can observe, rewrite or refuse the bridge's own `$.http.fetch` POSTs, so bridge payloads stay untrusted (§3.11).

  Whether `e.init.headers` carries the auth credential is undocumented. Check that only in the fixture harness, never with a real login. Evidence: `pages/plugins__mods__reference.md:214,216,220,226,229`, `pages/plugins__mods__events.md:90`, `pages/plugins__mods__api.md:435`.
- **[high] §A.4** (MOD-62, GAP-MOD-03, GAP-MOD-05) - Every name on the Never-hooks list still exists, but the list is far from complete. The allowed list also lacks `session.start`, which is the documented place to start `$.clock.every` timers.
  - Missing from the Never list, and able to make decisions: `tool.judge` (`{ decision }`, v2.1.326+), `tool.describe`, `tool.run` (`{ deny }`/`{ result }`, v2.1.326+), `prompt.fill`, `prompt.suggest`, `prompt.autocomplete`, `prompt.mention` (v2.1.290+), `command.run`, `command.describe`, `config.set`, `config.describe`, `session.receive`, `session.send`, `agent.offer`, `engine.create`, `telemetry.mark`, and every API-call event.
  - Accept only `next(e)` but are not needed: `prompt.edit` (every keystroke, with a 50 ms budget), `session.attach`/`session.detach`, and `prompt.change` (2.1.300; result shape undocumented).
  - `tool.run` fires for an allowed call just before it runs, after `tool.call`/`tool.check`, so it is the better point for observing that a tool started.

  Changes:
  - Add `session.start`: one unmatched hook that starts the flush timer and returns `next(e)`.
  - Optionally add `tool.run`, observe-only and unit-tested. Whether it covers subagent, MCP and mod-originated calls needs a spike.
  - Never answer `tool.judge` (constraints 4, 9, 11).
  - State that the allowlist is what the check enforces. The check compares base event names, because validate prints matchers inline (e.g. `ui.render{component=Pane}`), and it fails on any wildcard or negated name.
  - Mark the Never list as non-exhaustive and add the events above.

  Evidence: `pages/plugins__mods__reference.md:49,59,60,61,85,86,92,124,152,164,196`, `pages/plugins__mods__api.md:190`, `pages/plugins__mods__events.md:90,98`, `external/changelog-2.1.300-2.1.330.md:2598`.
- **[high] §A.4** (MOD-64) - The reference table lists many methods that are neither allowed nor on the Never-calls list:
  - `$.prompt.fill`/`suggest`/`compose`;
  - `$.model.fork`, which bills the user's plan or key, and `$.model.classify`, which counts in `/cost` since 2.1.325;
  - `$.turn.abort`, `$.session.compact`/`append`/`authorize`, `$.agent.register`/`spawn`/`call`, `$.tool.register`/`check`, `$.command.register`/`run`, `$.config.set` and `$.mcp.connect`;
  - `$.store.*` (one store that every session on the machine shares), `$.state.*`, `$.ui.*`, `$.theme.*`, `$.audio.*`, `$.telemetry.*` and `$.wasm.compile`;
  - `$.prompt.media` and `$.session.identity()`, which are for managed mods only (2.1.299) and are missing from the table. The docs say the table may be incomplete.

  The design already fails on any `calls:` entry that is not allowed, so the gap is in the wording. Changes:
  - Call the Never list illustrative and extend it.
  - Reword the check to fail on anything other than the allowed hooks, the five allowed calls and `DARDANUS_*` env reads.
  - Note that the read-only `$.session.id`, `$.session.cwd`, `$.clock.now` and `$.prompt.read` also fail the check unless they are added.
  - Compare the list with the installed build's types.

  Evidence: `pages/plugins__mods__reference.md:233,243,244,246,251`, `pages/plugins__mods__api.md:92`, `external/changelog-2.1.260-2.1.299.md:6,7`.
- **[high] §A.4, §15** (MOD-25) - `turn.step` fires once per model request, and `e.agentId` is set for a subagent. Per-request data is on the result of `const result = yield* next(e)`, not on the event:
  - `result.usage`: `model`, `input_tokens`, `output_tokens`, `cache_read_input_tokens`, `cache_creation_input_tokens`; may be missing or null;
  - `result.answer`: shape known only from the test-kit stub;
  - `result.serverToolUses`: v2.1.290+.

  `yield* next(e)` forwards the stream but never shows the pieces to the hook; seeing them would mean iterating `next(e)` by hand, which the docs do not show. A `turn.step` hook can also send the request to another model, change the effort, answer without calling the model, or change a result.

  Changes:
  - Rewrite the entry to match, and drop 'streamed response pieces'.
  - In S2 and §15, prove that a hook iterating by hand leaves the pieces, the result and the TUI output unchanged, and measure its overhead. If it does not hold, fall back to `MessageDisplay` plus the transcript tail.
  - Add a template rule with a unit test: never pass a changed `e` to `next`, never answer without calling `next`, never change `result`.

  The 2.1.318 headless fixes for `turn.step` are already inside the >= 2.1.327 gate. Evidence: `pages/plugins__mods__events.md:301,304,311,322,324`, `pages/plugins__mods__reference.md:140`, `pages/plugins__mods__test.md:146,149`, `external/github-CHANGELOG.md:1707,1727,3269`.
- **[high] §A.4, §12.7** (MOD-44, MOD-66) - `claude plugin validate` prints more than `hooks:`, `calls:` and `env reads:`:
  - also `env writes:`, `state reads:` and `state writes:`;
  - one `gating hook without .catch: <event>` line for each hook that can refuse an action;
  - a verdict line;
  - `hooks:` entries can carry `{filter}` and `(default matcher key: ...)` suffixes, and `calls:` entries can carry ` (via fn)`;
  - from v2.1.323, long lists continue on more lines with the same label.

  Exit codes: 0 means passed, with or without warnings; 1 means failed, or a warning under `--strict`; 2 means the validator itself failed, with nothing on stdout. Some failures do not stop a mod from loading.

  `--json` (v2.1.259+) gives `success`, `contents[].gatingHooks` (v2.1.290+), `contents[].modules[]` with `hooks` and `uses` (v2.1.326+), and at the top level `provides` (v2.1.326+), `advice` and `hosts` (v2.1.328+, above the gate). Since 2.1.323, TypeScript modules are type-checked, and the findings fail `--strict`.

  Replace the check bullet:
  - Run `claude plugin validate --strict` on CLI v2.1.323+, with `--json` where available.
  - Fail on a non-zero exit code.
  - Fail on any `hooks:` or `calls:` entry outside the lists, after reading continuation lines and stripping the suffixes.
  - Fail on any `env reads:` name outside `DARDANUS_*`, and on any `env writes:` or `state` line.
  - Treat `gating hook` lines as informational.
  - Check `hosts.named` (127.0.0.1 only) once the gate reaches 2.1.328.
  - Keep the module as plain `.js`.

  Evidence: `pages/plugins__mods__admin.md:172,181,188`, `pages/plugins__mods__create.md:299,305`, `pages/plugins__cli-reference.md:626,675,686,687,691,693`, `external/changelog-2.1.300-2.1.330.md:1118`.
- **[high] §A.4** (MOD-59) - The list of cases where the bridge is absent is incomplete. The bridge mod also does not run in these cases:
  - managed `allowManagedHooksOnly`;
  - Anthropic's remote rollout switch. A stale saved 'off' lasts until restart, and since 2.1.299 a mod that is switched off unloads between turns of an open session. The docs imply, but do not state, that this covers `@inline` mods;
  - a managed `enabledPlugins` entry whose name part equals the bridge's manifest name;
  - `"<name>@inline": false` in any settings file;
  - a policy mod's refusal at `plugin.register` (on v2.1.326+ this keeps out the whole plugin);
  - a guard that cannot read managed settings, because it fails closed;
  - a worker crash traced to the bridge (only the bridge unloads);
  - a module load or `userConfig` validation failure (`hooks module did not load`);
  - `disableSideloadFlags`, where the CLI exits 1.

  A same-named marketplace or skills-directory plugin does not beat the `--plugin-dir` copy. Changes:
  - Replace the absence sentence with the full list.
  - Use a unique manifest name.
  - Put `enabledPlugins` `true` in `--settings` (MOD-60).
  - Keep the `hooks.json` hooks in a plugin separate from the mod (MOD-61).
  - Detect a missing mod at runtime: no mod event after `SessionStart`, or a mod that vanishes mid-session. Then fall back to hooks or terminal-only mode.

  Evidence: `pages/plugins__mods__troubleshoot.md:44,62,63,65,157`, `external/changelog-2.1.260-2.1.299.md:25`, `pages/plugins__loading.md:425,426,445`, `pages/plugins__mods__admin.md:283,438`, `pages/plugins__cli-reference.md:956`.
- **[high] §A.4, §A.10** (MOD-55, MOD-58) - The built-in guard's id is `sec-default@builtin`; `/plugin` and the debug log show it as `cc-plugin-sec-default`.

  When it loads by default:
  - on a machine with managed settings or a `managed-mcp.json` file;
  - in a session on Team/Enterprise `/login` credentials. A `CLAUDE_CODE_OAUTH_TOKEN` session does not count;
  - for API-key, Bedrock, Agent Platform and Foundry users, only through those managed files.

  A managed `prependPlugins` list overrides these defaults: the guard then loads only if the list names it, and `[]` removes it. If server-managed settings deliver a list without the guard, it stays loaded until the server confirms the settings for the session. A `prependPlugins` list in user settings neither adds nor removes it.

  Where the guard loads, a user or `--plugin-dir` mod is affected like this:
  - its hooks never run on `classic.*`, `prompt.compose`/`section`/`context`/`attachment`, `skill.prompt`, `attribution.text`, `telemetry.log` (v2.1.328+), `session.compact` or `settings.read`;
  - a `session.append` hook with no `door` filter still runs, but never gets the `door=attachment`, `door=hook-context` or `door=compaction` rows or a skill's text, and `/plugin` shows no note about that gap;
  - an `http.fetch` hook sees none of Claude Code's own requests;
  - the docs say this list of cases is not exhaustive.

  Of these, only the `session.append` gap affects the bridge. Rewrite the guard bullet with these trigger rules and effects, and add an §A.10 row: with the guard loaded, take compaction from `PreCompact`/`PostCompact` and the rest from the transcript tail (§A.11). Evidence: `pages/plugins__mods__admin.md:58,60,61,63,109,125,127,139,141,143,375`, `pages/plugins__mods__reference.md:220,458`.
- **[high] §A.4, §3.2** (MOD-69) - `register(on, options)` receives the values of the manifest's `userConfig` fields:
  - they are stored as `pluginConfigs["<name>@inline"]` and read only from user or managed settings; whether `--settings` can supply them is undocumented;
  - non-sensitive answers are written to the user's `settings.json` and show in `/config`;
  - sensitive answers go to the macOS Keychain, and elsewhere to `.credentials.json`. On Windows that is the profile's credential file, which §3.2 forbids;
  - if a required option has no value, the module does not load.

  Add to §A.4:
  - The bridge manifest declares no `userConfig`.
  - Every per-session value (token, port, session id) comes only from `DARDANUS_*` through `$.env.get`.
  - Dardanus never runs `claude plugin configure` or `/plugin configure` for the bridge.

  Evidence: `pages/plugins__mods__reference.md:27,456`, `pages/settings-reference.md:4376,4398`, `pages/authentication.md:226,227`, `pages/plugins__mods__troubleshoot.md:95`.
- **[high] §A.4, §3.9, §9.4, Appendix B** (MOD-70) - Claude Code watches a `--plugin-dir` directory and hot-reloads the hooks module when a file in it changes; writes made during a turn load at turn end. `/reload-plugins` also applies edits made on disk. So any write to `<runtime>\plugin\` replaces the fixed observe-only template in a running session.

  `CLAUDE_CODE_PLUGIN_DIR_WATCH` (v2.1.287+):
  - by default, `--plugin-dir` mods reload only in interactive terminal sessions, which includes Dardanus PTY sessions;
  - `0` turns reloading off everywhere, and since 2.1.321 it also stops headless reload of `.claude/skills` mods;
  - whether it covers `dev-mods/` hot reload is undocumented.

  The directory is a protected path: writes are prompted in `default` and `acceptEdits`, sent to the classifier in `auto`, denied in `dontAsk` and allowed in `bypassPermissions`. Deny rules hold in every mode, but not for subprocesses such as a Node or Python script, and the 2.1.299 fix covers only sandboxed shell commands.

  Changes:
  - Note hot reload in §A.4.
  - Add `CLAUDE_CODE_PLUGIN_DIR_WATCH=0` to Appendix B step 3. This also stops reload of the user's own skills-directory mods in Dardanus sessions.
  - Mark the existing §9.4 `runtime/` deny as load-bearing for §3.9, and state that it does not stop subprocesses.
  - Regenerate the plugin dir from the embedded template on every spawn and resume.
  - Hash its files, except `.claude-plugin/types/`, while the session runs and at exit. On a mismatch, warn the user and treat that session's bridge data as untrusted.
  - Do not make the directory read-only until a spike shows how the CLI handles failed type-file writes.

  Evidence: `pages/plugins__mods__create.md:246,262`, `pages/env-vars.md:368`, `pages/permission-modes.md:30,761,763,765,795`, `pages/permissions.md:366`, `external/changelog-2.1.260-2.1.299.md:29`, `pages/plugins__cli-reference.md:907`.
- **[medium] §A.4** (GAP-MOD-01, MOD-30) - The CHANGELOG mentions neither `tool.run` nor `session.stop`. The 2.1.326 line that names `tool.call` is the Code Mode fix for `$.tool.call`/`$.tool.check`. Both events and their v2.1.326 floor come only from the mods reference, where `tool.run` returns `next(e)`, `{ deny: reason }` or `{ result }`. Change the parenthetical to cite plugins/mods/reference#events instead of the CHANGELOG. Evidence: `pages/plugins__mods__reference.md:60`, `external/changelog-2.1.300-2.1.330.md:602,679`.
- **[medium] §A.4** (MOD-24) - Since v2.1.299, `turn.start` also fires for subagents' and teammates' turns, and `e.agentId` is absent on the main loop. `e.turnId` links it to `turn.step` and `turn.complete`. Treat a `turn.start` without `e.agentId` as a main-conversation turn. Evidence: `pages/plugins__mods__events.md:300`, `external/changelog-2.1.260-2.1.299.md:171`.
- **[medium] §A.4** (MOD-47) - The 10 s per-hook limit counts only the hook's own execution:
  - time inside `next()` and inside mods API calls is excluded, except for `$.clock.sleep`;
  - awaiting the hook's own promises does count;
  - `.catch` handlers get 1 s;
  - all `session.end` hooks share the 1.5 s SessionEnd budget.

  Keep 'never await the bridge', but give latency as the reason: an awaited fetch can hold the event for up to 30 s. Also cite the `session.end` budget. Evidence: `pages/plugins__mods__reference.md:407,408`, `pages/plugins__mods__events.md:192`.
- **[medium] §A.4** (MOD-73) - Module-level variables are reset on every reload (a hot reload or `/reload-plugins`), and timers stop. `session.start` runs again after a reload, but not after `/clear`, `/resume` or `/branch`, and Claude Code waits for it before the first prompt. Changes:
  - Start the flush timer in `session.start` and return at once.
  - Tag each batch with a per-load instance id and a sequence number.
  - Treat a reload as a gap and resync from the transcript.

  Evidence: `pages/plugins__mods__troubleshoot.md:348`, `pages/plugins__mods__reference.md:149`, `pages/plugins__mods__api.md:15`.
- **[medium] §A.4, §A.1** (MOD-74) - Mod `session.end` hooks share the SessionEnd budget: 1.5 s, counted from when the settings `SessionEnd` hooks finish. Only a per-hook timeout in a settings file or `CLAUDE_CODE_SESSIONEND_HOOKS_TIMEOUT_MS` can raise it. Do not depend on a final flush: flush small batches often and recover the tail from the transcript after the process exits. Evidence: `pages/plugins__mods__reference.md:410`, `pages/hooks.md:3712`.
- **[medium] §A.4** (MOD-38) - `$.env.get` needs a string-literal name, so the module cannot scan for every `DARDANUS_*` variable by prefix. Validate names each variable on the `env reads:` line, and `mock.env` stands in for it in tests. Read each variable by its literal name (e.g. `$.env.get('DARDANUS_BRIDGE_TOKEN')`) and have the check allow exactly those names. Evidence: `pages/plugins__mods__api.md:422`, `pages/plugins__mods__admin.md:188`, `pages/plugins__mods__test.md:113`.
- **[medium] §A.4** (MOD-21) - The loader statically analyses the hooks module and refuses one it cannot read. The rules:
  - write every call in full as `$.namespace.method`;
  - pass `$` only to functions declared at the top level of the same file;
  - never destructure or alias `$`;
  - write event names as string literals, with no loops over names;
  - register each event only once per matcher;
  - import only relative files inside the plugin, or the bare `claude-code`;
  - no dynamic `import()`, and ES modules only.

  Add these rules to the template lint, or rely on validate failing. Evidence: `pages/plugins__mods__create.md:305,306,308`, `pages/plugins__mods__events.md:92`, `pages/plugins__mods__admin.md:179`.
- **[medium] §A.4, §8.5** (MOD-65) - Some read-only methods exist outside the allowlist:
  - `$.agent.list()`: this session's subagents and teammates, each with a status of pending, running, waiting, idle, completed, failed or killed;
  - `$.session.id()`;
  - `$.session.info()` (v2.1.326+);
  - `$.session.model`/`cwd`/`version`.

  Optionally add `$.agent.list()` and `$.session.id()` after an S2 spike, for the live subagent count and for session tagging. Evidence: `pages/plugins__mods__reference.md:242`, `pages/plugins__mods__test.md:190`.
- **[low] §A.4, §4.3** (MOD-72) - Mod load failures, refusals and 'hook skipped' lines show as dim lines in the interactive TUI transcript (stderr in `-p` runs). The debug log records `hooks module <name>@inline loaded (...)`. Expect bridge errors in the terminal pane; the mirror may show them as Claude Code's own lines. Evidence: `pages/plugins__mods__troubleshoot.md:17,19,424`.

#### §A.10 Managed policy

- **[medium] §A.10** (MOD-76) - The guard reads its options only from managed `pluginConfigs["cc-plugin-sec-default@builtin"].options`; copies in user, project, local or `--settings` files are ignored. A second option, `allowModsToOverrideDenyRules`, lets user mods approve calls that deny rules would block. The guard fails closed if it cannot read managed settings. Detect `allowManagedModsOnly` at that exact managed path, and add `allowModsToOverrideDenyRules`, `prependPlugins` and `appendPlugins` to the managed-key list (key names only). Evidence: `pages/plugins__mods__admin.md:26,276,280,283`.
- **[medium] §A.10, §A.12** (MOD-75) - Load status can be checked without starting a session:
  - `claude --plugin-dir <dir> plugin list --json` reports `<name>@inline` with scope `session` and its load status or error;
  - `plugin details <name>` prints a component inventory;
  - `claude plugin test`, run in a directory that holds no mod, reports whether mods can load at all. It does not report `allowManagedModsOnly`.

  Optionally use these on demand to diagnose a missing bridge per profile, but never on every spawn, since each one starts the full CLI. Evidence: `pages/plugins__cli-reference.md:952`, `pages/plugins__security.md:103`, `pages/plugins__mods__troubleshoot.md:32`.

#### §A.12 Version gates

- **[low] §A.12** (MOD-78) - Before 2.1.327, Code Mode refused to start when an installed mod hooked tool calls, as the bridge's `tool.call` hook does. 2.1.329 also fixed mods that list only some tools silently turning Code Mode off. The >= 2.1.327 gate already avoids the first problem, so the brief needs no change. Evidence: `external/changelog-2.1.300-2.1.330.md:581`.

#### §12.7 Dev loop

- **[medium] §12.7** (MOD-67) - `claude plugin test` needs no session, sign-in or network, and exits 1 when a test fails. It also exits 1, with a line starting `claude plugin test: hooks modules are turned off`, when mods cannot load in the calling shell: user `disableAllHooks`, a policy or the rollout switch. Each test gets 5 s unless it sets `timeoutMs`. Changes:
  - Add `claude plugin test <bridge source dir>` to `scripts/check.ps1`, under the same condition that an at-gate CLI is available.
  - Run it and validate through `scripts/clean-env.ps1` with a dev `CLAUDE_CONFIG_DIR`.
  - Report 'turned off' as skipped, not as a failure.

  Evidence: `pages/plugins__cli-reference.md:601`, `pages/plugins__mods__test.md:55`.

### Needs CLI or spike

- MOD-37 (needs_spike, high, §A.4) - `$.http.fetch` is documented only as working over http/https. WebFetch refuses `localhost` and hostnames without a dot; whether `$.http.fetch` shares that check, or whether the guard restricts it, is undocumented. S2: POST from the mod to `http://127.0.0.1:<port>` with the bearer header, with and without the guard loaded.
- MOD-45 (needs_cli, medium, §A.4) - The exact rendering of the `env reads:` line and the field names of `--json` `modules[].uses` are undocumented. S2: record `claude plugin validate --json` for the bridge template on an at-gate CLI and pin the parser to that output.
- MOD-77 (needs_cli, medium, §A.4, §10.2 B2) - The pages describe the CLI 'as of v2.1.290'. They leave out:
  - the payloads of `session.measure`, `session.stop` and `tool.run`;
  - the full list of `session.append` doors;
  - the piece kinds `turn.step` yields;
  - the fields of `prompt.submit` and `agent.spawn`.

  The per-version `.claude-plugin/types/claude-code/index.d.ts` is the authoritative source. S2: after U1, the user starts one interactive `claude --plugin-dir <bridge>` in a dev profile; no agent scripts that session. Then pin the event fields from `index.d.ts`.

Spike checks named inside the deltas (all S2):
- A hand-iterated `turn.step` hook leaves the pieces, the result and the TUI unchanged; measure its overhead (MOD-25).
- `tool.run` covers subagent, MCP and mod-originated calls (GAP-MOD-03).
- Engine `http.fetch` events expose auth headers or not; fixture harness only, never a real login (MOD-63).
- The CLI tolerates a read-only plugin dir; `CLAUDE_CODE_PLUGIN_DIR_WATCH=0` stops the type writes and covers `dev-mods/` reload (MOD-70, MOD-71).
- How the `enabledPlugins` object merges, and that a project `"<name>@inline": false` loses to the `--settings` `true` (MOD-59, MOD-60).
- The TUI shows no consent prompt when a `--plugin-dir` plugin loads (MOD-19).
- A module load error also drops the plugin's `hooks.json` hooks or not; only if it matters (MOD-61).
- How useful `$.agent.list()` and `$.session.id()` are (MOD-65).
- `engines` applies to `--plugin-dir` plugins; only before relying on it (MOD-79).
- `pluginConfigs` can come from `--settings`; optional, since the bridge does not need it (MOD-69).

### Confirmed

- §0.6:
  - `plugin-authoring` is the built-in, skill-only plugin `cc-plugin-plugin-authoring`, loaded when the user asks for a mod or by `/plugin-authoring` (MOD-01).
  - A plugin installed from the shell reaches an open session only after `/reload-plugins`, otherwise at the next start (MOD-03).
- §0.6, §A.1:
  - `--plugin-dir` loads a session-only `<name>@inline` plugin in place. The flag is repeatable and takes a directory, a `.zip` or a folder of plugins (v2.1.265+), and the copy replaces a same-named installed plugin.
  - `CLAUDE_CODE_PLUGIN_DIRS` can also come from user `env`, but not from project or local settings (MOD-04).
- §3.9 - Observing means returning `next(e)` unchanged. Every allowed event can also rewrite or answer, and validate does not report what a hook returns, so pass-through can only be enforced with test-kit tests (MOD-05).
- §A.1:
  - A mod needs `.claude-plugin/plugin.json`, whose only required key is `name` (MOD-06).
  - `modules` in `hooks/hooks.json` names one ES module that exports `register(on, options)`. A missing key gives no `hooks:` line (MOD-08).
  - Settings hooks, under a top-level `hooks` wrapper, sit next to `modules` in the same file (MOD-10).
  - `SessionStart` takes only `command` and `mcp_tool` hooks (MOD-11), and its `mcp_tool` hooks are skipped at launch, including with `--continue` and `--resume` (MOD-12).
  - `Setup` takes only `command` (MOD-13).
  - Plugin-hook timeouts do not raise the 1.5 s `SessionEnd` budget (MOD-14).
  - `"disableAllHooks": false` in `--settings` outranks project settings (MOD-15).
  - `terminal_bell` (MOD-16) and `cleanupPeriodDays: 3650` (MOD-17) are valid values.
  - A plugin `.mcp.json` is a standard component, and its tools add to the model input (MOD-18).
- §A.4, §A.12 gates:
  - Mods need CLI v2.1.287 (Desktop 2.1.286), which the >= 2.1.327 gate covers (MOD-20).
  - `tool.run` needs v2.1.326, according to the mods reference (GAP-MOD-02).
- §A.4 hook semantics - Every hook is an async function, except `turn.step` and `process.spawn`, which are generators. `e` is deeply frozen, and a hook that fails before calling `next` fails open (MOD-22).
- §A.4 events:
  - `prompt.submit` (MOD-23).
  - `turn.complete` also carries `durationMs`, `turnId` and `agentId`; `usage` may be null (MOD-26).
  - `session.append` fires for each stored row and carries `door` kinds; `queue` was added in 2.1.299 (MOD-27).
  - `tool.call` fires before the permission check, for subagent and MCP calls too (MOD-28).
  - `tool.run` is a separate v2.1.326 event that fires after the permission decision (MOD-29).
  - `agent.spawn` carries `e.resume = { agentId }` and `e.isTeammate` (MOD-31).
  - `session.end` also fires on `/clear`, `/resume` and `/branch` (MOD-32).
  - `session.stop` (MOD-33, GAP-MOD-04) and `session.measure` (MOD-34) return only `next(e)`; their payloads are undocumented.
- §A.4 calls:
  - `$.http.fetch` limits: 30 s per call, 4 MiB for the request and for the response, at most 5 redirects (MOD-35).
  - `$.http.fetch` is refused where org policy disallows WebFetch, but a WebFetch deny rule or `CLAUDE_CODE_DISABLE_WEB_FETCH` does not stop it (MOD-36).
  - `$.clock.every` returns a timer that can be cancelled; there are no timer globals (MOD-39).
  - The shape of `$.session.usage()` matches; the unit of `resetsAt` is undocumented (MOD-40).
  - `$.session.messages()` is capped at the newest 4,096 entries (MOD-41).
  - The module has no sockets or Node APIs; network access goes only through `$.http.fetch` (MOD-46).
  - `claude plugin test` with `claude-code/testing` supports a pass-through test for each hook (MOD-48).
- §A.4 never lists:
  - Every name on the Never-hooks list exists, with the power the brief describes (MOD-42).
  - Every method on the Never-calls list exists. `$.tool.call` and `$.mcp.call` raise no permission prompt since 2.1.321 (MOD-43).
- §A.4 absence:
  - `--bare` (MOD-49), `--safe-mode` (MOD-50) and `disableAllHooks` (MOD-51).
  - `allowManagedModsOnly`, which leaves the `hooks.json` hooks running (MOD-52).
  - Before workspace trust (MOD-53) and after three worker crashes (MOD-54).
  - The guard skips `classic.*` hooks (MOD-56).
- §12.7 - The command is `claude plugin validate <path> [--strict] [--json]`, with exit codes 0, 1 and 2 (MOD-57).
