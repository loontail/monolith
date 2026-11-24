# Roadmap after the discovery wave

Date: 2026-11-23, revised 2026-11-24 after the lead's review (28 items, mapped in §12). Status: plan for the lead. Wave 1 is running (`task/p3-wave1`); everything below starts at wave 2.

Inputs:
- the 13 reports in this folder (protocol, cli-features, orchestration, extensions, extensions-cli-help, ux-audit, ide, browser, profiles, ux-patterns, bugs-reported, bugs-transport, bugs-chatui);
- the verified findings of the three bug reports (kept items only; `bugs-reported` E9 and `bugs-chatui` CU-19 are not in the kept list, see §11.3);
- `docs/STATUS.md`, `docs/design/chat-structured.md`, ADR 0008, brief §3 and §11, and `docs/research/verification-2026-11-22/amendments.md` where it corrects the brief;
- the lead's review of the first draft (2026-11-24).

Hard constraints are cited as C1-C12 (brief §3, as amended). Finding ids are the reports' own (P = protocol, F = protocol fake-claude rows, S = protocol spec rows, Q = protocol open questions, A-D = cli-features matrix, T = profiles, G = gap rows of orchestration or extensions, BT/CU/E = bug reports).

## 0. Summary

| Wave | Goal | Work packages | Exit |
|---|---|---|---|
| 1 (running) | The user's first eight complaints | W1 | merged, stable fast-forwarded |
| 2 | A correct, testable core and the foundations for parallel work: every remaining verified bug, fake-claude on real 2.1.330 shapes, managed-policy detection, the first real-CLI verification, structured tool results, background-task events, worktree chats, the IDE spikes | W2-00a … W2-14 (17) | all kept bug findings closed or explicitly moved; V1 answered and W1 contradictions fixed forward; policy core in place; gate green; one mid-wave stable fast-forward (point 2A) |
| 3 | See and steer: Activity, notifications and the status bar, loaded extensions and MCP sign-in, bypass in worktree chats, the per-chat account chip, context meter, chat previews, a Permissions view, Branch chat, the browser spike | W3-00 … W3-12, with W3-01, W3-02 and W3-06 split (18) | the user can see and stop running work, is told when a chat needs them, sees what a chat loaded, uses bypass in a worktree chat, picks an account per chat, branches a chat, opens files from the chat |
| 4 | The workspace: editor, review, git, search; the extension library; the browser for the user; continuing a chat in another account | W4-01 … W4-09, with W4-08 split (10) | an agent-focused IDE for code and text; installs through the CLI; a browser pane; account continue after S4 |
| 5 | Agents in the browser with cookie import; rich formats including 3D; code intelligence; rewind | W5-01 … W5-07 (7) | Claude drives the pane on local and approved sites; most file types preview |
| 6 | Durability, navigation and polish | W6-01 … W6-05 (5) | archive pass and import, split view and palette, the remaining parity extras, the remaining policy rows, performance pass |

Decisions that need the user: eight, in §9, each with a proposed default. Everything else is a lead decision (§10).

## 1. Wave 1 boundary (running, not planned here)

