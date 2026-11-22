# UI wave 2: accounts with in-app sign-in, terminal, sessions, interaction cards

Date: 2026-11-22. Status: draft by the lead. It is finalised once the runtime task's IPC surface lands; that surface is described in `docs/design/session-runtime.md`.

This wave builds on UI v2 (`docs/design/ui-v2.md`) and its visual system, and uses the Rust IPC from task/p2-runtime. Its goal is that the user can:
- open Dardanus;
- add an account and sign in inside the app;
- pick a project folder;
- start a chat and work in the embedded terminal;
- approve tool use from cards.

## 1. Add account (dialog)

1. **Entry points.** The account footer "Add account", the home prerequisite card, Settings › Accounts, and the palette.
2. **Step 1: identity.**
   - Fields: a label (default "Personal", then "Work", …) and a colour (8 swatches).
   - If an existing Claude Code sign-in is detected (`profile_adopt_default_detect`), a card at the top offers "Use your existing Claude Code sign-in". It explains that chats then share history with the terminal/VS Code CLI, and that chats made in the official desktop app stay there (brief §5.1). The card has a [Use it] button.
   - The adoption only happens on that click.
3. **Step 2: sign in.** The dialog widens to about 960×640 and shows the embedded terminal running the CLI's own sign-in (`profile_login_start`).
   - The text above the terminal reads: "Finish signing in below. The sign-in happens in Claude Code itself; Dardanus never sees your password or tokens."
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
- **Look:**
  - black background (`#000`), foreground `#d4d4d4`;
  - a tuned 16-colour ANSI palette that reads well on true black;
  - cursor `#fafafa`, selection white/20%;
  - font "Cascadia Mono", "Geist Mono", Consolas, 13px, line height 1.2;
  - 12px inner padding; no scrollbar gutter jump.
- **Keys:**
  - The terminal gets every key while it has focus, except the global palette (Ctrl+Shift+P).
  - Ctrl+C copies when there is a selection and otherwise sends ^C.
  - Ctrl+V and Shift+Insert paste (bracketed paste). Right-click pastes, as in Windows Terminal.
  - Paste is a user action.
- **Title:** use dardanus-pty `Title` events from the runtime, not xterm's title change.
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
  - as Inbox rows in the title-bar popover, which only open the card;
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
- **Settings › Command line:** shows the detected install, its path, version and gate result (`cli_status`).
