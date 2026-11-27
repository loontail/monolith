# UI wave 2: accounts with in-app sign-in, terminal, sessions, interaction cards

Date: 2026-11-22. Status: draft by the lead. It is finalised once the runtime task's IPC surface lands; that surface is described in `docs/design/session-runtime.md`.

*Note, 2026-11-25 (pt-1): a chat has no terminal any more. Section 3, the terminal parts of sections 4 and 5 and their deviations describe what was removed; chats are in `docs/design/chat-structured.md`. The terminal component (section 2) shows the sign-in console and the shells.*

This wave builds on UI v2 (`docs/design/ui-v2.md`) and its visual system, and uses the Rust IPC from task/p2-runtime. Its goal is that the user can:
- open Monolith;
- add an account and sign in inside the app;
- pick a project folder;
- start a chat and work in the embedded terminal;
- approve tool use from cards.

## 1. Add account (dialog)

1. **Entry points.** The first steps of New chat ("Link", while no account exists), Settings › AI accounts, and the command "Link an AI account" of Search.
2. **Step 1: identity.**
   - Fields: a label (default "Personal", then "Work", …) and a colour (8 swatches).
   - If an existing Claude Code sign-in is detected (`profile_adopt_default_detect`), a card at the top offers "Use your existing Claude Code sign-in". It explains that chats then share history with the terminal/VS Code CLI, and that chats made in the official desktop app stay there (brief §5.1). The card has a [Use it] button.
   - The adoption only happens on that click.
3. **Step 2: sign in.** The dialog widens to about 960×640 and shows the embedded terminal running the CLI's own sign-in (`profile_login_start`).
   - The text above the terminal reads: "Finish signing in below. The sign-in happens in Claude Code itself; Monolith never sees your password or tokens."
   - The terminal has focus. The user handles the CLI's theme, sign-in method, browser, and trust screens.
   - The footer has [Check sign-in] (`profile_check_sign_in`) and [Cancel]. Cancel closes the terminal; the profile stays as "Needs sign-in" and can be removed.
4. **Step 3: result.**
   - On success: "Signed in" with the auth method, the plan if reported, and the login expiry. [Done] closes the dialog.
   - On mismatch, such as a Console/API-key sign-in or the wrong config directory, the reason is shown with [Try again], which reopens the terminal.
   - Never show the raw email. A masked display is allowed only if the runtime provides one.
5. **Rule.** Nothing in this flow types into the terminal for the user (hard constraint 4) or answers the CLI's dialogs (constraint 10).

## 2. Terminal component

- **Library:** `@xterm/xterm` plus the fit, unicode11 and webgl addons (fall back to the DOM renderer if WebGL fails). No link addon that opens URLs directly: links go through the existing LinkDialog / `open_external_url` path.
- **Data path:**
  - output from the IPC `Channel` arrives as raw `ArrayBuffer` and goes to `term.write(new Uint8Array(buf))`;
  - input from `onData`/`onBinary` goes to `terminal_write`;
  - resizes go through the fit addon and a ResizeObserver to `terminal_resize`, debounced to 50 ms.
