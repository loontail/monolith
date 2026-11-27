# AS-3: Continue in another account, Undo, organization gate (report)

Date: 2026-11-25. Branch `task/as-3` with `main` (32815627, SH-2 landed), `task/as-2` and `task/ch-1` merged (the two not on main yet). Spec: [accounts-settings.md](../design/redesign/accounts-settings.md) 2.10 (Continue rows), 2.11, 2.12, 6.6, 6.7; plan R11. Decision: [ADR 0033](../adr/0033-a-chat-continues-in-another-account-in-place.md). Contract: [accounts.md](../design/accounts.md).

## What is built

- **Core**: `Session.moves` (`AccountMove`, `MoveState`), refs per account (`VendorSessionRef.profile_id`), `ForkKind { Branch, HandOff }`; `Store::move_session` (row and event in one transaction).
- **Adapter**: `stage.rs` (find, copy, unstage, re-check; caps, §3.2 names, reparse points, hash during and after the copy, no-replace links; `STAGED_COPY_SELF_CONTAINED = false`); a pending move's first launch forks the copy in the target's folder; the old id is never resumed in the new account; an init under the source's id stops the process with `continueFailed`.
- **Desktop**: `continue_in.rs` (gate `accounts.continueTo`, preview with token, move, undo, crash record and recovery, re-copy before the first launch, R11 undo of a refused fork, a pending move taken back on the next continue), `handoff.rs` (summary; `session_start(…, handoffFrom)`), five IPC commands in the ACL.
- **UI**: the account menu's "Continue in" group (dimmed row opens the switch), `ContinueDialog`, `HandOffDialog`, "Chats may continue in" in Settings › AI accounts, the divider with Undo, "Handed off from …", the failed line's "New chat with a summary"; `ContinueStore`; mocks `continue.ts`; scenes in `scripts/ui/accounts.mjs`.
- **S4**: `spikes/s3-s4/run-s4.ps1` rewritten as the six steps of 6.6.8 (not run, see below); `Invoke-CapturedScript -InputText` for its control request.

## How it was checked

| What | Result |
|---|---|
| `continue_in.rs` tests (gate, preview, move and undo, fresh, CLI took or refused, re-copy, crash recovery, hand-off gate, a click needed, pending move then another account or back) | 10 pass |
| `stage::tests` (side folders only, conflicts, missing and doubled, §3.2 names, caps, junctions, 50 MB under 1 s) | 6 pass |
| `runtime-tests` `continue_in_account.rs` with fake-claude (fork in the new folder, refused fork, adopted id, there and back, pending branch, after `/clear`, re-made fork, fresh, cap) and `secrets.rs` | 9 and 1 pass |
| `cargo test` of core, store, adapter, desktop, runtime-tests, fake-claude after the last merge | 1322 passed, 0 failed, 1 ignored |
| `pnpm -C apps/desktop test` after the last merge | 2180 vitest tests and 92 of the viewers pass |
| `check.ps1 -Fast` after the last merge; `node --test scripts/*.test.mjs` | 8 passed, 0 failed, 0 skipped; 78 passed, 0 failed |
| Scenes `ref:cont`, `ref:moved` and 44 `cont-*`/`handoff*`/`moved-pending`/`accounts-continue-in` captures, both themes; a sample again after the merges of AS-1 and SH-2 | all reach their state; `ref:cont` matches the reference (520 dialog, from-and-to card, Cancel focused) |
| `git grep -i` of the old product name | empty |

## Deviations

1. S4 was not run (no signed-in dev accounts here; plan R11): the move ships guarded at its first launch, mechanism A is not built, copies stay until the chat goes.
2. A continue while a move is pending starts from that move's source (its gate, lines and conversation); continuing back into it is the undo alone (6.6.3 step 5 made explicit).
3. The hand-off text is the deterministic summary of 6.7; the user may edit it before Start.
4. An unknown plan counts as personal for the gate and as an organization for the dialog's lines (A6).
5. Merges: `settings.rs` takes main's declared-once keys without `ui.defaultProfile`; the account files stay AS-2's over SH-2's interim removal of the default account; `usage.rs` keeps its UTF-8 where AS-2's last merge of main had mangled "§" and "…" (still so on `task/as-2`).
6. A pending move whose source account was removed is no longer taken back (its folder went): Undo refuses with `cannotUndo` and changes nothing, the first message forks the copy without the source, and a continue starts from the chat's account and that copy (6.6.3 step 5 and 6.6.4 made explicit for a removed source).
7. A removed organization's account whose chats stay readable keeps its plan and its own "Chats may continue in" switches, so its chats stay gated (A5); its switch cannot be reached any more, so the menu's row is only off and the dialogs' refusal only closes.
8. A picture of the chat open in another program holds its folder on Windows: a move and its undo refuse with a new code, `picturesOpen` ("A picture of this chat is open in another program.", Try again), before anything changes (6.6.6 has no code for it).
9. The second line of a menu row may be a snippet (`MenuItem`/`MenuRow` `detail`), so a hand-off row at a limit says the limit in `attentionText` first, then "New chat with a summary" in `textMuted` (2.10).

