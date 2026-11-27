# QA-chat: the chat

Branch `task/qa-chat` (worktree s2), from main `a9426121` (all 43 packages landed; main did not move while this ran). Acceptance: `docs/design/redesign/quality.md` section 1 and the row qa-chat; design: `chat.md`, the chat's parts of `accounts-settings.md`.

## How it was checked
- Reference: `ref:{new,work,dec,limit,acc,cont,moved}` in both themes with `--against` and `--a11y`, each capture beside its picture; also at 900 x 560 and 1920 x 1080. All pass `sizes.mjs` and axe.
- Scenes: the area's 231 mock scenes (`chat-*`, `card-*`, `composer-*`, `new-*`, `dock-*`, `cont-*`, `handoff*`, `chip-*`, `refusal-*`, `trust-*`, `plan-document*`, `branch-*`) with `--a11y --focus --contrast`. `chat-long`: opening 2,000 steps longest frame 30.3 ms (machine under load, as CH-1 measured), scrolling p95 6.2 ms.
- Live: the Tauri dev app with fake-claude (`MONOLITH_HOME=…\Monolith-dev\qa-chat`, 1520/9302, two linked fake accounts, a throwaway git project under `Monolith-dev\scratch`), driven over CDP: trust, a long session with reads, commands, agents, a question with own words, a plan with feedback and Approve, permission cards (Esc does nothing, Ctrl+Enter, reason with Deny, Always allow scopes, a guarded card on Deny), an elicitation (Decline), the queue (Edit with typed text, Remove and Undo, Send now), Stop by key and button, image, text and refused files, a start with a file only, model, permission (Bypass dialog), effort and credits picks, a limit, Continue in the other account, Undo, again, a message after the move, rename, Branch, Archive with Undo, Stop and archive, Unarchive from the bar, Delete, the app killed mid-turn and started again. The app log has no ERROR line.
- `scripts\check.ps1 -Fast`: 8 passed, 0 failed. `pnpm -C apps/desktop test`: 3097 and 93 passed. No Rust changed.

## Fixed (most severe first)
- Queue rows never had Send now, Edit or Remove in the live app (and Up could not edit): the row read the message's id before it existed, and the id was not state. `UserItem.itemId` is state; DOM test.
- Send now: the interrupted turn's "Stopped" stood after the new message (live), and after a reload the stopped turn's text moved under it too. The runtime's `sendNow` mark now puts the line, and what the old turn added after the message, before it; tests for both orders.
- A call denied on its card showed the denial text as the command's output, the reason twice. No output for a call that never ran; test.
- Focus fell to the page in seven places, each seen live: Stop when its turn ended, Send now and Remove of a queued row, the goal's Clear, a move's Undo (the transcript rule looked one tick after the click, now it waits until the control is gone), Branch (menu and Branch from here: the new chat's composer now has the keys), Archive and Delete (the New chat box). DOM tests for Stop and Branch.
- The "Archived" notice stayed after Unarchive or Delete, with an Undo for a chat that was back or gone; it goes with its chat. Test.
- Axe: the move, branch and hand-off dividers were `role="separator"` holding Undo and links (nested-interactive, and their words hidden from screen readers). Plain rows now.
- Contrast: a dimmed menu row (an account whose chats may not continue in it, a Git profile being written) faded to 2.1-2.9:1 while it still acts. DS `menu/look.ts`: dimmed is muted words, API unchanged; the gallery and Git profile menus keep working.
- `notices-apart` (search.mjs) clicked "Copy session id", which CH-4 moved to Context; it uses Export's notice now (leftover 103).
- Specs: `chat.md` 2.5, 2.11, 2.22 and `accounts-settings.md` 2.10 say what the code now does.

## Review round (worktree s11; each proven in Edge 158, which happy-dom is not)
- Stop: the webview fires a blur on the focused Stop while it takes it away, which cleared the mark: the focus still fell to the page. DOM test with that blur; scenes `composer-stop-focus(-key)`.
- Send now (Rust): every failed result after a Send now was marked its interrupt and lost its cause and limit. Only an aborted result whose Send now the CLI had not started (`command_lifecycle`) nor answered is marked now; fake-claude `FAKE_CLAUDE_SEND_NOW=fold`, unit and runtime tests. The timeline's remembered stopped line, which moved the next turn's cut text above the message in a replay, is gone; tests for both replay orders, Stop and a limit.
- Ctrl+Enter did nothing on a chosen check of a question (Bits prevents Enter); DOM test, `card-question-keys`.
- To the end and every Show all (message, output, Read excerpt, code block) took the focus with them; it goes to the conversation or to what opened (DS `focusInstead`; `scrollStop` looks again when a once-only tab index goes). DOM tests, `chat-to-end-keys`, `chat-show-all-keys`.
- DS `NoticeCard`: Export's notice broke "Exporte/d"; words break between words and the action goes under them when narrow (API unchanged; gallery and notice scenes pass).
- Narrow cards: the reason row stands where Tab reaches it (under the buttons, over Deny / Keep planning); `card-narrow`, `card-plan-narrow` walk Tab.
- Continue: the from/to card is 64.5 high as drawn (`leading-snug`; `ref:cont` checks it and the dialog's 259); a long target is cut before the source (`cont-long`).
- `chat.md` 2.11, 2.15 (Delete names no days: the effective `cleanupPeriodDays` may be a managed value Monolith never reads), 2.21, 2.22; `chat-structured.md` (Send now).
- Seen outside this area, not changed (QA-settings): `settings/RowState.svelte` keeps the old "a button taken away fires no blur" assumption, which the webview breaks, so its "Try again" may lose the focus as Stop did.

## Leftovers
- Resolved before or by this package: 10/57/96 (a started chat is loaded), 21/85 (Compact and session id are in Context), 75 (no terminal item), 83 (the chip in `ref:dec`), 90 (CardDock handles `card.allow`/`card.deny`), 94 (Search calls `sessions.reveal`), 103, 14 (continue, undo, send, restart walked live with two fake accounts), 19/82 (`composer-360-context`).
- Kept, with reason: 105 and the pictures' white Send (chat.md 2.1 and 2.9 keep it disabled without text or files); 16 (AS-3's deviation 9, limit then summary); 45, 46 (CH-4's deviations); 18, 71 (bare input, QA-DS); 47 (covered by the core's refusal and the scenes); 67 (timing test, not changed); 24 (CH-3: a worktree scope exists now).

## Deviations kept
- From the pictures: the reason field's placeholder (CH-2, 2.13), Copy under the last answer (H19), the moved divider's time follows the mock clock (19:29, not 19:42), no Codex rows (R12), the effort icon is lucide's `gauge` (design-system 2.9), the limit chat's tab has no green mark (marks are QA-shell's).
- The `--focus` check reports the project menu's list box: its active row carries the focus (`aria-activedescendant`), as the picture shows.

## Not verified
- "Stop now" against a CLI that ignores an interrupt (fake-claude has no hang knob); Export's system save dialog; Open in browser from a chat link (QA-browser).
- Live with worktrees and the credits question's dialog by the mouse (an Enter answered it in the walk); hand-off between providers (Codex postponed).
- The real CLI (S4 across two signed-in accounts) stays on the user's list (plan R11).
