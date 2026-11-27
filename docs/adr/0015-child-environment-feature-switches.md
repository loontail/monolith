---
status: accepted
date: 2026-11-24
decision-makers: lead agent under the user's delegation (roadmap D7, 2026-11-22); W3-01c records it
---

# CLI feature switches in chats: only the items D7 approves, each in its own place

The number (0015, the next free one when this was written) may change at merge (roadmap §2.1).

## Context and Problem Statement

Hard constraint 3 and brief Appendix B fix a chat's child environment: the user's default block, with every `CLAUDE_*`, `ANTHROPIC_*`, `OTEL_*` and marker name stripped, then only Monolith's own variables (and, from the quality round on, the few names of the user's own the strip keeps: `KEEP_FROM_BASE`). Some Claude Code features a chat needs are switched on by an environment variable or a hidden flag. Roadmap decision D7 lists them, and each item is a separate yes or no. The roadmap planned an ADR that W2-10 or W2-04 would start; none was written, so W3-01c records the items here, with its own.

## Decision Drivers

* Hard constraint 3: no client markers and no first-party identity; only `TERM_PROGRAM=Monolith` names the client.
* Hard constraint 4: nothing the app adds may make the CLI act without the user.
* Appendix B: a parent's value never passes through, and the poisoned-environment test proves it for every name.
* The context cost of optional tools stays the user's choice per account (L17).

## Considered Options

* Every approved item in the process env, as Monolith additions.
* Each item where its own scope belongs: always-on items in the process env of structured chats; per-profile opt-ins in the per-session `--settings` env; flags on the command line, feature-detected.

## Decision Outcome

Chosen option: "each item in its own place", because a per-profile opt-in then never becomes a process-env name, and an inherited value stays stripped.

| D7 item | Where | Status |
|---|---|---|
| (1) `CLAUDE_CODE_EMIT_SESSION_STATE_EVENTS=1` | `env::STRUCTURED_ADDITIONS`, every structured launch | built in W2-10 |
| (2) `CLAUDE_CODE_STARTUP_FAILURE_RESULTS=1` | `env::STRUCTURED_ADDITIONS` | unchanged |
| (3) `CLAUDE_CODE_ENABLE_TODO_TOOLS=1` | the generated `--settings` env (`plugin::CHECKLIST_ENV`), only for a structured chat, while the setting "Checklist" is on (`chat.checklist`, one switch for every account, on by default since the redesign); from the next start | built in W3-01c, AS-1 |
| (4) `CLAUDE_CODE_ENABLE_SDK_FILE_CHECKPOINTING=true` | a per-profile "Keep file checkpoints for Rewind" switch; an inherited value is still stripped; needs the Appendix B amendment that moves the name from "asserted absent" to "stripped, then set only by that switch" | W5-07 amends this ADR |
| (5) `--thinking-display summarized` | the launch arguments, while the setting "Thinking summaries" is on (V1: the flag is accepted) | W2-04: built behind `adapter::THINKING_DISPLAY_FLAG_VERIFIED`; on since W2-02f |
| (6) `--resume-session-at <uuid>` | the launch arguments, only on a "Rewind conversation to here" click, after V3 | W5-07 |

`CLAUDE_CODE_ENTRYPOINT`, `CLAUDE_AGENT_SDK_*` and every Appendix B step 4 name stay forbidden.

The per-profile allowlist of Appendix B.3 still lists `CLAUDE_CODE_ENABLE_TODO_TOOLS` and `CLAUDE_CODE_ENABLE_TASKS` as user-chosen names (amendments HOOK-89 and CLM-16). Monolith itself sets the first only through the switch, never on its own.

*Amended on 2026-11-27 (quality round, qa-core-a):* there is no per-profile allowlist any more. The redesign draws no editor for it, so the stored field and its launch checks were removed and brief B.3 amended. A user's exported `CLAUDE_CODE_ENABLE_TODO_TOOLS` or `CLAUDE_CODE_ENABLE_TASKS` is stripped like any other `CLAUDE_*` name; the switch above is the only way a chat gets the task tools. The names the strip keeps (`KEEP_FROM_BASE`: `CLAUDE_CODE_SKIP_PROMPT_HISTORY`, `CLAUDE_CODE_GIT_BASH_PATH` and the mTLS `CLAUDE_CODE_CLIENT_CERT`, `_KEY`, `_KEY_PASSPHRASE`) are the user's own settings for the CLI, not feature switches.

### Consequences

* Good: with the switch off, a chat's process env and its settings file carry no task-tools name. An exported value from the user's environment is stripped as before.
* Good: one place per item makes each item testable on its own, and a later WP adds one row without touching the others.
* Bad: a running chat keeps the tools it started with; the Activity tab says the switch applies at the next start.
* Bad: the task tools add context on every turn of that account's chats; the setting's text says so.

### Confirmation

* `env.rs` `poisoned_parent_environment_gives_the_exact_child`: the poison exports `CLAUDE_CODE_ENABLE_TODO_TOOLS=1`; the child lacks it, and it is no Monolith addition.
* `plugin.rs` `settings_carry_the_pins_and_pass_the_checks` and `check_settings_refuses_dangerous_content`: the name appears only with the switch on and only as `"1"`; sibling names are refused.
* `runtime-tests/tests/structured_workflows.rs`: with the switch on, the settings env carries it, the process env does not, and the checklist fills. With it off, neither carries it. A switch flipped while a chat runs applies from its next start.
* `profiles.rs` `the_checklist_switch_is_per_profile_and_off_by_default`.

## Pros and Cons of the Options

### Every approved item in the process env

* Good: one mechanism.
* Bad: a per-profile opt-in would become a Monolith addition, which `assert_clean` would have to allow for every chat. The test could then no longer tell a user's choice from a leak.

### Each item in its own place

* Good: matches the amendments ("preferably through the per-session `--settings` env").
* Bad: the settings check gains one allowed name with one allowed value.
