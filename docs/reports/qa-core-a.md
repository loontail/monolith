# qa-core-a: adversarial review of the session side

Scope (quality.md row qa-core-a): `monolith-adapter-claude`, `-pty`, `-bridge`, `-relay`, `fake-claude`, the desktop's sessions, IPC and ACL. No reference screens. Branch `task/qa-core-a`, from main a9426121 (main did not move). Two rounds: the package's own audit, then the fixes of an independent review (12 findings, all accepted; several overlapped).

## What was checked

- **Hard constraints, each held in code and pinned by a test** (CLAUDE.md numbering):
  1. Unmodified binary: `detect::check_launchable`, absolute `lpApplicationName` spawns; `detect` tests, `launch.rs` `a_cli_below_the_gate_refuses_to_start`.
  2. Credentials: skip list, deny rules (`plugin` `deny_rules_cover_other_profiles_own_credentials_and_app_data`), Files guard, `secrets.rs`; a task's output file is read only as a plain file inside the account's tmp folder (`tasks` hostile tests: a hard link to a credentials file, a junction swapped in after the look).
  3. Identity: `env` `poisoned_parent_environment_gives_the_exact_child`, `launch.rs` `a_poisoned_parent_environment_never_reaches_the_cli`, `assert_clean`.
  4. Human input: `control` `user_actions_come_only_from_user_entry_points` (now also every `control_success`, `refuse_card` and `deny_all` call: never the timer) and the desktop's `user_actions_come_only_from_click_handlers`, both over every production line (`source_scan`: test items dropped wherever they are; a guard checks a call below git_profiles' early test module).
  5. No rotation: the three `c5.test.ts`. 6. Branding: `ipc::app` `the_product_carries_no_vendor_name`, About notice.
  7. Flags: `bypass::check_args`, `FORBIDDEN_FLAGS`. 8. Policy: `policy` tests, `NEVER_SET`. 9. Observe-only bridge: `hooks_json_has_only_the_elicitation_hook_and_no_secret`, `mapper::check_response_body`.
  10. Trust: `trust` and trust-gate tests. 11. Same-user: bridge `security.rs`, `decisions.rs`. 12. Network: the `bannedHost` tests.
