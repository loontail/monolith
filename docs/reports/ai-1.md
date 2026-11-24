# AI-1 Agent facts and tokens

Branch `task/ai-1`, main at cf29ba1 merged in. Spec: [agents-inbox.md](../design/redesign/agents-inbox.md) 6.1, 6.7, 8. Contract: [chat-structured.md](../design/chat-structured.md) 24, [activity.md](../design/activity.md), [attention.md](../design/attention.md). No IPC change, no dependency, no new screen.

## What is built

| Part | Where |
|---|---|
| `agentUsage` (stored, once per call and response), `usageUpdated.messageId`, `taskStarted.prompt`, `taskEnded.report`, `turnFailed.modelUsage` | `stream/{assistant,tasks,result}.rs` |
| `countOnce`, `kTokens`, `kTokens1`, `agentTokens` | `lib/usage/tokens.ts` |
| `ChatTokens` as `timeline.tokens` (`models`, `total`) | `lib/usage/chatTokens.svelte.ts` |
| `BackgroundTask.{prompt, model, report, error, retry}`, `SessionActivity.{agentUsage, usageOf}`, `SubagentItem.launch`, `isAgentWork`, `callTimeout`, `commandStopsAt` | `stores/activity.svelte.ts`, `chat/events/*`, `chat/timeline.svelte.ts`, `activity/model.ts` |
| Prompt word `agents`, knob `FAKE_CLAUDE_AGENT_STEP_MS` | fake-claude `scenarios/agents.rs` |
| Golden events of b1, b2, b3, read by Rust and TS tests | `fixtures/claude/2.1.331/events/` |

## Acceptance

| Line | Evidence |
|---|---|
| b1/b2/b3: chat tokens equal `input+cacheWrite+output` of `modelUsage` | `tests/usage_events.rs`; `tokens.test.ts` at every turn end, with `/clear`, an interrupted turn, a resume and an agent |
| b3's agent: "Haiku 5.5", 20.6k | `facts.test.ts` "the real agent (b3)" |
| A reload keeps a running agent's tokens | `facts.test.ts`; live: 27,416 before and after a webview reload |
| "Finished" comes while a dev server runs (B2) | `attention.test.ts`; live with `agents bgshell` |
| B5, B7, B8, B9, B10 | launch kept; model and usage per response; 2000 bytes of the prompt in the task; `timeout` moves "stops"; `modelUsage` read |

## Checks

- `check.ps1 -Fast`: 8 passed, 0 failed.
- `cargo test -p monolith-adapter-claude -p fake-claude -p runtime-tests`: 661 passed. `pnpm -C apps/desktop test`: 1116 and 92 passed.
- Live with fake-claude (ports 1550, 9305): tokens while agents work, reload, resume without restored totals (98,170 to 98,303), `/clear` to 0. Screenshots in dark only.

## Deviations

- `ChatTokens` is in `chatTokens.svelte.ts` (runes need that name). Its `models` rows also carry `usage` (the title of "Tokens by model").
- "A new `modelUsage` replaces the base" is not enough: a resumed process need not restore the totals, and a background response can be under way at a turn's end. A process's first report is compared with the chat's earlier ends; such a response is held over one turn's end. `/clear` starts over.
- `agentUsage` is sent again when the figures of its response change. A response that used nothing is none (the CLI's own texts no longer empty the context ring). A resumed agent's responses count under its first call.
- "Finished" also waits for tasks of an unknown kind, as the mark rule (2.0) counts them. "Stops at" is capped at 2 hours.
- fake-claude: `/clear` resets the totals (V1, b1-main:170), a failed task says why, "Check resize callers" runs on the chat's model.
- Until AI-2: a background agent's answer shows as its block's Report; a task row shows why it failed and no raw Markdown.

## Not verified

- The real CLI (V2): agent responses with several blocks, depth 2, `task_progress` cadence, `modelUsage` after a hard end or another session in between, a response under way at a `result`.
- A real toast: "finished" was recorded at the notify port.

## Follow-ups

- SH-1/AI-3: `agentsWorking(live)` can use `isAgentWork` (`$lib/chat/events`). AI-2: `agentTokens`, `callTimeout`, `commandStopsAt`, `usageOf`, `launch`. CT-1: `timeline.tokens.models[].usage`.
- A branch's totals include its parent's when its CLI restored them.