## Not verified

- The real CLI across two accounts' folders (S4 steps 2-6): on the user's list, `docs/research/spikes.md`.

## Early review, round 1 (2026-11-27)

`task/ch-1` (0ea6fddc, with `main` 5314e26a; AS-2 has landed on `main`) and `main` merged. The merge of CH-1 was left half done by a stopped run and is finished here.

- **Merge**: the conflicts keep both sides: CH-1's chat (`forget` in `sessions/manage.rs`, the failed line's actions, the dock and notices as CH-1 has them, `workspace/review.rs` gone) with AS-3's commands and ACL entries, `recover` at start, `Store::move_session`, the divider's Undo and the menu's `dim`. The bindings test passes on the merged tree as it is.
- **Adapted**: CH-1 opens the menu of a removed account's chip; its Continue in rows now say "New chat with a summary" and open the hand-off (the folder went with the account; `profileRemoved` is not offered, 6.6.6). The c5 source scan follows where sign-in starts now (`ChatView`).
- **Waited for AS-3, now wired**: the line "Claude no longer has this conversation" offers "New chat with a summary" in the chat's own account (chat.md 2.7; CH-1 had a plain New chat). A chat that goes on in its own account meets no organization gate (`continue_allowed`, the dev mocks too).
- **Fixed on the way**: two comments in `ipc.rs` (and so `bindings.ts`) that a merge on `main` had decoded twice; the scene `cont-removed` clicked the removed account itself.

| What | Result |
|---|---|
| `cargo test` of core, store, adapter, desktop after the merge; `continue_in` after the change | all pass (desktop 604, 1 ignored); 10 pass |
| `runtime-tests` `continue_in_account.rs` and `secrets.rs` with fake-claude | 9 and 1 pass |
| `check.ps1` fmt, clippy, lint, svelte-check, js-test, npm-licenses, gitleaks, scan-sensitive, plugin-validate; script-test | 9 passed (2579 vitest tests and 92 of the viewers); 1 passed |
| 46 scenes over the dev mocks: every `cont-*`, `handoff*`, `moved-pending`, `accounts-continue-in`, `chip-removed` in both themes, `chat-failed-start` and its new `-act`, `ref:cont`, `ref:moved` | all reach their state |
| `git grep -i` of the old product name | empty |

## Review round 2 (2026-11-27)

`main` (a3a44263, GT-3 landed) merged; `runtime.rs` keeps main's SSH prompt relay and AS-3's `recover` at start. Sixteen findings of the independent review, all verified against the code and fixed:

- **All or nothing**: an undo checks everything first, moves the pictures back (refused with `picturesOpen` while one is open), then the row and its event in one transaction, then the rest from the crash record (`put_back`), which the next start replays. A move records its pictures before they move, and a copy what it is about to write before its first file (`stage_recorded`, `Planned`): the next start, the chat's deletion and a copy again remove what a run that died during the copy left (`discard`).
- **A removed source**: a pending move whose source account went is not taken back; Undo refuses and changes nothing, the first message forks the copy without the source's folder, a continue starts from the chat's account and that copy, and the earlier copy stays with the chat.
- **Hard links**: staging reads every file through a handle opened on the name itself that names a file with one name only (`platform::open_plain_file`); a hard link to an account's credentials refuses the copy like any link.
- **Kept copies**: all are known, also a later one into the same folder; a chat that went there and back takes every copy when it is deleted.
- **The gate of a removed organization**: its plan and its own switches stay while its chats are readable.
- **Hand-off summary**: a written file's path matches the project by component (no offsets from a lowercased copy: KELVIN SIGN and dotted I).
- **UI**: a chat that said nothing moves without the dialog (`ContinueStore.quiet`); the menu, the dialog's card, words and switch use the account a continue starts from (`$lib/accounts/moves`, the preview's `from`); the dialog moves the focus once its lines are in; New chat's menu opens on its pick again; a hand-off row at a limit says the limit first; Undo runs once per chat with a busy button and is not offered into a removed account; the Bypass opt-in follows `accountMoved` and `accountMoveUndone { bypassOptIn }`, the exact opt-in the chat had.
- **Seen in the dev app**: the line of a refused move asked the user to undo a move R11 had already taken back; it now says the chat goes on where it was.

