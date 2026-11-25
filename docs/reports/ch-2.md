# CH-2 Chat: cards, records, plan

Branch `task/ch-2` (worktree s2), on main `838fa2db` with `task/ch-1` (`175d9a42`, not landed) merged.

## Built
- Rust (6.1): `monolith-core` `AnswerRecord` (permission, question, plan, elicitation); `mapper::answer_record` builds it from the card and the click's answer (texts cleaned, 2,000 characters, 10 questions, 20 answers; a form's values never); every `interactionAnswered` carries `record`, only its kind is traced. A question may be skipped: the CLI gets the answered ones. Permission cards carry `payload.toolKind`. The Markdown export writes questions with their answers, denials with their reasons, a plan kept with its feedback.
- Models: `cards/decision.ts` (kind, `askTitle`, `cardTitle`, `cardLines`, `alwaysGroups`, `canKey`, `SETTLE_MS`), `cards/question.ts`; `cards/model.ts` trimmed; `CardDraft { values, reason, own, step, planMode, feedback }`, `cards.current`, paging; the timeline keeps every plan; `SessionView.planPick`.
- Components: `CardDock` (oldest first, prev/next, keymap keys only in the chat's column or from nowhere while on screen, `Gate(700)`, time left), `PermissionCard`, `AlwaysMenu` (+ ConfirmDialog for everyone), `ReasonInput`, `QuestionCard`, `PlanCard`, `ElicitationCard` (SchemaForm on DS fields), `WorkflowBody`, `UnknownCard`; `ChatDock` hosts it; `PlanDocument` is the `doc` tab with its open card at the bottom; `BypassDialog`, `TrustDialog` on DS `Dialog`. Records: an opened page waits for its server, a plan record opens its own version, a step names the saved scope in words; the live region says the card's title.
- DS: `Input bare`, `DecisionFrame` label/before/after/sub and no ring of its own, `DecisionBox max`, `Menu.Item tip`, new `Tag`, `StepDots` (gallery, sizes).
- Removed (grep clean): `InteractionCard`, `PermissionBody`, `PlanBody`, `cards/CodeBlock`, `variants.ts` and its test, `PlanTab`, "Deny and stop" and "View rules…" (`permissions.openFor`) in the UI, the trust note of an older gate and the mock flag `trust-updated` (R20), dead i18n keys; `ui-debt.json` 164 → 155.
- Mocks and scenes: ref flags `chat-question|plan|elicitation|diff-card|mcp-card|guard`; mock answers carry the record; `scripts/ui/cards.mjs` rewritten (`ref:dec` with sizes, every kind in both themes, Always allow…, reason, question, plan menu and document, form errors, trust, narrow); `live.mjs` selectors follow.

## Checked
- `scripts/check.ps1 -Fast`: all PASS (fmt, clippy, lint, svelte-check, npm-licenses, gitleaks, scan-sensitive, plugin-validate).
- `cargo test -p monolith-core -p monolith-adapter-claude -p monolith-desktop -p runtime-tests -p fake-claude`: passed (records for every kind, own words, notes, caps, no form value in any event of the chat, export, toolKind).
- `pnpm -C apps/desktop test`: 2094 + 92 passed (the waiting DOM tests and the scenes test got a 20 s timeout: under the full suite's load they ran past 5 s); new `decision`, `question`, `approvals` (SSR), `cards.dom` (settle, keys only from the column or nowhere, Esc does nothing, Ctrl+. stops, reason with Deny, guarded card, paging, Always allow… scopes and the everyone question, own words with Answer, Skip, plan feedback with both buttons and a failed answer), `dock.dom` (waits for a typing pause, focus to the card and back, Deny of a guarded card), record after a restart.
- Vite dev mocks (port 1520): `ref:dec` passes `sizes.mjs` (decision 700 × 151, column 700) in Black and Fog and matches the picture; the card kinds, menus, dialogs and the plan document were looked at in both themes.

## Deviations
- The reason field's placeholder "or say what to do instead" stands between the buttons (2.13); the picture leaves the gap empty.
- Skip leaves the shown question unanswered and goes on; on the last one the answered ones go, none answered declines the card. The question form marks no question required.
- "New since you trusted it" is one notice above the lists: the runtime keeps a fingerprint, not the items it trusted.
- Kinds `network`, `access`, `stdin` and folder access are Codex's (R12) and not built.
- `payload.toolKind` comes from today's Claude mapper (PC-1 postponed); older stored cards go by the tool's name.
- A permission card shows the lines of 2.13 only: no CLI sentence as title, no call description.
- An opened address of a server waits as a record line in the transcript; the card leaves the dock with the answer.
- A mode that could not be set after an approved plan shows through the composer's action notice ("That did not work: Auto was not set; the mode did not change").
- The first commit (`a5f3e3dc`, DS) also carries the staged deletions of the old card files; the cards commit completes it.
- `DiffView` stays: the Changes panel's `ChangesTab` (git area) still uses it, with the `card.diff.*` words.

## Not verified
- A live Tauri run with fake-claude (only the dev mocks and the runtime tests).
- A 360 px chat column (the window's minimum is 900 px); the reason field's own row is a container query under 520 px.
- The header's account chip in `ref:dec` (AS-2, CH-4) and the composer's Esc (CH-3) are not this package's.
