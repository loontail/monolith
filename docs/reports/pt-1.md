# PT-1 Removal of the terminal chat transport

Branch `task/pt-1`, main merged in (AI-4 and DS-1 included). Spec: [providers-codex.md](../design/redesign/providers-codex.md) 3 (the PTY chat), 9.2, 9.3; plan R12, R20. 227 files, about 2,400 lines in and 14,300 out. The shell terminals and the sign-in terminal stay.

## What is gone

| Part | Where |
|---|---|
| The pseudo-console chat and its input gate | adapter `session.rs` (what every chat shares stays: `SessionOptions`, `EventBus`, `now`), `gate.rs`, `ClaudeAdapter::launch`, the adapter trait with its handles, requests and the provider description |
| Hook, statusline and OTEL mapping | `mapper::{map_hook, map_statusline}`, statusline and OTEL generation, `MONOLITH_BRIDGE_PORT` |
| The relay | crate `monolith-relay`, its staging, install step and warnings, the data root's `bin\` folder and its deny rule |
| The bridge's observation half | its relay, mod and OTLP routes, `BridgeMessage::{Hook, Dropped}`, both bounded queues with their counters (`queue.rs`, `SessionQueue`); `opentelemetry-proto` and `prost` left the workspace |
| The mod | `register.js` with its test; the plugin has the `Elicitation` hook only |
| OSC 7501, titles, bells, output parsing | `monolith-pty` (`vt.rs`, `osc7501.rs`): output passes as it is, no query is answered |
| Fake TUI turns | fake-claude `input.rs`, `flood.rs`, five knobs; a terminal shows the sign-in screen or a prompt that runs nothing |
| What a chat stored about its transport | `Session::transport` and its column, `TransportKind`, `terminalSession`, the read-only view, `LineageLink.terminal`, `rate_limits`, event kinds, sources and states only that transport sent, the readers of old events |
| Readers of rows an earlier build stored | `identity::{fill_in, backfill}` and their calls at start and at each open, projects without a name, worktrees and trust records with missing fields; the separate `ALTER TABLE` file |
| `Profile.policy_flags` | never written anywhere; struct, bindings, mocks |
| Smaller leftovers | `SendResult.{written, warnings}`, `TerminalKind::Session`, `TerminalEvent::{Title, Bell}`, the snapshot scene, i18n keys |

## What is new

- **Store:** a database file per layout of the tables, `db\monolith-<stamp>.sqlite`. The stamp is a hash of the SQL (without comments) and of one number to raise when a stored struct changes; it is also the file's `user_version`. Whoever edits the SQL has nothing to remember. A file of another layout is neither read nor changed; opened by its path it is refused (`OtherLayout`). All tables are created in one transaction; the migration steps are gone.
- **9.2 `redact`:** `sk-`, `sess-`, JSON Web Tokens, `code=`, `state=`, `…token=` (quoted and percent-encoded values too) and quoted `…token` values at any depth of escaping. The user, query and fragment of any URL are masked; the rest of a URL is scanned like any text. Ordinary words and plain URLs stay.
- **9.3:** language servers lose `CODEX_`, `OPENAI_`, `AZURE_OPENAI_`, `CHATGPT_` variables.
- **Bridge:** only the events the plugin registers have a route; any other is a 404 before its body is read, with a valid token too. Body cap 4 MiB (was 32).
- A card always has the scope picker and the user's own words; an unanswered card is a denial.
- `runtime-tests/launch.rs`: the launch checks of the removed tests (sign-in method, gate, locks and cap, poisoned environment, resume targets, no answer without the token), now against chats. `secrets.rs` and `profiles.rs` run on chats too.
- `docs/design/session-runtime.md` rewritten as built; the chat contract, permissions, policy, activity, lsp, portability and ADRs 0002-0004, 0008, 0011, 0013, 0016 follow.

## Review findings

| Finding | Result |
|---|---|
| A database of the old tables opens and then refuses every chat | Fixed (above); tests in the store and the desktop. The file is not moved aside as proposed: a name per layout needs no move, cannot leave a write-ahead log behind, and two builds on one data root never replace each other's data |
| Secrets inside URLs, an escaped quote | Fixed; every reported string is a test |
| The relay crate R7a names | The removal stays: an empty crate would be a stub. `git.md` GT-3 and `git-profiles.md` (P5, 6.7, Askpass) say that GT-3 makes the program and all its packaging, and where the removed versions are. **The lead's yes is needed for R7a** (its text is unchanged) |
| Old-data code in `identity.rs`, `options.rs`, `model.rs` | Deleted, with the others of its kind met here |
| The bridge's observation half, `PolicyFlags` | Deleted |
| Stale documents | Fixed, except `CLAUDE.md` (below) |

## Checks

- `check.ps1 -Fast` and `-Only script-test,deny`: all passed (last run after the merge with DS-1). `cargo test` of core, store, pty, bridge, adapter, lsp-manager, fake-claude, runtime-tests and desktop: none failed. `pnpm -C apps/desktop test`: 1,288 and 92 passed.
- Grep: no `ClaudeSession`, `AgentAdapter`, `TransportKind`, `BridgeMessage::Hook`, `SessionQueue`, `PolicyFlags`, relay, statusline or OTLP code; the old product name nowhere.
- Live with fake-claude (ports 1600, 9310) on a data root with a database made from main's SQL at version 4: the app starts with a new file, sign-in, project, trust, a turn and a permission card work, the session is stored with its started identity, main's file is byte-identical afterwards; the bridge answers 404 to what it does not take. Before the review also: an elicitation over the hook, Stop and resume, a branch, the shell terminal, the sign-in console, the former terminal-era mock chat in both themes.

## Deviations

- The relay crate goes although plan R7a names `monolith-relay` as the askpass (above).
- The spec keeps stored `transport: pty` rows readable; R20 voids that.
- The lists of the language servers and of chats differ now (servers remove more); chats keep theirs.
- A trust record's `gateUpdated` (the gate checks more than when the folder was trusted) stays: it is about the gate's next change, not about old data.

## Not verified

- The real CLI, an installer build, arm64 staging, an inbox-ConPTY machine in the app (the crate's tests cover both consoles).

## Follow-ups

- **Lead, R7a:** agree that GT-3 makes `monolith-relay` with its packaging (blocking for GT-3).
- **Lead, `CLAUDE.md`:** not edited here. Line 3: "that runs the user's unmodified `claude.exe` (chats as `claude -p` on pipes, the sign-in and the shells in a PTY)" for "that hosts the user's unmodified `claude.exe` in a PTY". Line 61: without `-relay`. Line 63: "embedded bridge plugin template". Line 65: "later perf" for "later build-relay, perf, ui-snapshot".
- A data root keeps the database files of other layouts, and the profile and attachment folders only they know. Nothing reads or deletes them (a profile folder holds the CLI's own sign-in); the user may delete the folder of a development root.
- GT-1a's `0005_git.sql` is one more line of `TABLES` (the list was called `MIGRATIONS`); no number has to follow another.