Wave 1 scope, as given: model catalog from `initialize.models` (Fable); effort and ultracode through `apply_flag_settings`; `auto` and `dontAsk` modes (no bypass: it needs isolated worktree chats, C7); always-allow with a user-chosen scope selector (a documented deviation from brief §8.4 at the user's request); the Working indicator after approvals (bugs-reported 7, BT-18); live thinking tokens; the sidebar tree (CU-07); a dev raw capture of stream-json; BT-01, BT-02, CU-04, CU-06.

| Finding | In wave 1 | Residual, planned in |
|---|---|---|
| bugs-reported 1 | `auto` (+ `dontAsk`), presumably the Manual label (E6 "lands with item 1") | Auto disabled with its reason under `disableAutoMode`: W2-12; what still reaches `can_use_tool` in auto: V1, fix-forward W2-04; bypass: W3-03; reported-mode display if missing: W2-07a |
| bugs-reported 2 | scope selector and honest labels | no remember options under `allowManagedPermissionRulesOnly`: W2-12; whether the destinations write and stick (Q6): V1, fix-forward W2-06; read-only Permissions view: W3-07 |
| bugs-reported 3, CU-07 | tree indent, persisted expansion, no reorder on open | state counts on collapsed projects and expand-once: W2-07b; worktree glyph W2-11; background-task counts W3-01b; account avatar W3-04; Needs-you group and grouping W6-02 |
| bugs-reported 4, protocol P1 | catalog, Fable, `displayName` | CU-14 parser fallback if missing, the one-time Fable confirmation keyed on alias and ids (L18): W2-07a |
| bugs-reported 5, 6, P4 | live effort and ultracode | the `ultracode` keyword check: V1, fix-forward W2-04; effective effort readback (`get_settings`): W3-05 |
| bugs-reported 7, BT-18, CU-02, P7 | `case 'card'` fix | E7, E8: W2-05; activity line content: W3-01a |
| bugs-reported 8, BR-8, P3 (part) | thinking-token progress | E1 thinking text: W2-04; CU-09 durations if missing: W2-04/W2-05; P9 output counts: W2-04 |
| BT-01 = CU-01 | pending attach channel | BT-03 = CU-03 two-phase replay, both variants, if not part of the fix: W2-03 |
| BT-02 | idle deadline predicate | replaced by the shared close predicate `may_close` (W2-03); BT-14 crons, wakeups and ambient watchers: W2-10 |
| CU-04 | replay end marker, startup pass | none |
| CU-06 | queued prompt placement | BT-09 backend (`queued_turn_count`, `cancel_queued`): W2-04; Send now / Take back: W3-08 |

Lead note on `dontAsk`: B2 amendment §A.13 and verified finding 1 advise against offering it in attended chats. If wave 1 ships it, keep it out of the main list (under "More modes") with the hint "Denies anything that would ask", and never as a default (§10 L1).

Fix-forward. W1 reaches stable before V1 runs and without policy detection. A W1 behaviour that V1 disproves is fixed in the first commits of W2-04 (models, effort, ultracode, modes, thinking, the raw capture) or W2-06 (cards and the scope selector), and listed in `spike-v1.md`. W2-12 is the policy fix-forward for Auto and the remember options; it ships at point 2A.

If a wave-1 merge covers a residual listed above, the owning wave-2 WP drops it and says so in its first commit.

## 2. Working in parallel

### 2.1 Conventions
- One WP = one branch `task/<wp-id>` in its own worktree `E:\workspace\dardanus-wt\<wp-id>`, removed after the merge. Large WPs (L) may be split into tasks by their owner; the split keeps the WP's file areas.
- Sizes: **S** one subsystem, a few files; **M** one subsystem end to end with UI and tests; **L** several subsystems or a new crate; **XL** split before it starts (none is left in this plan).
- **Forking.** A WP forks as soon as its hard dependencies have merged; it rebases on its soft dependencies (marked "rebase" or "soft") before its own merge.
- **Contract first.** A WP pair with a backend and a UI side (for example W2-10 and W3-01a) fixes the event payloads and IPC signatures in its per-area design doc and in `apps/desktop/src/lib/dev/mocks/<area>.ts` before code, so the UI side builds against mocks.
- **fake-claude first.** Every protocol feature gets its fake-claude scenario in the WP that uses it, as its own scenario file (behind a knob when it is not the real default), and a runtime test in its area's runtime-test file, before the real-CLI check.
- **ADR before code** wherever a hard constraint, the brief or a licence is touched (§10). ADR numbers are assigned at merge (wave 1 may take the next free one).
- **Child environment and launch flags.** Only the items D7 approves. The WP that adds one updates the Appendix B poisoned-environment test (`env.rs`, `poisoned_parent_environment_gives_the_exact_child`) or the launch-arguments test in the same commit; env additions merge one at a time.
- **Restarts.** Every action or dialog by which Dardanus restarts or closes a chat's process says "Approvals you gave in this chat will be asked again" (session grants live only in the process, protocol P6; L2 rules out re-applying them; L21).
- **C5 in every note.** No refusal, limit, credits or error note offers or names another account. W2-05 adds the C5 render test and source scan; each WP that adds such a note extends them.
- **Trust before repository code.** Nothing Dardanus starts in a folder (git with hooks, `claude mcp login`, the probe, language servers, dev servers) runs before the folder's Dardanus trust and a click (C10, brief §4.4).
- **Running the app as an agent.** The user's daily app is a debug build (`pnpm dev` from `E:\workspace\dardanus-stable`) whose `DARDANUS_HOME` is `%LOCALAPPDATA%\Dardanus-dev`; `instance.rs` locks per data root, Vite runs with `strictPort` on 1420 (HMR 1421), CDP listens on 9222. So every app an agent runs:
  - uses a per-worktree temporary data root (for example `%TEMP%\dardanus-<wp-id>\`), passed as `DARDANUS_HOME` through `clean-env.ps1` (already allowlisted) and deleted with the worktree;
  - uses its own dev ports through W2-00b's `DARDANUS_DEV_PORT` and `DARDANUS_DEV_CDP_PORT` (the lead hands each owner a range at the wave's kickoff);
  - runs fake-claude only, and never opens the user's data root, profiles or chats;
  - prefers headless checks for UI work (vitest, ui-snapshot against the dev-mock page) over a full app run;
  - stops only processes it started, matched by its own worktree path (never `Get-Process dardanus* | Stop-Process`).
  D8 asks whether the user's daily app should later move to its own root or a release build.
- Every real `claude` run goes through `scripts\clean-env.ps1 -ProfileId <dev-id>` in `%LOCALAPPDATA%\Dardanus-dev\scratch\`, is logged in `docs/research/spikes.md`, and counts against the budget in §8.

### 2.2 Conflict hotspots and how to merge them

| Hotspot | Touched by | Rule |
|---|---|---|
| `apps/desktop/src-tauri/src/ipc.rs` (`collect_commands!`) | almost every WP | commands live in per-area modules (`sessions/tasks.rs`, `worktrees.rs`, `extensions.rs`, `policy.rs`, …); each area has its own comment-fenced block in the list; conflicts are line-level and resolved by keeping both |
| `apps/desktop/src-tauri/src/sessions.rs` (728 lines) | W2-03, W2-07a, W2-10, W3-03, W3-04, W3-07, W3-08, W3-12, W4-09 | W2-00a splits it into `sessions/{mod,attach,options,lifecycle,interactions,tasks}.rs`; later WPs add their own files (`sessions/identity.rs`, `sessions/branch.rs`, `sessions/fork.rs`) |
| `apps/desktop/src/lib/ipc/bindings.ts` | every IPC change | generated, never hand-merged: after a merge run `DARDANUS_UPDATE_BINDINGS=1 cargo test -p dardanus-desktop bindings` in the merge worktree and commit the result; the bindings test fails otherwise |
| `crates/dardanus-core/src/events.rs` (`EventKind`, `is_transient`) | W2-04, W2-09, W2-10, W2-12, W2-13, W3-02a, W3-05, W3-11 | W2-00a reserves the planned variants and turns `is_transient` into a table; later WPs add payload docs; a variant that was not reserved is added by its WP and the bindings are regenerated at merge |
| `crates/dardanus-adapter-claude/src/stream.rs` (1159 lines) | W2-04, W2-05, W2-09, W2-10, W2-13, W3-02a, W3-05 | W2-00a splits it into `stream/{init,assistant,user,system,tasks,result,tools}.rs`; owners per file in each WP's Areas |
| `crates/dardanus-adapter-claude/src/structured.rs` (2088 lines) | W2-03, W2-04, W2-06, W2-10, W3-02a, W3-02b, W3-03, W3-05, W3-07, W3-12, W5-01 | W2-00a splits it into `structured/{lifecycle,control,interactions,init}.rs`; all host-to-CLI requests go through one `ControlClient` |
| `crates/runtime-tests/tests/structured.rs` (602 lines) | every protocol WP | W2-00a splits it into per-area files (`structured_lifecycle.rs`, `structured_stream.rs`, `structured_cards.rs`, `structured_tasks.rs`, …) over a shared `common/` helper module; each WP adds or extends only its area's file |
| `adapter.rs` launch arguments, `FORBIDDEN_FLAGS` | W2-04, W2-06, W2-11, W3-03, W3-12, W4-09, W5-01, W5-07 | each flag gets its own helper and its own unit test; merge in wave order |
| `crates/dardanus-adapter-claude/src/env.rs` (the Appendix B test) | W2-10, W3-01c, W5-07 (each D7 item) | one addition per WP, each updating the poisoned-environment test in the same commit; serial merges |
| `crates/dardanus-adapter-claude/src/policy.rs` | W2-12 (creates), W2-11, W3-03, W3-07, W4-06, W4-07, W4-08a, W5-01, W5-02, W6-04 | W2-12 owns the parser and the key table; later WPs add a row with its test, never a second reader |
| `plugin.rs` `ALLOWED_SETTINGS_KEYS` + `scripts/lib/DardanusDev.psm1` + the allowlist test | W2-00b (two dev-port names), W2-11, W3-07, W3-02b | serial: W2-00b, then W2-11, then W3-07, then W3-02b |
| `trust.rs` fingerprint | W2-08, W2-11, W5-01 | every change re-asks trust once; W2-08 and W2-11 land in the same stable fast-forward so the user sees one re-ask |
| `crates/fake-claude/src/chat.rs` | W2-01 and every protocol WP | W2-00a splits it into `chat/{init,turn,control,scenarios/*}.rs` with a knob registry; one scenario file per WP |
| `crates/dardanus-store/src/migrations/` | W2-03, W2-09, W2-11, W3-08, W3-12, W4-04, W5-02, W5-03, W6-01 | a WP names its file `00NN_<wp-id>_<name>.sql` with a placeholder number; the lead renumbers at merge; migrations of one wave must not depend on each other |
| UI `lib/chat/events.ts` | most UI WPs | W2-00b splits it into `lib/chat/events/<area>.ts` with a parser registry |
| UI `lib/chat/timeline.svelte.ts` | W2-03, W2-13, W2-05, W2-10, W3-01a | merge in that order; Activity keeps its state in its own store (`activity.svelte.ts`) |
| UI `lib/stores/sessions.svelte.ts` | W2-03, W2-06, W2-07a, W2-07b, W2-10, W2-13, W3-01a, W3-02a, W3-04 | W2-00b introduces sub-stores (cards, options, home, activity, extensions) composed by the session store |
| UI `lib/i18n/en.ts` (632 lines) | every UI WP | W2-00b splits it into `lib/i18n/en/<area>.ts`; each WP owns its namespace |
| UI `lib/dev/mocks.ts`, `chatScripts.ts`, `fixtures.ts` | every UI WP | W2-00b splits into `lib/dev/mocks/<area>.ts` with a registry; `scripts/check-dev-mocks.mjs` markers stay valid |
| `components/chat/ChatComposer.svelte`, `ChatHeader.svelte`, `ChatPanel.svelte` | W2-06, W2-07a, W3-01a, W3-01b, W3-02a, W3-02c, W3-03, W3-04, W3-05, W3-06b, W3-08, W3-12, W4-09 | W2-00b adds a composer chip slot list, a header menu item list and a panel tab registry (`PANEL_TABS` in `stores/ui.svelte.ts`); each WP adds its own component and one registration line |
| Sidebar `ChatRow.svelte`, `ProjectRow.svelte` | W1, W2-07b, W2-11, W3-01b, W3-03, W3-04, W3-12, W4-09 | W2-00b adds badge slots (leading avatar, trailing badges, state glyph, project counts) |
| `components/TitleBar.svelte` (124 lines) | W2-12, W3-01b, W3-03, W3-11, W6-02 | W2-00b adds title-bar badge slots |
| `components/SettingsDialog.svelte` and its sections | W2-04, W2-12, W3-01c, W3-04, W3-07, W3-11, W4-06, W4-08b, W5-02, W5-03, W6-02, W6-04 | W2-00b adds a settings-section registry (`SETTINGS_SECTIONS`); each WP adds its own section component and one registration line |
| Card variants (`components/cards/*`) | W2-06, W2-13, W3-01c, W3-07, W4-03, W5-02 | W2-00b adds a card-variant registry keyed by interaction kind |
| `components/AppShell.svelte` (centre layout) | W2-05, W3-06b, W3-11 (status bar slot), W4-02, W4-08b, W6-02 | W3-06b introduces the centre tab strip with a tab-kind registry; later WPs register kinds |
| `tauri.conf.json` CSP, `capabilities/`, `build.rs` | W3-00, W3-06a, W4-01, W4-08a | serial in that order |
| `docs/design/chat-structured.md` §2 table | most protocol WPs | W2-00a creates per-area design docs (`activity.md`, `extensions.md`, `worktrees.md`, `accounts.md`, `policy.md`, `workspace.md`, `browser.md`); new events are documented there |
| `docs/STATUS.md` | every merge | task branches keep progress in their commit messages and design doc; the lead rewrites STATUS at merge |
| `Cargo.lock`, `pnpm-lock.yaml`, `deny.toml`, `scripts/check-npm-licenses.mjs` | WPs adding dependencies | regenerate locks after a merge; licence list changes only in the WP that needs them, with an ADR |

### 2.3 Merge procedure
1. The owner rebases on `main`, runs `scripts\check.ps1` in the task worktree, and reports.
2. The lead merges in the wave's listed order, regenerates bindings and locks, runs the gate on `main`, and updates STATUS.
3. At the end of a wave the lead tells the user, then fast-forwards `E:\workspace\dardanus-stable` (branch `stable`), so merges never restart the user's window mid-wave.
4. Mid-wave fast-forwards (L22): at a named point of a wave's merge order, when the merged set closes a high-severity or lost-work bug and the gate is green on that commit, the lead tells the user and fast-forwards `stable`. Wave 2 has one, point 2A (§3). W2-08 and W2-11 still share one fast-forward so the trust re-ask happens once.

## 3. Wave 2: a correct, testable core and the foundations

Forks: W2-00a and W2-00b fork as soon as W1 merges and run in parallel (disjoint files). W2-02 (V1) starts as soon as D6 allows, in parallel with them. W2-14 (spikes) runs any time. W2-01 forks after W2-00a; every other wave-2 WP forks after both W2-00a and W2-00b merge.

Merge order: W2-00a, W2-00b; batch A: W2-01, W2-12, W2-03, W2-13, then **point 2A** (mid-wave stable fast-forward: CU-05 minimal, BT-03, BT-07, CU-08, CU-13, T10, the W1 policy fix-forward); batch B: W2-09, W2-04, W2-05, W2-06, W2-07a, W2-07b; then W2-08, W2-11, W2-10. W2-02 and W2-14 merge whenever done (spikes, fixtures, one test file and docs only).

### W2-00a Rust seams and the ControlClient · L
- **Goal.** Make the Rust side of waves 2-6 parallel without merge pain. No user-visible change.
- **In.**
  - Split `stream.rs` and `structured.rs` into the modules of §2.2; split `apps/desktop/src-tauri/src/sessions.rs` into `sessions/{mod,attach,options,lifecycle,interactions,tasks}.rs`; split `crates/runtime-tests/tests/structured.rs` into per-area files over a shared helper module; split fake-claude's `chat.rs` into `chat/{init,turn,control,scenarios/*}.rs` with a knob registry.
  - `structured/control.rs`: one `ControlClient` for every host-to-CLI request. Each subtype has a class: `Launch` (`initialize`), `UserAction` (needs a proof value that only IPC handlers for clicks can create), `ReadOnly` (only the triggers and rates of decision D1), and `LaunchConfig` only if D1 part (b) is ever approved (until then the class does not exist). Capability and version gating from init `capabilities`; error replies become `controlRequestRefused`. The internal subtypes of protocol.md §1.8 (`claude_authenticate`, `claude_oauth_*`, `set_cwd`, `submit_feedback`, `remote_control`, …) are not representable. `apply_flag_settings` accepts only `effortLevel`, `ultracode`, `fastMode`, `skillOverrides`, `enabledPlugins`, `agent` (never `permissions`, `env` or `hooks`, cli-features §3.2).
  - Reserve `EventKind` variants for waves 2-3 (task started/updated/ended, task progress, tool progress, tool input progress, session state, MCP status, context usage, session catalog, schedule, permission denied, policy view, CLI version changed) and make `is_transient` a table.
  - Docs: per-area design doc stubs; apply protocol.md S1-S5 to `chat-structured.md` (init per turn after the first message, no `effort` in `-p` init, snake_case wire names, suggestions decide scopes and `session` grants end with the process, §7 items answered by the real chat).
  - Draft ADR "Control requests: classes and when they are sent" (status proposed until D1).
- **Out.** Any feature; the UI seams (W2-00b).
- **User sees.** Nothing.
- **Areas.** `crates/dardanus-adapter-claude/src/{stream,structured}` (split), `crates/dardanus-core/src/events.rs`, `apps/desktop/src-tauri/src/{ipc.rs,sessions.rs → sessions/}`, `crates/runtime-tests/tests/` (split), `crates/fake-claude/src/chat.rs` (split), `docs/design/`, `docs/adr/`.
- **Depends on.** W1 merged.
- **Accept (fake-claude).** Gate green with no test logic changed (moved tests keep their names); `bindings.ts` changes only by the reserved `EventKind` variants (the merge diff shows nothing else); every control request sent today keeps its wire bytes (a golden test over the current sends); a unit test lists every control subtype with its class; state-changing subtypes cannot be built without the proof value (compile-time where possible, else a test); `apply_flag_settings` with `permissions`, `env` or `hooks` is refused; a subtype the init `capabilities` do not offer is refused without a write and emits `controlRequestRefused` (a fake-claude knob). The refusal and gating paths are new behaviour by design; nothing sends them yet.
- **Real CLI.** None.
- **Constraints.** C4 and C11 by construction (classes); C2, C10, C12 (internal subtypes cannot be sent).
- **Risks.** A large mechanical diff right after wave 1: keep moves in their own commits so blame survives; merge before any Rust-side wave-2 branch forks.

### W2-00b UI seams, registries and dev-loop isolation · L
- **Goal.** Make the UI side of waves 2-6 parallel, and let parallel owners run the app without touching the user's app (§2.1). No user-visible change.
- **In.**
  - Split `lib/chat/events.ts` into `lib/chat/events/<area>.ts` with a parser registry, `lib/i18n/en.ts` into `lib/i18n/en/<area>.ts`, and `lib/dev/mocks.ts`, `chatScripts.ts`, `fixtures.ts` into `lib/dev/mocks/<area>.ts` with a registry.
  - Slots and registries: composer chip slots, a header menu item list, the `ChatPanel` tab registry, sidebar badge slots (leading avatar, trailing badges, state glyph, project counts), title-bar badge slots, a settings-section registry, a card-variant registry; session sub-stores (cards, options, home, activity, extensions) behind the current store API.
  - Dev-loop isolation: `DARDANUS_DEV_PORT` (the Vite port, HMR on the next port, the Tauri `devUrl` through `tauri dev --config`), `DARDANUS_DEV_CDP_PORT` (debug builds only, still 127.0.0.1) and `ui-snapshot.mjs --port`; both names added to the clean-env allowlist in `DardanusDev.psm1`; defaults unchanged, so the user's app keeps 1420, 1421 and 9222. The lead updates CLAUDE.md's dev-loop section at merge.
- **Out.** Any feature.
- **User sees.** Nothing.
- **Areas.** `apps/desktop/src/lib/{chat/events.ts,i18n/en.ts,dev/mocks.ts,dev/chatScripts.ts,dev/fixtures.ts,stores/ui.svelte.ts,stores/sessions.svelte.ts}`, `components/chat/{ChatPanel,ChatComposer,ChatHeader}.svelte`, `components/{ChatRow,ProjectRow,TitleBar,SettingsDialog}.svelte`, `components/cards/` (registry), `apps/desktop/vite.config.ts`, `apps/desktop/src-tauri/src/{lib.rs,webview_env.rs}` (CDP port only), `scripts/{ui-snapshot.mjs,check-dev-mocks.mjs}`, `scripts/lib/DardanusDev.psm1` (two names).
- **Depends on.** W1 merged.
- **Accept (vitest and ui-snapshot).** Gate green with no test logic changed; `check-dev-mocks.mjs` passes; each slot and registry has a vitest; ui-snapshot scenarios match before and after; two dev apps with different data roots and ports run side by side with fake-claude (the owner's manual check, recorded in the merge report); clean-env refuses a port name outside the allowlist.
- **Real CLI.** None.
- **Constraints.** Brief §9.6 (CDP only in debug builds, only on 127.0.0.1); C4.
- **Risks.** Reactivity regressions in sub-stores: keep the public store API and its tests.

### W2-01 fake-claude speaks 2.1.330 by default · M
- **Goal.** Tests run against the real default shapes (BT-17, protocol F1-F11).
- **In.** Init after every user message (F1); empty thinking plus `system/thinking_tokens` (F2); `command_lifecycle` (F3); the 22 capabilities including `interrupt_cancel_queued_v1` and `msg_lifecycle_v1` (F4); `initialize` with full `models` (`supportedEffortLevels`, `supportsAutoMode`, …), `agents`, output styles, `fast_mode_state`, `account.subscriptionType` from `FAKE_CLAUDE_PLAN`, the wrapper's `pending_*` arrays (F5); `can_use_tool` with `title`, `display_name`, `description`, `decision_reason_type`, `blocked_path`, `agent_id`, `matched_ask_rule`, `requires_user_interaction` (F6); interrupt honouring `cancel_queued`, the `aborted: true` partial and the receipt (F7); result `terminal_reason`, `queued_turn_count`, `user_message_uuid(s)`, `modelUsage`, `output_tokens_details` (F8); `rate_limit_event`, `system/status requesting`, `tool_progress`, `session_state_changed` with the env (F9); the transcript written at the first user message (F10, BT-07); tools without `TodoWrite`, the subagent tool `Task` in init and `Agent` in `tool_use` (F11); `message_delta.usage`. Shapes come from protocol.md's citations and the cached docs; V1's fixtures refine them through W2-02's conformance test. Today's behaviour stays behind knobs.
- **Out.** Knob scenarios for later features: each moves into the WP that uses it (§2.1). The browser SDK MCP route (W5-01), fork knobs (W3-12, W4-09).
- **User sees.** Nothing.
- **Areas.** `crates/fake-claude/src/chat/{init,turn,control}.rs`, the runtime-test files whose expectations change.
- **Depends on.** W2-00a.
- **Accept (fake-claude).** Existing runtime tests pass on the new defaults, or are changed with a reason in the commit; each F row has a unit test on the frame it emits; the old behaviour is reachable through knobs listed in `fake-claude --help`.
- **Real CLI.** None (W2-02 adds the conformance test over V1's fixtures).
- **Constraints.** fake-claude stays dev-only (`publish = false`); only the workspace-built binary passes the clean-env gate.
- **Risks.** Tests that silently relied on fake-only shapes.

### W2-02 Verification spike V1: stream-json, control protocol and wave 1 · M
- **Goal.** Answer the open protocol questions once, with fixtures, before features build on them, and check what wave 1 shipped.
- **In.** A standalone harness `spikes/stream-probe/` (own empty `[workspace]`) that writes the stream-json lines of a fixed script file and logs every frame (it may reuse wave 1's raw-capture format).
  - Part A, no model turn: `initialize` catalog and `account.subscriptionType` (Q3 list only); `set_permission_mode` `auto` and `bypassPermissions` errors without the flag (Q5); `apply_flag_settings` replies (Q4); `get_settings` shape; `get_context_usage {detail:"summary"}` latency and no API calls (Q15); `mcp_status` shapes; `list_permission_rules`; `file_suggestions`; whether `--thinking-display summarized` is accepted (Q2); `--session-id` launch closed without a message, then the transcript check (BT-07); a refused start in the throwaway, signed-out `sandbox` profile: stderr and the `startup_failure_reason` values (chat-structured §7 item 15).
  - Part B, at most 18 short haiku turns (cron and wakeup fires of Part D included) plus at most 2 Opus 5.5 turns: thinking text and `thinking_tokens` in both displays (Q2; one Opus 5.5 turn, since Haiku may not hide thinking by default); the `ultracode` keyword with `origin: {kind: "human"}` leading to a `Workflow` call and its card (cli-features §9 item 4; one Opus 5.5 turn, which supports xhigh); `auto` in `-p`: the classifier notice in stream-json, what still reaches `can_use_tool`, `system/permission_denied` frames (cli-features §9 item 5 and the auto half of item 6); Q6 (an `addRules` answer with `localSettings` and with `userSettings`: written at once, only inside the scratch project and the spike profile, and used by the next process; session grants after a resume, expected lost), the mechanism behind wave 1's scope selector; `command_lifecycle` with a mid-turn message (Q1); `system/status requesting` (Q10); interrupt with an open card and with a queued message (Q9); `session_state_changed` (Q11); Task tools with `CLAUDE_CODE_ENABLE_TODO_TOOLS=1` (Q12); image and PDF blocks (Q13); block indexes (Q16); a background subagent with `task_*` fields, `stop_task`, `get_task_output` and `perTaskStopAffordance` (orchestration §9 items 1-4, 8); `tool_use_result` shapes for Read, Edit, Write, Bash and Agent (S-IDE-3); `/clear` and `conversation_reset` (Q7); a Bash card's suggestion destinations (bugs-reported to-verify 1); `--model default` on resume (E4); `rate_limit_event` passively (Q19); AskUserQuestion's tool result text after an `updatedInput.answers` allow, and ExitPlanMode's after allow and deny (chat-structured §7 item 8); `--resume` keeps `session_id` and `total_cost_usd` covers earlier runs (item 10).
  - Part C, S3: worktree trust carry-over for an in-repo and an out-of-repo worktree, nested-repo detection, the transcript path after EnterWorktree (at most 2 turns), and `git worktree remove` against a junction (git only).
  - Part D, wall clock, one session of about 45 minutes run on its own: a background Bash past the 30-minute limit (orchestration §9 item 10); a ScheduleWakeup and a session cron firing (item 7); stdin closed while a background task runs: whether the process stays up, for how long, and the default of `CLAUDE_CODE_PRINT_BG_WAIT_CEILING_MS` (chat-structured §7 item 16); the CLI's own idle ceiling while stdin stays open.
  - Output: scrubbed fixtures and a conformance test `crates/fake-claude/tests/conformance.rs` that maps every fixture frame and the fake's equivalent to the same event kinds; frames the fake does not match yet sit in an expected-differences table, each naming the WP that removes it (W2-04 by default).
  - W1 check: each answer that contradicts wave 1 becomes a row in `spike-v1.md` naming its fix-forward WP (W2-04 or W2-06).
- **Out.** Cross-account fork, extensions CLI, bypass (V2, W3-09); the SDK MCP route (S8, W3-10).
- **User sees.** Nothing directly; the answers decide W2-04, W2-06, W2-10 and W2-11, and fix W1 forward.
- **Areas.** `spikes/stream-probe/` (new), `docs/research/spikes.md`, `docs/research/discovery-2026-11-22/spike-v1.md` (new answers table), `fixtures/claude/2.1.330/stream/` (scrubbed with `scrub-fixtures`), `crates/fake-claude/tests/conformance.rs` (new).
- **Depends on.** D6 (a signed-in dev profile); starts in parallel with W2-00a and W2-00b; the conformance test rebases on W2-01.
- **Accept.** Every question has an answer row with a fixture file and line, or "not reproduced"; fixtures pass `scan-sensitive`; the haiku turns, Opus turns and fires are logged separately; after the run, no file outside the scratch project and the spike profile changed (Q6); the conformance test is green with its expected-differences table.
- **Real CLI.** This WP is the real-CLI check.
- **Constraints.** clean-env with `-ProfileId spike-a`, a cwd under `scratch\`, `apiKeySource` must be `none`, Opus 5.5 only for the two named turns, no Fable turn without a separate yes, no credential file read; placeholders in fixtures; the harness is a dev tool and never part of the app.
- **Risks.** Plan limits; a CLI update mid-wave (record the version in each log entry); Part D needs the machine awake and is run alone.

### W2-03 Session lifecycle hardening · L
- **Goal.** Chats survive reloads, restarts, caps and exits without losing events, answers or their account.
- **In.**
  - BT-03 = CU-03, both variants, unless wave 1's BT-01 fix already did it: two-phase replay with the catch-up under the timeline lock; the UI dedupes by a seen-seq set; transient frames (seq 0) that arrive before the replay-end marker are buffered and applied after it, or dropped when the replay already holds the final block, so a streaming block never sits above the history.
  - BT-07 (`--session-id` with the same id when no transcript exists; resume only with one).
  - The shared close predicate `may_close(chat)`: no turn, no open card, no pending control request, no background task (ambient included), no pending wakeup or session cron. W2-03 feeds it the turn, cards, pending requests and the last `backgroundTasksChanged` set; W2-10 adds the task registry, ambient tasks, wakeups and crons; until then missing data counts as busy. Wave 1's idle deadline (BT-02) switches to it and keeps its tests.
  - BT-10, click part: on `ProfileCap` during the user's launch or send, the refusal lists that account's chats that pass `may_close` (all checked) and offers "Stop idle chats of <same account>"; the click closes their stdin, waits `stop_grace` and retries the launch once; the dialog says that approvals given in those chats will be asked again; `profileBusy` when none pass. Nothing closes without the click (automatic eviction: W2-10).
  - T10 identity guard: `Session.started_identity` (the profile's identity pin value at the chat's first launch; nothing new is read) and a `chatIdentityChanged` refusal on resume after the pin changed. The chat stays readable; the refusal says the chat started under a different sign-in of this account and offers no other account (W4-09 later offers a linked copy from the chip).
  - BT-11 (`silent_breakaway` for the no-console sign-in job only); BT-12 backend (`refused: "apiKeySource"` on `processExited`); BT-15 (app exit closes every stdin at once, waits 2-3 s in total, then the job; an `initialize`-time `apiKeySource` refusal closes stdin first); BT-16 (a failed write closes the card with `sessionEnded`; `notOpen` for every "no open interaction" path; the UI keeps a status an event already set); P20 (after `conversation_reset`, adopt the next init's id).
- **Out.** The idle ceiling for scheduled and background work and automatic eviction (BT-14, W2-10); the account chip and folder rules (W3-04).
- **User sees.** Reopened chats stream after reloads and never show streaming text above the history; a fifth chat on a busy account offers to stop idle ones; failed answers say the chat ended; the sign-in browser survives Cancel; a chat whose account sign-in changed does not resume silently.
- **Areas.** `structured/{lifecycle,interactions}.rs`, `vendor.rs`, `locks.rs`, `signin.rs`, `crates/dardanus-pty/src/process.rs`, `apps/desktop/src-tauri/src/{sessions/attach.rs,sessions/lifecycle.rs,sessions/identity.rs,quit.rs,runtime.rs,profiles.rs}`, `crates/dardanus-core/src/model.rs`, `crates/dardanus-store/src/migrations/` (`started_identity`), UI `stores/sessions.svelte.ts` (answer path, seen-seq set), `lib/chat/timeline.svelte.ts` (replay buffer), `components/session/RefusalCard.svelte`.
- **Depends on.** W2-00a, W2-00b; W2-01 (rebase).
- **Accept (fake-claude).** Attach while fake-claude streams a long turn: the replay is complete and has no duplicates; seq-0 deltas sent before the replay end land below the history; launch, exit before any message, send: the chat continues under `--session-id` and the transcript exists afterwards; four idle chats plus a fifth launch: nothing closes until the click, then the checked chats get EOF (no stdin bytes) and the launch succeeds; a chat with an open card, a pending control request or a non-empty background set is never listed; four working: `profileBusy`; the dialog carries the approvals sentence; C5: the cap refusal and `profileBusy` render no other account and no account action; after a pin change the resume refuses with `chatIdentityChanged` and writes nothing; quit with three live chats: all exit in under 3 s without a job kill; a failed answer write closes the card with `sessionEnded`; after `/clear` and an idle exit the resume names the next init's id.
- **Real CLI.** BT-07 in V1; BT-11 with the default browser closed, a sign-in and a Cancel from the app (the user signs in).
- **Constraints.** C4 (closing stdin writes nothing; closes happen only inside the user's click; one retry only); C2 (sign-in output still dropped; the identity pin is the value already stored); C5 (the cap action names only the same account); brief §11 (never closes a chat with background work, a cron or a pending card).
- **Risks.** Job breakaway semantics; timing in quit tests.

### W2-04 Stream mapping and control fixes · L
- **Goal.** What the CLI reports is mapped completely and the chips never lie.
- **In.** Fix-forward first: every W1 behaviour V1 disproves in models, effort, ultracode, modes, thinking or the raw capture. Then: E4 = P21 (`set_model` without a model while running; `--model default` on the next resume when needed); BT-04 backend (re-read mode and model just before building the args; a mode or model change during a launch waits inside the same IPC call for ready; `requested_mode` vs reported; `applied` now or nextStart); E11 = P8 (init stored once per process and when it changes, else a transient); E5 (`command_lifecycle` quiet, then mapped per `itemId` once V1 gives its shape) unless wave 1 did it; P9 (output tokens from `message_delta` and the result); P12 (`system/notification` `text`, `priority`, `key`); P13 (`session_writes_lost` warning; `model_refusal_fallback`/`no_fallback` notices, retracted message uuids, `assistant.supersedes`); P14 (block index from `content_block_start`); P26 (failed compaction, `requesting`); P28 (an approved tool's duration starts at the answer); BT-09 backend (`queued_turn_count` keeps the turn open; capabilities recorded; Stop's interrupt sends `cancel_queued: true` when offered; receipt `cancelled` uuids become an event; `priority` sent explicitly); P24 (`toolUseID`, `decisionClassification`); CU-09 backend (`startedAt`/`durationMs` on `agentThinking`) unless wave 1 did it; E3 backend (transient `toolInputStreaming` and input byte counts); E1 = P2 (`--thinking-display summarized` on every launch while the "Show thinking summaries" setting is on, default on, only if V1 shows the flag is accepted and D7 approves it; no control-request fallback: if the flag is not accepted, the setting reads "Not available in this Claude Code version" and D1 part (b) is asked again with V1's answer); extensions G13 (an `informational` `settings_not_in_effect` that names Dardanus's `--settings` stops the chat with a warning, before the settings allowlist grows); STATUS "partial text lost after a reload" (an `aborted: true` assistant becomes the block's final text, marked interrupted); the CLI-version notice (brief §8.2): when init's `claude_code_version` differs from the verified 2.1.330 or from the last version that profile reported, one notice "Claude Code updated to <version>; Dardanus was verified with 2.1.330" and a `cliVersionChanged` event for the status bar (W3-11).
- **Out.** Task events (W2-10), structured tool results (W2-09), the CU-05 minimal fix (W2-13).
- **User sees.** "Default model" applies; mode and model chips stay right after quick changes; notifications have text; refusal fallbacks show; output counts are right; a queued message keeps the chat Working and Stop drops it too; thinking shows a summary when the CLI sends one; a CLI update is noticed.
- **Areas.** `stream/{init,assistant,system,result}.rs`, `structured/{control,init,lifecycle}.rs` (spawn re-read only), `adapter.rs` (thinking display, `--model default`), `apps/desktop/src-tauri/src/settings.rs` (one key), its settings section, `crates/fake-claude/src/chat/scenarios/` (its scenarios).
- **Depends on.** W2-00a, W2-00b; W2-01 (rebase); W2-02 for E1, E5, P14 and the fix-forward; D7 for the flag.
- **Accept (fake-claude).** Fixture unit tests per mapping; picking Default while running writes `{"subtype":"set_model"}`; a mode set during a launch is applied after ready and the next init does not undo it; an identical second init stores no `vendorSessionStarted`; a queued message keeps the state `working` until the count is 0; Stop writes `interrupt` with `cancel_queued` and the cancelled bubbles are marked; an interrupted partial survives a reload; a `settings_not_in_effect` naming the generated file stops the chat; a ControlClient test: `set_max_thinking_tokens` cannot be written without a `UserAction` proof; the launch-arguments test lists `--thinking-display` only with the setting on; a changed `claude_code_version` gives one notice per profile and version.
- **Real CLI.** V1 Q1, Q2, Q9, Q10, Q16 and E4.
- **Constraints.** C4 (every state-changing control request from a click; nothing sent "as part of the start" except `initialize`); C3 (`--thinking-display` only per D7).
- **Risks.** Hidden flags change between releases; feature-detect per version and fall back to "not available".

### W2-05 Timeline and tool rows · L
- **Goal.** The conversation shows the right state for every row, including what was denied without a card.
- **In.** E7 (`turnStartedAt` in the timeline); E8 ("Waiting for approval" while a card has the row's `toolUseId`); CU-09 UI fallback (step boundaries); E3 UI (a provisional row "Writing <name>… 12 KB", upgraded by `toolCallStarted`; not for agents, plans and questions); E10 = P25 (kinds and summaries: workflow, skill with name and args, message, schedule, worktree, agents, notify, findings, task; Rust `stream/tools.rs` and UI `chat/tools.ts`); orchestration G19 (children of a non-Task row attach without replacing it); CU-18 (codespans raw, a full HTML5 named-reference decoder for text, no `innerHTML`); BT-05 timeline part (a warning note for every code except `inputNotSent`, repeats collapsed, cleared on `processStarted`); BT-12 UI (`processExited` keeps `error`; a note for `apiKeySource`); CU-11 (`{#key}` around the chat view, and the PromptBox's local state, such as an attachment error or a pending paste, resets on a chat switch); CU-20 (an `attachFailed` tail with Reload); CU-22 log part (focusable log with a focus ring; one polite live region for live `turnCompleted` and `cardOpened` only); ux-audit P2-2 (the todo row only when the list changes), P1-7 grouping ("Edited 3 files +10 −2"); P13 UI (fallback notice, retracted rows); cli-features D6 (web rows with the query, links and URL); orchestration G18 (`web-fetch` agents as a compact "Fetched <host>" row); denials without a card: `permissionDenied` (`system/permission_denied`, today dropped by `events.ts`) renders "Denied by auto mode: <tool> · <reason>" or "Denied by a rule: <tool> · <reason>" from the cleaned `decision_reason_type` and message (capped, hidden characters shown); the auto-mode classifier-charges warning (a stream-json system warning, ux-patterns §3 item 1) as a notice once per chat; the C5 render test and source scan (§2.1): every note above renders no account action and names no other account, and no limit, error or refusal component imports an account picker or a fork entry.
- **Out.** The activity line and the Activity tab (W3-01a); background block state (W2-13, W2-10).
- **User sees.** Accurate timers, waiting rows, named Workflow, Skill and schedule rows, warnings in place, what auto mode or a rule denied, a chat that opens at its latest message.
- **Areas.** `lib/chat/{timeline.svelte.ts,view.ts,tools.ts,events/}`, `lib/markdown.ts`, `components/chat/rows/*` (not `CardRow`), `components/chat/ChatView.svelte`, `components/chat/PromptBox.svelte` (reset only), `components/AppShell.svelte`, `crates/dardanus-adapter-claude/src/stream/{tools,system}.rs`, `lib/i18n/en/chat.ts`, `lib/dev/mocks/chat.ts`, a fake-claude `permission_denied` scenario, `apps/desktop/src/lib/c5.test.ts` (new).
- **Depends on.** W2-00a, W2-00b; W2-04 payloads (contract first).
- **Accept (fake-claude and vitest).** The bugs-chatui appendix tests inverted (CU-09, CU-11, CU-18, CU-20); a re-mounted tail keeps its elapsed time; an open card turns its tool row into "Waiting for approval"; warning notes render once per code and process; live-region announcements happen for live events only; a `permission_denied` frame from auto mode renders one denial row with its reason; the classifier notice shows once per chat; an attachment error is gone after a chat switch; the C5 test and scan pass; ui-snapshot scenarios for the new kinds.
- **Real CLI.** None new (V1 gives the `permission_denied` shape).
- **Constraints.** Brief §9.2 (no `innerHTML`, `DOMParser` or `{@html}`; hostile entity fixtures); C4 (Reload is a read on a click); C5.
- **Risks.** Ordering regressions; replay the dev-DB event orders in tests.

### W2-06 Cards and approvals · L
- **Goal.** Cards say why they ask, show hidden characters, keep drafts, never stall the UI and answer only from deliberate input.
- **In.** Fix-forward first: what V1 shows about the scope selector (Q6) and card fields. Then: E2 = P23 (copy `title`, `display_name`, `description`, `decision_reason` and its type, `blocked_path`, `matched_ask_rule`, `requires_user_interaction`, `mcp_server.source`, `agent_id` into the payload, cleaned and capped; the tool name and full input stay primary; "Asked because of rule <source>: <rule>"; `requires_user_interaction` removes session and always options, opens on Deny and disables keyboard approve); the remember options (W1) hidden under `allowManagedPermissionRulesOnly` from W2-12's PolicyView, if W2-12 did not already; BT-06 (one `visibleText` helper for every hidden and zero-width character, used in tool summaries, `CodeBlock`, `DiffView` and the JSON view; `hiddenCharacters` adds a warning and `defaultToNo`; the Rust `hidden()` set matches); CU-21 (about 400 diff rows, then "Show all"; the LCS, up to 4M cells today, moves to a worker, and interactive views fall back to a plain line diff above 200k cells; big diffs open collapsed; the same cap in the JSON view and the Changes panel); ux-audit P0-4 layout (main actions first; keys 1-4, Enter and Esc only while the card has focus; "auto-deny in m:ss" in the last 10 minutes; "Full input" closed for Bash and Read; an answered card folds into its tool row); ux-audit P1-6 (a neutral "Keep planning"; the plan in a pane with fixed buttons; after Approve, the mode to continue in is a visible choice, sent as `set_permission_mode` on the same click, including Auto when the model supports it and policy allows it; a question's "Other…" free text where V1 shows the CLI accepts it; an elicitation header that stays visible and one Decline; "1 of N" for stacked cards); a **Plan tab** in the panel (brief §8.1; ux-patterns §2 item 5): the latest ExitPlanMode plan as a document with copy and "Export as Markdown", kept after approval and after a reload; cli-features B9 ("Deny with a note" on every card) and "Deny and stop" (`interrupt: true`); B10 (an `addDirectories` suggestion labelled "Add this folder to the chat"; a chat Folders list passed as `--add-dir` on every launch); B13; orchestration G12 (cards from subagents name the agent).
- **Out.** The Permissions view (W3-07), the Workflow card (W3-01c); per-card drafts (W2-13, built on here).
- **User sees.** Cards that explain themselves, show `⟨U+202E⟩` instead of hiding it, and never freeze on a big diff; a Plan tab.
- **Areas.** `components/cards/*` (through the variant registry), `components/chat/rows/CardRow.svelte`, `lib/cards/*` (new `visibleText.ts`), `lib/diff/worker.ts` (new), `stores/cards.svelte.ts` (sub-store), `components/chat/panel/PlanTab.svelte` (new), `structured/interactions.rs`, `mapper.rs`, `adapter.rs` (`--add-dir` helper), `lib/i18n/en/cards.ts`.
- **Depends on.** W2-00a, W2-00b, W2-01 (F6 fields), W2-12 (PolicyView), W2-13 (drafts); wave 1's scope selector (merged); W2-02 for the fix-forward.
- **Accept (fake-claude and vitest).** A `requires_user_interaction` card has no Enter approve and no session or always option; a bidi character shows as a token and the card opens on Deny; a 5000-line Write shows 400 rows until "Show all"; a 5000 × 5000 diff never blocks the main thread for more than 50 ms (a long-task check); keys work only with focus; "Deny and stop" writes a deny with `interrupt: true` and the turn ends; `--add-dir` is passed on every later launch of that chat; with an `allowManagedPermissionRulesOnly` fixture, no remember option renders; the Plan tab shows the latest plan after approval and after a reload.
- **Real CLI.** V1: Bash suggestion destinations; Q6; free-text AskUserQuestion answers; `interrupt: true`; `--add-dir` on resume.
- **Constraints.** C4 (answers only from a click or a key on the focused full card; toasts and the Inbox only open it; no approve-all); C8; C9 (`updatedInput` is the original input, or the user's AskUserQuestion and ExitPlanMode answers); C11; brief §8.4.
- **Risks.** Rebasing onto wave 1's card changes.

### W2-07a Composer, chips and the Fable confirmation · M
- **Goal.** The composer and the chat header show the true state, never drop input, and never let Fable bill credits unannounced.
- **In.** BT-04 UI, E6, ux-audit P1-4 (chips show the CLI-reported mode and model; a spinner while pending; roll back on refusal; "Applies when the chat resumes" for nextStart; options saved only after `applied: now` or for a stopped chat); CU-15 (stored options on open: `session_options` or options in `SessionListItem`; `set_*` return the saved options); CU-10 (cap 200 plus "N more, keep typing"); CU-12; CU-16 (home draft, images and options in the store); CU-17 (pasted text stays text; Ctrl+Shift+V pastes as an image); CU-22 composer part (ARIA 1.2 combobox for the `/` menu); BT-05 banner (`runtimeFilesChanged` and `internalError` show a persistent banner with Stop); STATUS "`session_send` returns no message id" (return the `itemId`; bubbles match by id); ux-audit P2-5 (labels on the home chips) and P2-10 (tooltip after menu close, Jump to latest placement, `/` menu covering the last answer); CU-14 parser fallback unless wave 1 did it; the **Fable confirmation** (L18; ux-audit P0-5; ux-patterns §4 item 3; amendments CLN-23), unless wave 1 merges it: the first pick of a Fable model in a chat, and in a home draft, asks once in plain words ("In Dardanus chats Fable bills usage credits without asking"); keyed on the `fable` alias and the model ids the catalog lists for it, never on the description wording; the menu note keyed the same way (replacing a `/credit/` text match); no action that buys or turns on usage credits anywhere; ux-audit quick win 11: a Session popover from the chat title built from data the UI already keeps (model, MCP servers with their init status, tool count); quick win 13, chip part: a read-only account chip in the open chat's composer ("This chat runs under <account>").
- **Out.** Account picking and rules (W3-04), the context ring (W3-05), the sidebar and the footer (W2-07b), CU-13 (W2-13).
- **User sees.** Honest chips, kept drafts, a clean Office paste, a one-time Fable warning, a Session popover, the open chat's account.
- **Areas.** `components/chat/{ChatComposer,ChatHeader}.svelte` (through the slots), `components/composer/*`, `components/{Composer,Home}.svelte`, `components/chat/SessionPopover.svelte` (new), `components/composer/FableConfirm.svelte` (new), `lib/chat/{composer,models}.ts`, `stores/{sessions,ui}.svelte.ts` (options and home sub-stores), `apps/desktop/src-tauri/src/sessions/options.rs` (`session_options`, `itemId`), `lib/i18n/en/composer.ts`.
- **Depends on.** W2-00a, W2-00b; W2-04 (BT-04 contract).
- **Accept (vitest).** A refused `set_model` rolls the chip back; nextStart shows its note; after a restart the chips show the stored options; the home draft survives navigation; Esc cancels a title edit; an Office paste with text keeps the text; a sent bubble matches its `userPrompt` by id; the first Fable pick in a chat asks and the second does not; a Fable pick in a home draft asks; a catalog whose Fable description lacks the word "credit" still asks; a DOM scan finds no buy or enable credits action; the Session popover lists the init's servers; C5: banners and the Fable note name no other account.
- **Real CLI.** A paste from Excel (manual, by the user).
- **Constraints.** C4 (chips send only on a pick; the confirmation sends nothing); C5; amendments §3.4 (never a credits action).
- **Risks.** Rebasing onto wave 1's model menu.

### W2-07b Sidebar state and honest account rows · M
- **Goal.** A collapsed project says what its chats need, and no removed or signed-out account looks ready.
- **In.** State counts on project rows, also when collapsed: working, needs you, failed (from state the UI already has; bugs-reported 3, ux-audit P0-6 and quick win 7, ux-patterns §1 item 2); a project with a waiting chat expands once on its own (once per waiting episode; a later user collapse wins; ux-audit P0-6); UX-P1-done and ux-audit P1-5 (exited shows idle, not done; "interrupted" after an app exit; a "•" for a result not yet seen); T2-T4 (the composer and the footer list only live profiles with their live sign-in state; the footer's "Signed in" comes from the live view, not the pin; `defaultProfile` and `nextPrerequisite` skip removed profiles); quick win 13, footer part: the footer labelled "Default for new chats".
- **Out.** Background-task counts (W3-01b); avatars, folder rules and `resolveAccount` (W3-04); the Needs-you group and grouping (W6-02).
- **User sees.** Counts on collapsed projects, a project that opens itself once when a chat waits, idle chats that no longer look finished, an honest account list.
- **Areas.** `components/{ChatRow,ProjectRow,StateIcon,AccountMenu,Home}.svelte` (through the badge slots), `lib/chats.ts`, `lib/prerequisites.ts`, `stores/accounts.svelte.ts`, `lib/i18n/en/sidebar.ts`.
- **Depends on.** W2-00b.
- **Accept (vitest).** Counts match the chats' states with the project collapsed; a waiting chat expands its collapsed project once and a user collapse then stays; a removed profile is never listed or the default; an expired or signed-out profile reads "Sign in"; the "Add an account" step shows when only removed profiles remain; an exited chat shows idle.
- **Real CLI.** None.
- **Constraints.** C5 (no account is offered from a state badge); C2 (sign-in state from the live view only); brief §8.2.
- **Risks.** Overlap with wave 1's tree: touch it only through the slots.

### W2-08 Trust gate covers what runs · M
- **Goal.** The folder trust dialog lists, and the fingerprint covers, everything a `-p` chat runs (BT-08, extensions G1 and §4.6 rule 9: P0 safety).
- **In.** Parse size-capped YAML frontmatter of every skill (`<dir>\SKILL.md`, following a symlinked folder and saying so), command and agent file; the canonical form gains `hooks`, `allowed-tools`, `disallowed-tools`, `model`, `context`/`agent`, `disable-model-invocation`, `shell`, injected `` !`cmd` `` lines, and agents' `mcpServers`, `hooks`, `permissionMode`, `tools`; every hook command becomes a `hook` item with its source; scan `.claude\{skills,commands,agents,output-styles,rules,workflows}` and `.mcp.json` in the cwd and every parent up to the git root or worktree root; a depth-4 scan for nested `.claude\skills` skipping `.git`, `node_modules` and `target`; `.mcp.json` `headersHelper`; the amendments' two groups ("runs under -p now" and "applies once Claude Code trusts this folder", amendments §4.4); the dialog text "runs nothing on its own" corrected (`en.ts:578`); a one-time "what this folder runs changed" note for the fingerprint bump; STATUS "session mods on a `-p` resume in the trust list (SDK-30)".
- **Out.** `launch.json` (W5-01); git hooks of a new worktree (W2-11).
- **User sees.** One re-ask per folder, then a dialog that names skill hooks, pre-approved tools and injected commands.
- **Areas.** `crates/dardanus-adapter-claude/src/trust.rs` (+ `trust/frontmatter.rs`), `apps/desktop/src-tauri/src/trust.rs`, `components/chat/TrustDialog.svelte`, `lib/chat/trust.ts`, `lib/i18n/en/trust.ts`, `deny.toml` (a YAML crate with an allowed licence).
- **Depends on.** W2-00a, W2-00b.
- **Accept.** A changed `SKILL.md` body changes the fingerprint; a parent-folder skill is listed; a nested skill at depth 3 is listed and at depth 5 is not; a symlinked skill folder is resolved and flagged; a skill's hooks become hook items; an injected command is flagged; `node_modules` is skipped; an over-cap frontmatter is listed as "too large to inspect"; a scan of this repository takes under 100 ms.
- **Real CLI.** Optional in V1: a parent-folder skill loads under `-p`.
- **Constraints.** C10 (Dardanus's own gate; nothing written to the CLI's trust); C2 (the §3.2 skip list).
- **Risks.** Re-ask fatigue: ship with W2-11 in one stable fast-forward.

### W2-09 Structured tool results and the attachment store · M
- **Goal.** Keep the structured output the CLI sends per tool (P18), and keep images, so Activity and previews have data.
- **In.** `toolCallFinished.structured`, version-tagged, parsed tolerantly, size-bounded, unknown shapes dropped, for: Read (text meta, image meta, PDF and parts, notebook, unchanged); Edit, MultiEdit, Write (`structuredPatch` up to 256 KiB, create or update, `userModified`, git diff counts); NotebookEdit; Bash and PowerShell (`backgroundTaskId`, `backgroundedByUser`, `timedOutAfterMs`, `interrupted`, `returnCodeInterpretation`, `gitOperation`, `persistedOutputPath` shown but never opened); Agent (`status` including `async_launched` and `remote_launched`, `agentId`, totals, `toolStats`, `resolvedModel`, `worktreePath`, `sessionUrl`); Monitor; Workflow (all but `transcriptDir`); Cron tools and ScheduleWakeup (all but `prompt`); TaskCreate, TaskUpdate, TaskList; TaskStop; WebFetch and WebSearch (`detachedToolCall`); MCP (`resourceLinks`, at most 50). Image blocks of tool results and user image attachments are stored by SHA-256 under `attachments\<profile>\<session>\` (original up to 10 MiB, thumbnail up to 1024 px, 200 MiB per session, tool-result originals evicted first) and referenced by hash; an IPC that returns a thumbnail as raw bytes; replayed user bubbles and tool details show thumbnails (ux-audit P1-9, cli-features D4 in part).
- **Out.** Rich preview cards (W3-06b).
- **User sees.** Images in history after a restart; screenshots in tool rows.
- **Areas.** `stream/user.rs` (+ `stream/results.rs`), new `crates/dardanus-adapter-claude/src/attachments.rs`, `crates/dardanus-store/src/migrations/` (attachment index), `apps/desktop/src-tauri/src/attachments.rs` (new), `components/chat/rows/{UserBubble,ToolDetails}.svelte`.
- **Depends on.** W2-00a, W2-00b, W2-01; V1 shapes.
- **Accept.** Each projection from fixtures; an oversize patch is cut and flagged; an unknown shape is dropped without an error; one stored file per hash; the eviction order; a hash with path characters is refused; a replayed chat shows its sent image.
- **Real CLI.** V1 (S-IDE-3 shapes).
- **Constraints.** C2 and brief §9.4 (the protected attachments folder; nothing from protected paths); §9.2 (images from bytes, never remote); §5.6 (attachments follow chat deletion and retention).
- **Risks.** Disk growth (caps); shape drift (version tags, fixtures per CLI version).

### W2-10 Background work: task events, controls and the close rules · L
- **Goal.** Running work is tracked from the CLI's own task registry, can be stopped per item, is never ended without a warning, and keeps its chat alive (user priority 3, BT-13 = CU-05 beyond W2-13's minimal fix, BT-14, orchestration P0 gap 3).
- **In.**
  - On W2-13's minimal fix: `system/task_started`, `task_progress` (transient), `task_updated`, `task_notification` map to task events keyed by `task_id` (= `agent_id`), with run ids, `parent_task_id`, `spawn_depth`; `async_launched` and `remote_launched` emit `subagentBackgrounded`; ambient tasks stay out of the agent tree but count in `may_close`; `background_tasks_changed` gains `runId` and `parentTaskId`.
  - BT-14: main-thread ScheduleWakeup and Cron results feed `scheduleChanged`; the idle ceiling is skipped while `may_close` is false (a pending wakeup, a session cron bounded by its expiry, a background task, an ambient watcher) with a note ("A loop is scheduled", "A watcher is running"); `ensure_running` refuses with `backgroundWork` after about 2 s instead of a 20 s wait, and the UI shows "Claude Code is finishing background work" with a Stop button (its confirm lists what ends) instead of `conversationOpen`.
  - BT-10, automatic part: inside the user's own launch or send that meets `ProfileCap`, the oldest chat of that account that passes the full `may_close` is closed and the launch retried once; the closed chat gets a note "Closed to make room for <chat>. Approvals you gave in this chat will be asked again."; otherwise W2-03's refusal.
  - Orchestration G9 (TaskCreate, TaskUpdate, TaskList feed the checklist with ids), G10 (`forwardSubagentText: true` in `initialize`, nested text folded), G13 (`result.origin` on turn events; `isReplay` peer and channel turns become labelled injected turns instead of being dropped; `modelUsage` totals), G15 (`command_lifecycle` states per message once V1 gives the shape), G16 = P15 (`CLAUDE_CODE_EMIT_SESSION_STATE_EVENTS=1` per D7; `idle` as a turn-over cross-check), D9 (`tool_progress` heartbeats and `subagent_retry`, transient).
  - Controls, each from a click: `session_stop_task`, `session_background(toolUseId?)`, `session_task_output` (per D1: the passive file tail, or `get_task_output` while the expander is open), `session_cancel_queued`.
  - Safety until W3-01a: a minimal Stop on the backgrounded subagent block (`stop_task` on a click); when background tasks exist, Esc and Stop open a confirm "Stop also ends 2 background agents" (Stop all · Cancel) and write nothing until it is answered. `perTaskStopAffordance: true` is wired behind a flag that stays off until W3-01a.
  - UI minimum: the subagent block reads "running in background" until its task ends; turn-end settling skips backgrounded agents and their children.
- **Out.** The Activity tab, line and aggregates (W3-01a, W3-01b); workflow phases from internal files (W6-03).
- **User sees.** Background agents stay running after the turn and close with their real status, can be stopped from their block, and Esc warns before ending them; loops and watchers keep the chat alive; a busy-but-idle chat says it is finishing background work.
- **Areas.** `stream/{tasks,system,user,result}.rs`, `structured/{control,lifecycle}.rs`, `env.rs` (one addition), `apps/desktop/src-tauri/src/sessions/{tasks,lifecycle}.rs`, the ipc.rs block, UI `lib/chat/events/tasks.ts`, `lib/chat/timeline.svelte.ts` (settle rule), `components/chat/rows/SubagentBlock.svelte`, `components/chat/StopConfirm.svelte` (new), `components/session/RefusalCard.svelte` (`backgroundWork`), `crates/runtime-tests/tests/structured_tasks.rs`, fake-claude scenario files.
- **Depends on.** W2-00a, W2-00b, W2-01, W2-03 (`may_close`), W2-09, W2-13; merges after W2-04 and W2-05; D1 for the output tail; D7 for the env; V1 (Parts B and D).
- **Accept (fake-claude).** An `async_launched` agent's task events arrive with the right ids and the nested tree follows `parent_task_id`; Stop writes `{"subtype":"stop_task","task_id":…}` only after the click and the task ends `stopped`; an unknown or ended id is refused without a write; Esc with a background agent opens the confirm and writes nothing until Stop all; the idle ceiling waits for a pending wakeup and resumes after it fires or expires; a chat with a background agent, an ambient watcher or a session cron is never idle-closed or evicted (one test each); the `backgroundWork` refusal shows the note and Stop; the evicted chat's note carries the approvals sentence; injected turns are labelled; transient task frames are coalesced into frames of at least 16 ms; the poisoned-environment test lists `CLAUDE_CODE_EMIT_SESSION_STATE_EVENTS`.
- **Real CLI.** V1 (task fields from a raw client, `stop_task`, `get_task_output`, `perTaskStopAffordance`, cron and wakeup origins, the 30-minute limit, the process after stdin closes, session-state frames).
- **Constraints.** C4 (all controls are clicks; eviction only inside the user's click; extending the idle ceiling writes nothing; nothing schedules); C11; C3 (the env item only per D7); brief §11 (no automatic stop while background tasks or crons exist or a card is pending); `agentProgressSummaries` stays off (it adds model calls).
- **Risks.** These requests are undocumented for raw clients: gate on capabilities and treat errors as "not available"; `perTaskStopAffordance` changes what Esc does, so it ships only with W3-01a's visible Stop.

### W2-11 Isolated worktree chats · L
- **Goal.** Chats can run in a Dardanus-created git worktree (brief §6.7), which bypass needs (C7).
- **In.** A new crate `dardanus-git` (the user's `git.exe` by absolute path with the user's default environment block; porcelain parsing); a worktree registry (`Worktree {path, branch, base}`, `Session.worktree_id`); creation requires the source project's Dardanus trust first, because `git worktree add` runs the repository's `post-checkout` hook and `core.hooksPath` can point into the repository (this repo uses `.githooks`); the create dialog names the hook that will run, with its resolved path; create on the new-chat click with `git worktree add -b dardanus/<name> <path> <base>` at `<repo>\.dardanus\worktrees\<name>` plus `.git\info\exclude`, or at `<DARDANUS_HOME>\worktrees\<repo-hash>\<name>` if S3 says so (L6); copy gitignored files matching `.worktreeinclude` (BG-54), never the §3.2 names; a per-worktree `PORT` range skipping reserved ports (BG-55); `StartSession.worktree` wired, the chat's cwd is the worktree; the Dardanus trust gate per worktree folder; Edit and Write deny rules for the main checkout in worktree chats' `--settings` and as `--disallowedTools` (BG-57; amendments CLO-26: under `allowManagedPermissionRulesOnly` from W2-12 only the latter applies); every `transcript_path` kept, the latest wins (A.11, BG-02); CLI-created `.claude\worktrees\*` listed read-only with a warning (BG-52, BG-62); removal only on a click after the BG-56 checks (changed and untracked files, submodule work, commits past the base, unpushed commits, live chats inside, `git worktree lock`), with junctions and directory symlinks removed as links only. UI: the new-chat Worktree toggle and base branch (brief §8.3); the branch in the header; worktree chats under their project with a branch glyph (ux-patterns §1.6); "Remove worktree…" and "Open folder".
- **Out.** Bypass (W3-03), the git view and snapshots (W4-04), supervisor hosting (`--bg`).
- **User sees.** "New chat in a worktree" with its branch and the hook it will run; safe removal.
- **Areas.** `crates/dardanus-git/` (new), `crates/dardanus-core/src/model.rs`, `crates/dardanus-store/src/migrations/`, `adapter.rs` (`--disallowedTools` helper), `plugin.rs` (deny rules, allowlist test), `vendor.rs`, `apps/desktop/src-tauri/src/worktrees.rs` (new), `components/Composer.svelte` (toggle), `components/chat/ChatHeader.svelte`, sidebar badge slot, `components/worktrees/*` (new), `lib/i18n/en/worktrees.ts`, `docs/design/worktrees.md`.
- **Depends on.** W2-00a, W2-00b, W2-12; V1 part C (S3); merges after W2-07a (home composer) and W2-08 (gate).
- **Accept (fake-claude and temp repos).** With `core.hooksPath` pointing to a repository folder that holds a `post-checkout` fixture, create is refused before the project's trust and, after it, the dialog names the hook's path; create gives the worktree, its branch, the exclude line and the copied includes; the chat runs there (fake-claude reports the cwd) with the main-checkout deny rules in its settings and in `--disallowedTools`; removal is refused with the changed files listed; a junction inside the worktree leaves its target untouched after removal; the worktree folder asks for its own trust.
- **Real CLI.** S3 in V1.
- **Constraints.** C7 (prerequisite only: nothing enables bypass here); C10 (own gate before any git command that runs hooks; never writes CLI trust or `worktree.bgIsolation`); C2 (no protected file copied); C4 (git writes only on clicks; Dardanus never commits or pushes); C8; C12 (no fetch).
- **Risks.** Path lengths, antivirus locks.

### W2-12 Managed-policy detection core · M
- **Goal.** C8 per profile from wave 2 on: know which managed or settings keys turn a feature off before the features that depend on it ship (W1's Auto and remember options, W2-06, W2-11, W3-02b, W3-03, W3-07, W4-06, W4-07, W4-08a, W5-01, W5-02, W5-06).
- **In.** A read-only reader in `crates/dardanus-adapter-claude/src/policy.rs` over the amendments §A.10 sources: `C:\Program Files\ClaudeCode\managed-settings.json`, `managed-settings.d\*.json` (merged alphabetically) and `managed-mcp.json` (the legacy ProgramData path is not read); `HKLM` and `HKCU` `SOFTWARE\Policies\ClaudeCode` value `Settings` (HKCU only when no admin document is present above it); ranking remote, HKLM, files, HKCU, first wins; the profile's user `settings.json`, the project's `.claude\settings.json` and `.claude\settings.local.json`; never `.claude.json`, `.credentials.json` or another §3.2 name. Size-capped tolerant parsing; values evaluated in memory only, key names and degrade flags persisted; server-managed and `policyHelper` values are unknown ("policy may apply") and come from the CLI's refusals and `informational` tags. A `PolicyView {profileId, projectId?, keys[{key, source, effect}], mayApplyUnknown}`, re-read before every spawn and on a settings-file change. A Policy badge (title-bar and account-row slots) that lists each key and its source. The W1 fix-forward: Auto disabled with "Turned off by policy" under `disableAutoMode`; the remember options hidden under `allowManagedPermissionRulesOnly`. Core key table (consumer in brackets):
  - `permissions.disableBypassPermissionsMode`, any scope: bypass unavailable (W3-03);
  - `disableAutoMode`: Auto disabled with its reason (W1, W2-06);
  - `allowManagedPermissionRulesOnly`: no remember options; deny rules carried by `--disallowedTools` (W1, W2-06, W2-11);
  - `permissions.denyInsteadOfPrompting`: a chat notice that no cards will appear and AskUserQuestion and plan tools are unavailable (W2-05, W2-06);
  - `allowManagedHooksOnly`, managed `disableAllHooks`: no Elicitation hook route (W3-07);
  - `strictPluginOnlyCustomization`, managed `enabledPlugins`, plugin locks: those extensions read-only (W3-02b, W4-06);
  - `managed-mcp.json` present, `managedMcpServers`, `allowedMcpServers`, `deniedMcpServers`: `--mcp-config` blocked or filtered, so no browser or diagnostics tools and limited MCP adds (W4-07, W5-01, W5-06);
  - `disableBrowserExternalNavigation` (Boolean true only), `browserExternalPageTools`: browser mirrors (W4-08a, W5-02);
  - `requiredMinimumVersion`, `requiredMaximumVersion`: the profile is blocked when the installed CLI is outside the range (no sessions; never install another version);
  - `enforceAnthropicSignIn`: shown.
- **Out.** The integrations-off switch, OTEL, the merged `allowedHttpHookUrls` and `httpHookAllowedEnvVars` evaluation, retention mirroring and the other §A.10 rows (W6-04).
- **User sees.** A Policy badge on an account that names each key and where it comes from; Auto and remember options disabled with the reason where policy says so.
- **Areas.** `crates/dardanus-adapter-claude/src/policy.rs` (new), `crates/dardanus-core/src/policy.rs` (types), `apps/desktop/src-tauri/src/policy.rs` (new IPC), the title-bar and account badge slots, `components/policy/*` (new), the mode menu and card options (disabled reasons only), `lib/i18n/en/policy.ts`, `docs/design/policy.md` (the key table).
- **Depends on.** W2-00a, W2-00b.
- **Accept.** One test per core key over fixture files and a fake registry reader (tests never read the real registry or `Program Files`); the first-wins ranking; an over-cap or invalid managed document yields "policy may apply" and an unreadable-source note; values never reach events or logs (log capture); Auto disabled and remember options hidden for the matching fixtures; no key is ever written anywhere; the badge names the source; C5 (the badge offers no other account).
- **Real CLI.** None (refusal texts from errors.md and V1's Q5 answer).
- **Constraints.** C8 (detect and degrade, never work around); C2 (no credential or §3.2 file; values never persisted); C12.
- **Risks.** Server-managed values are not readable (rely on refusals); a `policyHelper` replaces all managed settings (shown as "policy may apply").

### W2-13 Early fixes: lost work and false "done" · S
- **Goal.** The high-severity and lost-work bugs that need no new protocol, shipped at point 2A.
- **In.** CU-05 = BT-13, minimal: an `async_launched` or `remote_launched` Agent result keeps the subagent block running, labelled "running in background", and the matching `task_notification` closes it with its status; turn-end settling skips such blocks. CU-08: per-card drafts in the cards sub-store (they survive a chat switch and a scroll-out). CU-13: a retry through the trust dialog resends the retried message and leaves the draft.
- **Out.** The task registry, Stop and counts (W2-10, W3-01a, W3-01b).
- **User sees.** Background agents no longer read "done" at launch; typed card answers and retried messages are never lost.
- **Areas.** `stream/user.rs` (the `async_launched` status only), `lib/chat/events/tasks.ts`, `components/chat/rows/SubagentBlock.svelte`, `lib/chat/timeline.svelte.ts` (settle rule), `stores/cards.svelte.ts`, `components/chat/TrustDialog.svelte` (retry path), `lib/chat/composer.ts` (retry), a fake-claude scenario (`async_launched`, then `task_notification`).
- **Depends on.** W2-00a, W2-00b; W2-01 (rebase).
- **Accept (fake-claude and vitest).** The bugs-chatui appendix tests for CU-05, CU-08 and CU-13 inverted; an `async_launched` agent stays running after `turnCompleted` and closes on `task_notification` with its status; a card draft survives a chat switch; a trust retry sends the retried text.
- **Real CLI.** None.
- **Constraints.** C4 (the retry only on a click).
- **Risks.** W2-10 reworks the same block: keep the minimal state in the task sub-store W2-10 extends.

### W2-14 Spikes S-IDE-1 and S-IDE-2 · S
- **Goal.** De-risk W3-06a, W4-01 and W4-02 before they start (ide §9).
- **In.** A standalone Tauri project `spikes/ide-fs/` (own empty `[workspace]`). S-IDE-1, on WebView2 157: `dardanus-fs` with Range `<video>` seeking; CORS for canvas and WebGL; the webview-label check; tokens; in a `dardanus-view` frame with `allow-scripts allow-same-origin`: no `__TAURI_INTERNALS__`, IPC refused, an out-of-process frame, module scripts, workers and wasm under the page CSP, `frame-src` enforced on the frame's own navigation, a 100 MB ArrayBuffer transfer. S-IDE-2: `notify` 9 event volume and rescans while `cargo build` and `pnpm install` run in a scratch worktree; idle CPU; CodeMirror with 50k lines / 5 MB and with a 1 MB line; a reload by diff that keeps the cursor.
- **Out.** Product code.
- **User sees.** Nothing.
- **Areas.** `spikes/ide-fs/` (new), `docs/research/discovery-2026-11-22/spike-ide.md` (new), `docs/perf/`.
- **Depends on.** Nothing (any time in wave 2).
- **Accept.** A result row per check with numbers; W3-06a's debounce and caps and W4-01's frame design are updated from them.
- **Real CLI.** None.
- **Constraints.** C12; scratch folders only; no user data.
- **Risks.** WebView2 version differences on the user's machine (record the version).

## 4. Wave 3: see and steer

Merge order: W3-00 first; then W3-06a, W3-05, W3-01a, W3-01b, W3-01c, W3-11, W3-02a, W3-07, W3-02b, W3-02c, W3-03, W3-04, W3-08, W3-12, W3-06b. W3-09 (V2) runs when D6's second profile is signed in and must finish before W3-03's real-CLI check, W3-07's hook removal and the start of W4-09. W3-10 (S8) runs any time in wave 3 and must finish before W4-08a starts. W3-09 and W3-10 merge whenever done.

### W3-00 Webview hardening before new surfaces · S
- **Goal.** Close the two gaps the browser report found before any second webview, frame or protocol exists (browser §0.7).
- **In.** An app ACL manifest (`tauri_build::Attributes::app_manifest`) so app commands are granted only to the `main` window; refuse to create any non-main WebView2 environment while `DARDANUS_DEV_CDP`, `WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS` or a WebView2 policy override for `dardanus.exe` is present; drop the unused `http://asset.localhost` from the CSP; ADR 0003 rows T16-T24 (proposed).
- **User sees.** Nothing.
- **Areas.** `apps/desktop/src-tauri/{build.rs,capabilities/default.json,tauri.conf.json}`, `webview_env.rs`, `docs/adr/0003-threat-model.md`.
- **Depends on.** Wave 2 merged.
- **Accept.** A second webview showing a local-origin page cannot invoke an app command; the guard refuses under `DARDANUS_DEV_CDP=1`; the bindings test passes; dev mocks still load.
- **Constraints.** C11; brief §9.2, §9.6.
- **Risks.** ACL manifest details in Tauri 2.12.7.

### W3-01a Activity: the line, the tab and Stop · L
- **Goal.** User priority 3: see every running command, agent and workflow of a chat, and stop each one.
- **In.** Orchestration §4 model and §7 places in the chat; ux-audit P0-2 line states in precedence order ("Waiting for you · Bash [Show]", "Running cargo test · 41s", "Agent Explore · 3 tools · 12s", "Thinking · 14s · ~2.3k", "Writing · ↓ 840", "Compacting", "Retrying 2/10 in 8s", "1 message queued"), extending wave 1's indicator; the Activity tab (Now, a Running tree with guide lines, Finished with the last 50); per item Stop (confirmed for agents and workflows), Stop all (the confirm lists the items), Run in background (after 2 s on a foreground Bash or Agent), Output (per D1), Show in chat, Open folder on a click, cloud links only through the link dialog; subagent headers "Background · 14 tools · 31k · 1:42"; notification turns labelled from `origin`; the 30-minute background limit shown; "Stop chat" confirms while background work runs, lists what ends, and offers "End process" (STATUS follow-up); `perTaskStopAffordance` turned on, replacing W2-10's Esc confirm with "N background tasks keep running · Stop all" after an interrupt.
- **Out.** Sidebar, header and title-bar aggregates (W3-01b); workflows, schedules and the checklist (W3-01c); browser rows (W5-01).
- **User sees.** What runs in a chat, for how long, at what token cost, with a Stop on each row.
- **Areas.** `lib/chat/activity.svelte.ts` (new), `components/activity/{ActivityTab,ActivityLine,TaskRow}.svelte` (new), the panel tab and composer slots, `structured/init.rs` (the flag), `lib/i18n/en/activity.ts`, `lib/dev/mocks/activity.ts`, `docs/design/activity.md`.
- **Depends on.** W2-10, W2-09, W2-06.
- **Accept (fake-claude).** A background agent and a background shell appear with live counts; Stop writes `stop_task` only after the click (and the confirm for agents); Esc leaves background agents running and shows the note; "Stop chat" lists what ends; 20 tasks reporting progress keep rAF p95 under 16 ms in the perf mock.
- **Real CLI.** U-check: the user runs a chat that starts a background agent and a dev server and stops each from Activity.
- **Constraints.** C4 (every control a click; nothing cancels or schedules by itself); C11; brief §8.5 (counts from the CLI's set, never from start/stop pairs).
- **Risks.** Event volume (coalesce, cap the Finished list); undocumented controls (feature-detect, "not available").

### W3-01b Activity aggregates: header, sidebar and title bar · M
- **Goal.** See running work across chats without opening them.
- **In.** A header "N running" chip and a "Background" state pill; background-task count badges on chat rows and sums on project rows, also when collapsed (W2-07b already shows the state counts); an app-wide "N running" popover in the title bar (ux-patterns §2.7) with Show in chat and Stop (the same confirms as W3-01a); the running count for W3-11's status bar.
- **Out.** Grouping and the Needs-you group (W6-02).
- **User sees.** Running counts on chat and project rows and in the title bar.
- **Areas.** `components/activity/{RunningPopover,RunningChip}.svelte` (new), the sidebar, header and title-bar badge slots, `lib/chat/activity.svelte.ts` (selectors only).
- **Depends on.** W3-01a, W2-07b.
- **Accept (fake-claude).** Sidebar, header and title-bar counts match the Activity tab and come from the CLI's set; counts survive a collapse; the popover's Stop needs the confirm.
- **Real CLI.** In W3-01a's U-check.
- **Constraints.** C4; brief §8.5; C5 (no account offered from a count).
- **Risks.** Layout churn in the sidebar (slots only).

### W3-01c Workflows, schedules and the checklist · M
- **Goal.** Workflows ask before they run, schedules are visible, and Claude's task list has a home.
- **In.** Workflow rows and the Workflow approval card (name, planned phases from the input, a token caution, the ultracode note; Once, Always, Deny) through the card-variant registry; scheduled rows ("Every 5 min · next 14:35") with "Ask to cancel", which only prefills a message for the user to send; the Activity tab's Scheduled and Checklist sections; the checklist from Task tools with a per-profile "Show Claude's checklist" switch (`CLAUDE_CODE_ENABLE_TODO_TOOLS=1` per D7, through the per-session `--settings` env, next start; L17) replacing the sticky todo card.
- **Out.** Workflow phases from internal files (W6-03).
- **User sees.** A Workflow card, scheduled loops with their next run, a checklist when turned on.
- **Areas.** `components/cards/WorkflowCard.svelte` (new), `components/activity/{ScheduledSection,ChecklistSection}.svelte` (new), `plugin.rs` (the `--settings` env entry only), `env.rs` test, `apps/desktop/src-tauri/src/profiles.rs` (the switch), its settings section.
- **Depends on.** W3-01a, D7.
- **Accept (fake-claude).** A workflow and a cron appear; the Workflow card answers only on a click; "Ask to cancel" only fills the draft; the checklist fills with Task tools on; with the switch off, no env variable and no `--settings` env entry; the poisoned-environment test updated.
- **Real CLI.** V1 Q12 shapes.
- **Constraints.** C4; C3 (only per D7); C9.
- **Risks.** Task tools are off by default on newer models; an empty checklist is normal (amendments HOOK-89).

### W3-02a Extensions: what this chat has loaded, and MCP sign-in · L
- **Goal.** User priority 7, part one: see the MCP servers, plugins, skills, agents and commands a chat loaded, and fix MCP sign-in.
- **In.** Extensions §3.1 and §5 A, B, E; gaps G2, G3, G4, G5, G10, G11, G12 (display); ux-audit P1-2 and P1-10; the useful part of E9. Keep init `skills`, `agents`, `plugin_errors`, `mcp_servers[].source`, plugin paths (Dardanus's own bridge marked, and shown only when the chat loaded it, per W3-07's ADR and L20), `terminal_slash_commands`, `fast_mode_state`; a `sessionCatalog` event from `initialize` (agents, output styles); `mcp_status` only per D1: when the Loaded tab or the Session popover opens, then while it stays open and a server is pending at 2, 5 and 15 s after opening, then stop, and after a toggle, reconnect or sign-in click; never because the composer chip is visible; `McpServerView` with values stripped (env and header names, URL origin, program basename and argument count; `config` never stored or logged); tool-to-server mapping from `mcp_status` tool lists (fixes plugin servers); a Loaded tab (servers with status, source, tool counts and use counts; plugins with load errors; skills by source with tokens and "N not listed"; agents; instructions; output style; hooks read from files); the Session popover (W2-07a) extended; an Extensions composer chip that shows a count only when something failed or needs sign-in, from init `mcp_servers` and replies already received. Actions on a click: Reconnect (`mcp_reconnect`); Off for this chat (`mcp_toggle`, only if V2 shows it does not persist into `.claude.json`, else W3-02b's next-start route); **Sign in** for `needs-auth` servers: `claude mcp login <name>` with the profile env, in the project cwd only after the project's Dardanus trust (its `.mcp.json` `headersHelper` can run), else in an empty Dardanus-owned cwd for user-scope servers; browser mode, output dropped, the console fallback, then `mcp_reconnect`; account connectors link to the vendor's connector settings in the system browser after the full URL is shown.
- **Out.** Per-chat switches (W3-02b); the `/` menu and timeline chips (W3-02c); the library (W4-06, W4-07).
- **User sees.** A Loaded tab and popover; a working sign-in for MCP servers that need it.
- **Areas.** `stream/init.rs`, `structured/{init,control}.rs`, `crates/dardanus-adapter-claude/src/mcp_login.rs` (new), `apps/desktop/src-tauri/src/extensions.rs` (new), `lib/extensions/*` (new), `components/extensions/*` (new), the panel, composer and header slots, `lib/i18n/en/extensions.ts`, `docs/design/extensions.md`.
- **Depends on.** W2-00a, W2-00b, W2-01, W2-07a (popover), W2-12 (policy marks on servers), D1; W3-05 for token figures (soft).
- **Accept (fake-claude).** With the Loaded tab open, `pending` becomes `connected` through bounded `mcp_status` requests that stop when nothing is pending or after 20 s; with only the composer on screen, no `mcp_status` is written across five turns (a stdin-write counter); plugin errors show; the bridge row has no switch and is absent when the chat loaded no bridge; `mcp__plugin_<p>_<s>__<tool>` maps to the right server; a fixture with env values in `config` never shows them in events or logs; the login runner starts only on a click, refuses an untrusted project cwd and keeps no output.
- **Real CLI.** V2 (`mcp_status` shapes, `mcp_toggle` persistence, `claude mcp login` in browser mode, reconnect after login).
- **Constraints.** C2 (no `.claude.json` read; `config` treated as secret; login output dropped); C4 (state changes on clicks only; reads per D1); C6 (neutral labels); C10 (login after trust); C12 (no catalog requests; link-out after the URL dialog); C11.
- **Risks.** `mcp_status` details for raw clients; text formats of `claude mcp` commands.

### W3-02b Extensions: per-chat choices · M
- **Goal.** Turn extensions off or on for one chat without editing user or project files (extensions §4.1, G7, G14).
- **In.** Per-chat overrides in the chat options, written at the next start into the generated `--settings`: `enabledPlugins` (`false` for installed plugins; `true` only for plugins `claude plugin list --json` reports installed, so nothing is fetched; the bridge entry kept only while `-p` chats still pass `--plugin-dir`, per W3-07's ADR and L20), `skillOverrides`, `deniedMcpServers` and `disabledMcpjsonServers`, `disableClaudeAiConnectors`, `Agent(<name>)` deny rules, `outputStyle`; live where documented: `apply_flag_settings {enabledPlugins: <full map>}` plus `reload_plugins {hold_on_cache_impact: true}` with the held dialog ("Apply now: the next message re-reads the conversation without cache" or "At the next start"), `apply_flag_settings {skillOverrides}`; agents and output style next start only ("Apply now" restarts on a click through the transparent resume, and its dialog says approvals given in this chat will be asked again); `reload_skills` and `reload_output_styles` on a click; managed values from W2-12's PolicyView shown read-only; `ALLOWED_SETTINGS_KEYS`, value validation, schema tests and the psm1 allowlist extended together; lightweight "changed during this chat" marks (rule 11).
- **User sees.** Switches in the Loaded tab and the Extensions chip.
- **Areas.** `plugin.rs`, `scripts/lib/DardanusDev.psm1`, `structured/control.rs`, `apps/desktop/src-tauri/src/extensions.rs`, `components/extensions/*`.
- **Depends on.** W3-02a; W2-04 (the `settings_not_in_effect` watch); W2-11 and W3-07 (serial `plugin.rs` edits); W2-12.
- **Accept.** The generator emits only allowlisted keys; never `true` for a plugin that is not installed; the bridge entry follows the `--plugin-dir` decision; `permissions` is never sent live (ControlClient test); a held reload shows the dialog; the Apply-now restart dialog carries the approvals sentence; a plugin locked by a policy fixture has no switch; a skill state applies on the next fake turn; a bad key stops the chat through the watch.
- **Real CLI.** V2 (`enabledPlugins` live plus `reload_plugins`, `deniedMcpServers` status label, `skillOverrides` timing).
- **Constraints.** C8 (managed values win; no `--mcp-config`, `--plugin-dir` or `--strict-mcp-config` tricks); C9 (the bridge plugin unchanged); C4; restrictions and selections only, never allow rules.
- **Risks.** Prompt-cache cost of toggles (asked first); an invalid `--settings` file is ignored silently (guarded by the W2-04 watch).

### W3-02c Extensions: the `/` menu and timeline chips · M
- **Goal.** Find a command or skill by what it does, and see in the timeline which extension did what.
- **In.** The `/` menu grouped by source with aliases, argument hints, fuzzy match on name and description, recents first, terminal-only commands hidden (on W2-07a's ARIA combobox); timeline chips: server and source on MCP rows, "Used skill <name> (<plugin>)", the agent's source on subagent blocks.
- **Out.** The library (W4-06).
- **User sees.** A grouped, searchable `/` menu; source chips on rows.
- **Areas.** `lib/chat/composer.ts` (`/` menu), `components/composer/SlashMenu.svelte`, `components/chat/rows/*` (chips), `lib/i18n/en/extensions.ts`.
- **Depends on.** W3-02a, W2-07a, W2-05.
- **Accept (vitest).** The `/` menu lists all 96 fixture commands grouped; a description word finds its command; recents come first; terminal-only commands are hidden; MCP and skill rows carry their chips.
- **Real CLI.** None.
- **Constraints.** C4 (a pick only fills the draft); C6.
- **Risks.** Menu performance with many skills (virtualize above 200 rows).

### W3-03 Bypass permissions for worktree chats · M
- **Goal.** The user's bypass request, inside C7 (bugs-reported 1, P5, cli-features §4, ux-audit P0-3, amendments CLM-17, CLI-03, SET-58/59).
- **In.** An ADR "Bypass in Dardanus worktree chats" (D2). The adapter, not the UI, checks that the chat's cwd is a registered Dardanus worktree and that the chat has the opt-in. The policy pre-check comes from W2-12's PolicyView (`permissions.disableBypassPermissionsMode` from every scope, `disableAutoMode`); the CLI's refusal (including `--restricted` and server-managed values) is authoritative and shown as is. A per-chat opt-in dialog each time it is turned on: no prompts for edits, commands or network, including `.git`, `.claude`, Dardanus's runtime plugin and the `--settings` file; a worktree is not the container or VM the docs require; native Windows has no Bash sandbox; plan mode stops blocking edits; deny rules, ask rules and the always-asked actions remain; Dardanus's browser site approvals still apply; turning it on restarts the chat at the next message, so approvals given in this chat will be asked again. Every launch of an opted-in chat passes `--allow-dangerously-skip-permissions` (moved from `FORBIDDEN_FLAGS` into an opt-in check); `--dangerously-skip-permissions`, `permissions.defaultMode: bypassPermissions` and `skipDangerousModePermissionPrompt` stay forbidden everywhere; `set_permission_mode bypassPermissions` is accepted only with the opt-in; after a transparent restart the chat's last pick is passed as `--permission-mode bypassPermissions` only while the opt-in is on (the ADR records this). Visible state: a shield-off icon and the word "Bypass" (colour per L7) on the mode chip, the header, the sidebar row and the title bar; the mode menu row is disabled with its reason ("Not a worktree chat", "Turned off by policy") until available; a runtime-file change ends a bypass chat through the job with a notice; plan-mode copy never claims to block edits while bypass is available.
- **Out.** Bypass in the main checkout or as a default (D2).
- **User sees.** "Bypass permissions" in worktree chats, behind a clear confirmation.
- **Areas.** `adapter.rs`, `structured/{lifecycle,control}.rs`, `policy.rs` (consumer only), `apps/desktop/src-tauri/src/sessions/` (`session_set_bypass_opt_in`), `components/composer/OptionChips.svelte`, `components/chat/BypassDialog.svelte` (new), header, sidebar and title-bar badge slots, `docs/adr/`.
- **Depends on.** W2-11, W2-12, W1 (modes), D2, W3-09 (real check).
- **Accept (fake-claude).** For every launch path, a non-worktree chat and a worktree chat without the opt-in never get a bypass flag (unit and runtime tests); with the opt-in, every launch has `--allow-dangerously-skip-permissions`; `set_permission_mode bypassPermissions` is refused before the opt-in; a `disableBypassPermissionsMode` fixture in any scope disables the row with "Turned off by policy"; a fake policy refusal shows verbatim; the opt-in dialog carries the approvals sentence; a runtime-file change ends the chat; turning the opt-in off drops the flag at the next launch.
- **Real CLI.** V2, in a scratch worktree: the switch succeeds with the flag; ask rules, AskUserQuestion and `requiresUserInteraction` tools still reach `can_use_tool` (cli-features §9 item 6); the error text without the flag; the mode reported in `system/status`.
- **Constraints.** C7 as written; C8 (never work around a refusal); C4 (the opt-in and the pick are clicks; this dialog is Dardanus's own, `-p` shows none); C10 (worktree trust still required); C11.
- **Risks.** Expectations set by the official Desktop app, which allows bypass in any folder (D2).

### W3-04 Per-chat accounts: the chip, defaults and rules · L
- **Goal.** User priority 5, part one: choose the account in every composer (profiles.md §0.1, §0.6, §0.7, §3.1-§3.3, §3.6-§3.9).
- **In.** T1, T5, T7-T9, T11 UI, T12, T13; ux-audit P0-7, P2-9; ux-patterns §10. The home chip picks for this draft only (never the global default); `resolveAccount` precedence (the draft's pick, the project default, the longest folder rule, the account of the project's latest chat, the global default, the first signed-in account) with a reason line; a signed-out preselection stays and Send reads "Sign in to <account>"; "Use <account> for every new chat in <project>"; Folder rules with a warn flag and the contradiction line; the open chat's read-only chip (W2-07a) gains "Continue in another account…", disabled until W4-09; header menu "Continue in a terminal…" (copies the `CLAUDE_CONFIG_DIR=… claude --resume <id>` command, notes that `-p` chats are not in `/resume`, warns while the lock is held; brief §5.5); a footer overview with "New chats use ▸", on W2-07b's "Default for new chats"; an account avatar at the start of chat rows (hidden with one account; accessible names "title, account, state"); account colours moved away from state hues (T8); the account kind from `initialize.account.subscriptionType` (checked against `[a-z_]{1,32}`; nothing else of `account` kept) confirmed by the user, with ZDR and HIPAA questions for organization accounts; account wording for W2-03's `chatIdentityChanged` refusal.
- **Out.** The continue-in-another-account copy (W4-09); T2-T4 (W2-07b); the identity guard and the cap refusal (W2-03).
- **User sees.** An account chip in every composer, a clear default, folder rules.
- **Areas.** `lib/chats.ts`, `components/Composer.svelte`, the composer chip slot, `components/AccountMenu.svelte`, sidebar avatar slot, `lib/accounts/model.ts`, its settings sections, `stores/accounts.svelte.ts`, `lib/prerequisites.ts`, `apps/desktop/src-tauri/src/{profiles,projects,settings}.rs`, `structured/init.rs`, `crates/dardanus-core/src/model.rs`, `lib/i18n/en/accounts.ts`, `docs/design/accounts.md`.
- **Depends on.** W1 (per-profile model cache), W2-03, W2-07a, W2-07b; D3.
- **Accept (vitest and Rust).** The `resolveAccount` table; a composer pick never sets the global default; the result is the same for any rate-limit state; signed-out kept and labelled; the C5 test and scan from W2-05 extended: every refusal, rate-limit and `creditsRequired` notice renders no account action, and the fork entry exists only in the chip and the header menu; a fixture `account` with an e-mail and an organization never reaches events or logs; one account hides the avatars.
- **Real CLI.** V2 (`subscriptionType` per profile; a work profile only with the user's consent).
- **Constraints.** C5 (central: choice never depends on usage, limits or errors); C2 (no credential files; e-mail and organization never kept); C3; C12.
- **Risks.** Plan detection is a hint (the user confirms).

### W3-05 Context, usage and effective settings · M
- **Goal.** Show context use, plan limits and the effective effort (cli-features finding 8, C1, C6, A5, A11, D13, D19, D20; P27; ux-audit P2-3, P2-6; bugs-reported 5 residual).
- **In.** A context ring beside the model chip whose figure comes from the last turn's usage (no request; amber at 90%; "42k of 200k, auto-compact at …"); `get_context_usage {detail:"summary"}` (pinned to `summary`) only per D1: when the Usage tab or the ring's popover opens, and at most once after each `turnCompleted` while it stays open → `contextUsageReported`; the Usage tab breakdown (categories, instruction files with tokens, MCP tools, skills, agents); the effective effort from `get_settings` on the same triggers, keeping only `applied.effort` (the response may hold env values), shown as "capped at …" when it differs; plan limits per profile from `rate_limit_event` ("as of HH:MM", greyed after reset; "Plan usage: run /usage" without data), also fed to W3-11's status bar; "Check plan usage" sends `get_usage` only on that click (D1); the turn footer shows tokens (in, out, of which thinking) and the cost estimate only behind its label and a setting; assistant messages with `context_usage` or `usage_report` render as tables.
- **User sees.** A context ring, a Usage tab that explains where context goes, honest effort and limits.
- **Areas.** `structured/control.rs`, `stream/{assistant,result}.rs`, `components/chat/panel/UsageTab.svelte`, the composer ring slot, `components/chat/rows/{TurnFooter,AssistantText}.svelte`, `lib/chat/events/usage.ts`, `lib/i18n/en/usage.ts`.
- **Depends on.** W2-00a, W2-00b, W2-04 (P9), D1.
- **Accept (fake-claude).** The ring fills from the last turn's usage; with only the composer on screen, no `get_context_usage` or `get_settings` is written across five turns (a stdin-write counter); with the Usage tab open, at most one request per turn; a `get_settings` reply with env values keeps only the effort; `get_usage` is written only after the click; cost hidden by default.
- **Real CLI.** V1 (`get_context_usage` latency, `get_settings` shape); V2 (`get_usage` is the CLI's own request).
- **Constraints.** C12 (Dardanus calls nothing; `get_usage` only on a click); C4 per D1; C5 (limits inform, never suggest another account); C2.
- **Risks.** `detail: "full"` makes token-count API calls: the client cannot send it.

### W3-06a Workspace service and the file protocol · L
- **Goal.** One Rust service owns file access for previews and the IDE (ide §4.1, §4.4, §5.1-§5.3, §5.5, §5.6, §9; L9).
- **In.** A new crate `dardanus-workspace`: roots (project, worktree, chat cwd and added folders, the session's attachments read-only, a picked file) built only in Rust, each with a `RootId` and a per-run 128-bit token; the path guard (input checks, join, open with share flags, `GetFinalPathNameByHandleW` containment, UNC refusal, the deny list: `DARDANUS_HOME` except the session's attachments, the profile config folders' protected paths, `%APPDATA%\Anthropic`, credential names anywhere, the hard-link check) with the hostile corpus; read text (BOM, UTF-8, `chardetng` plus `encoding_rs`, `TextMeta`), read ranges, batched stat, lazy ignore-aware listing (protected entries never listed, junctions badged and never followed), file kinds, CSV paging, a line index for large text; one watcher per root (`notify` 9 with the debouncer, batches at least 100 ms apart or as W2-14 measured, `.git/objects`, `node_modules` and `target` dropped); the `dardanus-fs` protocol (`/r/`, `/t/` thumbnails via `image` and `resvg`, `/c/` capability URLs; GET, HEAD and OPTIONS only from the `main` webview label; `nosniff`, sandbox CSP for HTML, SVG, XML and PDF, ETag, CORS to the app origin, CORP same-site; Range parts of at most 1 MiB; whole bodies capped at 32 MiB); CSP additions for images, media and fonts; `open_external` (VS Code, Cursor and Zed through their URL handlers via `ShellExecuteW`, never `cmd.exe`; Show in Explorer; the default app with the executable block list); ADR "File access".
- **User sees.** Nothing yet (W3-06b builds on it).
- **Areas.** `crates/dardanus-workspace/` (new), `crates/dardanus-core/src/workspace.rs` (new types), `apps/desktop/src-tauri/src/{workspace.rs,fsproto.rs}` (new), `tauri.conf.json` (CSP), the ipc.rs block, `deny.toml`.
- **Depends on.** W3-00; W2-09 (attachments root); W2-14 (S-IDE-1 and S-IDE-2 results); W2-11 (worktree roots, soft).
- **Accept.** Every hostile path case is denied (junction, symlink, hard link to a fake credential file, 8.3 alias, alternate data stream, `CON.txt`, UNC, long path, mixed case); the protocol is unreachable from a non-main webview; a video seeks through Range; SVG carries the sandbox CSP; idle CPU about 0 with three watched roots; a 1 GB log is indexed in under 1 s; CP1251, CP866 and UTF-16 with a BOM decode correctly.
- **Constraints.** C2 (the §3.2 list applies to every file operation); brief §9.2, §9.4, §9.5 (no paths or contents in logs); C12; C10 (no repository code runs).
- **Risks.** Windows sharing violations and long paths; watcher storms during builds (calibrated by W2-14).

### W3-06b Chat previews: links, preview tabs and rich tool cards · L
- **Goal.** User priority 4, part one: open what the agent touched, from the chat (ide P0 UI, §8.2-§8.4; ux-audit P1-7, P1-9; cli-features D2-D4; ux-patterns §7.1-§7.2).
- **In.** A centre tab strip `[Chat] [preview]` with a tab-kind registry (single click previews, double click pins; "Open to the side" in W4-02); viewers: CodeMirror 6 read-only (lazy chunk), images (zoom, pan, 1:1, checkerboard), SVG as `<img>` plus its source, video and audio with Range, Markdown (the existing renderer, relative images inside roots only), a JSON tree (worker, up to 50 MB), a CSV grid, a large-text and log viewer (tail, ANSI colours), a hex view; KaTeX in the chat and in Markdown (a lazy chunk; moved from W4-02); paths become links in tool rows, cards, Markdown and diff headers when they resolve inside the chat's roots (batched stat); other paths stay text with "Open read-only…"; the path context menu (Attach as context, Open in VS Code, Cursor or Zed, Show in Explorer, Copy absolute or relative path or name); rich cards from W2-09 (Read excerpts with real line numbers and "Open at line", image thumbnails and a lightbox, a PDF card with a page strip, Edit and Write diffs from the CLI's own patch with Review and Open, commit and push chips from `gitOperation`, MCP resource links); the composer accepts PDF, text and JSON attachments (the runtime already does); an `@` file picker (the CLI's `file_suggestions`, driven by the user's typing, until W4-05's index); chips show exactly what will be sent.
- **Out.** PDF and HTML viewers (W4-01), editing (W4-02).
- **User sees.** Clickable paths, preview tabs, images, diffs and formulas in the chat.
- **Areas.** `lib/workspace/{ports,ipc,store.svelte}.ts` (new), `components/workspace/*` (new), `components/AppShell.svelte`, `components/chat/rows/*` (links and cards), `components/chat/ChatComposer.svelte` (`@` picker, attachment types), `lib/markdown.ts`, `apps/desktop/package.json` (CodeMirror and KaTeX pins), `scripts/check-npm-licenses.mjs`, `lib/i18n/en/workspace.ts`.
- **Depends on.** W3-06a, W2-09, W2-05; merges after W3-01a.
- **Accept (fake-claude).** A tool path opens a preview tab at its line; paths outside the roots and UNC paths never become links; viewer scenarios in ui-snapshot; an SVG with a script never runs; a remote Markdown image stays text; the editor and KaTeX chunks load lazily and the main chunk grows by under 50 KB; a hostile TeX fixture renders as text; `@` inserts `@path`; a PDF attachment is sent as a document block; replayed history shows thumbnails.
- **Real CLI.** `@path#a-b` in `-p` (V2).
- **Constraints.** Brief §9.2; C2 (protected files never shown); C4 (attach and insert are drafts); C12.
- **Risks.** Layout churn: the chat-only view stays the default.

### W3-07 Permissions view and the elicitation route · M
- **Goal.** See the rules that apply (bugs-reported 2 residual, P6, cli-features B8, B14, ux-audit P0-4 and P2-8) and move MCP elicitations onto the chat's own channel (P22).
- **In.** A Permissions view per chat and project from `list_permission_rules` (rules with sources, workspace directories, managed-only, errors, withheld; on open per D1), grouped Allow, Ask and Deny by scope; managed and session entries read-only; "Edit rules…" on a card opens it filtered; the chat's Folders list (`--add-dir`, from W2-06); no write path (L2 default). Elicitation: serve `elicitation` control requests as cards (form and URL modes; URLs only through the link dialog), answer `{action, content}` on a click, close on `elicitation_complete`; remove the structured plugin's `Elicitation` HTTP hook once V2 Q17 shows the stdio route works (one route, no network endpoint; it also works under `allowManagedHooksOnly` and managed `disableAllHooks`, which W2-12 detects). The ADR "Elicitation route" also decides whether `-p` chats still pass `--plugin-dir` once that hook is gone (`STRUCTURED_HOOK_EVENTS` holds only `Elicitation`; L20), and W3-02a and W3-02b follow it.
- **User sees.** Settings › Permissions and a per-chat rules list.
- **Areas.** `structured/{control,interactions}.rs`, `plugin.rs` (`STRUCTURED_HOOK_EVENTS`, the `--plugin-dir` decision), `adapter.rs` (`--plugin-dir` for `-p`), `apps/desktop/src-tauri/src/sessions/`, `components/permissions/*` (new), its settings section, `components/cards/*` (elicitation variant through the registry).
- **Depends on.** W2-06, W2-12, D1, W3-09 (Q17).
- **Accept (fake-claude).** Rules listed with sources, session grants marked, managed read-only, no save IPC exists; an elicitation request becomes a card answered only on a click; decline and cancel; expiry declines; without the hook, structured chats register no HTTP hook, and, if the ADR so decides, pass no `--plugin-dir` (launch-arguments test).
- **Real CLI.** V2 Q17, `list_permission_rules` shape.
- **Constraints.** C11 (one network route less); C4; C9 (the template only loses a hook: ADR note); C8; brief §8.4, §9.4 (Dardanus adds no allow rules).
- **Risks.** If the CLI sends no stdio elicitation while the hook is absent, keep the hook and the `--plugin-dir`.

### W3-08 Chat lifecycle and session actions · M
- **Goal.** The chat menu and queue controls of the official apps (ux-audit P1-8; cli-features C4, C10, C14, D15, D17; protocol §3 item 10).
- **In.** Archive (an archived section in the sidebar), Delete… (removes the chat from Dardanus; the CLI's transcript follows its own retention, which the dialog says), Export as Markdown (to a file the user picks), Copy session id, Open folder, Compact now (a small dialog; sends `/compact [focus]` as the user's visible message), Recap (sends `/recap`), a goal chip for a typed `/goal` with Clear; rename sends `rename_session {title, source:"host"}` while a process runs and emits a title event so the sidebar updates (STATUS follow-up); queued bubbles get Take back (`cancel_async_message`) and Send now (take back, then send with `priority: "now"`, one click); hover Archive and a ⋯ menu on chat rows.
- **User sees.** A full chat menu; queued messages can be taken back.
- **Areas.** `apps/desktop/src-tauri/src/sessions/`, `crates/dardanus-store/` (archived flag, export), `structured/control.rs`, header menu items, sidebar row hover actions, `components/chat/rows/UserBubble.svelte`, `components/chat/CompactDialog.svelte` (new).
- **Depends on.** W2-00a, W2-00b, W2-04, W2-07a.
- **Accept (fake-claude).** A rename while running writes one `rename_session` and the sidebar updates without a reload; archive hides and lists; export contains no hidden characters and respects caps; Take back removes the bubble after the receipt; Compact sends exactly the dialog's text.
- **Real CLI.** V2 (`cancel_async_message` receipt; `rename_session` and `claude --resume <name>`).
- **Constraints.** C4 (each action a click; commands are visible user messages); C2; C12.
- **Risks.** Delete semantics against the archive pass (W6-01).

### W3-09 Verification spike V2: accounts, extensions CLI, bypass · M
- **Goal.** Settle what waves 3-4 need from the real CLI.
- **In.** Profiles §2.4 items 1-8 (S4, two signed-in dev profiles, plus `--system-prompt-snapshot off`); protocol Q8 (cross-profile resume) and Q17 (elicitation with and without the hook, with a tiny eliciting MCP server in the spike folder); extensions §8 items 1-14 not done in V1: `mcp_status` vs `liveReply`, `mcp_toggle` persistence, the `deniedMcpServers` label, `enabledPlugins` live, item 7 the probe (no transcript or session file written, which hooks fire, network seen, time until servers leave `pending`), `claude mcp login`, `add-json` with stdin, `plugin install` `shownCommand`, `plugin list --available` on a fresh profile and whether `plugin list` and `marketplace list` touch the network, `settings_not_in_effect`, `--include-hook-events` volume; cli-features §9 item 6 and W3-03's bypass checks in a scratch worktree; a same-account branch with `--resume <id> --fork-session` (W3-12); `cancel_async_message`; `rename_session`; `@path#a-b`; `get_usage`. At most 12 short haiku turns.
- **Areas.** `spikes/stream-probe/`, `docs/research/spikes.md`, `docs/research/discovery-2026-11-22/spike-v2.md` (new), `fixtures/claude/2.1.330/`.
- **Depends on.** D6 (both profiles), W2-02.
- **Accept.** An answer row per item; scrubbed fixtures; the turn count logged.
- **Constraints.** As V1. `claude plugin` and `claude mcp` mutations only in the spike profiles, never the user's own login or `%USERPROFILE%\.claude*`.
- **Risks.** Both profiles must be signed in.

### W3-10 Spike S8: the browser pane and the in-band MCP route · M
- **Goal.** Decide the browser embedding (option C or A) and the agent route before wave 4 builds on them (browser §7 S8, §8; L13).
- **In.** A standalone project `spikes/browser-pane/` (own empty `[workspace]`): own WebView2 controllers in a child HWND of a Tauri window; a separate data folder and profiles; no `__TAURI_INTERNALS__` or `chrome.webview` messaging on a test page; fetches to `ipc.localhost` and `tauri.localhost` fail; no `--remote-debugging` in the browser processes' command lines; CDP navigate, AX tree, click, screenshot, console and network events through `CallDevToolsProtocolMethod`; host-only cookie semantics; WebView2 `Local State` encryption (`app_bound_encrypted_key` present or not); hidden or occluded tab rendering; RAM per identity and tab; the airspace freeze-frame; focus and accelerators; a localhost OAuth popup. The in-band SDK MCP check (moved here from V3): a `type:"sdk"` entry with fake-claude first, then 2 short haiku turns through `clean-env.ps1`: accepted from a raw client, the order of `tools/list`, `tools/call` and `can_use_tool`, `timeout` and `tools` policy honoured, `_meta` contents recorded. Then the ADR "Browser embedding and the in-band MCP route" drafted (proposed) from the results; if option C fails, it picks option A with the three requirements browser §2 lists.
- **Out.** Product code (W4-08a).
- **User sees.** Nothing.
- **Areas.** `spikes/browser-pane/` (new), `docs/research/discovery-2026-11-22/spike-s8.md` (new), `docs/research/spikes.md`, `docs/adr/` (proposed).
- **Depends on.** D6 (2 turns); W3-00's guard design (soft).
- **Accept.** A result row per check; the proposed ADR; the turn count logged.
- **Real CLI.** 2 short haiku turns.
- **Constraints.** C2 (no vendor sign-in page loads); C3; C11; C12; clean-env and scratch rules as V1.
- **Risks.** Own-controller engineering may take longer than a spike; time-box it and record what is left for W4-08a.

### W3-11 Attention: notifications, the status bar and login expiry · M
- **Goal.** Know when a chat needs you or finished without looking at it, and see the app's health at a glance (brief §8.2, §8.8; ux-audit P1-5).
- **In.** Windows toasts when a chat needs you (a card opened) or finishes while the window is unfocused; "finished" only when no background task remains; a toast names only the chat and the tool, opens the chat or the card on a click, and never answers; a taskbar overlay badge with the needs-you count; a Notifications settings section with a switch per kind. The status bar (brief §8.2): profiles signed in, the latest limits per profile (W3-05), the app-wide running count (W3-01b), the CLI version and "Claude Code updated: re-verify" (W2-04's `cliVersionChanged`), the policy badge (W2-12), and login-expiry warnings (amendments CLN-13): the range from `loginExpiresAt` minus 3 days to `loginExpiresAt`, taken from the existing `claude auth status` check, a warning from 10 days before, escalation after the earlier date, null or absent as unknown, re-read after each re-login, plus `result.credential_expires_at` when a result carries it.
- **Out.** The Needs-you group, grouping, the rail, search and the tray (W6-02).
- **User sees.** A toast when a card opens in another chat; a taskbar count; a status bar with accounts, limits, running work, the CLI version and sign-in expiry.
- **Areas.** `apps/desktop/src-tauri/src/notifications.rs` (new), `components/StatusBar.svelte` (new), the `AppShell.svelte` status-bar slot, its settings section, `apps/desktop/src-tauri/src/profiles.rs` (expiry fields), `lib/i18n/en/attention.ts`.
- **Depends on.** W3-01a, W2-04, W2-12; W3-01b and W3-05 (soft, for their figures).
- **Accept (vitest and Rust).** A toast click only opens the chat or card (no answer path reachable from the toast handler); toast text carries no command, path or prompt text; the badge count matches the open cards; "finished" is not sent while a background task remains; the expiry warning appears 10 days before and escalates after the earlier date; a version change shows once; C5: neither toasts nor the status bar offer or name another account for a limit.
- **Real CLI.** None new (expiry fields from the existing auth-status run).
- **Constraints.** Brief §8.4 (no approve from a toast); C4; C5; C2 (expiry from the auth-status output fields only, never a credential file); C12.
- **Risks.** Windows toast activation from an unpackaged debug build (an AppUserModelID is needed).

### W3-12 Branch chat in the same account · M
- **Goal.** Continue a chat from here in a new chat of the same account (cli-features C8, P1), without the staging the cross-account copy needs.
- **In.** "Branch chat" in the chat menu and "Branch from here" on user bubbles: a new chat row in the same profile whose first launch passes `--resume <id> --fork-session` (documented); the init guard (a new id: adopt it; the source id: stop through the job and report `forkFailed`); linked chats (the parent's history above a divider by reference, the fork glyph); the first message is sent on the same click only if the user typed one; stored terminal-era chats continue as structured chats through a same-account branch (STATUS follow-up); `capabilities.fork = true` for the same account.
- **Out.** Continuing in another account (W4-09); conversation rewind at a message (W5-07).
- **User sees.** "Branch chat" that keeps the original untouched.
- **Areas.** `apps/desktop/src-tauri/src/sessions/branch.rs` (new), `adapter.rs` (fork-arguments helper), `structured/init.rs` (guard), `crates/dardanus-store/` (lineage, migration), `components/chat/LineageDivider.svelte` (new), the header menu item, the sidebar glyph slot, a fake-claude fork scenario.
- **Depends on.** W3-08 (the chat menu), W2-03.
- **Accept (fake-claude).** The arguments; the init guard in all three cases; the source transcript's hash is unchanged; the branch shows the parent's history by reference; nothing is sent without the click; C5 (same account only, no account choice offered).
- **Real CLI.** V2 (one branch of a real chat, 1 haiku turn).
- **Constraints.** C4; C5; C2 (no file staged).
- **Risks.** Lineage display when the parent is deleted or archived (keep a stub).

## 5. Wave 4: the workspace, the library, the browser for the user, the account copy

Merge order: W4-01, W4-02, W4-05, W4-03, W4-04, W4-06, W4-07, W4-09, W4-08a, W4-08b (the browser is mostly a new crate; its tab-kind registration rebases on W4-02).

### W4-01 Viewer frames: PDF and static HTML · M
- **Goal.** Risky parsers run in sandboxed frames from a second origin (ide §5.4, §5.5, §6; S-IDE-1).
- **In.** A `dardanus-view` protocol serving bundled viewer pages from a separate Vite build, each with its own CSP (`'wasm-unsafe-eval'` only there, `connect-src 'none'` plus capability URLs); `<iframe sandbox="allow-scripts allow-same-origin">`; a versioned `postMessage` schema with source checks and size caps, ArrayBuffer transfer, capability URLs above 64 MiB; a frame pool per kind; the PDF viewer (pinned `pdfjs-dist`, `isEvalSupported: false`, scripting off, no Liberation fonts; thumbnails, text layer, find); a script-less static HTML view ("Run" opens the browser pane once W4-08b lands); the chat's PDF card opens it; ADR "Viewer frames and the CSP split"; `dardanus-fs` and `dardanus-view` hosts added to the browser's navigation block list.
- **Areas.** `apps/desktop/src-viewers/` (new Vite project), `apps/desktop/src-tauri/src/viewproto.rs` (new), `tauri.conf.json` (`frame-src`), `components/workspace/ViewerFrame.svelte`, licence checks and notices.
- **Depends on.** W3-06a, W3-06b, W3-00, W2-14 (S-IDE-1).
- **Accept.** Frame IPC is refused even with a captured invoke key (S-IDE-1: on Windows Tauri injects `__TAURI_INTERNALS__` into every frame, so viewer pages are served by Dardanus's own WebView2 request handler on a host Tauri does not register, with the frame CSP on every response including workers; the probe reruns on every Tauri upgrade; see spike-ide.md items 1-27); a fetch to `ipc.localhost` fails; frame navigation is limited; a PDF with JavaScript and a FontMatrix payload never runs code; a 100 MB ArrayBuffer transfers; HTML previews run no scripts.
- **Constraints.** Brief §9.2; C12; brief §12.4 (bundled files reviewed by hand).
- **Risks.** Out-of-process frames on WebView2 157: confirmed by S-IDE-1 (separate CDP targets, parent unaffected by a busy frame).

### W4-02 Files, tabs and the editor · L
- **Goal.** User priority 4, part two: edit files (ide §3, §4.2, §4.3, §4.5; S-IDE-2).
- **In.** CodeMirror 6 for every code surface and dropping `@pierre/diffs` (ADR "Editor engine", a deviation from brief §7); large-file modes; the Files tab with the tree (New, Rename, Duplicate, Delete to the Recycle Bin, drag-move with a confirm); tabs with preview and pinned states restored per root; "Open to the side" (paneforge); keys (Ctrl+P, Ctrl+Shift+F, Ctrl+Shift+E, Ctrl+S, Ctrl+K V); EditorConfig; save through a temp file and `ReplaceFileW` with the expected version (a mismatch writes nothing and returns Conflict); the encoding, BOM and EOL kept, lossy saves refused, "Convert to UTF-8"; autosave per L11, never while an agent write to the file is in flight or across a conflict; hot-exit drafts under `<DARDANUS_HOME>\drafts\`; view-only `.mcp.json`, `.claude/settings*.json` and managed settings ("This file changes what Claude runs"); skill, agent, command and hook files editable with the trust note.
- **Out.** KaTeX (W3-06b); image transcodes (W5-05).
- **Areas.** `crates/dardanus-workspace/` (write, drafts, operations), `apps/desktop/src-tauri/src/workspace.rs`, `lib/workspace/*`, `components/workspace/*`, `components/AppShell.svelte`, `apps/desktop/package.json`, `docs/design/workspace.md`, `docs/perf/`.
- **Depends on.** W3-06a, W3-06b, W2-14 (S-IDE-2).
- **Accept.** CP1251, UTF-16 with a BOM and CRLF files round-trip byte for byte; a save after an outside change returns Conflict; autosave waits while fake-claude has an Edit in flight on that file; drafts return after a kill; view-only files refuse writes; a 50k-line, 5 MB file edits smoothly (numbers in `docs/perf/`).
- **Constraints.** C2 (the guard on writes; protected names never created); C10 (trust-relevant files re-ask); C4 (saves are the user's).
- **Risks.** Scope creep against chat quality (ide §11); encoding misdetection (never convert by itself).

### W4-03 Agent-aware editing and the review queue · L
- **Goal.** Edit side by side with agents without losing work; review what they changed (ide §4.6; ux-audit P1-7; ux-patterns §6.2, §6.3, §7.4).
- **In.** Attribution of disk changes ("chat X", "chat X (command)", "outside Dardanus"); a clean buffer reloads by diff and keeps the cursor, with changed-line marks and "edited by <chat> 3 s ago"; a dirty buffer gets Override, Discard and Compare; "Revert agent change" from local history; a card for a dirty file warns, and "Open proposed edit" shows the proposal read-only (the decision stays in the card; tool input is never edited); a review queue per chat and turn (files from tool events; a unified merge view with Revert hunk and Mark reviewed); a turn summary row "3 files changed +42 −7 · Review"; line comments compile into one composer draft; "Add selection to chat" and "Add file" chips become `@<path>#<a>-<b>` (fallback: the excerpt in `inline_pastes`), none for files the Read deny rules match; "Follow the agent" as an option.
- **Areas.** `lib/workspace/attribution.ts`, `components/workspace/{MergeEditor,ReviewTab}.svelte`, `components/chat/rows/*` (turn summary), the composer chip slot, `components/cards/*` (proposed edit, through the registry), `crates/dardanus-workspace/` (local history), fake-claude (Edit and Write write their files).
- **Depends on.** W4-02, W2-09, W2-06.
- **Accept (fake-claude writes files).** An edit to a dirty file shows the banner and loses nothing; a clean reload keeps the cursor; comments become one draft and nothing is sent until Send; chips show the exact range; Revert hunk is a version-checked user write.
- **Real CLI.** V2 (`@path#a-b`); watcher latency after `toolCallFinished` (manual).
- **Constraints.** C4 (drafts only); C9; C11.
- **Risks.** Attribution with several chats in one folder (labelled "probably").

### W4-04 Git view, Changes sources and per-turn snapshots · L
- **Goal.** Git and per-turn diffs that include shell-made changes (ide §4.7; brief §6.7; ux-patterns §6.1, §6.4, §6.5).
- **In.** `gix` reads and gutter markers; `git status --porcelain=v2 -z --branch` debounced 300 ms after index, HEAD or worktree events while a tree or Git view is visible; stage and unstage files or hunks; discard after a confirm and a snapshot; a commit dialog (amend; names the hooks that will run, as W2-11 does); branches and switching (confirm when dirty); file history, blame, three-way conflict merge; `index.lock` "git is busy" with retry on a click; `gitOperation` refreshes status and shows a commit chip; the Changes panel source switch (This chat by prompt, Uncommitted, Branch); revert per hunk and file with a confirm; the shadow repository `<DARDANUS_HOME>\shadow\<repo-hash>.git` with per-turn snapshots of tracked and untracked-not-ignored files; local history from user saves and snapshots.
- **Areas.** `crates/dardanus-git/`, `crates/dardanus-workspace/`, `apps/desktop/src-tauri/src/git.rs` (new), `components/git/*` (new), the Changes panel tab, `deny.toml`.
- **Depends on.** W2-11, W4-02.
- **Accept.** Temp-repo tests per action; no burst of git processes while fake-claude edits 200 files (spawn count); one snapshot per turn with the expected diff; discard can be undone from its snapshot; the commit dialog names the hooks.
- **Constraints.** C4 (git writes only on clicks); C10 (hooks run only in trusted folders); C12 (no fetch or push); brief §6.7 (snapshots never in the user's repository).
- **Risks.** Git performance on large repositories.

### W4-05 Quick open and search · M
- **Goal.** Find files and text fast (ide §4.3).
- **In.** A Rust index per root (`ignore`, `.gitignore`, the protected list, updated by the watcher); ranking with an allowed-licence matcher (frizbee, MIT; L9); Ctrl+P; search with the ripgrep crates (literal or regex, case, whole word, include and exclude globs, caps, binaries skipped) streaming over a channel with cancel; Replace with a preview list and version-checked writes after a confirm; go to line and an outline; the composer `@` picker moves to this index.
- **Areas.** `crates/dardanus-workspace/src/{index,search}.rs`, `apps/desktop/src-tauri/src/workspace.rs`, `components/workspace/{QuickOpen,SearchPanel}.svelte`, the composer picker source.
- **Depends on.** W3-06a, W4-02.
- **Accept.** First results under 300 ms on a synthetic 200k-file tree; protected files never indexed; cancel within 100 ms; Replace refuses on a conflict.
- **Constraints.** C2; C12.
- **Risks.** Index memory on large trees.

### W4-06 Extension library: plugins and marketplaces · L
- **Goal.** User priority 7, part two: a library and inventory driven by the CLI's own commands (extensions §3.2, §3.3, §4.4, §4.5, §5 C-D; G6, G8, G18, G19; ux-patterns §9.3).
- **In.** The inventory per profile and project, each part with its named source: plugins and marketplaces from `claude plugin list --json [--available]` (project as cwd) and `claude plugin marketplace list --json`, refreshed on open and after mutations only if V2 shows they make no network request (else on a click); the non-credential folders `skills`, `agents`, `commands`, `output-styles`, `workflows` including `skills\synced`, read on open; switches from settings files; policy from W2-12's PolicyView; **MCP servers** never on open, only from (1) the open chat's latest MCP status, (2) the probe on a click, behind the folder's Dardanus trust (profile-only inventory: an empty Dardanus-owned cwd), or (3) `claude mcp list` text on a click, cleaned, shown verbatim, never logged; each with "as of HH:MM"; one CLI subcommand per profile at a time under the profile lock and never killed early. Settings › Accounts › <account> › Extensions (MCP servers, Plugins, Marketplaces, Skills, Agents, Commands, Output styles, Hooks) with scope and "enabled by"; a Library view (search, tier badges, install counts; deprecated hidden); install with `claude plugin install <id> --scope user|local --json` (project scope only on an explicit share), a `shownCommand` shown verbatim with the CLI's warning, then `--accept-command <sha256>` after a click, never `-y`; configure through `claude plugin configure --json` and a masked form saved with `--values-stdin`; enable, disable, uninstall (with `--keep-data` and what it deletes); marketplace add, remove (warns it uninstalls its plugins) and update; the official marketplace offered once per profile; auto-update state shown; "Reload in open chats of this account"; the extra confirm for the default login (D5); changed-during-chat marks; loose skills through a Dardanus-owned local marketplace `<DARDANUS_HOME>\library\` after `claude plugin validate --json` (L15, optional sub-task).
- **Areas.** `crates/dardanus-adapter-claude/src/extcli.rs` (new; last-line JSON parsing), `apps/desktop/src-tauri/src/extensions.rs`, `components/extensions/library/*` (new), its settings sections, `docs/design/extensions.md`.
- **Depends on.** W3-02a, W3-02b, W2-12, D5, W3-09 (including extensions §8 item 7, the probe).
- **Accept (fake-claude implements `plugin … --json` stubs).** An install with `shownCommand` needs a second click carrying the hash; `-y` never appears in any argument list; secrets go by stdin only and never reach logs; JSON is read only from the last line; hostile text is cleaned; the default login asks once more; items PolicyView marks as managed are read-only; opening the MCP servers tab starts no process (spawn count); the probe refuses an untrusted folder.
- **Real CLI.** V2 items (in spike profiles only).
- **Constraints.** C2 (no `.claude.json` or `.credentials.json`); C4 (every mutation a click; no batch accept); C6; C8; C10 (the probe after trust); C12 (marketplace traffic is the CLI's own after a click); C11.
- **Risks.** CLI output changes; plugins auto-updating after review (shown).

### W4-07 Extension library: MCP servers and registries · M
- **Goal.** Add, sign in to and remove MCP servers from public registries or by hand (extensions §3.3, §4.2, §4.3; G9).
- **In.** v0.1 registries (the MCP Registry, the GitHub MCP Registry, a user or organization URL), each opt-in per D5, fetched only on a user action, cached 1 h, size and time capped, entries treated as untrusted text, no remote icons; mapping to Claude Code configs (pinned `npx` packages, never `@latest`; `uvx ==`; OCI `docker run`; streamable HTTP and SSE; `mcpb` and `cargo` not installable); an install plan dialog (profile, scope local or user; project only on an explicit share and never with literal secrets; what runs; env and header names with secrets marked; "downloads and runs code on every start"); `claude mcp add-json <name> - --scope <s>` with the JSON on stdin and, for a pre-registered OAuth client, `MCP_CLIENT_SECRET` in that one child's environment; success and failure parsing; then Sign in (W3-02a) and Reconnect for open chats; removal runs `claude mcp logout` first, then `claude mcp remove`; a manual add form; `claude mcp list` text on a click as a fallback (cleaned, never logged); reserved names refused; name clashes warned; servers that PolicyView blocks (`managed-mcp.json`, allowed and denied lists) shown as blocked, with adds refused.
- **Areas.** `crates/dardanus-adapter-claude/src/extcli.rs`, `apps/desktop/src-tauri/src/registry.rs` (new HTTP client, opt-in), `components/extensions/library/mcp/*`.
- **Depends on.** W4-06, W3-02a, W2-12, D5.
- **Accept.** No registry request before opt-in and a click (a network mock asserts none at startup); pinned versions; no secret on a command line or in logs; project scope refuses literal secrets; reserved names refused; a server blocked by a policy fixture cannot be added.
- **Real CLI.** V2 (`add-json` with stdin) in a spike profile.
- **Constraints.** C12 (opt-in registries; never Anthropic or OpenAI endpoints); C2; C4; C8; C11.
- **Risks.** Registry instability (the official one is a preview); supply-chain risk (stated in the dialog).

### W4-08a Browser pane: engine, environment and guards · L
- **Goal.** User priority 6, part one: the browser engine, isolated from the app, built on S8's answer (browser §2, §4.1, §4.6, P1).
- **In.** Option C per the ADR "Browser embedding" (proposed by W3-10, accepted here; amends brief §7, §9.3 and §9.6 as browser §4.8 proposes): one environment under `<DARDANUS_HOME>\browser\wv2\` created lazily (fixed arguments, no single sign-on with the OS account, exclusive folder access, local crash dumps, no extensions, tracking prevention); one WebView2 profile per Dardanus account plus "Clean (InPrivate)"; per-webview settings (no web messages, no host objects, no autofill or password saving); the policy events (navigation blocks including `dardanus-fs`, `dardanus-view` and vendor sign-in hosts, new windows as tabs, downloads, permissions denied by default, dialogs, certificates, external schemes); the start guards (refuse under `DARDANUS_DEV_CDP=1` and under a registry override); the browser mirrors from W2-12's PolicyView.
- **Out.** The pane UI (W4-08b); agent tools (W5-01, W5-02); cookie import (W5-03).
- **User sees.** Nothing yet.
- **Areas.** `crates/dardanus-browser/` (new), `apps/desktop/src-tauri/src/browser/` (new), `tauri.conf.json`, `docs/design/browser.md`, `docs/adr/`.
- **Depends on.** W3-10, W3-00, W2-12, D4.
- **Accept.** Hostile fixtures: blocked schemes and vendor sign-in hosts refused; permissions denied; the engine refuses to start under `DARDANUS_DEV_CDP=1` and under a registry override; no page reaches IPC; with Keep cookies off, cookies are cleared at exit and after a crash; InPrivate leaves nothing on disk.
- **Real CLI.** None.
- **Constraints.** C2 (vendor sign-in pages never load); C3 (default user agent; no browser-integration env of the CLI); C8; C11; C12 (SmartScreen per D4; Dardanus adds no requests; WebView2's own services disclosed).
- **Risks.** Own-controller engineering (focus, DPI, airspace).

### W4-08b Browser pane: tabs, identities and the UI · L
- **Goal.** A browser tab inside Dardanus with separate identities per account.
- **In.** The pane as a centre tab (Ctrl+Shift+B); tabs (at most 12, suspended when hidden) with owner and identity chips; an address bar (punycode, certificate state); devtools; downloads; a dialog strip; "Open links in the built-in browser" asked on first use; file previews (HTML, PDF, video from the chat on a synthetic origin, project files only, no web loads by default; W4-01's "Run"); pop-out; "Keep cookies" per identity (D4), Clear browsing data, Delete identity; the Browser settings section.
- **Out.** Agent tools (W5-01, W5-02), cookie import (W5-03).
- **User sees.** A browser tab with an identity per account.
- **Areas.** `components/browser/*` (new), the tab-kind registry, its settings section, `apps/desktop/src-tauri/src/browser/` (commands).
- **Depends on.** W4-08a, W3-06b; W4-01 (soft).
- **Accept.** Each identity keeps separate cookies; suspended tabs resume; Delete identity removes its folder; memory with the pane open and closed recorded in `docs/perf/`.
- **Real CLI.** None.
- **Constraints.** C6 (neutral chrome); C11; C12.
- **Risks.** Embedded Google sign-in refusals; memory against brief §11.

### W4-09 Continue in another account · L
- **Goal.** User priority 5, part two: change a chat's account by a linked copy (profiles.md §0.2-§0.5, §2, §3.4, §3.5, §3.9, §4, §5; T6, T14 part).
- **In.** `vendor::find_transcript` and `vendor::stage` (copy `<id>.jsonl`, `<id>\subagents\**` and `<id>\tool-results\**` into the target's `projects\<same folder>\`; temp names then rename; reparse points skipped; a different existing file refused; capped; nothing outside `projects\`); the first launch passes `--resume <id> --fork-session --session-id <new>`; W3-12's init guard and lineage; cleanup after the first `turnCompleted`, plus a startup sweep of `fork.pending.<chat>`; the cost baseline; `session_fork_preview` (warning codes from the backend, the D3 matrix, a token estimate) and `session_fork_account` (both profile locks, the preview token, an idle source, staging, the row, the launch, the optional first message on the same click; every refusal leaves no row and no staged file); the dialog with its acknowledgement; the original's banner; the original leaves the sidebar unless kept; Settings › Accounts › Moving chats; the chip's "Continue in another account…" enabled; a `chatIdentityChanged` chat (W2-03) can be continued this way.
- **Out.** Same-account branches (W3-12).
- **Areas.** `vendor.rs`, `adapter.rs`, `crates/dardanus-core/src/{adapter,model}.rs`, `crates/dardanus-store/`, `apps/desktop/src-tauri/src/sessions/fork.rs` (new), `components/chat/ForkDialog.svelte` (new), the header menu item, the sidebar glyph slot, its settings section, fake-claude fork knobs.
- **Depends on.** W3-12, W3-04, W3-09 (S4 passed), D3.
- **Accept (fake-claude).** Profiles §5's list: arguments, the init guard, cleanup, every refusal code, organization to personal blocked by default, HIPAA never, the source file's hash unchanged, the first message sent only with the click, the constraint-5 source scan.
- **Real CLI.** S4 in V2 before the work starts; a U-check where the user continues a real chat in a second account.
- **Constraints.** C2 (only transcript files staged; never credentials or the §3.2 list); C5 (only from the chip and the header menu; no usage shown; never from limit or error UI); C4 (the copy on confirm; only `initialize` and the user's own first message are written); C7; C8; C10.
- **Risks.** Cross-config-folder behaviour is undocumented: if S4 fails, ship brief §5.5's fallback (a new chat seeded by text the user sends).

## 6. Wave 5: agents in the browser, rich formats, rewind

Merge order: W5-01, W5-02, W5-03 (the browser chain); W5-04 before W5-05 (shared viewer project); W5-06 after W5-01 (SDK MCP plumbing); W5-07 any time (its file-rewind part may start in wave 4 once D7 is decided).

### W5-01 Browser for agents: session-local sites and dev servers · L
- **Goal.** User priority 6, part two: Claude drives the pane on the chat's own local servers (browser §3.1-§3.6, §4.5, §7 P2).
- **In.** An in-band SDK MCP server: a `type: "sdk"` entry `dardanus-browser` in `--mcp-config`; `mcp_message` control requests routed to the browser service and answered through the single stdin writer (`initialize`, `notifications/initialized`, `tools/list`, `tools/call`, `notifications/cancelled`, `tools/list_changed`); a badge and no tools when W2-12's PolicyView shows managed MCP policy blocks it, or the server is missing from `system/init.mcp_servers`; correlation of calls to `tool_use` blocks; one card that merges the CLI's ask with a site approval; time limits and cancellation; CDP through `CallDevToolsProtocolMethod(ForSession)` and event receivers; the read tools and the act tools on session-local origins; the result envelope, server instructions and a `browser` row kind with screenshot thumbnails; `.claude/launch.json` dev servers (JSONC; URL rules; each entry in the folder trust fingerprint; started on a Dev servers menu click or on `preview_start` after a card; a job per chat; an environment without `DARDANUS_*`, `CLAUDE_*`, `ANTHROPIC_*` and provider variables, plus `PORT`; reserved ports skipped; readiness; a log ring); session-local listeners found with `GetExtendedTcpTable` and `IsProcessInJob`; the pane header state, a highlight before each act, the activity log, Take over and Hand back, "Stop browsing for this chat"; Activity shows "Browser · 2 tabs · acting". Conditional sub-task: if S8 or V3 shows `type: "sdk"` is not available from a raw client, the same tools go through the relay fallback, `dardanus-relay mcp` (today a stub that exits 2) over a user-only named pipe with a per-session token, passed in `--mcp-config`, with the same gates.
- **Areas.** `crates/dardanus-browser/`, `structured/interactions.rs`, `adapter.rs` (`--mcp-config`), `trust.rs`, `crates/dardanus-relay/` (fallback only), `apps/desktop/src-tauri/src/{browser/,devservers.rs}`, `components/browser/*`, `components/chat/rows/*` (browser rows), Activity integration, fake-claude (SDK MCP scenario).
- **Depends on.** W4-08a, W4-08b, W3-01a, W2-08, W2-12, W3-10.
- **Accept (fake-claude).** No tool runs without the CLI's decision on the in-band route; a fake client that skips `can_use_tool` still meets Dardanus's gates; a dev server starts only after a click or a card; a `launch.json` change asks for trust again; a `managed-mcp.json` fixture gives the badge and no tools; with the fallback, the pipe accepts only the session's token.
- **Real CLI.** S8 (the in-band order); V3 only for what S8 left open.
- **Constraints.** C11 (no endpoint the agent can call besides its own session's route; approvals only from the UI); C3 (the name `dardanus-browser`); C4 (servers start on clicks or cards); C10; C8.
- **Risks.** The SDK MCP route is SDK-internal (hence the fallback); two browsers for the model (instructions keep them apart).

### W5-02 Browser for agents: external sites and safety · L
- **Goal.** Claude uses external sites only where the user approved, with the browser report's refusals (browser §4.2-§4.4, §7 P3).
- **In.** The origin classes; approvals per account, origin, scope (read or act) and lifetime (once, chat, always), listed in Settings with revoke and last use, required in every permission mode (D4); refusals for password, payment and CAPTCHA fields; the purchase and sign-up soft guard (English and Russian names); a secret check on typed text; upload cards with path rules; agent downloads through a card into the chat's attachments, executables refused; network-log redaction; `browser_evaluate` only on session-local origins behind a per-chat opt-in (L14); the untrusted envelope and rendered-text extraction; the managed mirrors from W2-12's PolicyView (`disableBrowserExternalNavigation`, `browserExternalPageTools`); `browser_request_access`; element selection (Ctrl+Shift+S) into a composer attachment; tab sharing; acting while hidden only where allowed per site (L14); ADR 0003 rows T17-T24 accepted.
- **Areas.** `crates/dardanus-browser/` (policy, approvals), `crates/dardanus-store/src/migrations/`, `apps/desktop/src-tauri/src/browser/`, `components/cards/*` (site cards, through the registry), the Browser settings section, the composer attachment kind.
- **Depends on.** W5-01, W2-12, D4.
- **Accept.** An external origin needs the card; approvals exist only through UI commands (an IPC test shows the MCP side has no grant path); redaction tests; the password-field refusal; an upload outside the project refused; a `disableBrowserExternalNavigation: true` fixture blocks external navigation.
- **Constraints.** C11; C2; C12; C5 (approvals per account; never another account suggested); C8.
- **Risks.** Refusal heuristics miss cases (documented); third-party site terms ("acts as you" marking).

### W5-03 Cookie import and persistence · M
- **Goal.** User priority 6, part three: bring existing sign-ins into a Dardanus browser identity, only by legitimate same-user methods (browser §5, §6, §7 P4).
- **In.** Source listing with statuses (Ready, "Close <browser> first", Protected by the browser, Unsupported; a note on work profiles); Firefox and its forks (`cookies.sqlite` plus WAL, a private copy); Chromium-family `v10` rows (the user's DPAPI through `CryptUnprotectData` on the user's click, AES-256-GCM, the v24 host-hash prefix, expiry conversion, partitioned cookies skipped); App-Bound detection (`app_bound_encrypted_key` and `v20` rows counted, never decrypted, the three alternatives offered: sign in in the pane, an exported file, the CLI's own Chrome integration); `cookies.txt` and JSON files the user exported (a live-credential warning and an offer to delete the file); a site picker with nothing preselected; per import "Keep after Dardanus closes" or "This app session only" (InPrivate); exclusions always (vendor domains and subdomains, loopback, expired, broken `__Host-` and `__Secure-` rules); the WebView2 cookie manager mapping; a manifest of domain, name, path and host-only (no values, no expiry); re-import, remove imported, wipe, delete identity; keys zeroized; logs carry counts only; the UI sees domains and counts only.
- **Areas.** `crates/dardanus-browser/src/import/` (new), `crates/dardanus-store/src/migrations/`, `apps/desktop/src-tauri/src/browser/`, the Browser › Import settings section.
- **Depends on.** W4-08b, D4.
- **Accept.** Synthetic fixtures (a test DPAPI key made with `CryptProtectData`, synthetic SQLite stores); vendor domains excluded; no values in captured logs; temp copies gone; `v20` rows refused with counts; an InPrivate import leaves nothing on disk.
- **Constraints.** C2 (vendor cookies and pages never; nothing of the vendor's credential files); never the browser's elevation service, injection, debugging switches, SYSTEM, memory reads or public bypass research (browser §5.2); C11 (no MCP route can start an import); C12.
- **Risks.** Format churn; sites invalidating replayed sessions; device-bound Google sessions.

### W5-04 3D and CAD viewer · L
- **Goal.** User priority 4: 3D formats (ide §7).
- **In.** Pinned three.js in a viewer frame (WebGL2): orbit, fit, grid and axes, environment light, wireframe, normals, bounds, scene graph, animation clips, statistics, screenshot; loaders for glTF and GLB (Draco, KTX2 and meshopt decoders bundled locally), OBJ with MTL, STL, FBX, PLY and splats (experimental), 3MF, COLLADA (subset), USD (partial), the other example loaders, Rhino `.3dm` (local `rhino3dm`); sibling files through the parent's resolver; remote URIs blocked and listed; warn above 200 MB, refuse above 1 GB; workers; disposal; WebGL loss handling; STEP, IGES and BREP through the user's own FreeCAD on a click (L12); model paths in the chat open the viewer.
- **Areas.** `apps/desktop/src-viewers/` (3D page), `apps/desktop/src-tauri/src/` (FreeCAD runner), `components/workspace/viewers/Model3D.svelte`, licence review of `examples/jsm/libs`.
- **Depends on.** W4-01.
- **Accept.** Fixture models of each core format render in ui-snapshot; a missing texture is listed; a remote URI is blocked; 1 GB refused; the frame makes no network request.
- **Constraints.** Brief §9.2; C12; brief §12.4.
- **Risks.** GPU and remote-desktop differences; memory.

### W5-05 Office documents, notebooks, archives, fonts, images and data files · L
- **Goal.** User priority 4: most other file types (ide §6, P2 and P3 rows; cli-features D5).
- **In.** Notebooks (own renderer; Markdown with KaTeX from W3-06b; highlighted code; stream and ANSI outputs; images; SVG as `<img>`; HTML outputs in a script-less frame; JavaScript and widgets never run; NotebookEdit cell diffs); DOCX in a frame; XLSX, XLSM, XLSB, XLS and ODS with `calamine` (cached values); PPTX and legacy office formats through the user's LibreOffice on a click, then pdf.js; archive listings with capped entry previews, never extracted; fonts (metadata, preview, licence string); SQLite read-only; PSD; Rust transcodes for TIFF, TGA, DDS, QOI, PNM, HDR and EXR (moved from W4-02); HEIC, RAW and JXR through installed Windows codecs; audio waveforms (optional); Mermaid only after a licence ADR (L12).
- **Areas.** `crates/dardanus-workspace/src/preview/` (Rust parsers and transcodes), `apps/desktop/src-viewers/`, `components/workspace/viewers/*`, `deny.toml`, npm licence checks.
- **Depends on.** W4-01, W3-06a.
- **Accept.** Hostile fixtures (a zip bomb listed within caps, a notebook with a JavaScript output that never runs, a DOCX with a remote image that stays blocked, a malformed TIFF that fails cleanly); one fixture per format renders.
- **Constraints.** Brief §9.2; C12; brief §12.4 (`sevenz-rust2` needs Rust 1.93, above the workspace's 1.91: skip 7z or raise the MSRV by ADR).
- **Risks.** Fidelity expectations.

### W5-06 Code intelligence, diagnostics for Claude, and the shell panel · L
- **Goal.** IDE parity beyond viewing (ide §4.8, §4.9; brief §9.7, §A.14).
- **In.** A `dardanus-lsp` crate framing Content-Length messages over the stdio of user-installed servers; `@codemirror/lsp-client` over a channel; server commands from Dardanus settings (prefilled read-only from the profile's plugin `.lsp.json`); servers start only in trusted folders and on a click (L16); Settings › Performance shows servers that also run inside Claude's own LSP plugins; diagnostics offered to Claude through an in-process SDK MCP server on the stdio control protocol (read-only tools, never `executeCode`; no tools when PolicyView shows managed MCP policy blocks it); an optional shell panel (xterm.js and the ConPTY host, the user's shell in the root's folder, input only from the user's keys, scrollback in memory only), off by default.
- **Areas.** `crates/dardanus-lsp/` (new), `apps/desktop/src-tauri/src/{lsp.rs,terminals.rs}`, `components/workspace/lsp/*`, the terminal component.
- **Depends on.** W4-02, W5-01, W2-12.
- **Accept.** A fake language server in CI; real servers behind a feature flag; no server starts in an untrusted folder; the diagnostics tool is read-only; the shell PTY receives only typed keys.
- **Real CLI.** V3 (diagnostics through the SDK MCP route).
- **Constraints.** C4 (the shell); C8; C10 and brief §9.7 (trust; `executeCode` never); C11 (diagnostics are data); C3.
- **Risks.** Memory of duplicate servers.

### W5-07 Rewind, checkpoints and edit-and-resend · M
- **Goal.** The TUI's `/rewind` and the extension's checkpoints, done safely (cli-features C7; P19; ux-audit P1-7; ux-patterns §6.4; protocol §3 item 10).
- **In.** File rewind: `CLAUDE_CODE_ENABLE_SDK_FILE_CHECKPOINTING=true` only per D7 (a per-profile "Keep file checkpoints for Rewind" switch, off by default, next start; the Appendix B amendment; an inherited value is still stripped); "Rewind files to here" on user bubbles: `rewind_files {user_message_id, dry_run: true}`, a diff preview, restore on a click; a note that Bash and subagent edits are not restored. Conversation rewind: a branch chat at that message on W3-12's branch (`--resume <id> --resume-session-at <uuid>` per D7, after V3 confirms the hidden flag), never in place; edit-and-resend as branch plus draft.
- **Areas.** `env.rs` (and its test), `structured/control.rs`, `adapter.rs`, `apps/desktop/src-tauri/src/profiles.rs` (the switch), `components/chat/rows/UserBubble.svelte`, `components/chat/RewindDialog.svelte` (new).
- **Depends on.** File rewind: W2-04 and D7 only. Conversation rewind and edit-and-resend: W3-12 and V3.
- **Accept (fake-claude implements `rewind_files`).** The dry run lists files; restore happens only on a click; the poisoned-environment test: an inherited value is stripped and Dardanus's own value appears only with the switch on; conversation rewind creates a branch and leaves the source unchanged.
- **Real CLI.** V3 Q14 and `--resume-session-at`.
- **Constraints.** C3 (only per D7 and its Appendix B amendment); C4; C7.
- **Risks.** Hidden flags.

## 7. Wave 6: durability, navigation and polish

Merge order: W6-04, W6-01, W6-02, W6-03, W6-05 last.

### W6-01 History durability: archive pass, restore and import · M
- **Goal.** Keep conversations when a profile's retention or removal deletes them, and bring in chats from config folders that are not Dardanus profiles (brief §5.6, §10 3c; amendments CLI-47, CLI-108, BG-02; profiles T14; STATUS follow-ups).
- **In.** The archive pass at startup (before any `claude` of that profile), after each process exit and every 15 minutes, by the latest `transcript_path`; it copies `<id>.jsonl`, the `<id>\` folder and `file-history\<id>\` into `archive\<profile>\`, skipping the §3.2 names; retention that mirrors organization policy (W6-04's retention row); restore through the W4-09 stager and a resume by id, with `--resume <absolute path> --fork-session` as the fallback; removed-account chats read-only and searchable; "Delete profile data"; a read-only import of chats from a config folder that is not a Dardanus profile (the default `~/.claude` when the user did not adopt it, or a `CLAUDE_CONFIG_DIR` the user points to): transcripts only, the §3.2 list skipped, listed read-only and searchable, continued only through W4-09's copy.
- **Areas.** `crates/dardanus-adapter-claude/src/archive.rs` (new), `vendor.rs`, `crates/dardanus-store/`, `apps/desktop/src-tauri/src/{runtime,profiles}.rs`, its settings section.
- **Depends on.** W4-09 (restore and continue through the stager).
- **Accept.** A transcript deleted by the profile's sweep resumes from the archive; protected names never copied; organization retention purges the archive; an import from a temp config folder lists its chats read-only and never reads `.claude.json` or `.credentials.json` (a file-access trace).
- **Constraints.** C2; brief §5.6; C12.
- **Risks.** Disk use.

### W6-02 Navigation, layout and the tray · L
- **Goal.** Move between many chats quickly (brief §6.6, §8.1, §8.8; ux-audit P0-6 residual, P2-1, P2-4, P2-7, P2-8; ux-patterns §1.3-§1.5, §4.5, §5.6, §11; cli-features D22).
- **In.** A "Needs you" group at the top of the sidebar; Group by Project, State or Recent; ages and unread marks; hover actions; one title in the title bar; a 48 px rail below 1100 px when the panel is open; prompt marks in the scrollbar and in-chat search over the store's full-text index; settings pages for model defaults and keys; Inbox filters; keys (Ctrl+Shift+M, I and E checked against reserved chords and devtools; a detail level Normal, Thinking, Verbose on Ctrl+O); split view of 2-4 chats (brief §8.1); a command palette (Ctrl+Shift+P; brief §10 3c) over UI commands; the tray (brief §6.6): an icon with the needs-you count, "Keep running in the tray when the window closes" (off by default; the quit dialog from W2-03 still lists running chats), a menu that only opens chats and cards. The owner splits it into tasks: navigation; split view and palette; tray.
- **Areas.** `components/{Sidebar,ChatRow,ProjectRow,TitleBar,InboxButton}.svelte`, `components/layout/SplitView.svelte` (new), `components/CommandPalette.svelte` (new), `lib/keys.ts`, `apps/desktop/src-tauri/src/tray.rs` (new), its settings sections, `lib/i18n/en/attention.ts`.
- **Depends on.** W3-01b, W3-04, W3-11.
- **Accept.** Counts match the sidebar; in split view each chat keeps its own composer and cards and an answer reaches only its chat; the palette runs only UI commands and never writes to a chat except as the user's own send; keys do not collide with reserved chords; the tray menu only opens chats and cards; with the tray setting off, closing the window quits through the quit dialog.
- **Constraints.** Brief §8.4 (no approve from the tray or the palette); C4; C5 (no account suggestions); C12.
- **Risks.** Layout churn (keep the frame stable); split view memory with four live chats.

### W6-03 Remaining Claude Code parity extras · L
- **Goal.** The smaller parity items, each feature-detected; the owner splits it into one task per item.
- **In and Accept, per item.**
  1. Fast mode (A17) when `supportsFastMode`, with "billed to usage credits" and its state badge. Accept: hidden without the capability; a DOM scan finds no buy-credits action.
  2. The advisor (A9) and fallback models per chat (A7). Accept: set only from the user's pick, passed at the next start through the documented flag or setting; hidden when the catalog lacks them.
  3. An output style picker (C3), next start through W3-02b. Accept: the restart dialog carries the approvals sentence; the value passes the settings allowlist.
  4. The auto-compact window (C5). Accept: allowlisted key with value validation; a managed value wins and is shown read-only.
  5. Prompt suggestions accepted with Tab (D16). Accept: Tab only inserts into the draft; nothing is sent.
  6. `/btw` side questions as a separate short fork process with no tools, labelled as costing a turn (C13). Accept: started only on the user's send; the fork gets no tools; the main chat's transcript is unchanged.
  7. `ultracode` and `ultrathink` keyword highlights with tooltips (A12, A15). Accept: highlighting only; the sent text is byte-identical.
  8. A recalled-memory chip (C2). Accept: built from stream data only; no file read outside the roots.
  9. Hook visibility from `--include-hook-events`, metadata only (D12, extensions G15). Accept: no hook output text stored; volume capped as V2 measured.
  10. MCP Apps widgets through `mcp_read_resource` in a viewer frame (extensions G16). Accept: the resource is read only on the user's click; the frame has no IPC and no network.
  11. Workflow phases from the internal run file with a version-tagged read-only parser and a stream-only fallback (orchestration G21). Accept: an unknown version falls back to the stream; the path is validated under the profile's folders; the file is never written.
  12. A findings card for `ReportFindings` with "Fix this one" prefilling the composer (ux-patterns §6.6). Accept: prefill only; nothing sent.
  13. An optional per-chat switch for the CLI's own Chrome integration after a `-p` check and the policy check (browser decision 9). Accept: off by default; disabled under policy; the check result recorded in `spikes.md`.
- **Areas.** Composer menus, `stream/*`, `components/chat/rows/*`, `apps/desktop/src-viewers/` (MCP Apps), `plugin.rs` (allowlist rows).
- **Depends on.** W3-02b, W3-01c, W4-01.
- **Constraints.** C4 (keywords and commands only as the user's visible text); C12; C3; C5.
- **Risks.** Undocumented surfaces change; each item stays behind its detection.

### W6-04 Managed policy: the remaining rows · M
- **Goal.** C8 everywhere, beyond W2-12's core (brief §A.10; amendments SET-52, SET-25, SET-12, SET-56/57, SET-63/65, CLN-52; STATUS follow-ups: the integrations-off switch, OTEL off until the policy check, merged `allowedHttpHookUrls`).
- **In.** Rows added to W2-12's key table, each with its own test:
  - the integrations-off switch (brief §9.8), Dardanus's own: no bridge, no OTEL, no Dardanus hooks; deny rules still passed as `--disallowedTools` (amendments CLN-116);
  - managed OTEL keys (the §A.6 set plus `otelHeadersHelper`): OTEL stays off until the policy check passes, re-evaluated before every spawn and after a new profile's first login session;
  - merged `allowedHttpHookUrls` and `httpHookAllowedEnvVars` (managed, user, project, local and `--settings` sources): the HTTP bridge of terminal sessions degrades when the merged lists exclude the loopback pattern or `DARDANUS_BRIDGE_TOKEN`; neither key is defined in `--settings` when no source defines it (CLN-52, HOOK-50);
  - managed `cleanupPeriodDays` and organization retention: the archive mirrors them (W6-01);
  - `forceRemoteSettingsRefresh`: a startup exit means the policy server was unreachable;
  - `policyHelper`: "policy may apply", env only from managed env or the shell;
  - `CLAUDE_CODE_SUBPROCESS_ENV_SCRUB`: a warning that nested `claude` falls back to the default profile;
  - `disableAgentView` / `CLAUDE_CODE_DISABLE_AGENT_VIEW`: shown (no supervisor hosting is planned);
  - `autoUpdatesChannel`, `minimumVersion`: shown, never changed;
  - organization policy mods (`prependPlugins`, `appendPlugins`, `allowManagedModsOnly`, `allowModsToOverrideDenyRules`): key names shown;
  - startup exits from broken or unreadable managed sources and a declined managed-settings approval: the "fix by administrator" state, no retry.
- **User sees.** The Policy badge covers every key; an integrations-off switch in Settings.
- **Areas.** `crates/dardanus-adapter-claude/src/policy.rs`, `env.rs` (OTEL), `plugin.rs` (hook lists), `apps/desktop/src-tauri/src/policy.rs`, the policy settings section.
- **Depends on.** W2-12, W6-01 (retention row), W3-11 (status-bar badge).
- **Accept.** One test per row above with fixture sources; values never persisted; with integrations off, no launch carries the bridge, OTEL variables or Dardanus hooks (argument and env tests) while the deny rules remain.
- **Real CLI.** None (refusal texts from errors.md).
- **Constraints.** C8; C2; C12.
- **Risks.** Server-managed settings are not readable (rely on refusals).

### W6-05 Performance and packaging pass for the new surfaces · M
- **Goal.** Brief §11 and §10.7 measured again with everything above.
- **In.** `scripts/perf.ps1` scenarios: 10 chats streaming with Activity floods (p95 under 16 ms), a 10 000-item timeline with structured results, idle CPU with three watched roots, cold start with lazy chunks (under 1.5 s), footprint with the browser pane closed and open reported separately, memory per browser identity, four chats in split view; a release build and an NSIS compile (STATUS follow-up); a review of bundled third-party files (pdf.js fonts, three.js libraries).
- **Areas.** `scripts/perf.ps1` (new), `docs/perf/`, build configuration.
- **Depends on.** Wave 5 merged.
- **Accept.** Every budget printed with its value and pass or fail.
- **Risks.** WebView2 memory with the pane open.

## 8. Real-CLI verification plan

| Run | WP | When | Content | Budget |
|---|---|---|---|---|
| V1 | W2-02 | from the start of wave 2, in parallel with W2-00a and W2-00b | protocol Q1-Q7, Q9-Q16, Q19; cli-features §9 items 1-5 and the auto half of item 6; orchestration §9; chat-structured §7 items 8, 10, 15, 16; bugs-reported to-verify list; BT-07; S-IDE-3 shapes; S3; the wave-1 check | at most 18 short haiku turns (cron and wakeup fires included), at most 2 Opus 5.5 turns, control requests without turns, one wall-clock session of about 45 minutes |
| S-IDE | W2-14 | wave 2 | frames, the file protocol, watchers, editor sizes | no CLI |
| V2 | W3-09 | wave 3 | S4 (two profiles); Q8, Q17; extensions §8 items 1-14 not in V1 (item 7, the probe, included); cli-features §9 item 6 and bypass in a scratch worktree; a same-account branch; `cancel_async_message`, `rename_session`, `@path#a-b`, `get_usage` | at most 12 short haiku turns |
| S8 | W3-10 | wave 3 | browser pane spike; `type:"sdk"` from a raw client and the order of `tools/list`, `tools/call` and `can_use_tool` | 2 short haiku turns |
| V3 | W5-01, W5-06, W5-07 | wave 5 | what S8 left open; the SDK MCP route for diagnostics; Q14 rewind; `--resume-session-at` | asked again before wave 5 (about 4 turns) |

User checks (the user, on `stable` after each wave or fast-forward point): point 2A, a background agent reads "running" and a typed card answer survives a chat switch; wave 2, a normal chat day (approvals, a background agent, a worktree chat, a restart); wave 3, Activity Stop, a toast from another chat, an MCP sign-in, a bypass worktree chat, two accounts in parallel chats, a branch, previews; wave 4, editing next to an agent, a plugin install, the browser pane, continuing a chat in another account (U4 in brief §10.5 terms); wave 5, Claude browsing a local dev server and an approved external site, a cookie import.

All runs: `scripts\clean-env.ps1 -ProfileId <dev-id>` in `%LOCALAPPDATA%\Dardanus-dev\scratch\<run>\`, logged in `docs/research/spikes.md`, fixtures scrubbed and scanned, never the user's own login or `%USERPROFILE%\.claude*`, no Fable turn without a separate yes.

## 9. Decisions that need the user

| # | Question | Proposed default |
|---|---|---|
| D1 | (a) May Dardanus send read-only control requests that start no model turn (`mcp_status`, `get_context_usage` summary, `list_permission_rules`, `get_settings`, `get_task_output`, `file_suggestions`) without a separate click, and on which triggers? Today every request except `initialize` waits for a click (ADR 0008). (b) May it send one fixed "launch configuration" request right after `initialize` (only `set_max_thinking_tokens {thinking_display:"summarized"}`, from your own setting) if the CLI rejects the `--thinking-display` flag? | (a) Yes, as an ADR carve-out like ADR 0003 T7, with only these triggers: a panel, tab or popover you opened, while it stays open; an explicit hover (500 ms) over the item whose detail it fetches; at most one request after each finished turn of the chat on screen, only while the view that shows it is open. Always-visible chips, hidden or background chats and timers never trigger one. Rates: `mcp_status` on open, then while a server is pending at 2, 5 and 15 s after opening, then stop, plus once after a toggle, reconnect or sign-in click; `get_context_usage {detail:"summary"}` and `get_settings` on open and at most once per turn (the composer's context ring uses the last turn's usage, no request); `list_permission_rules` on open; `file_suggestions` while you type in the `@` picker, debounced 150 ms; task output by a passive tail of the CLI's output file (no stdin write; the path checked under the profile's `CLAUDE_CODE_TMPDIR`, no reparse points, the last 8 KiB, at most once a second while the expander is open), with `get_task_output` (at most every 2 s while open) only where no file exists. `get_usage` (the CLI calls the plan-usage endpoint) only on an explicit "Check plan usage" click. Every request that changes state stays click-only. A test counts stdin writes with only the composer on screen: zero. (b) Not now: rely on the launch flag; if V1 shows the flag is rejected, this question comes back with V1's answer. |
| D2 | Bypass permissions: keep hard constraint 7 as written (only chats in a Dardanus-created worktree, opted in per chat), or also allow it in the project's own folder like the official Desktop app? | As written. The opt-in is confirmed in a Dardanus dialog each time it is turned on, lasts for that chat across transparent restarts until turned off, and is never a default for a project or for all chats. It arrives with worktree chats (W2-11, then W3-03). **Superseded by the user on 2026-11-24:** bypass in any folder, with the same per-chat opt-in dialog, never a default, where policy allows (W3-03b, ADR 0011 as amended). |
| D3 | Per-chat accounts: approve the design in profiles.md (an account chip in every composer; changing an open chat's account makes a linked copy, "Continue in another account…", instead of the brief's "Move to another account" in the header only)? | Yes, with: organization to personal, organization to organization and ZDR to outside off by default (a per-pair switch), HIPAA to outside never, an unknown account kind treated as an organization, the original chat leaving the sidebar after the copy (kept and reachable), and the copy only after spike S4 passes (fallback: a new chat seeded by text you send). The per-chat identity guard (a chat never resumes silently under a changed sign-in) ships earlier, in W2-03, and does not wait for this decision. |
| D4 | Built-in browser identities and cookies. | One browser identity per Dardanus account plus a clean one. "Keep cookies after Dardanus closes" off by default, with a one-time prompt after the first sign-in or import (you can choose "keep" per identity and per import). Import only from Firefox, Chromium-family browsers without App-Bound encryption, and cookie files you exported; Chrome and Edge 127+ protected cookies are reported and never bypassed (sign in inside the pane or export them instead). Anthropic and OpenAI sign-in pages and cookies never. Site approvals required in every permission mode, bypass included. SmartScreen asked on first use, off by default. |
| D5 | Extension library: network and your own Claude Code setup. | No public catalog is contacted until you enable it (the MCP Registry and the GitHub MCP Registry are opt-in entries; plugin marketplaces are only those added to the account). Every install, enable, sign-in or removal runs the CLI's own command on your click after showing what will run, never with `-y`. For the adopted default login (your own `~/.claude`), each change asks once more: "This changes your own Claude Code setup outside Dardanus". |
| D6 | Sign in two dev profiles and spend a small real budget on verification? | You sign in `spike-a` and `spike-b` through the app's add-account flow; the lead spends at most 32 short haiku turns across V1, V2 and S8 (18, 12 and 2; cron and wakeup fires count), at most 2 Opus 5.5 turns in V1 (thinking display and the `ultracode` keyword, since Haiku cannot answer those), control requests without turns, and one V1 wall-clock session of about 45 minutes for the 30-minute background limit and scheduled fires; Fable only with a separate yes (at most 1 turn); V3 is asked again before wave 5. |
| D7 | Child-environment variables and launch flags for chats (hard constraint 3, Appendix B). Each item is a separate yes or no: (1) `CLAUDE_CODE_EMIT_SESSION_STATE_EVENTS=1` (W2-10); (2) `CLAUDE_CODE_STARTUP_FAILURE_RESULTS=1` (already set); (3) `CLAUDE_CODE_ENABLE_TODO_TOOLS=1` (W3-01c); (4) `CLAUDE_CODE_ENABLE_SDK_FILE_CHECKPOINTING=true` (W5-07), which Appendix B step 2 names as a parent marker to strip; (5) the SDK-only hidden flag `--thinking-display summarized` (W2-04); (6) the hidden flag `--resume-session-at <uuid>` (W5-07). | (1) Yes, structured chats only, as the amendments already approve (Appendix B step 3, SDK-52). (2) Unchanged. (3) Only through a per-profile "Show Claude's checklist" switch you turn on, off by default, set in the per-session `--settings` env (amendments CLM-16). (4) Only through a per-profile "Keep file checkpoints for Rewind" switch, off by default; an inherited value is still stripped; with an Appendix B amendment that moves the name from "asserted absent" to "stripped, then set only by that switch". (5) Yes, on every structured launch while "Show thinking summaries" is on, if V1 shows the flag is accepted; feature-detected per CLI version. (6) Yes, only on your "Rewind conversation to here" click, after V3. For every item, the WP that adds it updates the poisoned-environment or launch-arguments test in the same commit; `CLAUDE_CODE_ENTRYPOINT`, `CLAUDE_AGENT_SDK_*` and every Appendix B step 4 name stay forbidden. |
| D8 | Where your daily app and the agents' test runs live. Today your daily app (a debug build from `dardanus-stable`) uses `%LOCALAPPDATA%\Dardanus-dev`, the same root development uses. | Your daily app stays as it is. Agents' app runs use per-worktree temporary data roots, other dev ports (W2-00b) and fake-claude only, and never open your data, profiles or chats. Once W6-05's release build exists, we propose moving your daily app to the release build with its own data root (`%LOCALAPPDATA%\Dardanus`); asked again then, with your data copied only on your yes. |

## 10. Lead decisions (recorded in ADRs or STATUS; no user input needed)

| # | Decision | Default |
|---|---|---|
| L1 | `dontAsk` from wave 1 | not in the main mode list; "More modes" with "Denies anything that would ask"; never a default (amendments §A.13) |
| L2 | Writing permission rules outside a card; re-applying session grants | no: a read-only Permissions view; rules only through card answers, which the CLI writes; brief §9.4 "Dardanus never adds allow rules" stands. Ask the user only if they want an editable view |
| L3 | Feature env additions and hidden flags | moved to the user as D7 (it touches hard constraint 3 and Appendix B) |
| L4 | `perTaskStopAffordance` | on only together with W3-01a's visible Stop; until then W2-10's Esc and Stop confirm and the block's minimal Stop |
| L5 | Subagent forwarding and progress summaries | `forwardSubagentText` on (folded); `agentProgressSummaries` off (extra model calls) |
| L6 | Worktree location | `<repo>\.dardanus\worktrees\<name>` if S3 confirms trust carry-over and no nested-repo problem, else `<DARDANUS_HOME>\worktrees\`; branch prefix `dardanus/`; CLI-created `.claude\worktrees` do not count as Dardanus worktrees |
| L7 | Bypass colour | amend ui-v2 §3 to "red = error or danger"; a red outline with a shield-off icon and the word "Bypass", never colour alone |
| L8 | Editor and diff engine | CodeMirror 6; drop `@pierre/diffs`; Monaco not planned (brief §7 deviation) |
| L9 | File access | `dardanus-workspace` roots, the guard and `dardanus-fs`; no asset protocol and no fs plugin; `.config.json` denied in config folders and the home root only; `%USERPROFILE%\.claude\` in trees uses the skip list (skills and agents visible); frizbee (MIT) rather than nucleo (MPL) |
| L10 | Viewer frames | a second origin with its own CSP; `'wasm-unsafe-eval'` only there |
| L11 | Autosave | on with the in-flight and version guards (Desktop parity), off in a setting |
| L12 | Licence exceptions | none for now: no Mermaid bundle, STEP and IGES through the user's FreeCAD, pdf.js without Liberation fonts, `calamine` instead of SheetJS |
| L13 | Browser embedding | own WebView2 controllers (option C) unless S8 (W3-10) shows otherwise; the in-band SDK MCP route with the named-pipe relay as the conditional fallback in W5-01; one ADR amending brief §7, §9.3 and §9.6, proposed in W3-10 and accepted in W4-08a |
| L14 | Browser tool defaults | on per chat, deferred through tool search, with a per-chat off switch; response bodies and `evaluate` only on session-local origins behind a per-chat opt-in; no acting on external sites while the pane is hidden unless allowed per site; no address-bar search engine by default |
| L15 | Loose skills | a Dardanus-owned local marketplace (extensions option A), later |
| L16 | Language-server trust | the folder trust plus a first-start confirmation per server |
| L17 | Task tools | per-profile switch, off by default (the env item itself is D7 (3)) |
| L18 | Fable | the CLI's description plus Dardanus's note that `-p` bills usage credits without asking; a one-time confirmation per chat and per home draft, keyed on the `fable` alias and ids, never on the description wording (W2-07a); never a credits action |
| L19 | Profile cap | stays 4; the cap refusal offers "Stop idle chats of <same account>" (W2-03); automatic eviction only after W2-10, inside the user's own launch, of a chat that passes the shared close predicate `may_close` |
| L20 | `-p` chats and the bridge plugin | decided in W3-07's elicitation ADR: if V2 Q17 confirms the stdio route, `-p` chats pass no `--plugin-dir` and no bridge entry; W3-02a shows the bridge row only for chats that loaded it; W3-02b keeps the `enabledPlugins` entry only while `--plugin-dir` is passed |
| L21 | Restarts by Dardanus | every restart or close of a chat's process that Dardanus offers or performs says "Approvals you gave in this chat will be asked again" (W2-03, W2-10, W3-02b, W3-03, W6-03) |
| L22 | Mid-wave stable fast-forwards | allowed at named points for high-severity and lost-work fixes (§2.3); wave 2's point 2A after batch A |

ADRs to write (numbers at merge): control-request classes and the D1 carve-out (W2-00a, D1); child-environment and launch-flag items with the Appendix B amendment for file checkpointing (D7; started by W2-04 or W2-10, amended by W3-01c and W5-07); managed-policy detection and degrade (W2-12, W6-04); worktrees (W2-11, L6); bypass in worktree chats (W3-03, D2); per-chat accounts, branching and continuing elsewhere (W3-04, W3-12, W4-09, D3); file access (W3-06a, L9); viewer frames and the CSP split (W4-01, L10); editor engine (W4-02, L8); autosave and concurrent agent edits (W4-02, W4-03, L11); extension library and CLI-driven installs (W4-06, D5); browser embedding and the in-band MCP route (W3-10 proposed, W4-08a accepted, L13); cookie import and persistence (W5-03, D4); elicitation route and `-p` plugin loading (W3-07, L20); licence exceptions only if one is ever needed (L12).

## 11. Coverage

### 11.1 User requests

| Request | Work packages |
|---|---|
| Bypass mode and always-allow | W1 (always-allow scopes, auto), W2-12 (policy fix-forward), V1 (Q6), W2-06, W2-11, W3-03, W3-07, W6-04 |
| Clearer project → chat hierarchy | W1, W2-07b (state counts, expand-once), W2-11 (worktree rows), W3-01b (background counts), W3-04 (avatars), W3-12 (branch glyph), W6-02 |
| Fable and the real model list | W1, W2-07a (the one-time confirmation, parser fallback), W3-04 (per-account lists) |
| Effort; ultracode | W1, V1 (ultracode keyword), W2-04 (fix-forward), W3-05 (effective effort) |
| Working indicator that survives approvals | W1, W2-05 (E7, E8), W2-13 (background blocks), W3-01a |
| Live thinking tokens | W1, W2-04 (E1 text per D7, CU-09 duration, P9) |
| (1) Bug investigation | every kept finding, §11.2 |
| (2) Claude Code feature parity | W2-04 (CLI-version notice), W2-05 (denials), W2-06 (Plan tab), W3-05, W3-07, W3-08, W3-11 (notifications, status bar), W3-12 (branch), W4-09, W5-07, W6-01 (import), W6-02 (split view, palette, tray), W6-03 |
| (3) Running commands, agents, workflows | W2-09, W2-10, W2-13, W3-01a, W3-01b, W3-01c, W3-11 |
| (4) Chat previews, then an agent-focused IDE incl. 3D | W2-09, W2-14, W3-06a, W3-06b, W4-01 … W4-05, W5-04, W5-05, W5-06 |
| (5) Per-chat account in the composer | W2-03 (identity guard), W2-07a (read-only chip), W2-07b (honest account rows), W3-04, W4-09 |
| (6) Built-in browser for agents, cookie import, optional persistence | W3-00, W3-10, W4-08a, W4-08b, W5-01, W5-02, W5-03 |
| (7) Skills and MCP servers: visibility and a library | W2-08, W3-02a, W3-02b, W3-02c, W4-06, W4-07 |

### 11.2 Findings by report

| Report | Mapping |
|---|---|
| bugs-reported | 1: W1, W2-12, W3-03 · 2: W1, W2-12, V1 (Q6), W2-06, W3-07 · 3: W1, W2-07b · 4: W1, W2-07a · 5-8: W1 · E1: W2-04 · E2: W2-06 · E3: W2-04, W2-05 · E4: W2-04 · E5: W2-04 (unless W1) · E6: W1 or W2-07a · E7, E8, E10: W2-05 · E11: W2-04 |
| bugs-transport | BT-01, BT-18: W1 · BT-02: W1, W2-03 (`may_close`) · BT-03, BT-07, BT-11, BT-15, BT-16: W2-03 · BT-10: W2-03 (click), W2-10 (automatic) · BT-04: W2-04, W2-07a · BT-05: W2-05, W2-07a · BT-06: W2-06 · BT-08: W2-08 · BT-09: W2-04, W3-08 · BT-12: W2-03, W2-05 · BT-13: W2-13, W2-10 · BT-14: W2-10 · BT-17: W2-01, W2-02 (conformance) |
| bugs-chatui | CU-01, CU-02, CU-04, CU-06, CU-07, BR-8: W1 · CU-03 (both variants): W2-03 · CU-05: W2-13, W2-10 · CU-08, CU-13: W2-13 · CU-21: W2-06 · CU-09: W2-04, W2-05 · CU-10, CU-12, CU-14, CU-15, CU-16, CU-17: W2-07a · UX-P1-done: W2-07b · CU-11, CU-18, CU-20, E7, the dropped `permissionDenied`: W2-05 · CU-22: W2-05 (log), W2-07a (combobox) |
| protocol | P1, P4, P7: W1 · P2, P8, P9, P11-P14, P21, P24, P26, P28: W2-04 · P3: W1, W2-04 · P5: W1, W3-03 · P6: W1, V1 (Q6), W3-07, L21 · P10: W2-04, W3-08 · P15-P17: W2-10, W3-01a · P18: W2-09 · P19: W5-07 · P20: W2-03 · P22: W3-07 · P23: W2-06 · P25: W2-05 · P27: W3-05 · F1-F11: W2-01 · S1-S5: W2-00a · Q1-Q7, Q9-Q16, Q19: V1 · Q8, Q17: V2 · Q14: V3 · Q18: V1 (with the `initialize` fields) · §3 items 1-10: W1, W2-04, W2-06, W2-10, W3-01a, W3-02a, W3-02b, W3-05, W3-06b, W3-07, W3-08, W3-12, W4-09, W5-01, W5-07, W6-03 |
| cli-features | A1-A4, A6, A10, A14: W1 · A12: W1, V1, W6-03 · A5, A11: W3-05 · A7, A9, A15, A17: W6-03 · A8: W2-04, W2-05 · A13: W2-04 · A16: nothing to build · B1, B4, B5, B7: W1 · B3, B9, B10, B13: W2-06 · B6, B11: W3-03 · B8, B14: W3-07 · B2, B12, C9, C11, D1, D21: done · C1, C6, D19, D20: W3-05 · C2, C5, C13, D12, D16: W6-03 · C3: W3-02b, W6-03 · C4, C10, C14, D15, D17: W3-08 · C7: W5-07 · C8: W3-12 (same account), W4-09 (another account) · C12: not needed · D2-D4: W3-06b · D5: W5-05 · D6: W2-05 · D7-D10, D18: W2-10, W3-01a, W3-01c · D11: W3-01a · D13: W3-02a, W3-05 · D14: W3-02a · D22: W6-02 · §4: W3-03 · §5: W1, W2-06, W3-07 · §7: W2-04, W2-10, W3-02a · §9: V1 (items 1-5, the auto half of 6), V2 (item 6) |
| orchestration | G1-G4: W2-10 · G5, G11: W1 · G6: W2-09 · G7, G8, G14, G17: W3-01a, W3-01b · G9, G10, G13, G15, G16: W2-10, W3-01a, W3-01c · G12: W2-06 · G18, G19: W2-05 · G20: W2-01 · G21: W6-03 · P0 gap 3 (Esc and Stop end background agents): W2-10 (confirm, minimal Stop), W3-01a · §6 option (a) passive output tail: D1 · new IPC (§8): W2-10 |
| extensions | G1: W2-08 · G2-G5, G10-G12: W3-02a, W3-02c · G6, G8, G18, G19: W4-06 · G7, G14: W3-02b · G9: W4-07 · G13: W2-04 · G15, G16: W6-03 · G17: W2-04 · §4.6 rules: W2-08, W2-11, W3-02a, W3-02b, W3-02c, W4-06, W4-07 · §7 probe risk and §8 item 7: W4-06, V2 |
| ux-audit | P0-1: W1 · P0-2: W1, W2-05, W3-01a · P0-3: W1, W3-03 · P0-4: W1, W2-06, W3-07 · P0-5: W1, W2-07a · P0-6: W1, W2-07b, W3-01b, W3-04, W6-02 · P0-7: W3-04, W4-09 · P1-1: W3-01a · P1-2, P1-10: W3-02a · P1-3: W2-05, W2-07a · P1-4: W2-07a · P1-5: W2-07b, W3-11 · P1-6: W2-06 · P1-7: W2-05, W3-06b, W4-03, W4-04, W5-07 · P1-8: W3-08 · P1-9: W2-09, W3-06b · P2-1, P2-4, P2-7, P2-8: W6-02 · P2-2: W2-05, W3-01c · P2-3, P2-6: W3-05 · P2-5, P2-10: W2-07a · P2-9: W3-04 · quick wins 1-13: W1, W2-05, W2-06, W2-07a (11, 13 chip), W2-07b (7, 13 footer), W3-02a, W3-04 · §9 decisions: W1, D2, L2, L18, D3, W2-10 |
| ux-patterns | §1: W1, W2-07b, W2-11, W3-12, W4-09, W6-02 · §2: W2-06 (Plan tab), W2-10, W3-01a, W3-01b, W3-01c · §3: W1, W2-05 (denials, classifier notice), W2-06, W2-12, W3-03, W3-07, L7, L21 · §4: W1, W2-07a, W6-02, W6-03 · §5: W1, W2-05, W3-01a, W6-02 · §6: W4-03, W4-04, W5-07, W6-03 · §7: W3-06b, W4-02, W4-03, W5-04, W5-05 · §8: W3-10, W4-08a, W4-08b, W5-01 … W5-03 · §9: W3-02a, W3-02c, W4-06, W4-07, W3-05 · §10: W2-07a, W3-04, W4-09 · §11: W3-11, W6-02 · §12 anti-patterns: rules in the WPs above |
| ide | §3: W4-02 · §4.1, §4.4, §5: W3-06a · §4.2, §4.3: W3-06b, W4-02, W4-05 · §4.5: W4-02 · §4.6: W4-03 · §4.7: W4-04 · §4.8, §4.9: W5-06 · §6: W3-06b (KaTeX), W4-01, W4-02, W5-05 (transcodes) · §7: W5-04 · §8: W2-09, W3-06b · S-IDE-1, S-IDE-2: W2-14 · S-IDE-3: V1, V2 · §10.6 ADRs and §12 D1-D8: §10 (L8-L12, L16) |
| browser | §0.7 fix-first: W3-00 · S8 and the `type:"sdk"` check: W3-10 · §2, §4.1, §4.6, P1: W4-08a, W4-08b · §3, P2: W5-01 (relay fallback conditional) · §4.2-§4.5, P3: W5-02 · §5, §6, P4: W5-03 · P5 (relay for other agents, evaluate, emulate, batch): W5-01, W5-02 where single-vendor, the rest with brief Phase 6 · §8 decisions: D4, L13, L14, W6-03 |
| profiles | T1, T5, T7-T9, T12, T13: W3-04 · T2-T4: W2-07b · T10: W2-03 · T6: W4-09 · T11: W2-03, W3-04 · T14: W4-09, W6-01 · §0, §3.4, §3.5, D1-D4 deviations: D3, W3-12, W4-09 · §7 open questions: D3 (1, 2), V2 (3), L19 (4) |
| brief §6.6, §8.1, §8.2, §8.8, §10 3c | split view of 2-4 chats: W6-02 · command palette: W6-02 · Plan pane: W2-06 · read-only import of other config folders: W6-01 · status bar: W3-11 · "CLI updated, re-verify": W2-04, W3-11 · login-expiry warnings: W3-11 · notifications and taskbar badge: W3-11 · tray: W6-02 |
| amendments §A.10 | core keys: W2-12 · remaining rows: W6-04 |

### 11.3 Not planned here
- `bugs-reported` E9 is not in the kept list. Its useful part (agents and output styles from `initialize`) is in W3-02a; `pending_permission_requests` matters only for a repeated `initialize` on a reattached process, which Dardanus does not do.
- `bugs-chatui` has no CU-19.
- Supervisor hosting (`claude --bg`, agent view, `claude agents --json`; brief §6.6, S9): not on the structured transport (orchestration §2.9); a profile-level list later. W6-04 only shows `disableAgentView`.
- Agent teams: not available in `-p` (orchestration §2.9).
- The relay route for Codex and ACP agents (browser P5): brief Phase 6. (The relay as the browser's own fallback is W5-01's conditional sub-task.)
- The optional observe-only Stop hook for `session_crons` (orchestration §6): not needed while Cron and ScheduleWakeup results are mapped (W2-10); revisit only if V1 shows gaps.
- Brief §8.1 "Chat mirror, Terminal or Split per session": structured chats have no terminal since ADR 0008; the optional shell panel is W5-06.

## 12. Changes after the lead's review (2026-11-24)

| # | Review item | Where it is addressed |
|---|---|---|
| 1 | Policy detection planned last | new W2-12 (core keys, PolicyView, badge, W1 fix-forward); W2-06, W2-11, W3-02a, W3-02b, W3-03, W3-07, W4-06, W4-07, W4-08a, W5-01, W5-02, W5-06 depend on it; W6-04 keeps the remaining rows with one test per key |
| 2 | L3 decided a hard-constraint change | D7, one item per variable and flag; L3 points to it; §2.1 and each adding WP update the poisoned-environment test |
| 3 | Automatic thinking-display request | W2-04 uses only the flag; D1 (b) asks about a launch-configuration class (default: not now); ControlClient test in W2-04 |
| 4 | Eviction before W2-10, no idle definition | `may_close` in W2-03 (shared by BT-02, BT-10, BT-14); W2-03 ships only the click; automatic eviction in W2-10; tests for background agents and crons; L19 |
| 5 | BT-14 ambient watchers, backgroundWork UI, §7 item 16 | W2-10 (ambient in `may_close`, the note plus Stop); V1 Part D |
| 6 | W2-01 depends on missing fixtures | W2-01 limited to F1-F11 and BT-17; W2-02 owns the conformance test; knob scenarios move into their WPs (§2.1); batch B forks after W2-00a and W2-00b |
| 7 | V1 gaps | V1 Parts B and D (Opus turns, wall clock, Q6, cli-features §9 items 4-6, chat-structured §7 items 8, 10, 15, 16); starts with W2-00; fix-forward owners W2-04 and W2-06 (§1); D6 budget |
| 8 | Esc and Stop end background agents in wave 2 | W2-10 (minimal Stop, the confirm); L4 |
| 9 | CU-05 late; stable only at wave end | W2-13 and point 2A (§2.3 step 4, L22) |
| 10 | Denials without a card invisible | W2-05 (denial rows, classifier notice, knob, vitest) |
| 11 | Fable confirmation unowned | W2-07a, L18 |
| 12 | T10 waits for W3-04 | W2-03 (identity guard); T2-T4 in W2-07b |
| 13 | Cheap sidebar residuals in L WPs | W2-07b (counts, expand-once, footer), W2-07a (quick wins 11 and 13 chip); W3-01b only background counts |
| 14 | Spikes late, no relay fallback WP | W2-14 (S-IDE-1, S-IDE-2), W3-10 (S8 with the `type:"sdk"` check), W5-01 conditional relay sub-task |
| 15 | Notifications in wave 6; tray and login expiry unplaced | W3-11 (toasts, taskbar badge, status bar, login expiry); tray in W6-02 |
| 16 | Branch chat blocked behind S4 | W3-12; W4-09 cross-account only; W5-07 file rewind depends on W2-04 and D7 |
| 17 | W2-00 contradictions and size | W2-00a and W2-00b, both L; bindings change only by reserved variants |
| 18 | Missing hotspots | §2.2 rows for `sessions.rs`, runtime tests, settings sections, title bar, card variants, `env.rs`, `policy.rs` |
| 19 | Agents' app runs collide with the user's | §2.1 "Running the app as an agent"; W2-00b dev ports; D8 |
| 20 | Repository code before trust | W2-11 (trust before `worktree add`, hook path, hooksPath test); W3-02a login runner and W4-06 probe behind trust and a click; §2.1 rule |
| 21 | D1 too loose | D1 (a) triggers, rates, passive tail; stdin-write counter tests in W3-02a and W3-05 |
| 22 | W6-03, W6-04 without Accept; XL WPs | W3-01a/b/c, W3-02a/c, W4-08a/b; KaTeX to W3-06b, transcodes to W5-05; W6-03 per-item Accept; W6-04 key list with tests |
| 23 | W4-06 MCP source unnamed | W4-06 names its sources, never on open; depends on V2's probe item |
| 24 | Grants lost silently on restarts | §2.1 rule, L21; Accept lines in W2-03, W2-10, W3-02b, W3-03, W6-03 |
| 25 | §8.1/§8.2 parity items missing | Plan tab W2-06, CLI-version notice W2-04, status bar W3-11, split view, palette and tray W6-02, import W6-01; §11.2 row |
| 26 | Bridge plugin after W3-07 | W3-07 ADR decides `--plugin-dir`; W3-02a and W3-02b conditional; L20 |
| 27 | C5 guard late | §2.1 rule; C5 render test and scan in W2-05; Accept in W2-03, W2-07a, W2-12 |
| 28 | Small parts of CU-21, CU-11, CU-03 | W2-06 (LCS in a worker), W2-05 (PromptBox reset), W2-03 (seq-0 frames before the replay end) |