- **Hostile traffic**: bridge requests, stdout frames, stderr, the relay wire format; a CLI that stops reading its stdin (fake-claude's new `deaf`).
- **Processes**: every spawn is in a kill-on-close job or is a bounded command; Stop, app quit and the exit path never wait on a pipe write.
- **Live** (dev app, fake-claude, `MONOLITH_HOME=...\Monolith-dev\qa-core-a`, ports 1630/9313): the scenes `live-add-account`, `live-signin-done`, `live-project`, `live-start`, `live-perm-card` (no countdown on the card), `live-perm-allow` pass; the independent review also ran `live-answer` to `live-resume` (cards, elicitations, plan, interrupt, crash, retry, denied, reload, resume) and all passed. By hand: a `deaf` CLI with 200 KiB on its way: the send returned after 10.8 s, the message said "Not sent" once the process ended, the composer's Stop offered "Stop now" and ended the process 12 s after the first press, the next message resumed the chat; the same with "Stop and quit": the app ended 3.0 s after the click (the job ended the CLI). No `archive` folder in the data root, no ERROR line in the app log.

## Fixed (commits on the branch)

1. `fix(adapter-claude)`: a chat's stderr is drained to the end (it stopped at 64 MiB). 2. `fix(pty)`: NUL characters in the spawn checks became escapes. 3. `chore(desktop)`: the startup "archive pass" TODO is gone. 4. `test(desktop)`: hard constraint 6 pinned. 5. `refactor`: `Profile.env_allowlist` and `USER_ALLOWLIST` removed (no editor in the design). 6. `fix(desktop)`: a lost batch of a chat's events is logged. 7. `refactor(desktop)`: the attachments' purge wrapper removed.
8. `fix(adapter-claude)`: stdin had one mutex held across `write_all`; a long message to a CLI that did not read blocked Stop, quit and `close_input` for ever. Now one writer thread per process (`structured::input`), `close` never waits, every write is bounded (`chat_input_wait`, 10 s; a control request shares its response bound and is dropped if its write had not begun), refusals from the process task do not wait; runtime test `a_cli_that_reads_no_input_holds_up_neither_stop_nor_quit`.
9. `fix(adapter-claude)`: the passive tail of a task's output used `File::open` after a path check; it now uses `platform::open_plain_file` (links, hard links refused, never read, not asked of the CLI) and the handle's final path (`platform::final_path`), and masks secret-shaped words.
10. `fix(adapter-claude)`: the 60-minute timer denied open cards (interrupt false) or declined elicitations: an app-chosen answer on a timer (hard constraint 4). Cards of the CLI's requests have no expiry now; `chat_decision_timeout` is gone.
11. `test`: the HC4 pins and the shell host's isolation test scanned files only up to their first `#[cfg(test)]`; they now see every production line. `follow_chats` passes as a function handed the click.
12. `fix(adapter-claude)`: `KEEP_FROM_BASE` keeps `CLAUDE_CODE_GIT_BASH_PATH` and the mTLS `CLAUDE_CODE_CLIENT_CERT`, `_KEY`, `_KEY_PASSPHRASE` (the user's own settings for the CLI); clean-env.ps1 and brief B.3 follow.
13. `refactor(store)`: `Store::purge_older_than` and `purge_attachments_older_than` (no caller) removed; brief 5.6, context-tools.md, chat-structured.md and session-runtime.md say that nothing purges by age.
14. `refactor`: unreachable code removed (`Paths::profile_archive`, `detect::modified_secs`, `tools::command_label`, `Timestamp::from_unix_seconds`, `ChildEnv::provider_notice`, `Session::latest_transcript_path`, `ProfileLocks`), and with the unbuilt transcript archive its folder, deny rule and the resume by path: a resume names a conversation id.
15. `docs`: ADR 0015 and session-runtime.md no longer describe the allowlist; chat.md 6.5 says `chatWorking` carries its work in the message.
16. `fix`: found live: after a 10 s unanswered interrupt the composer's Stop was a dead end (`interruptSent`). It is now `interruptUnanswered`, the press stays and the button offers "Stop now" (store test; the runtime test above pins the code).

## Deviations

- The retention mirror of brief 5.6 is not built (no place in the redesign; the policy reader does not read `cleanupPeriodDays`, server-managed settings cannot be read). Monolith's record of a chat stays until the user deletes it; brief amended. A lead's ruling may reverse this.
- An elicitation on the bridge's hook route keeps its time (the bridge's hold, then handed back to the CLI unanswered); chat.md's countdown now names only that case.
- `chatWorking` carries no item list (`CommandError` has none); the dialog lists what the window knows.
- The transcript archive (5.6) stays unbuilt, as before. `allowedHttpHookUrls` is not read [verify in V2 Q17].

## Followups

- qa-chat: the dev mocks' permission and question cards still carry `expiresAt` (a countdown the app no longer produces); `countdown`/`card.left` now serve the hook-route elicitation only.
- qa-chat: the composer's Stop after `interruptUnanswered` shows the generic "That did not work: no response".

## Checks

- `scripts\check.ps1 -Fast`: all PASS (lint re-run after a Prettier fix).
- `cargo test`: monolith-desktop 688, runtime-tests with core, store, pty, bridge, relay and fake-claude 559, monolith-adapter-claude 423, all pass. vitest: `chat/activity.test.ts`, `src/lib/i18n`.
- Integration: main 32c3bb3b (qa-changes) merged without conflicts; no migration or ADR numbers collide; the bindings regenerate unchanged. Full `scripts\check.ps1`: every step PASS (plugin-validate against the at-gate CLI); js-test passed on its re-run (257 files, 3112 tests) after three timeouts under machine load in the first run, each of which passed alone three times: `settings/sections.test.ts` "load the page of general" (30 s import), `file/file.dom.test.ts` "has the caret as it opens..." (a 1 s `vi.waitFor`), `settings/projects/cards.dom.test.ts` "shows who commits..." (10 s `beforeEach`).

## Not verified

- The real CLI (no signed-in account here), a release bundle, the real CLI's behaviour with a full stdin pipe.
- Flaky under machine load, pass alone (round 1): `rules::tests::a_folder_that_does_not_answer_is_named_and_the_others_are_listed`, `monolith-pty` `output_is_coalesced_and_complete`.
