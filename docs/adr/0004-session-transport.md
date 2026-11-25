---
status: proposed
date: 2026-11-22
decision-makers: lead agent (draft; final at the Phase 0 exit after S2 and S9; the subscription part needs the user's legal decision)
---

# Session transport: the interactive TUI in a PTY by default, stream-json only as an opt-in

*Superseded by ADR 0008 (2026-11-22); the terminal transport left the tree on 2026-11-25.*

## Context and Problem Statement

Monolith needs a way to run Claude Code sessions and show them richly (docs/brief.md §4). Two official surfaces exist: the interactive TUI in a terminal, and `claude -p` with stream-json ("the Agent SDK via the CLI"). The brief chose the PTY as default and stream-json as an opt-in Phase 4 mode (§4.2, §4.4). B2 (docs/research/verification-2026-11-22.md) and S1 (docs/research/s1-conpty-2026-11-22.md) add facts that confirm and sharpen that choice.

## Decision Drivers

* R3: subscription usage the way the CLI and the official IDE integrations use it; §3 hard constraints (unmodified binary, honest identity, human-initiated input).
* Policy: subscription usage is "designed to support ordinary use of native Anthropic applications, including ... Claude Code"; the legal page does not prevent "an end user from signing in to the unmodified Claude Code binary with their own Claude subscription, including where a platform hosts Claude Code"; interactive Claude Code in a terminal counts as plan usage (support 17154008). Consumer Terms §3 ban "automated or non-human means" except via an API key or explicit permission (POL-46, POL-50, POL-58, GAP-POL-01).
* `--bare` "will become the default for -p in a future release" and would drop `--settings`/`--plugin-dir` hooks, i.e. the whole bridge (headless.md; SDK-13, CLI-03).
* Rich UI needs structured events; the TUI gives them only through hooks, the mod, OSC 7501 and the statusline (§4.3).

## Considered Options

* PTY with the interactive TUI as the default; stream-json as an opt-in mode (the brief's choice)
* stream-json as the default; PTY as a fallback
* PTY only

## Decision Outcome

Chosen option: "PTY with the interactive TUI as the default; stream-json as an opt-in mode", because it is the only one that is ordinary interactive use of the unmodified CLI and keeps working when `-p` changes. S1 showed the PTY path is technically sound: clean rendering of 2.1.330 through the bundled ConPTY, resize, a 100 MB flood at rAF p95 6.2 ms, no orphans with Job Objects.

### Consequences

* Good, because the session is exactly the user's own Claude Code in a terminal; every TUI-only feature keeps working there.
* Good, because the mirror can be built from documented hooks (S2), OSC 7501 (needs the bundled ConPTY, ADR 0002) and the statusline.
* Bad, because the mirror is line-level and some states have no signal (dialogs without notifications, B2 POL-25, CLO-24); the terminal stays the source of truth and is shown whenever state is unknown.
* Bad, because the terminal layer must answer terminal queries automatically (DA1, DSR, OSC 10/11, the OSC 7501 probe), which needs a wording change in §3.4 (ADR 0003 T7).
* Structured mode stays behind a compile-time flag for subscription profiles and is off by default. B2 adds requirements before it may ship at all: `--permission-prompt-tool` served by the relay (AskUserQuestion and ExitPlanMode exist in `-p` only with a permission host; SDK-53); never `--permission-prompts none`; a corrected trust-gate list (SDK-21); refuse when a project `apiKeyHelper` exists or `system/init` reports an API key source (SDK-71); ignore SessionStart `initialUserMessage` (SDK-29). For subscription profiles it is additionally blocked on the legal answer about automated access (POL-55, GAP-POL-07).

### Confirmation

S2 (hooks over HTTP, relay, mod observation, OTLP) and S9 (background hosting) complete the evidence; S5 (Phase 4) re-checks stream-json before structured mode is built.

## Pros and Cons of the Options

### stream-json as the default

* Good, because it gives a complete structured event stream.
* Bad, because it is programmatic (Agent SDK) usage, which Anthropic can bill separately and which the Consumer Terms' automation clause covers; a future `--bare` default would remove the bridge; TUI-only features disappear.

### PTY only

* Good, because it is the simplest policy position.
* Bad, because it closes the door on a fuller chat view for API-key or cloud-provider profiles later (Appendix C keeps the adapter trait open for it).
