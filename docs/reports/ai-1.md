# AI-1 Agent facts and tokens

Branch `task/ai-1`, main merged in. Spec: [agents-inbox.md](../design/redesign/agents-inbox.md) 6.1, 6.7, 8. Contract: [chat-structured.md](../design/chat-structured.md) 24, [activity.md](../design/activity.md), [attention.md](../design/attention.md). No IPC change, no dependency, no new screen.

## What is built

| Part | Where |
|---|---|
| `agentUsage` (stored, once per call and response), `usageUpdated.messageId`, `taskStarted.prompt`, `taskEnded.report`, `turnFailed.modelUsage` | `stream/{assistant,tasks,result}.rs` |
| `countOnce`, `kTokens`, `kTokens1`, `agentTokens` | `lib/usage/tokens.ts` |
| `ChatTokens` as `timeline.tokens` (`models`, `total`); what a report has (`explain`, `restored`) | `lib/usage/{chatTokens.svelte,totals}.ts` |
| `BackgroundTask.{prompt, model, report, error, retry, final}`, `SessionActivity.{agentUsage, usageOf}`, `SubagentItem.{launch, report}`, `isAgentWork`, `callTimeout`, `callTokens`, `commandStopsAt` | `stores/activity.svelte.ts`, `chat/events/*`, `chat/timeline.svelte.ts`, `activity/model.ts` |
| Prompt word `agents`, knob `FAKE_CLAUDE_AGENT_STEP_MS` | fake-claude `scenarios/agents.rs` |
| Golden events of b1, b2, b3, read by Rust and TS tests | `fixtures/claude/2.1.331/events/` |

## Acceptance

| Line | Evidence |
|---|---|
| b1/b2/b3: chat tokens equal `input+cacheWrite+output` of `modelUsage` | `tests/usage_events.rs`; `tokens.test.ts` at every turn end, with `/clear`, an interrupted turn, a resume and an agent |
| b3's agent: "Haiku 5.5", 20.6k | `facts.test.ts` "the real agent (b3)" |
| A reload keeps a running agent's tokens | `facts.test.ts`; live: 27,416 before and after a webview reload |
| A chat's tokens after a hard end, whatever the CLI keeps | `totals.test.ts`: random conversations against a CLI that keeps all it counted, its last result, an earlier state or nothing; `tokens.test.ts` |
| "Finished" comes while a dev server runs (B2) | `attention.test.ts`; live with `agents bgshell` |
| B5, B7, B8, B9, B10 | launch kept; model and usage per response; 2000 bytes of the prompt in the task; `timeout` moves "stops"; `modelUsage` read |

## Checks

- Full gate on 366f75a (main at c0aec6b): every step passed, `js-test` on its second run; `cargo test` 1541, JS 1144 and 92. After it only docs changed (main's plan.md, this report): `-Fast` passed again.
- Failed once under load, on a machine at 88 to 100 % CPU, in code this package does not touch: `chat.test.ts` "turns code into runs of text with token classes" and `viewers/files.test.ts` "reads a whole file in 4 MiB parts" (5 s timeouts), `workspace/reload.test.ts` "reloads the re-indented 5 MB file" (108 of 100 ms), `monolith-bridge` `logging::logs_never_carry_tokens_bodies_or_header_values` (Windows error 10055, as in w4-08b.md; again two orphaned `find /` of other packages held 8.8 million handles). Each passed alone three times of three and in the step's next run.
- Live with fake-claude (ports 1550, 9305): tokens while agents work, reload, `/clear` to 0. A hard end while four agents work: 89,746 before it, after it and after a reload, then 89,871 and 89,996 with a process that starts from nothing. `agent`, `background nested` and `workflow` never lower the total. A branch's inherited block shows its Report without the parent's chat. Screenshots in dark only.

## Deviations

- `ChatTokens` is in `chatTokens.svelte.ts` (runes need that name). Its `models` rows also carry `usage` (the title of "Tokens by model").
- "A new `modelUsage` replaces the base" is not enough: a resumed process need not restore the totals, and a background response can be under way at a turn's end. A process's first report is compared with what the chat's earlier processes may have left, and what it does not have stays counted; a response under way stays counted while its agent works (chat-structured.md 24). `/clear` starts over.
- An ended agent without a final count shows the larger of its last progress and its responses (the spec has the responses only), so a Stop does not lower it.
- `agentUsage` is sent again when the figures of its response change. A response that used nothing is none (the CLI's own texts no longer empty the context ring). A resumed agent's responses count under its first call.
- R20 (no old data): a `usageUpdated` without `messageId`, the format before this package, is not counted.
- "Finished" also waits for tasks of an unknown kind, as the mark rule (2.0) counts them. "Stops at" is capped at 2 hours.
- fake-claude: `/clear` resets the totals (V1, b1-main:170), a failed task says why, "Check resize callers" runs on the chat's model, the totals have the calls of every subagent and workflow, the CLI's own texts have no usage.
- Until AI-2: a background agent's answer shows as its block's Report; a task row shows why it failed and no raw Markdown.

## Not verified

- The real CLI (V2): agent responses with several blocks, depth 2, `task_progress` cadence, `modelUsage` after a hard end or another session in between, a response under way at a `result`.
- A real toast: "finished" was recorded at the notify port.

## Follow-ups

- SH-1/AI-3: `agentsWorking(live)` can use `isAgentWork` (`$lib/chat/events`). AI-2: `agentTokens`, `callTimeout`, `commandStopsAt`, `usageOf`, `launch`. CT-1: `timeline.tokens.models[].usage`.
- A branch's totals include its parent's when its CLI restored them.
- The empty result of a resume after background work (b4-fork:8, `Signal::EmptyResult`) has the restored totals; an event for it would spare the comparison there.
