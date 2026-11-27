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

## Review round

Fifteen findings of the independent review (two of them twice), each checked against the code, the scenes and the pictures; all fixed, none rejected.

| Finding | What was done |
|---|---|
| The Log never drew lines that arrived while it showed; Problems, Copy and the follow at the bottom used the list of the moment it opened (2 findings) | `SessionContext.log` gives a new array per added line (the projector's list stays one); the follow runs on every change of the lines, also at the 2,000 cap. DOM test pushes events into a mounted Log: rows, Problems, Copy, the follow and a user who scrolled up. Scene `ctx-log-live`. |
| A sign-in that ended in "reconnected" hid the detail's left button for good | The sign-in is over with the reconnect (the phase is gone): the detail shows the server as the reconnect's `mcp_status` reported it, with Reconnect or Sign in. While the reconnect runs the left button is busy. `mcpReconnected` carries the reconnect's `nextInMs`; the open panel follows a server still pending (`onSignInReconnected` in `trackContextReads`). Store and DOM tests of the whole sequence. |
| After Start (no init before the first message) every group spun "Reading", Plugins never listed | A group reads while the process starts or the panel's own read for it is on its way (`viewing` in the extensions and usage stores); then its empty words where its sources told something (init, `mcp_status`, the context report, the catalog), else "Not reported yet". Render test for running, ready, no init; mock flag `ctx-no-init`, scene `ctx-woken`. |
| "Claude Code did not answer" + Try again unreachable: view reads dropped the CLI's refusal | `view_reads` returns the kinds asked and those not answered with why (`session_usage_view`'s `failed`), `mcp_view` returns the error. A refused read still counts for the turn; Try again (`again: true`, an `opened` MCP read) asks once more (`ViewLedger::again`). Runtime tests `a_refused_context_read_is_reported_and_only_try_again_asks_once_more`, `a_refused_view_read_is_the_views_error`; store and render tests; mock flag `usage-refuse`, scene `ctx-usage-refused`. |
| A plugin that only failed by its name offered a choice the core refuses; a loaded plugin with an error by name was listed twice (2 findings) | Rows match by id, or by name where one has none; an id is kept only when the core takes it (`isPluginId`); without one the detail offers no choice (Reload stays). The mocks' init plugins carry the adapter's `id` and `marketplace`. Model tests for both shapes. |
| `wake` had no runtime test | `wake_starts_the_chat_without_a_message` and `a_refused_wake_says_why` (`launch.rs`): no user line, the launch's reads follow, a second Start starts nothing, the idle exit still ends it, a later Start is a new process, signed out says why and holds nothing. |
| Keyboard trap in the sign-in console | Cancel while its CLI runs, Close once it ended (then focused); Esc is the dialog's (`windowKey` of the terminal controller) and ends the sign-in. A 0 closes the console with the reconnect; closing after a 0 ends the sign-in. Controller test for the key, DOM tests for Cancel, Esc from the console, Close and the reconnect. |
| The share bars of Usage turned amber from 80 % | `tone="muted"` for "Where it goes" and "Tokens by model"; render test. |
| The Compact focus grew past the dialog | `maxHeight` 180 px: it scrolls in itself. |
| Hooks showed no error when the files were not read and runs were shown | Its error row and Try again stand under the runs (`stateRow`, as Skills and Plugins). Render test. |
| The Log card stood 2 px low | The sticky band takes no room (`-mb-0.5`); checked on `ref:ctxl` in both themes: the card's top line at the picture's row. |
| The focus fell to the body after Turn off here (Server, Skill, Plugin) | The pressed button is busy (keeps the focus), the other disabled; then the focus goes to what took its place, else the row (`refocus.ts`). DOM test of Turn off here with the row moving last. |
| A failure's Why was cut to one line | `KeyValue.wrap` for the Why rows of servers, hooks and plugins. |

### Main merged again (CT-3, GP-2)

