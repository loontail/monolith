---
status: accepted
date: 2026-11-22
decision-makers: user (product owner), lead agent
---

# Structured transport (stream-json) is the default; the session terminal is removed from the UI

Supersedes the transport choice of ADR 0004 (PTY default, stream-json opt-in later).

*Note, 2026-11-25 (pt-1, the user's redesign order).* The terminal chat is removed from the tree: the session and input gate, the hook and statusline mapping, the relay, the mod, the bridge's relay, mod and OTLP routes and the OTEL variables. A chat has one transport. A pseudo console hosts only the CLI's own sign-in and the user's shells.

*Note, 2026-11-25 (CH-4, ADR 0034).* A chat still has no terminal view. On the user's click "Open in terminal" runs the chat's own CLI on its conversation in a tab of the terminal panel, with the chat locked until it ends.

## Context and Problem Statement

Monolith hosted the real interactive `claude` TUI in a ConPTY (brief §4.2) and mirrored it into a chat. The user tried it, said they want no terminal view at all, and asked for a chat interface that works the way the official Desktop Code tab does.

B2 found that the Desktop Code tab and the VS Code extension run non-interactive stream-json sessions (`docs/research/verification-2026-11-22/headless.md`, SDK-78). Print mode in any format is "the Agent SDK via the CLI" (SDK-01). The billing and policy risks are recorded in brief §4.1 and headless.md:
- Agent SDK usage could move to separate credits; that change is announced and paused.
- Support article 13189465 covers third-party tools.
- `--bare` may become the default for `-p`.

The user accepted these risks explicitly on 2026-11-22: "do it the way Claude Code does it, never mind the risks; we will solve problems as they come".

## Decision Outcome

Chosen option: every new chat runs `claude -p --input-format stream-json --output-format stream-json`. The session view is a native chat; there is no terminal in it. The structured-mode rules of brief §4.4 and Appendix A.13 apply, as corrected by headless.md:
- **Never `--bare`.** Gate on the CLI version, and stop if a release makes bare the default.
- **Permission host is mandatory.** AskUserQuestion and ExitPlanMode need one. Approvals go through `--permission-prompt-tool`, the stdio control protocol. A call left without a decision is denied, never approved by the app.
- **Monolith's own trust gate.** Before the first structured launch in a folder, the user sees what the folder will run (project hooks, `env`, `.mcp.json` servers, plugins, settings) and must click to trust it. This keeps constraint 10: `-p` shows no trust dialog, so Monolith must not let a launch imply trust.
- **Input from user actions only.** Every user message and every control request (interrupt, model or mode change, answers) is written to stdin only because of a user action (constraint 4). Typed text is sent with `origin: {kind: "human"}` where the protocol supports it.
- **Env and identity.** The same child environment (Appendix B) and identity pin (§5.3) apply. In stream-json sessions, `apiKeySource` must be `"none"` (env.md ENV note).
  - *Note, 2026-11-24 (lead decision at the W2-02F merge, open to the user's override).* Claude Code 2.1.331 sends no `apiKeySource` in `initialize` (V1), so a wrong source is refused only at the first `system/init`, after the first message has been written; the process is then ended through its job. The lead takes that as enough for this rule, because three checks stand before it: `claude auth status` before the spawn, the stripped child environment (Appendix B), and the refusal of a project `apiKeyHelper`. V2 (W3-09) checks it on the real CLI.
- **Sign-in.** It still happens only in the CLI's own flow (constraint 2). Monolith starts `claude auth login` on a user click and lets the CLI open the browser. Monolith never reads, relays or pastes codes or tokens. If the CLI needs an interactive console, the sign-in dialog shows its own console as a fallback. This is the only place a console remains.

### Consequences

* Good: a chat UI with streaming text, thinking, tool calls, diffs, todos and subagents, built from structured data instead of a mirror.
* Good: model, permission mode and interrupt become native controls.
* Bad: the risks above. Usage counts as Agent SDK usage, and a future CLI release may break subscription sign-in for `-p`.
* Bad: TUI-only features are unavailable in a chat: interactive pickers, some slash commands, `/login` inside a session. They need native UI or are dropped.
* Follow-up: the brief's PTY-first sections (§4.2, §8.1 Terminal | Chat | Split) are superseded for the UI. `docs/design/chat-structured.md` is the working spec.
