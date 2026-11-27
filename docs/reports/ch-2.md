# CH-2 Chat: cards, records, plan

Branch `task/ch-2` (worktree s1), on main `9202139f` (CH-1, FE-2 and GP-3 landed; see the last section).

## Built
- Rust (6.1): `monolith-core` `AnswerRecord` (permission, question, plan, elicitation); `mapper::answer_record` builds it from the card and the click's answer (texts cleaned, 2,000 characters, 10 questions, 20 answers; a form's values never); every `interactionAnswered` carries `record`, only its kind is traced. A question may be skipped: the CLI gets the answered ones. Permission cards carry `payload.toolKind`. The Markdown export writes questions with their answers, denials with their reasons, a plan kept with its feedback.
- Models: `cards/decision.ts` (kind, `askTitle`, `cardTitle`, `cardLines`, `alwaysGroups`, `canKey`, `SETTLE_MS`), `cards/question.ts`; `cards/model.ts` trimmed; `CardDraft { values, reason, own, step, planMode, feedback }`, `cards.current`, paging; the timeline keeps every plan; `SessionView.planPick`.
- Components: `CardDock` (oldest first, prev/next, keymap keys only in the chat's column or from nowhere while on screen, `Gate(700)`, time left), `PermissionCard`, `AlwaysMenu` (+ ConfirmDialog for everyone), `ReasonInput`, `QuestionCard`, `PlanCard`, `ElicitationCard` (SchemaForm on DS fields), `WorkflowBody`, `UnknownCard`; `ChatDock` hosts it; `PlanDocument` is the `doc` tab with its open card at the bottom; `BypassDialog`, `TrustDialog` on DS `Dialog`. Records: an opened page waits for its server, a plan record opens its own version, a step names the saved scope in words; the live region says the card's title.
- DS: `DecisionFrame` label/before/after/sub and no ring of its own, `DecisionBox max`, `Menu.Item tip`, new `Tag`, `StepDots` (gallery, sizes).
- Removed (grep clean): `InteractionCard`, `PermissionBody`, `PlanBody`, `cards/CodeBlock`, `variants.ts` and its test, `PlanTab`, "Deny and stop" and "View rules…" (`permissions.openFor`) in the UI, the trust note of an older gate and the mock flag `trust-updated` (R20), dead i18n keys; `cards/DiffView` with its `card.diff.*` words once main's Git area dropped `ChangesTab`, its last user; `policy.card.rulesOff`; `ui-debt.json` 164 → 155, after the sync 95 → 94.
- Mocks and scenes: ref flags `chat-question|plan|elicitation|diff-card|mcp-card|guard`; mock answers carry the record; `scripts/ui/cards.mjs` rewritten (`ref:dec` with sizes, every kind in both themes, Always allow…, reason, question, plan menu and document, form errors, trust, narrow); `live.mjs` selectors follow.

## Checked
- `scripts/check.ps1 -Fast`: all PASS (fmt, clippy, lint, svelte-check, npm-licenses, gitleaks, scan-sensitive, plugin-validate).
- `cargo test -p monolith-core -p monolith-adapter-claude -p monolith-desktop -p runtime-tests -p fake-claude`: passed (records for every kind, own words, notes, caps, no form value in any event of the chat, export, toolKind).
- `pnpm -C apps/desktop test`: 2094 + 92 passed (the waiting DOM tests and the scenes test got a 20 s timeout: under the full suite's load they ran past 5 s); new `decision`, `question`, `approvals` (SSR), `cards.dom` (settle, keys only from the column or nowhere, Esc does nothing, Ctrl+. stops, reason with Deny, guarded card, paging, Always allow… scopes and the everyone question, own words with Answer, Skip, plan feedback with both buttons and a failed answer), `dock.dom` (waits for a typing pause, focus to the card and back, Deny of a guarded card), record after a restart.
- After the sync: `check.ps1 -Fast` all PASS; `cargo test` of core, adapter, desktop, fake-claude and runtime-tests passed (one browser test of main, `answers_that_cannot_be_read_are_not_lost`, failed once on a file another process held under load and passed alone and with its module); `pnpm -C apps/desktop test` 2587 with two failures, both fixed and their files run again green (a word of the old card unused; a test run while its selector changed); `scripts/ui-debt.test.mjs` passes; Vite mocks on 1510: `ref:dec`, `card-reason`, `card-question-own`, `card-narrow`, `trust-dialog`, `settings-project-review` and `settings-project-trust` captured and looked at.
- Vite dev mocks (port 1520): `ref:dec` passes `sizes.mjs` (decision 700 × 151, column 700) in Black and Fog and matches the picture; the card kinds, menus, dialogs and the plan document were looked at in both themes.

## Deviations
- The reason field's placeholder "or say what to do instead" stands between the buttons (2.13); the picture leaves the gap empty.
- Skip leaves the shown question unanswered and goes on; on the last one the answered ones go, none answered declines the card. The question form marks no question required.
- "New since you trusted it" is one notice above the lists: the runtime keeps a fingerprint, not the items it trusted.
- Kinds `network`, `access`, `stdin` and folder access are Codex's (R12) and not built.
- `payload.toolKind` comes from today's Claude mapper (PC-1 postponed); a card without it is `other` (R20: no reading by the tool's name, against 2.13's "by name only for old stored cards").
- A permission card shows the lines of 2.13 only: no CLI sentence as title, no call description.
- An opened address of a server waits as a record line in the transcript; the card is answered when the user opens the address in the link dialog, and leaves the dock with that answer (Cancel keeps it).
- A mode that could not be set after an approved plan shows through the composer's action notice ("That did not work: Auto was not set; the chat went back to the mode it had before the plan").
- Approve sets the picked mode, Ask first included, after a plain approve: the CLI itself goes back to the mode before plan mode.
- A plan is guarded (no key approves, Keep planning first) for hidden characters or the CLI's `default_to_no`; `requires_user_interaction`, which the CLI sends with every plan, leaves its key (2.18 gives Approve a hint).
- The first commit (`a5f3e3dc`, DS) also carries the staged deletions of the old card files; the cards commit completes it.
- The reason field, a plan's feedback and a question's own words are the design system's `Input bare="line"` (added in review): no box, a line under the text while it has the focus.

## Sync (early review, step 1)
- Finished the stopped merge of `task/ch-1` (`0ed986e9`, with main `ec4279b6`), then merged main `5314e26a` and the next tip of `task/ch-1` (`0ea6fddc`: its report only). Resolved with both sides: `TrustDialog` keeps the restyle and gains Settings' review mode ("You trust {project}", Cancel, `danger` "Stop trusting", its error line; no settle time, it runs nothing); `ChatDock` keeps `visible` and takes `onSignIn` (CH-1 dropped `chat`); main moved the elicitation tests out of `permissions.test.ts` (deleted with the read-only Permissions store) into `cards/elicitation.test.ts`, which now tests `ElicitationCard` and the records; `rules.test` keeps `DecisionFrame` among the frames whose border shows the focus.
- Adapted: Search's focus into a chat (CH-1 `2679e4d4`) takes the card frame by `[data-dock] [data-decision]` (focus.ts, its DOM test, `search.mjs`); `settings.mjs` presses the dialog's "Trust".
- Bindings regenerated: no change.

## Not verified
- A live Tauri run with fake-claude (only the dev mocks and the runtime tests).
- A 360 px chat column (the window's minimum is 900 px); the reason field's own row is a container query under 520 px.
- The header's account chip in `ref:dec` (AS-2, CH-4) and the composer's Esc (CH-3) are not this package's.

## Review fixes
- Merged `task/ch-1` (`ff43ce67`) and main (`c41cdbf1`); `SelectProps` keeps `width: 'full'` and main's `menuWidth`.
- Gate: settles when the card comes on screen (its tab shown again, the window focused, not while hidden), not only when the request changes; a held key (`repeat`) answers nothing; Ctrl+Enter allows nothing while the reason holds text (the hint goes); `canKey`, `alwaysView`, `CardsStore.current` and their test deleted (no key went through them).
- Guards: every reason that holds is its own line; `defaultToNo` is the CLI's flag alone in the runtime (hidden characters are `hiddenCharacters`); plans with hidden characters or `default_to_no` are guarded.
- Plan: a plain approve sets the picked mode, Ask first too (fake-claude now goes back to the mode before plan mode, as the CLI; runtime test `a_plain_approve_goes_back_to_the_mode_before_the_plan`); feedback that cannot be sent is kept in the draft (`sendText(id, text, keep)`, the trust gate's Cancel keeps it too); "Open the plan" has an inset ring and a hover look; the empty document is centred.
- Records: a mode saved by "Always allow…" is `record.mode` and reads "Accept edits in this chat" in the step.
- Composer: takes the focus back when its card leaves from a click in it or from nowhere.
- Trust dialog: "Trust" settles on its list (`Dialog settleOn`), also after `trustChanged`; it keeps title and body while fading out. `gateUpdated` and the trust record's `scheme` deleted (R20); bindings regenerated.
- Elicitation: Open answers only after the address opened in the link dialog (`links.request(url, { then })`); the choice field fills its row at a field's height with "Choose one".
- DS: `Input bare="line"`, `Select width="full"`, `Dialog settleOn`, DecisionFrame's body with room for rings; the focus check reads every border side over its ground.
- Scenes: `ref:dec` has the reference's second "Worked" line; `card-narrow` is the split layout and checks Deny at the right; `card-elicitation-waiting` opens through the link dialog.
- Kept, not a legacy reader: `recordOf` reads the picked option (`answeredWith`, e.g. `open-url`) until the runtime's record arrives; the store sets it on the user's own click.
- Pre-existing, not this package's: the gallery's plain `Input bare` example and the browser's address field show no focus in `--focus` (`design:focus` fails on "Bare" on main too).

## Sync with the landed dependencies (main `9202139f`)
- Merged main `9202139f` (`2a73417e`). CH-1 landed as this branch already had it (`ff43ce67`, no commit of its own since), so nothing of this package waited for it any more; FE-2 (Files panel, find in files) and GP-3 are new here. Two conflicts, resolved with both sides: the focus rule's list in `rules.test.ts` keeps `DecisionFrame` (this branch) and loses `workspace/FileTree` and `SearchPanel` (FE-2 deleted them); `ui-debt.json` lists what both sides left, `max` 90.
- FE-2's new fixed chords (Ctrl+Shift+H, Ctrl+Shift+M, F4, Shift+F4) share none with the cards' (Ctrl+Enter, Ctrl+Backspace, Ctrl+.). PC-1 stays postponed (R12): `payload.toolKind` still comes from today's Claude mapper.
- `cards.dom` "several cards" failed once under load: the key after a page waited for real frames, which on a busy machine took the whole 700 ms. The key now follows the page at once (`flushSync`), the first card settles before the page, and the test ends with the key answering the card that was asked for once it settled. Without the gate's restart on a new card the test fails (checked by removing it).
- Bindings regenerated: no change.
- Checked: `check.ps1 -Fast` all PASS; `cargo test -p monolith-core -p monolith-adapter-claude -p monolith-desktop -p fake-claude -p runtime-tests` 1365 passed; `pnpm -C apps/desktop test` 2745 + 92 passed (the first run also failed FE-2's `lsp/e2e` references test, on main too in this slot: its `fake-lsp.exe` was older than FE-2's change; `cargo build -p fake-lsp` and it passes); `scripts/ui-debt.test.mjs` passes. Vite mocks on 1510: `ref:dec` and `ref-light:dec` (sizes pass, they match the pictures), `card-narrow`, `card-question`, `card-plan-light`, `card-elicitation`, `card-diff-card`, `card-mcp-card`, `card-guard`, `card-always-everyone`, `card-question-own`, `card-plan-feedback`, `plan-document`, `trust-dialog`, `card-stack` looked at.

## Integration (main `6723427e`)
- Merged main three times while the gate ran: `cc2d8ad7` (GT-4) without conflicts; `16cb2b64` (FE-4), where the sessions store keeps the trust gate's Cancel keeper and Try again beside FE-4's `onTrust` listeners, and `ui-debt.json` lists what both sides left (`max` 63); `9c861235` (AS-3), where a menu row keeps `tip` (this package) beside `dim` (AS-3) in `MenuItemProps`, `MenuItem` and `MenuRowFrame`; then `6723427e` (GP-4) without conflicts. Bindings regenerated after each Rust change: no change. Store migrations and ADR numbers have no doubles.
- `browser/face.dom.test.ts` "maps Block and Allow" timed out once in the full suite: it waits four times for the strip's 500 ms settle time, up to 2.5 s each by its own helper, under vitest's 5 s. Its describe has 20 s now, as the cards' tests (`7852986c`); it passed alone three times before.
- Recorded, not changed: `cards.dom` "settle again when the chat's tab comes on screen" failed once in a targeted run of 41 files on the loaded machine (1930 ms, under its 2292 ms alone, so it stopped at the check that the card is still off within 700 ms of its tab showing, which a stall of the worker breaks). It passed alone three times, in the same 41 files again and in every full gate.
- `lsp/e2e` needs `target/debug/fake-lsp.exe` built after FE-4 (the gate's cargo-test builds it).
- Recorded, not changed (FE-2's, no diff of this branch in the crate): `monolith-workspace` `watch` "batches_are_throttled_and_bursts_collapse_to_folders" failed once in the full gate on the final tip: on the loaded machine the 3000 writes came in at about 150 a batch and no burst collapsed to its folder. It passed alone three times; the cargo-test step was run again on the same tip.
- Gate: `check.ps1` all 12 steps PASS on `b280f5e4` (main `9c861235`); on `3428cf50` (main `6723427e`) 11 PASS and cargo-test failed on the flake above, then the cargo-test step PASS on its own run.
