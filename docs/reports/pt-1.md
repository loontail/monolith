# PT-1 Removal of the terminal chat transport

Branch `task/pt-1`, main merged in. Spec: [providers-codex.md](../design/redesign/providers-codex.md) 3 (the PTY chat), 9.2, 9.3; plan R12, R20. 202 files, about 1,600 lines in and 12,900 out. The shell terminals and the sign-in terminal stay. The commit "wip" of the stopped agent is part of the work and was checked line by line.

## What is gone

| Part | Where |
|---|---|
| The pseudo-console chat and its input gate | adapter `session.rs` (what every chat shares stays: `SessionOptions`, `EventBus`, `now`), `gate.rs`, `ClaudeAdapter::launch`, the adapter trait with its handles, requests and the provider description |
| Hook, statusline and OTEL mapping | `mapper::{map_hook, map_statusline}`, statusline and OTEL generation, `MONOLITH_BRIDGE_PORT` |
| The relay | crate `monolith-relay`, its staging, install step and warnings, the data root's `bin\` folder and its deny rule |
| The bridge's relay, mod and OTLP routes | one route is left, `POST /hooks/{event}`; `opentelemetry-proto` and `prost` left the workspace |
| The mod | `register.js` with its test; the plugin has the `Elicitation` hook only |
| OSC 7501, titles, bells, output parsing | `monolith-pty` (`vt.rs`, `osc7501.rs`): output passes as it is, no query is answered |
| Fake TUI turns | fake-claude `input.rs`, `flood.rs`, five knobs; a terminal shows the sign-in screen or a prompt that runs nothing |
| What a chat stored about its transport | `Session::transport` and its column, `TransportKind`, `terminalSession`, the read-only view, `LineageLink.terminal`, `rate_limits`, event kinds, sources and states only that transport sent, the readers of old events |
| Smaller leftovers | `SendResult.{written, warnings}`, `TerminalKind::Session`, `TerminalEvent::{Title, Bell}`, the snapshot scene, i18n keys |

## What is new

- 9.2 `redact`: `sk-`, `sess-`, JSON Web Tokens, `code=`, `state=`, `…token=` and JSON `…token` values (also JSON inside a string); ordinary words stay.
- 9.3 language servers lose `CODEX_`, `OPENAI_`, `AZURE_OPENAI_`, `CHATGPT_` variables.
- A card always has the scope picker and the user's own words; an unanswered card is a denial.
- `runtime-tests/launch.rs`: the launch checks of the removed tests (sign-in method, gate, locks and cap, poisoned environment, resume targets, no answer without the token), now against chats. `secrets.rs` and `profiles.rs` run on chats too.
- `docs/design/session-runtime.md` rewritten as built; the chat contract, permissions, policy, activity, portability and ADRs 0002-0004, 0008, 0011, 0013, 0016 follow.

## Checks

- `check.ps1 -Fast` 8/8, `-Only script-test,deny` 2/2. `cargo test` of core, store, pty, bridge, adapter, lsp-manager, fake-claude, runtime-tests and desktop: 1,100 passed, none failed. `pnpm -C apps/desktop test` passed (1,144 and 92). One earlier run timed out in `viewers/model.test.ts` ("holds no three.js", 5 s, machine under load); it passed alone and in the last run.
- Grep: no `ClaudeSession`, `AgentAdapter`, `TransportKind`, relay, statusline or OTLP code; the old product name nowhere.
- Live with fake-claude (ports 1520, 9302), looked at: browser sign-in, trust, a turn, a permission card, an elicitation over the hook, Stop and resume, a branch, the shell terminal (typing, `TERM_PROGRAM`), the sign-in console (screen, Ctrl+C twice, "Not signed in"). Screenshots of the former terminal-era mock chat in both themes.

## Deviations

- The relay crate goes although plan R7a names `monolith-relay` as the askpass: nothing used it any more, and GT-3 builds the askpass (from main's history if it likes: crate, staging in `prepare-native.ps1`, `externalBin`).
- The spec keeps stored `transport: pty` rows readable; R20 voids that, so the table SQL changed in place.
- The lists of the language servers and of chats differ now (servers remove more); chats keep theirs.
- `CLAUDE.md` still names `-relay`, "plugin/mod template" and the PTY; it was not edited.

## Not verified

- The real CLI, an installer build, arm64 staging, an inbox-ConPTY machine in the app (the crate's tests cover both consoles).

## Follow-ups

- A database made before this branch has `sessions.transport NOT NULL`: new chats fail there until the file is deleted. R20 edits tables in place, so the store has no way to notice; the lead should decide (delete dev databases, or let the store start a new file when its tables differ).
- The bridge still takes observation hooks no plugin registers (`BridgeMessage::Hook`), and `PolicyFlags` on a profile is never written: both can go.
- Specs that still name removed parts: accounts-settings.md 6 (`terminalSession`), shell.md (relay missing), chat.md H18 (done here).
