# CT-1 Context panel: Loaded, Usage, Log

Branch `task/ct-1`; main merged in after SH-2, DS-3, AS-1, GT-1b, BR-2, GP-1 and BP-1 landed (CT-2's backend half and PT-1 came with main before). Spec: [context-tools.md](../design/redesign/context-tools.md) 2.0 to 2.6, 6.2 to 6.7 and the UI half of CT-2; plan R12, R20.

## What is built

| Part | Where |
|---|---|
| Launch reads (settings, context, MCP watch), quiet; view schedule every 5 s for 60 s | adapter `structured/launch_reads.rs`, `extensions.rs`, ADR 0009 amendment |
| `mcp_status` rows: safe arguments only, `failure`, `connectedAt`, `startedInMs`; known servers | `stream/extensions.rs`, `command_line.rs`, desktop `sessions/servers.rs` |
| Init's plugin ids, skills' and agents' paths, settings sources | `stream/{extensions,usage}.rs`, `structured/init.rs` |
| "Turn off here": choices, restart at the next message (`toolsRestart`), tools epoch; `session_mcp_enable`; Reload | core `extensions.rs`, adapter `choices.rs`, `structured/{choices,restart,bypass}.rs` |
| `session_context_files`, `context_open_file`, `session_wake` | adapter `context_files.rs`, desktop `context.rs`, `sessions/lifecycle.rs` |
| Account's own `disableAllHooks: true` no longer overridden (bug 9.1) | `hooks_config::account_hooks_off`, ADR 0016 note |
| Panel: Loaded (7 groups, details, sign-in in place), Usage, Log | `components/context/*`, `lib/context/{model,usage,log,reads}.ts` |
| Stores | `stores/{context,extensions,ownSetup}.svelte.ts` |
| Mocks and scenes | `dev/mocks/context.ts` (demo and `ref`), `scripts/ui/context.mjs`, `live.mjs` |

Deleted with grep proof: the Extensions tab and its parts, the chip, the summary, the ring, the effort line, the old Usage and Folders tabs, the Session popover, `mcpReads`, `usageReads`, `extensions/reads.ts`, the chat menu's Compact item, `library_reload_chats`, `session_mcp_toggle`, `session_extensions_plugins`, `session_extensions_restart`, their words, mocks and tests.

## How it was checked

- `check.ps1 -Fast`: 8 of 8 (after a prettier fix of the merged Git tab). `pnpm -C apps/desktop test`: 158 files, 2,023 tests. `cargo test` of core, adapter, workspace, desktop (422), fake-claude, runtime-tests: passed (one timing test of `monolith-workspace` search failed once under load, then passed twice).
- Runtime tests: a launch with no pending server writes one `mcp_status`, one that stays pending at most 24 and none after 30 s; five turns with the panel closed write none; "Turn off here" relaunches at the next message with one notice, a busy chat waits; wake; quiet reads keep the idle exit.
- Vitest: the models (states, words, order, safe command line, failure, since and started in, attribution, matchers without regular expressions), the Log projector on a fixture (every row of 2.6, nothing printed kept, 2,000 cap, replay equals live), `ContextReads` (closed panel and Log ask nothing; follow-ups; per turn) and the call-site scans, stores (choices, sign-in phases, own-setup once), renders of each group's loading, empty and error state, no unused `ctx.` word.
- Screenshots over the dev mocks: `ref:ctx`, `ctxm`, `ctxe`, `ctxu`, `ctxl` with sizes, in both themes, compared with the pictures; 27 `ctx-*` states incl. the keyboard walk and the 2,000-row log.
- Live with fake-claude (`FAKE_CLAUDE_MCP=pending`, `CONNECT_MS=2000`; ports 1530, 9303; data root and scratch project deleted after): "since 18:47, started in 2.1 s"; a failed server's reason; `node.exe server.js, 2 arguments` (the secret argument not shown); "Turn off here" read "Off from the next message", survived an app restart ("off", Start offered with what was known) and the next message started the chat without the server; the docs sign-in in place connected it; Usage and Log filled; with the panel closed, five turns wrote five messages and no control request (the stdin capture).

## After the dependencies landed

Main merged in with SH-2, AS-1, GT-1b, BR-2, GP-1 and BP-1 (merge `a727ce5e`).

- Conflicts: the checklist is AS-1's one setting for every account, beside CT-1's tools epochs per account; the launch keeps CT-1's choices (no `plugin list` before a launch, no `runtime_warnings`, no `SkillState`); GP-1's tool environment and its "ends when it may" stand beside the tools restart in `Proc`; `dialogs.ts` has AS-1's `SettingsWindow` and CT-1's `OwnSetup`; the mocks keep SH-2's `ATLAS_SERVERS` and CT-1's `settingsReported` sources; `ui-debt.json` lost both sides' files (178). `bindings.ts` regenerated.
- "Manage tools" opens Settings, Tools on the chat's account (`ui.openSettings('tools', { account })`, spec 2.7), the page AS-1 added; a DOM test clicks it.
- SH-2's follow-up: with `ref`, every atlas chat's Context read answers with the picture's servers its init names (`ATLAS_SERVERS`), the other projects' chats with the one issue tracker of theirs; before, any chat but "Clamp terminal resize" answered with the demo world's six servers.
- Checks after the merge: `check.ps1 -Fast` 8 of 8; `pnpm -C apps/desktop test` 168 files, 2,157 tests (and the viewers' 92); `node --test scripts/*.test.mjs` 79; `cargo test`: core and adapter 388, desktop (529 of its own), fake-claude and runtime-tests 848, all passed. Screenshots `ref:ctx`, `ctxm`, `ctxe`, `ctxu`, `ctxl` in both themes, `ref:work` and `ref:files` (the Context button's amber dot) over a dev build, with sizes, compared with the pictures again.

## Deviations

- No conversion of stored old choices (R20): earlier per-chat switches are not read.
- `ToolScope {kind, label}` with a `plugin` kind, `servers_off` in `ContextFiles`, `PluginInfo.name`, `ContextHook` (the name `HookView` was taken); `session_extensions_reload` takes no argument; `session_mcp_enable` takes `ownSetupConfirmed`.
- Safe arguments stricter than 6.2: positionals only for interpreters and package runners; `cmd /c` read through. The launch's `get_settings` is quiet too.
- Both a bypass and a tools change: one notice (bypass's). UNC paths outside the chat's folders do not open.
- Skills are ordered by name (the picture shows pdf before code-review). A skill's tokens of its list entry only.
- The Log has no app event for a tools change; the files are read again on open, focus and each new process.
- The Log draws more than 200 rows in chunks the browser skips off screen (`content-visibility`), not a windowed list.
- `extensions/model.ts` keeps only what other areas use (`serverRows`, `isConnector`, `sourceKey`, `statusKey`, `serverTone`); its use counters moved to `lib/context/model.ts`.
- The reference chat now has two `search_issues` calls and two skills in its second turn (the pictures' "2 × 0.4 s" and "loaded"); its clock times differ from the pictures'.

## Not verified

- "In a console" and Cancel of the sign-in live (mocks and store tests only); Compact live (store test: exactly `/compact <focus>`).
- The real CLI's `hook_name` order for several handlers of one matcher (spike S1) and whether servers are still pending right after `initialize` (S2).
