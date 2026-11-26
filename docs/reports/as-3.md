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

## Not verified

- The real CLI across two accounts' folders (S4 steps 2-6): on the user's list, `docs/research/spikes.md`.
- No dev app run with fake-claude and two accounts; the same paths run in `runtime-tests` against fake-claude, and the UI in the dev mocks.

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