| What | Result |
|---|---|
| `continue_in` tests (new: a removed organization's gate, the exact opt-in after an undo, a removed source's pending move, there and back with every copy deleted, an open picture holding a move and its undo, the next start after a copy cut short) | 16 pass |
| `stage::tests` (new: hard links anywhere, a copy cut short discarded, a copy without its source) | 9 pass |
| `handoff` tests (KELVIN SIGN, dotted I, `..`, the folder itself) | 4 pass |
| `cargo test` of core, store, adapter, desktop; `runtime-tests` `continue_in_account.rs` and `secrets.rs` | 1127 passed, 0 failed, 2 ignored; 9 and 1 pass |
| `pnpm -C apps/desktop test` (new: the store's quiet move, one Undo at a time; `continue.dom.test.ts`: the menu gated by a pending move's source, the limit first, New chat opens on its pick, the dialog's focus, no dialog for a chat that said nothing) | 2600 and 92 pass |
| `check.ps1 -Fast`; `node --test scripts/*.test.mjs` | 8 passed, 0 failed, 0 skipped; 79 passed |
| Scenes over a dev build: `cont-fresh`, `cont-plain`, `cont-pending-off`, `cont-removed` (both themes), `ref:cont`, `ref:acc`, `moved-pending`, `cont-undone`, `cont-off`, `cont-off-switch`, `cont-moved`, `cont-stale`, `cont-failed`, `handoff`, `cont-loading` | 19 reach their state |

**Dev app with fake-claude** (`MONOLITH_HOME=…\Monolith-dev\as-3`, 1610/9311, two accounts linked from Search and Settings, a scratch git project): a chat with a picture continued from One to Two (copy in Two's folder, pictures moved, divider with Undo, focus on Continue); Undo (copy and the folders it made gone, pictures back, the source byte-identical); continued again, the app killed and started again (the move still pending, its Undo there, the record kept); the first message forked the copy in Two (`--fork-session`, a new transcript there, the source unchanged); back again to One and a message (the fork of the fork in One, pictures back); a worktree chat with a picture continued to Two and answered there (the copy and the fork in the worktree's folder); with `FAKE_CLAUDE_FORK_KEEPS_ID=1` a move back to One was refused at its launch and taken back at once (R11: chip, divider and row back in Two, the line offers "New chat with a summary", whose dialog opens with the summary; the chat answers in Two again); deleting the first chat removed both of its copies and its pictures, the CLI's own transcripts stayed. New chat's menu opened with the focus on its picked account.

Then `main` (74d35b4e, FE-2 landed) merged again: the app's dialogs keep Continue in, the hand-off and Connect host; the layout words and the Files panel's scenes take main's, with CH-1's chat steps; `ui-debt.json` keeps what both sides left. After it: `check.ps1 -Fast` 8 passed; `pnpm -C apps/desktop test` 2734 and 92 pass (the LSP references test needs `fake-lsp` built from this tree); `cargo test` of desktop and adapter 1026 pass.

Then `main` (16cb2b64, GT-4 and FE-4 landed) merged without conflicts: GT-4's diff rows take a one-sided gutter beside AS-3's menu row detail and dim; FE-4's trust listeners in the sessions store sit beside AS-3's moves; `bindings.ts` regenerated unchanged. After it the full `check.ps1`: 12 passed, 0 failed, 0 skipped. One earlier full run on `main` cc2d8ad7 failed js-test on two timing tests of other packages under the machine's load (`pane.dom.test.ts` "hides the window after 150 ms without a picture", `file.dom.test.ts` "Blame keeps the line the keys are at in focus"); both passed alone three times and in the rerun of js-test, and in the final full run.