- **Re-attach:** after a UI reload the component calls `terminal_attach` and replays the scrollback.
- **Look** (since DS-1 the app's theme, [redesign/design-system.md](redesign/design-system.md) 2.3):
  - ground `side`, text and cursor `fg`, the 16 ANSI colours and the find colours of `lib/palette.ts`, `minimumContrastRatio` 4.5;
  - the code font and the code text size (12, 12.5 or 13.5), line height 1.2; a change of theme, size or font reaches open terminals;
  - 12px inner padding; no scrollbar gutter jump.
- **Keys:**
  - The terminal gets every key while it has focus, except the global palette (Ctrl+Shift+P).
  - Ctrl+C copies when there is a selection and otherwise sends ^C.
  - Ctrl+V and Shift+Insert paste (bracketed paste). Right-click pastes, as in Windows Terminal.
  - Paste is a user action.
- **Title:** use monolith-pty `Title` events from the runtime, not xterm's title change.
- **Performance:** the terminal keeps up with a flood (brief perf budget: rAF p95 < 16 ms), and an output burst does not block UI input.

## 3. Chat view (terminal mode)

- **Header (from UI v2):** title (from the runtime's title events, editable), project, branch, account, state pill.
- **Actions:**
  - Interrupt (Esc when the terminal is not focused; a button) sends the documented interrupt on the user's click;
  - Stop (in a menu, with confirm).
- **Main area:** Terminal | Chat | Split. Terminal ships in this wave. Chat (the mirror) is a later task; until then the Chat tab shows the timeline of events (prompts, tool calls, decisions) as a simple list, if the runtime streams them.
- **Composer under the terminal (brief §8.2):**
  - a single-line input that grows to 6 lines;
  - Enter sends through `session_send_text`, and the outcome is shown inline: sent, queued ("will send when Claude is ready", with a [Send now] button only when the gate allows it), or held with its reason;
  - attachments and @-mentions come later.
- **New chat:** the home composer's Send calls `session_start(project, account)`. The typed text becomes the first prompt only if the runtime supports passing it as a CLI positional argument. Otherwise the text is kept and sent on the user's next Enter once the session is ready. Never auto-send.

## 4. Interaction cards (brief §8.4)

- **Where they show:**
  - in a "Needs you" stack docked above the composer in the chat view (it never covers the terminal while the TUI is showing a dialog, brief §4 terminal visibility);
  - as rows of the Inbox page under "Needs you" (one per chat, its oldest card), which only open the card ([agents-inbox.md](redesign/agents-inbox.md) 2.3);
  - in a Windows notification when the window is unfocused (a later task).
- **Permission card:**
  - tool name and a one-line summary;
  - the full `tool_input`, collapsible, with JSON or a diff view for edits built from the full input;
  - the option buttons supplied by the runtime, with their "always" scope labelled exactly (session / this project for me / this project for everyone / all projects);
  - "Answer in terminal", which hands back.
  - There is no approve-all and no keyboard shortcut that approves without the card focused.
- **Question card:** an AskUserQuestion form (single or multi select plus free text).
- **Plan approval card:** the plan rendered as markdown, with Approve / Approve and accept edits (only when offered) / Keep planning with feedback.
- **Elicitation card:** a form from JSON Schema.
- **Lifecycle:** a card is answerable only while its request is open. On timeout, disconnect or session end it turns read-only ("Answered in terminal" / "Expired").

## 5. States and empty states

- **Session states:**
  - starting: spinner plus "Starting Claude Code…";
  - working: pulse;
  - needs you: amber;
  - idle;
  - error: red, with the reason and a [Restart] button that takes a user click;
  - exited: with the exit code.
- **Refusals with clear text:**
  - CLI not found;
  - below the version gate (shows the version and how to update);
  - identity mismatch (the exact reason);
  - bridge unavailable;
  - profile not signed in, with a [Sign in] button.
- **Settings › About:** shows Claude Code with its version, or what is the matter with it (`programs_status`; [settings.md](settings.md)).

## Deviations (implementation, task/p2-ui-sessions)

Where the build differs from the sections above, and why:

- **Add account (§1):**
  - The "Use it" card shows only when detection reports a usable sign-in that is not adopted yet; detection runs alongside step 1 and never blocks Continue.
  - "Use the new account" on an `identityChanged` result is the explicit confirm the runtime needs (`acceptNewIdentity`, later the view's fingerprint). It goes through one adapter (`$lib/runtime/ipc.ts`).
  - A sign-in still open after a UI reload (`ProfileView.loginTerminal`) is joined with `terminal_attach` instead of starting another. Login terminals keep no ring, so the dialog says the earlier screen is not kept.
  - A login terminal that arrives after Cancel is closed at once.
  - When it is opened from Settings, the dialog stacks over Settings.
  - "Sign in again" is disabled for the adopted default login: a re-login replaces the machine-wide sign-in, and the confirm for it waits for the runtime's profile flag (task/p2-runtime-fixes). "Sign out" is disabled for the default login (the runtime refuses it) and while chats run.
  - The login expiry warning (10 days) colours the account's state line; there is no separate banner.
- **Terminal (§2):**
  - Detected links and OSC 8 links open the confirm dialog on a plain click (as with web links elsewhere), not Ctrl+click.
  - Right-click copies a selection and otherwise pastes; Ctrl+Shift+C and Ctrl+Shift+V also copy and paste.
  - `terminal_write` takes text, so `onBinary` data (legacy X10 mouse reports) is sent only when it is plain ASCII.
  - A chat's xterm.js view outlives the component: switching chats keeps its scrollback; WebGL is released while it is hidden.
  - Output that arrives before `terminal_attach` returns counts as the replayed ring: xterm.js answers to queries in it are dropped.
  - Writes are split at 64 KiB and sizes are clamped to 1000 × 500, ahead of the runtime's own caps.
- **Chat view (§3):**
  - The title is not editable: there is no session rename command yet. The branch is not shown (as in UI v2).
  - A `queued` send has two outcomes: queued by Claude Code (`written: true`, the draft clears) and kept as a draft (`written: false`). [Send now] appears for a kept draft only while the session is idle; nothing is ever sent later on its own.
  - Home Send (or Enter) starts the chat. The runtime takes no first prompt, so the text becomes the new chat's draft, kept in memory only (a UI reload drops it).
  - Stop is the composer's button and Ctrl+. (docs/design/redesign/chat.md H10); Esc never stops a turn, it closes an open list only.
  - Stop is graceful; when the CLI stays, a banner offers End process (the forced stop).
  - Chat mode shows Split while the session is starting, blocked on a dialog Monolith cannot show, or the bridge is silent (brief §4.2 terminal visibility).
  - The Chat tab is the event timeline: prompts, assistant lines, tool calls, card events, turns, start and exit, warnings.
- **Cards (§4):**
  - The runtime's option labels are shown verbatim; "always" options add a chip with the exact scope name ("This project, for everyone" in amber with a people icon). A scope this build does not know is shown as sent.
  - The runtime accepts only the offered labels for AskUserQuestion, so free text is the Decline option's message ("Or answer in your own words"), which Claude Code receives as the reason.
  - Permission cards take an optional reason for Deny ("Add a reason"); plan cards always show the feedback field for Keep planning.
  - Cards are named by what they ask (the tool, the first question, the plan's first line, the MCP server), not by raw tool names.
  - The full input is expanded by default and collapsible; edit-like inputs show a diff with a JSON toggle.
  - A URL-mode elicitation shows the full address; its own option answers the card and then opens the confirm dialog, because the desktop does not open the address itself.
  - Closed cards collapse to one line and can be cleared. After a UI reload only open cards come back.
  - Plan markdown goes through marked's lexer into a node tree rendered as elements and text (no `{@html}`, so no DOMPurify step).
- **States (§5):** the `DEV` tooltip uses `cli_status`. `runtime_status` warnings are in `stores/problems` (Settings › About).
- **Dev mocks:** debug builds load an in-memory core and runtime with `?devMocks=<flags>` (`$lib/dev`), behind `import.meta.env.DEV`. `scripts/check-dev-mocks.mjs` checks that a production build has none of it. The live snapshot scenarios add the scratch project with `project_add` over CDP, because the native folder picker cannot be driven.
- **Waiting for task/p2-runtime-fixes:** the "Quit Monolith?" dialog (`quit-requested`, `app_quit`), the default-login re-login confirm, `SendResult` warnings (the composer already shows them when present) and the identity fingerprint.
