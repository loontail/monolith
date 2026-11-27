# qa-core-a: adversarial review of the session side

Scope (quality.md row qa-core-a): `monolith-adapter-claude`, `-pty`, `-bridge`, `-relay`, `fake-claude`, the desktop's sessions, IPC and ACL. No reference screens. Branch `task/qa-core-a`, from main a9426121 (main did not move).

## What was checked

- **Hard constraints, each held in code and pinned by a test** (CLAUDE.md numbering):
  1. Unmodified binary: `detect::check_launchable` (shims, links, aliases, small or non-PE files refused), absolute `lpApplicationName` spawns (`monolith-pty` `validate_process`); `detect` tests, `launch.rs` `a_cli_below_the_gate_refuses_to_start`.
  2. Credentials: skip list (`profiles::is_protected_*`), deny rules (`plugin` `deny_rules_cover_other_profiles_own_credentials_and_app_data`), Files guard (`monolith-workspace` `tests/hostile.rs`), `secrets.rs` `no_token_shaped_value_in_argv_events_files_or_logs`.
  3. Identity: `env` `poisoned_parent_environment_gives_the_exact_child`, `tests/user_default_env.rs`, `launch.rs` `a_poisoned_parent_environment_never_reaches_the_cli`, `assert_clean` (`TERM_PROGRAM=Monolith`).
  4. Human input: `control` `user_actions_come_only_from_user_entry_points`, desktop `sessions` `user_actions_come_only_from_click_handlers` (source scans), runtime tests that count stdin writes.
  5. No rotation: `lib/c5.test.ts`, `accounts/c5.test.ts`, `attention/c5.test.ts`.
  6. Branding: About notice (`settings.dom.test.ts`) and, new, `ipc::app` `the_product_carries_no_vendor_name` (product name, identifier, window and page title, installer config, package, icon names, README notice).
  7. Flags: `bypass::check_args`, `FORBIDDEN_FLAGS`, `structured_bypass.rs`.
  8. Policy: `policy` tests, `structured_policy.rs`, `NEVER_SET` (`CLAUDE_CODE_PROVIDER_MANAGED_BY_HOST`); the bridge is only ever `--plugin-dir`.
  9. Observe-only bridge: `hooks_json_has_only_the_elicitation_hook_and_no_secret`, `mapper::check_response_body`, `tests/interactions.rs`.
  10. Trust: `trust` tests, the trust-gate runtime tests.
  11. Same-user: bridge `security.rs`, `decisions.rs`, `traffic.rs` (attribution by token, nothing answered but `Bridge::answer`), hub routing test.
  12. Network: `bannedHost` tests (`registry.rs`, `git_profiles/host_tests.rs`, `updates.rs`).
- **Hostile traffic**: bridge (Host, Origin, Upgrade, methods, targets, tokens, content types, encodings, body caps, slow heads, floods, races), stdout frames (16 MiB line cap, non-JSON lines, unknown subtypes answered with an error, cards that cannot be shown in full denied), stderr (see fix 1), relay wire format.
- **Processes**: every spawn of the area (`PipeChild`, `PtySession`, `SystemRunner`) is in a kill-on-close job or is a bounded CLI command that is never killed by design (`auth status`).
- **Live** (dev app, fake-claude, `MONOLITH_HOME=...\Monolith-dev\qa-core-a`, ports 1610/9311): link two accounts, add a project, trust, start a chat, agent, question card; the app hard-killed with the card open: fake-claude and its console host ended at once; restart: the stale runtime folder swept, the card shown as withdrawn, the turn as stopped; resume, a CLI crash (exit 3) with its details and Try again, a normal turn; Close during a long turn: the quit dialog listed the chat, "Stop and quit" ended the CLI and the app. No ERROR line in the app log; console only dev-reload warnings.

## Fixed (commits on the branch)

1. `fix(adapter-claude)`: a chat's stderr reader stopped at 64 MiB and closed its end, so a chatty CLI would stall or fail its writes; it now drains to the end and keeps only the start of each line (test with 80 MiB of noise).
2. `fix(pty)`: literal NUL characters in the spawn checks became `'\0'` escapes (leftover of GT-3); a NUL in an environment name is tested.
3. `chore(desktop)`: the startup "archive pass: not implemented yet" TODO is gone; session-runtime.md says what is not built (transcript archive, integrations-off switch) and why.
4. `test(desktop)`: hard constraint 6 pinned on the product's names (above).
5. `refactor`: `Profile.env_allowlist` and `USER_ALLOWLIST` removed: stored and checked on every launch but nothing could set them (no editor in the design). Brief B.3 and docs amended; bindings regenerated.
6. `fix(desktop)`: a lost batch of a chat's events is logged as an error instead of vanishing silently.
7. `refactor(desktop)`: `attachments::purge_older_than`, reachable from tests only, removed.

## Leftovers (leftovers.json)

- NUL bytes in `monolith-pty/src/lib.rs`: fixed. The same in `monolith-workspace/tests/preview.rs` is qa-core-b's.
- Real-CLI runs (S3-S5, S4, V2 Q17): rejected here; they need the user's signed-in accounts (plan R11).
- `sessions.reveal({ key })` without a caller, Home start never sets `loaded`, `card.allow`/`card.deny` without a handler, `chatWorking` without `items`: chat and shell area (qa-chat, qa-shell), not changed.

## Checks

- `scripts\check.ps1 -Fast`: 8 PASS (fmt, clippy, lint, svelte-check, npm-licenses, gitleaks, scan-sensitive, plugin-validate).
- `cargo test` of adapter-claude, pty, bridge, relay, core, store, desktop, runtime-tests: all pass; two timing tests failed once under machine load and pass alone (below). `pnpm -C apps/desktop test`: 3,089 of 3,090, the one a 30 s import timeout of `settings/sections.test.ts` under load that passes alone.

## Deviations

- The brief's transcript archive (5.6) stays unbuilt: the redesign has none, and R20/R29 leave no reason to add it now. Documented, not stubbed.
- `allowedHttpHookUrls` is not read: elicitations fall back to the stdio control request (ADR 0016) [verify in V2 Q17].

## Not verified

- The real CLI (no signed-in account here); a release bundle.
- `scripts/ui/live.mjs` scenes after `live-agent` (`live-answer`, `live-perm`, `live-interrupt`, ...) fail on stale selectors (`[data-card-allow]`, `[data-stop]`); the same flows were walked by hand. The scenes are the chat area's.
- Flaky under machine load, pass alone: `rules::tests::a_folder_that_does_not_answer_is_named_and_the_others_are_listed` (a 300 ms window; qa-context's) and `monolith-pty` `output_is_coalesced_and_complete` (5 MiB through ConPTY in 97 s alone against a 120 s limit).