- CT-3 and this branch both built the own-setup question: one store stays (CT-3's `OwnSetupStore`, with this branch's `run` for the core's `ownSetupConfirm`; one answer per account and run, whichever asked; test), one dialog (CT-3's words `tools.ownSetup.*`; this branch's `ownSetup.*` words gone), one entry in `APP_DIALOGS`. The session store takes it through its hooks.
- Both built `ToolScope`: CT-3's (`monolith-core/tools.rs`) stays, with a `plugin` kind and `ToolScope::of` and `::plugin` for the Context panel's layers. The panel's unreadable file is `ContextFileProblem` (it names the file as shown, with no `SettingsPlace`: the chat's folder may be a worktree's), beside CT-3's addressable `FileProblem`.
- W3-07's permissions view, its reads and `structured_permissions.rs` go as CT-3 removed them; `ui-debt.json` 169. Bindings regenerated.
- Then BR-3 landed and was merged too (`ui-debt.json` 164): `check.ps1 -Fast` 8 passed, 0 failed, 0 skipped; vitest 183 files, 2,362 tests; `cargo test -p monolith-desktop` 564 passed; script tests 79.

### Checks of the round

- On the merge: `check.ps1 -Fast` 8 passed, 0 failed, 0 skipped; `pnpm -C apps/desktop exec vitest run` 180 files, 2,305 tests; `node --test scripts/*.test.mjs` 79; `cargo test -p monolith-core -p monolith-adapter-claude -p monolith-desktop` 996 passed; `cargo clippy -D warnings` of those, runtime-tests and fake-claude.
- Runtime tests `launch`, `structured_usage`, `structured_extensions` before the merge; after it `cargo test -p runtime-tests -p fake-claude --no-fail-fast`: 32 binaries, 320 passed. CT-3's `settings_rules` counted a launch as `initialize` and `get_settings`; it now takes CT-1's launch reads as the launch's own (commit 5e495cea).
- Scenes over a dev build (`--launch=build`): `ctx-log-live`, `ctx-woken`, `ctx-usage-refused`, `ctx-usage-high`, `ctx-files-fail`, `ctx-signin-done`, `ctx-signin-console`, `ctx-turn-off`, `ctx-plugin`, `ctx-compact`, `ctx-demo`, `ref:ctx`, `ref:ctxu`, `ref:ctxe`, `ref:ctxl`, `ref-light:ctxl`; after the merge `ctx-own-setup`, `ctx-problem`, `ctx-files-fail`, `ctx-plugin`, `ctx-woken`, `ctx-log-live`, `ctx-usage-refused`, `ref:ctx`, `ref-light:ctxm`, `ref:ctxl`, `ref:sperm`; all passed their checks and sizes, looked at.

### Deviations of the round

- A plugin known only by its name offers no "Turn off here": its marketplace id is not reported anywhere but in a path of the CLI's cache, which is not read for it.
- After a sign-in in the console whose dialog was closed before the reconnect answered, the follow-up read of a server still pending is not scheduled (the reconnect's word reaches only the console's view); the next open, focus or turn reads again.

## Landing on main 92f5076 (GT-2, FE-1, SH-3, SH-4)

Main moved three times while the gate ran; each landing was merged and checked.

- GT-2, merge `540eb10e`. Conflicts: the panel registry takes GT-2's `GitTab` and `git/panel/ChangesPanel` beside this branch's `ContextView` and `contextMark`; the panel words keep neither side's deleted keys (Usage, Folders, Extensions here; `changes.*` there); the mock areas take `context` beside GT-2's renamed `git`; `ui/index` exports `copied` with its `Copied` type. Full `check.ps1`: 11 PASS, cargo-test FAIL on `monolith-browser` live tests under load (below); `cargo test --workspace --no-fail-fast` then passed every binary, and `check.ps1 -Only cargo-test` passed.
- FE-1, merge `455407a0`. Conflicts: the registry takes FE-1's `FileTab` without the old workspace tabs; the mock areas take `context` beside FE-1's `fileGit`; the live scene of a definition waits for FE-1's `[data-file-edit]`. FE-1 replaced `openTarget` with `openFile`: the Loaded tab's file rows open through it (`e585ce99`), as a preview tab as before. Full `check.ps1`: 10 PASS; js-test failed this branch's "Esc in the console ends it too": the sign-in dialog loads its terminal as a module of its own, which under the gate's load took longer than one settle. The console's tests now wait until the terminal attached and for its text box, up to 5 s (`fe0b4288`); three runs alone and `-Only js-test` passed. cargo-test failed on browser live tests again (below); `--no-fail-fast` failed only one of them, `-Only cargo-test` passed.
- SH-3, merge `8bca8799`. Conflicts: the desktop crate has `chats_search` beside `context`; the window's dialogs take SH-3's `SearchDialog` and this branch's `context/CompactDialog`; the C5 scan lists the Context panel's parts and SH-3's shell parts (`FirstSteps`, `Notices`, `ProblemStrip`, `SearchDialog`, `SearchList`) and now expects 39. Full `check.ps1`: 12 PASS in one run (cargo-test 795 s, 2,199 Rust tests; js-test 2,526 and 92; script-test 79).
- SH-4, merge `7898bcdb`. Conflict only in `ui-debt.json`; the terminal controller keeps this branch's `windowKey` beside SH-4's ended process and removed find. The program stopped before its gate ran; main then brought only `docs/STATUS.md` (merges `5457a548`, `166fce70`, main at `5314e26a`).
- Full `check.ps1` on `166fce70`: 11 PASS; cargo-test FAIL on GT-1's `a_checkouts_changes_come_by_side_with_their_lines`: under load the `for-each-ref --contains` read passed its 2 s limit, which reads as pushed on purpose (the safe side), so the commit's Undo was off as `pushed`; three runs alone passed (js-test 2,549 and 92, script-test 79). Two runs of `-Only cargo-test` then failed on the browser live tests of the list below; between them `cargo test --workspace --no-fail-fast` found the test programs of every crate after `monolith-browser` deleted from `target\debug\deps` from outside the run (every slot's older `.exe` and `.pdb` were gone at the same time; the next build relinked them), and passed every one it could start. The third `-Only cargo-test` passed (885 s, 2,212 Rust tests).
- `ui-debt.json` after each: 139, 131, 128, 125. `bindings.ts` regenerated each time; no store migration or ADR on either side of any merge.
- Load flakes, recorded and not changed (CPU at 82-99 % on the shared machine): `monolith-browser` live tests of the family DS-3, BP-1, BR-2, GP-1 and CT-3 list. `stopping_an_identity_ends_what_is_being_opened` and `a_clear_has_the_folder_alone` (its files not free in time), `tabs_navigate_hide_and_stop` (a browser process alive after 15 s), `choices_reach_what_is_being_opened` and `identities_are_apart_and_wiped_at_exit` (`Os("0x800700AA")`, the folder busy), `the_browser_ends_with_a_crashed_app` (the sweep's folder still busy). Each passed alone three times; in the last round `identities_are_apart_and_wiped_at_exit` also failed alone twice in six runs (`Os("0x800700AA")` at its first open, in a fresh folder, with CPU at 100 %), so the runtime's busy answer is not only a folder still held. This branch does not touch `monolith-browser`.

## Landing on main 846ee2e

CT-4 merged this branch at `04456ed1` (its merge `b4e9f135`) and landed with it (`57b978c0`), so main already held every commit of this branch. `git merge main` was a fast-forward to `846ee2e1`: no conflicts, nothing uncommitted, `bindings.ts` as main has it, store migrations `0001` and `0003` to `0008` and the ADR numbers without a double.

- Full `check.ps1` on `846ee2e1`: 12 passed, 0 failed, 0 skipped in 873 s (cargo-test 576 s, 2,420 Rust tests; js-test 3,076 in 253 files and the viewers' 93; script-test 79; plugin-validate with claude 2.1.331).
