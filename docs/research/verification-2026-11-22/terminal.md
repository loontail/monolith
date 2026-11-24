## Statusline, terminal behavior, keys, OSC 7501

This area has 92 claims: 37 confirmed, 32 new facts, 14 partially confirmed, 2 not found and 7 that need a spike. None was contradicted outright. The statusline contract in §A.5 holds field by field and mostly needs additions: extra fields, more triggers, and the cases where it does not run.

The big changes are in three places:
- **§4.2.** Enter, Esc, pastes and the user's keybindings all have documented meanings that can turn Monolith's own writes into dialog answers, shell commands, or text Claude treats as untrusted.
- **§A.7.** OSC 7501 needs a pinned parser contract, a probe reply that is written before any DA1 answer, and a carve-out in hard constraint 4. The docs also say background sessions do not report it.
- **S1.** The fullscreen renderer may be the default.

Evidence notation: `pages/*.md:<line>` are cached doc pages, `CHANGELOG:<line>` is `external/github-CHANGELOG.md`, and `rex-spec` is the third-party Program Status Protocol rev 0.4 (https://www.superlogical.com/rex/docs/build/program-status).

### Deltas

#### §4.2 Default transport: PTY

- **[high] §4.2 Sending: Enter does not always send** (TERM-57)
  - **Fact:** Enter sends only through the rebindable `chat:submit`. A CR byte always reads as Enter. Enter does not send in these cases:
    - an autocomplete suggestion is highlighted. A leading `/` that matches a command runs that command. With the `@` path menu open, Enter accepts the path and a second Enter is needed;
    - the draft ends in `\`, so Enter inserts a newline;
    - Enter is rebound in the Chat context, or a footer item is selected;
    - invisible characters were stripped from a `/` command, which waits for review ("nothing was sent").
    In a dialog, Enter is `confirm:yes`.
  - **Brief change:** list these cases after "then write Enter". Warn before writing a draft that ends in `\`. When `UserPromptSubmit` does not arrive, show "finish in the terminal" and never write a second Enter. Never use Esc to close a menu: with no menu open, Esc is `chat:cancel`.
  - **Spike:** whether the `/` or `@` menu is open after a burst write.
  - **Evidence:** `pages/keybindings.md:119`, `:120`, `:148`, `:281`, `:656`; `pages/commands.md:176-177`; `pages/interactive-mode.md:82`, `:129`, `:625`; `pages/common-workflows.md:375`; `CHANGELOG:1882`.
- **[high] §4.2 / §8.7 Interrupt** (TERM-59)
  - **Fact:** Esc stops a turn only when nothing else takes the key:
    - in vim INSERT, the first Esc switches to NORMAL; since 2.1.119 a second Esc interrupts;
    - on a permission prompt, Esc declines, including a background subagent's prompt;
    - it closes an open dialog and deselects a footer row;
    - in a subagent's view, it stops that subagent;
    - during a usage-limit wait, it cancels auto-continue;
    - while voice dictation records, it only cancels the recording;
    - during a `UserPromptSubmit` hook check, it drops the prompt;
    - a double Esc clears the draft or opens rewind.
    Queued messages are still sent after an interrupt. Since 2.1.326, OSC 7501 "working" also covers waiting on background tasks. Ctrl+C is reserved, but when nothing is running the first press clears the input and the second exits.
  - **Brief change:** replace "single Esc, sent only while Working" in §4.2 and §8.7. Interrupt writes one lone ESC byte after a click, and only when all of these hold:
    - a turn is in progress: `UserPromptSubmit` seen and no `Stop`, `StopFailure` or `turn.complete` since. OSC 7501 working is necessary but not enough;
    - no card, dialog, or `permission_prompt`/elicitation/`agent_needs_input` notification is open;
    - the session is not in a usage-limit wait.
    In vim INSERT, do not send Esc. Offer Ctrl+C with its caveat, or tell the user to press Esc twice in the terminal.
  - **Evidence:** `pages/interactive-mode.md:21`, `:36`, `:37`, `:392`, `:765`; `pages/keybindings.md:111`, `:654`, `:690`; `pages/sub-agents.md:945`; `pages/hooks.md:1542`; `pages/voice-dictation.md:102`; `CHANGELOG:8391`, `:862`, `:300`; `external/changelog-2.1.300-2.1.330.md:611`.
- **[high] §4.2 / §8.5 / §8.7 User keybindings remap the keys Monolith sends** (TERM-69)
  - **Fact:** Enter, Ctrl+J, Esc and Ctrl+X Ctrl+K are default bindings of actions the user can rebind or unbind: `chat:submit`, `chat:newline`, `chat:cancel` and `chat:killAgents`. `keybindings.json` is Global only, read at session start and hot-reloaded. Only Ctrl+C, Ctrl+D, Ctrl+M, Ctrl+[, Ctrl+I, Ctrl+H and Caps Lock are reserved. `--safe-mode` does not load custom keybindings.
  - **Brief change:** Monolith reads `<config dir>\keybindings.json` at spawn and on every change, and never writes it. If any key or action Monolith relies on is rebound or unbound, mark the session "custom keybindings" and send input-box sends, Interrupt and Stop-all to "use the terminal". Never guess other keys.
  - **[verify]:** whether rebinding Escape or `chat:cancel` changes the mid-turn interrupt, and whether the file is read from `CLAUDE_CONFIG_DIR`.
  - **Evidence:** `pages/keybindings.md:17`, `:111-122`, `:565`, `:650-657`; `pages/claude-directory.md:133`, `:267`; `pages/terminal-config.md:46`; `pages/cli-reference.md:129`; `pages/env-vars.md:451`; `CHANGELOG:9154`.
- **[high] §4.2 / §8.1 Pastes are marked for Claude as not typed** (TERM-77)
  - **Fact:** a paste over 800 characters or three lines collapses to `[Pasted text #N]`. Claude sees it marked as pasted and follows instructions inside it "only where the message you typed asks it to". Since 2.1.328 this applies on every provider and with telemetry or flags off. A paste can still arrive unmarked in the first session after an install or upgrade. The brief currently sends templates and compiled line comments as bracketed paste, and compares `UserPromptSubmit.prompt` with what was sent.
  - **Brief change:** classify text by who wrote it.
    - The user's own words (input box, the user's line comments, templates the user picked) go as typed text, with Ctrl+J for newlines.
    - Only third-party material (excerpts, diagnostics, tool output) goes as bracketed paste, always next to typed text that says what to do with it.
    - The delivery check allows for the `<pasted_content id="…">` wrapper lines.
    - §8.1 line comments compile into a typed prompt, or a typed instruction plus a pasted diff.
  - **Spike:** whether a short bracketed paste is marked, and whether one fast PTY write of typed text counts as a paste (TERM-74).
  - **Evidence:** `pages/terminal-config.md:334`, `:340`, `:348`; `pages/hooks.md:1548`; `pages/env-vars.md:613`; `CHANGELOG:416`, `:2760`, `:3387`; `brief-2026-11-22.md:122`.
- **[high] §4.2 / §9 A paste starting with `!` runs a shell command** (TERM-78)
  - **Fact:** pasting text that starts with `!` into an empty prompt enters shell mode, as a typed `!` does (2.1.89+). On Enter it runs as a local shell command:
    - Claude does not approve it;
    - it runs outside the sandbox, except in background sessions or Linux sessions with `CLAUDE_CODE_SUBPROCESS_ENV_SCRUB` (since 2.1.260);
    - it runs through PowerShell when `defaultShell` is `"powershell"`;
    - Claude then replies to the output at the cost of a normal prompt, unless `respondToBashCommands` is false.
    The brief's paste-then-Enter would run such a block.
  - **Brief change:**
    - Never write non-typed content that starts with `!` as the first content of an empty prompt. Check after trimming whitespace until a spike shows whitespace is safe. Either typed text goes first, or the send is blocked with a warning.
    - Show a "shell command" state when the user's own text starts with `!`.
    - The delivery check allows for shell-mode input.
  - **Spike:** a `!` sent through PTY bracketed paste, a leading whitespace variant, and a pasted leading `/`.
  - **Evidence:** `pages/interactive-mode.md:345`, `:358`, `:362`, `:364`, `:366`; `pages/sandboxing.md:251`, `:254`; `pages/tools-reference.md:509`; `CHANGELOG:9031`, `:2118`.
- **[high] §4.2 Input gate: notifications lag** (TERM-85)
  - **Fact:** all four notification types exist, but in terminal sessions they lag:
    - `permission_prompt` and `elicitation_*` fire only after about 6 s without typing, and each keystroke defers them;
    - a request stacked behind another dialog can notify late;
    - in a foreground session, `agent_needs_input` covers only a teammate's terminal-setup question and the auto-mode classifier-charges notice.
    PermissionRequest and the Elicitation hook are immediate. PermissionRequest never runs for a sandboxed command's network-request prompt.
  - **Brief change:** keep the bullet, but as a lagging, secondary condition. The primary block is an open PermissionRequest or Elicitation request plus OSC 7501 waiting. Note that the network-request prompt, the teammate question and the classifier notice have no immediate hook.
  - **Spike:** how fast OSC 7501 reports waiting for each dialog; whether Monolith's PTY writes defer the timer; whether a notification still fires after a quick answer and leaves the gate locked.
  - **Evidence:** `pages/hooks.md:2167`, `:2169`, `:2580`, `:2589`, `:2595-2601`, `:3724`; `pages/terminal-config.md:122`.
- **[medium] §4.2 Delivery check** (TERM-80, TERM-79)
  - **Fact:**
    - `UserPromptSubmit.prompt` carries collapsed pastes expanded in place. They are wrapped in `<pasted_content id="…">` lines only when marking is on.
    - Enter strips invisible Unicode from the prompt and from collapsed pastes. A `/` command may then wait for review with nothing sent.
    - Since 2.1.299, `prompt` holds the unexpanded slash command or skill.
    - A hook block, or Esc during the hook check, means the prompt never reached Claude.
  - **Brief change:**
    - Compare against the full text written, never against a placeholder.
    - Strip the wrapper lines.
    - Count invisible-character removal as a match.
    - Expect unexpanded commands.
    - Treat no event after a block or Esc as "not delivered".
    - With no event, show "review in terminal" and never write a second Enter.
    - S2 records the wrapper bytes, the `id` format, and whether a PTY paste under the collapse threshold is ever wrapped.
  - **Evidence:** `pages/hooks.md:1542`, `:1548`; `pages/terminal-config.md:334`, `:340`; `pages/interactive-mode.md:620`, `:625`; `CHANGELOG:416`, `:2850`.
- **[medium] §4.2 Bracketed-paste writer** (TERM-76)
  - **Fact:** fixed CLI bugs show how pastes break: text submitted line by line once mode 2004 is off, focus or mouse reports landing inside a paste, CRLF producing blank lines, and a split reply typed into the prompt.
  - **Brief change:** wrap only while the app has DECSET 2004 on. Normalize CRLF to LF. Write start, body and end in one PTY write, with no focus or mouse reports in between. Strip `ESC[201~` from the body.
  - **Evidence:** `CHANGELOG:8159`, `:8398`, `:301`.
- **[medium] §4.2 `chat:queueSubmit`** (TERM-70) - Ctrl+X Enter (v2.1.247+) submits even while a suggestion is highlighted, and only queues while Claude works. It can be rebound. Consider it as the input-box submit key (bytes 0x18 0x0D) and test it in S1. Evidence: `pages/keybindings.md:120`, `:584`.

#### §A.7 Terminal status: OSC 7501

- **[high] §A.7 / §10.2 S9 Background and attached sessions** (TERM-29)
  - **Fact:** the docs say a background session does not report OSC 7501 status, even while attached, and that agent view shows its status instead. They limit the protocol to interactive sessions. The 2.1.326 CHANGELOG lists as fixed "no status for background sessions opened with `claude agents`, `claude attach` or `--resume`". No later entry clarifies the conflict.
  - **Brief change:** replace "does not cover background sessions" with the documented statement plus the conflicting CHANGELOG entry, marked [verify in S9]. S9 records whether an attached session in Monolith's PTY emits OSC 7501 on 2.1.327+ and in which states. Until then, the `osc7501` flag is false for attached and background sessions, and their status comes from `claude agents --json`.
  - **Evidence:** `pages/terminal-config.md:90`, `:122`, `:128`; `pages/agent-view.md:248`; `CHANGELOG:604`, `:793`.
- **[high] §A.7 Capability probe** (TERM-34)
  - **Fact (rex-spec):**
    - the program sends `OSC 7501 ; ? ST`, where ST is ESC \ or BEL;
    - a supporting terminal MUST reply `?`, optionally followed by `:states=…:kinds=…`. A bare reply means the fixed default lists;
    - programs may send DA1 (`CSI c`) right after the query. If the DA1 answer arrives first, the program treats the protocol as unsupported;
    - this reply is the only thing a terminal ever writes back.
    The docs confirm that Claude Code checks for support and drops its title glyph when the terminal supports the protocol. They do not say whether it uses DA1 or how long it waits.
  - **Brief change:** replace "answer the capability probe" with this rule. The Rust parser writes `\x1b]7501;?\x1b\\`, or the list form naming only the states and kinds Monolith renders, in one write at parse time. It does so before the bytes after the query reach xterm.js, so xterm.js's DA1 answer cannot get there first. S1 checks this ordering, and whether ConPTY/OpenConsole answers `CSI c` itself or swallows OSC 7501. The hard-constraint change is under §3 below.
  - **Evidence:** rex-spec; `pages/terminal-config.md:129`, `:131`; `brief-2026-11-22.md:615`.
- **[high] §A.7 States** (TERM-32)
  - **Fact (rex-spec rev 0.4, 2026-10-10):**
    - `state` is one of idle, working, done, blocked or error;
    - `clear` is also accepted but is not a state. It removes the addressed record and its descendants, or every record when there is no `id`;
    - `state` is required, and a report with a missing or unknown state is discarded;
    - `kind` applies only with blocked, and unknown kinds count as absent;
    - programs report idle when the user interrupts.
    The official docs only say "working, waiting on you, or done", so which values Claude Code sends is a spike question (TERM-38).
  - **Brief change:** replace "Blocked with kind permission | question | auth [verify]" with the full list. The parser handles all five states and `clear`.
  - **Evidence:** rex-spec; `pages/terminal-config.md:122`.
- **[high] §A.7 Parser contract** (TERM-35)
  - **Fact (rex-spec grammar and limits):**
    - grammar: `OSC 7501 ; key=value(:key=value)* ST`. Keys are `[a-z]+` up to 16 bytes, values are `[A-Za-z0-9_.,+/=-]*`, and whitespace is trimmed;
    - `id`: up to 8 segments of `[A-Za-z0-9_.+-]{1,32}`, at most 128 bytes. A missing id means the root record; a malformed id makes the report ignored;
    - `progress`: 0-100. Absent means indeterminate;
    - `app`: up to 32 bytes, inherited from the nearest ancestor;
    - `title` and `msg`: base64 UTF-8 with no C0, DEL or C1 characters. Limits are 256 bytes encoded / 192 decoded for title and 2732 / 2048 for msg;
    - each report replaces its record. The last repeated key wins, unknown keys are ignored, and a malformed pair is skipped;
    - the whole report is discarded on any limit breach (4096-byte sequence), a base64 failure or a control character;
    - one record set per PTY, capped at 256 (terminals must support at least 64). The least recently updated record is evicted. Alternate-screen switches do not affect records.
  - **Brief change:** pin this contract in §A.7 and mirror each rule in unit and fuzz tests.
  - **Evidence:** rex-spec; `pages/terminal-config.md:122`; `CHANGELOG:2960`.
- **[medium] §A.7 Record lifetime** (TERM-36) - Working and blocked records are dropped on child exit or a new prompt (OSC 133 A). Done and error records survive. RIS clears everything; DECSTR does not. Brief: implement these drops and expect idle after Esc (to be confirmed in TERM-38). Check how Claude Code's own OSC 133 markers (TERM-88) interact with the drop rule. Evidence: rex-spec.
- **[medium] §A.7 Title fallback** (TERM-41) - The CLI titles the tab from the conversation or the session name. The status glyph appears only in terminals that do not report 7501 support. Which OSC number it uses is not documented, and hooks can also set OSC 0/1/2. Brief: the title carries status only where Monolith did not answer the probe. Parse OSC 0, 1 and 2, and treat title text as untrusted plain text. Evidence: `pages/settings-reference.md:3218`; `pages/terminal-config.md:131`; `pages/hooks.md:1129`.
- **[medium] §A.7 BEL fallback** (TERM-42) - With `terminal_bell`, BEL follows notification timing: about 6 s after the last keystroke for a permission prompt, about 60 s after the reply for idle, and only if the user has not typed. Brief: BEL is a delayed attention hint (toast or badge), never an input-gate or state signal. Evidence: `pages/settings-reference.md:5054`; `pages/hooks.md:2597-2598`.
- **[low] §A.7 OSC 9;4** (TERM-40) - The CLI emits the progress indicator only in ConEmu, Ghostty 1.2.0+ and iTerm2 3.6.6+. Hooks can emit OSC 9. The spec maps 9;4 to the root record only until the first 7501 report. Parse and strip it; use it at most as a busy hint before the first 7501 report. Evidence: `pages/settings-reference.md:3202`; rex-spec.

#### §3 Hard constraints

- **[high] §3 constraint 4: automatic terminal replies** (TERM-34) - The 7501 probe reply is a PTY write that no user action causes, like xterm.js's automatic DA1/DSR/DECRQM replies. Constraint 4 as written forbids it. Brief: add an exception. Automatic terminal-emulator replies to queries the program itself sent (DA1, DSR/CPR, DECRQM, OSC 7501 `?`) are not input. They carry no user- or app-chosen content and are never produced on a timer. Evidence: `brief-2026-11-22.md:93`; rex-spec.
- **[medium] §3.2 Clipboard** (TERM-45, TERM-46) - The OSC 52 rule holds, but the CLI uses OSC 52 only over SSH. Locally it writes the clipboard through PowerShell `Set-Clipboard`. `/copy`, copy-on-select and Alt+V image paste read or write the OS clipboard inside `claude.exe`, never through xterm.js. Hooks cannot emit OSC 52. Brief: keep the rule, say it covers only escape-sequence clipboard access, and document that the CLI accesses the clipboard directly. Evidence: `pages/fullscreen.md:250`, `:252`; `pages/troubleshooting.md:118`, `:124`; `pages/interactive-mode.md:28`; `CHANGELOG:9570`.
- **[medium] §3.2 OSC 8 links** (TERM-53) - Most OSC 8 links appear only when the CLI detects support; `FORCE_HYPERLINK=1` forces them and `0` disables them. The PR badge and long sign-in URLs are always links. A link's label can differ from its target. Brief: the confirm-before-open dialog shows the target URI, not the label. Consider `FORCE_HYPERLINK=1` if S1 shows plain-text links. Evidence: `pages/env-vars.md:493`.
- **[low] §3.2 / §5.2 Short sign-in link** (TERM-90) - Since 2.1.330 the CLI prints a short claude.ai login URL. `CLAUDE_CODE_FULL_SIGN_IN_LINK=1` would print the full one, but Appendix B strips `CLAUDE_*` variables. Say in §5.2 that the link-confirmation dialog shows a short URL. Evidence: `pages/env-vars.md:318`.

#### §6.6 Session lifetime

- **[high] §6.6 / §6.5 / §A.9 / §10.2 S9 `←` moves a PTY session to the supervisor** (TERM-68)
  - **Fact:** in a session started in the terminal, ← on an empty prompt backgrounds the session. It continues as a new process under the profile's supervisor, which is one per `CLAUDE_CONFIG_DIR` and starts on first use. The same PTY then shows agent view; Esc undoes the switch and Enter reopens the conversation.
    - Other prompts and blockers: a confirmation after deleting text or moving through history, the `Background this session?` dialog, the `Cannot open agents` notice, and a wait of up to about 10 s while a tool runs.
    - Launch flags that carry over: `--mcp-config`, `--strict-mcp-config`, `--settings`, `--setting-sources`, `--add-dir`, `--plugin-dir`, `--fallback-model` and `--allow-dangerously-skip-permissions`.
    - Shell environment that carries over is documented only for PATH, provider selection, `ANTHROPIC_DEFAULT_*_MODEL` and `CLAUDE_CODE_EXTRA_BODY`.
    - `leftArrowOpensAgents` is a Global config key in `.claude.json`, and `--settings` ignores it.
    - `disableAgentView` or `CLAUDE_CODE_DISABLE_AGENT_VIEW` turn off agent view entirely: `claude agents`, `--bg`, `/background` and the supervisor.
  - **Brief change:**
    - §6.6: Monolith never sends ←. Detect the switch on demand with `claude agents --json` (same sessionId, kind background), keep the sidebar identity, and treat the live PTY as agent view. Document the `/config` "← opens agents" option for users. Allow `disableAgentView` only as an explicit per-profile opt-in under PTY-child hosting, with the variable allowlisted.
    - §6.5/S9: verify Job Object breakaway for the ← path. Check afterwards that hooks still carry `MONOLITH_BRIDGE_TOKEN` and OTLP still attributes the session.
    - §A.9: list the carried flags.
  - **Evidence:** `pages/agent-view.md:264-288`, `:491`, `:693`, `:842-870`; `pages/settings-reference.md:4683-4690`, `:6078-6092`; `pages/settings.md:160`; `CHANGELOG:945`.

#### §10.2 S1 ConPTY

- **[high] §10.2 S1 Fullscreen may be the default renderer** (TERM-49, TERM-50)
  - **Fact:** attached background sessions always render fullscreen. Otherwise the first matching row of a precedence table decides:
    - env overrides come first, then a failed fullscreen start, then a saved `tui` setting;
    - lower rows start fullscreen when flags are not fetched and the machine's first launch ran 2.1.239+, or when flags are fetched and the user first used Claude Code on or after 2026-05-06. Anything else starts classic.
    A classic start may show a switch dialog, which stops after "Not now" or three launches. ConPTY-backed hosts leave stale fragments in fullscreen. `CLAUDE_CODE_ALT_SCREEN_FULL_REPAINT=1` fixes this and is already automatic on Windows for background sessions and agent view. `DISABLE_TELEMETRY` and `DO_NOT_TRACK` pass through Appendix B and switch off flag fetching, which changes the default. `/tui classic` is the current command name (2.1.327).
  - **Brief change:**
    - Support and snapshot both renderers, plus resize in each.
    - Record which renderer a fresh dev profile gets, and whether the machine-state markers are per `CLAUDE_CONFIG_DIR`.
    - Rewrite the fallback chain. For a fullscreen misrender: `CLAUDE_CODE_ALT_SCREEN_FULL_REPAINT=1`, then `CLAUDE_CODE_DISABLE_ALTERNATE_SCREEN=1` (or `CLAUDE_CODE_NO_FLICKER=0`). For classic flicker: `CLAUDE_CODE_NO_FLICKER=1`. All of these go through the per-profile allowlist.
    - Leave `tui` unpinned by default, because `--settings` would override the user's own choice.
    - Never answer the switch dialog, and survive an in-place relaunch.
  - **Evidence:** `pages/fullscreen.md:52-74`, `:283`, `:330`; `pages/settings-reference.md:3313`, `:3318`; `pages/env-vars.md:205`, `:591`; `CHANGELOG:437`, `:787`, `:5912`.
- **[low] §10.2 S1 U2 leading characters** (TERM-82) - The `#` quick-memory shortcut was removed in 2.0.70. `:` (emoji shortcode) and `?` on empty input (help panel) behave specially. Test `/ ! @ : ?` instead of `#`. Evidence: `CHANGELOG:10548`; `pages/interactive-mode.md:95-96`.

#### §A.5 Statusline

- **[medium] §A.5 / §A.10 When the status line does not run** (TERM-21) - It stays blank until workspace trust is accepted, and is off when managed settings set `disableAllHooks`. It is narrowed to a managed `statusLine` (otherwise silently disabled) under `allowManagedHooksOnly`, a non-managed `disableAllHooks`, or `--safe-mode`/`CLAUDE_CODE_SAFE_MODE`. Brief: the statusline channel, and with it `vim.mode` for the gate, is unavailable in these cases. The per-session capability flag starts false and is set on the first payload. Evidence: `pages/statusline.md:1151`; `pages/settings-reference.md:3679-3682`.
- **[medium] §A.5 Triggers and cancellation** (TERM-13) - The script runs once at session start and on resume. After that it runs on assistant messages, the end of `/compact`, a permission-mode change, a vim-mode toggle, a `command` change, `refreshInterval`, a rate-limit `resets_at` and a prompt-cache `expires_at`. A new trigger cancels a script that is still running. Brief: the first payload (with `session_id`) can arrive before any message. The relay must survive being killed mid-run: forward atomically and stay idempotent. Evidence: `pages/statusline.md:141`, `:145`, `:152`.
- **[medium] §A.5 Relay contract** (TERM-22) - The command runs with `CLAUDE_CODE_CHILD_SESSION=1` and `CLAUDECODE=1`, and with `COLUMNS`/`LINES` set. Output shows only after exit code 0. A script that printed without end froze the prompt until 2.1.329. Brief: the relay reads stdin to EOF, forwards quickly, prints one bounded line or nothing, and exits 0. Evidence: `pages/env-vars.md:225`; `pages/statusline.md:166`, `:1157`; `CHANGELOG:164`.
- **[medium] §A.5 / §A.1 Monolith's statusLine replaces the user's** (TERM-23) - `--settings` outranks user, project and local settings, so Monolith sessions lose the user's own status line. A managed `statusLine` still wins, and then the relay never runs. Any custom status line also hides footer hints such as `? for shortcuts`. Note this in §A.5. Evidence: `pages/settings.md:212`; `pages/statusline.md:18`.
- **[medium] §A.5 Unlisted fields** (TERM-11) - The payload has many optional or nullable fields the brief does not list: `session_name`, `prompt_id` (matches OTEL `prompt.id`), `cwd`/`workspace.*`, `effort.level`, `thinking.enabled`, `fast_mode`, `exceeds_200k_tokens`, `output_style.name`, `agent.name`, `pr.*`, `worktree.*` and `rate_limits.spend_limit`. `spend_limit` needs v2.1.251+, its dollar fields need v2.1.284+, and its `used_percentage` can exceed 100. Brief: the Usage pane parses `spend_limit`, every other field is parsed tolerantly, and `prompt_id` can correlate with OTEL. Evidence: `pages/statusline.md:195`, `:200`, `:378`.
- **[medium] §A.5 Windows command path** (TERM-19, TERM-20) - Forward slashes are documented because Git Bash treats unquoted backslashes as escape characters. The PowerShell example uses an unquoted forward-slash path. "Unquoted" is not stated as a rule, and no source covers paths with spaces or 8.3 names. Brief: give the documented reason, keep the unquoted forward-slash form, keep [verify] on spaces, and test a relay path with spaces under both shells in S2. Evidence: `pages/statusline.md:1039`, `:1047`.
- **[low] §A.5 heading "interactive TUI only"** (TERM-16) - No source states this, and the status line also runs in background (supervisor) sessions. Mark it unverified and note that S9 sessions run it. Evidence: `CHANGELOG:2132`.
- **[low] §A.5 `subagentStatusLine`** (TERM-92) - Removed in 2.1.323; never generate it. Evidence: `CHANGELOG:1364`.

#### §8 UI

- **[medium] §8.5 Tasks pane sources** (TERM-84) - OSC 7501 is documented to list only background commands, monitors and MCP tasks. Subagents, workflows and wakeups are not covered, and the record ids and titles are undocumented. Brief: use OSC 7501 only for shells, monitors and MCP tasks until TERM-38 is settled. Everything else comes from hooks, OTEL and the mod. Evidence: `CHANGELOG:862`.
- **[medium] §8.5 "Stop all background subagents"** (TERM-66) - Ctrl+X Ctrl+K twice also turns off artifact auto-replies for the rest of the session, and asking Claude to resume does not undo it. Brief: the label or confirmation says so, and says the button targets background subagents only, not shells or monitors. Evidence: `pages/artifacts.md:205`.
- **[medium] §8.7 Reserved chords** (TERM-71) - No CLI default collides with Ctrl+Shift+P/N/1-4. The CLI does use Ctrl+Shift+- (undo) and Ctrl+Shift+C (fullscreen copy), and kitty-protocol terminals get Ctrl+Shift shortcuts. Brief: never reserve Ctrl+Shift+C or Ctrl+Shift+-. Check that WebView2 and xterm.js do not swallow Ctrl+R/O/T/S/G/L/V or Alt+V. Evidence: `pages/interactive-mode.md:58`; `pages/keybindings.md:497`; `CHANGELOG:5043`.
- **[medium] §8.1 / §10.2 S1 Attachments by `@path`** (TERM-83)
  - **Fact:** an @-mention includes the file with Read semantics:
    - PNG, JPEG, GIF and WebP arrive as images;
    - PDFs arrive as documents; page ranges past 10 pages need `pdftoppm`;
    - refused binary types give only the path, and text files over 256 KB are not included;
    - pasting an image's path also attaches it.
    Read deny rules, `permissions.blockReadsOutsideWorkingDirectories` and `--restricted` drop attachments, and Monolith's attachment folder is outside the session cwd.
  - **Brief change:** keep the S1 check. Warn when those settings apply, note `pdftoppm` for large PDFs, and note that Enter can complete an @ path (TERM-57).
  - **Evidence:** `pages/tools-reference.md:547-548`; `pages/permissions.md:355`, `:500`; `CHANGELOG:2823`.
- **[medium] §4.3 / §8.8 Focus reports** (TERM-87) - The CLI uses terminal focus reports. It generates a recap after 3 minutes unfocused, refreshes the agent-view count while focused, and sends away-notifications. Brief: decide, and check in a spike, which focus state (DECSET 1004) xterm.js reports while the Chat mirror is shown, for example the Monolith window's focus. Evidence: `pages/interactive-mode.md:734`; `pages/agent-view.md:64`; `CHANGELOG:5102`.
- **[low] §8.1 Ctrl+O** (TERM-63) - Ctrl+O toggles only the transcript view. Focus view has been the separate `/focus` command since 2.1.110, and since 2.1.326 Ctrl+O also shows hidden startup notices. Reword to "Ctrl+O transcript view and /focus view". Evidence: `pages/keybindings.md:93`; `CHANGELOG:8620`, `:611`.
- **[low] §8.1 Diff panel** (TERM-91) - In fullscreen, the CLI's diff panel opens by itself when Claude starts editing files, if the terminal is at least 144 columns wide. Note this for split view and snapshots. Evidence: `pages/interactive-mode.md:651`.

#### §9 Security

- **[medium] §9.2 / §3.9 Hook `terminalSequence`** (TERM-44) - Any hook (user, project, plugin or managed) can make the CLI emit OSC 0/1/2/9/99/777 or BEL into the TUI output. Titles, bells and notification sequences can therefore come from repository hooks. Brief §9.2: treat them as untrusted (sanitize, rate-limit) and never forward OSC 9/99/777 to the OS. Add to the observe-only assertions that bridge hook responses never contain `terminalSequence`. Evidence: `pages/hooks.md:1113`, `:1135`, `:1139`.
- **[medium] §9.2 OSC 7501 reports are untrusted** (TERM-37) - The spec treats every report as untrusted and requires refusing control characters in `msg` and `title`. Brief: render decoded text as sanitized plain text, rate-limit toasts caused by records, and label records by session. Evidence: rex-spec.
- **[medium] §9.4 / §5.6 / §A.1 paste-cache** (TERM-73) - The content behind each placeholder is kept under `<config>/paste-cache/` until `cleanupPeriodDays` passes. With Monolith's value of 3650, everything Monolith pastes stays there for about 10 years. Brief: list `paste-cache/` as sensitive per-profile content in retention, export and delete. Evidence: `pages/terminal-config.md:348`; `pages/claude-directory.md:313`.
- **[low] §9.2 OSC 133** (TERM-88) - The CLI emits OSC 133 markers at turn boundaries; the docs mention this only in the screen-reader section. Parse and strip them as a turn-boundary hint; S1 checks whether they appear in normal mode. Evidence: `pages/accessibility.md:100`.
- **[low] §9.2 Terminal images** (TERM-89) - A mod's `Image` draws as a picture only in kitty 0.28+, Ghostty and iTerm2 3.5+; elsewhere it shows alt text. `CLAUDE_CODE_FORCE_TERMINAL_IMAGES=1` forces kitty graphics. No v1 support is needed, but strip APC graphics sequences if that variable is ever set. Evidence: `pages/plugins__mods__gallery.md:368`, `:374`.

#### Appendix B

- **[low] Appendix B strikethrough** (TERM-54) - With `TERM_PROGRAM=Monolith`, strikethrough may render as literal `~~`. `CLAUDE_CODE_FORCE_STRIKETHROUGH=1` is an allowlist candidate if S1 shows this. Evidence: `pages/env-vars.md:313`.

### Needs CLI or spike

- **[high] §4.2 vim gate** (TERM-15) - Only vim on/off toggles are documented to re-run the status line, and updates are debounced 300 ms. The line is also hidden during permission prompts and blank before trust, so `vim.mode` can be stale when the gate needs it. Until settled, treat it as advisory: block when vim mode is on and the last mode seen is not INSERT, and with no statusline data read `editorMode` from the profile's settings (read-only). Settle in S2 (with U2 in S1).
- **[high] §A.7 What Claude Code actually sends** (TERM-38) - Not documented: the probe bytes and timeout, the `app` value, the kinds for permission, AskUserQuestion, trust and login, the ids and titles for background tasks, and whether idle or done follows Esc. Capture fixtures. S1.
- **[high] §10.2 S1 Startup queries through ConPTY** (TERM-39) - Log every query `claude.exe` sends at startup (OSC 7501 `?`, the synchronized-output probe, the kitty keyboard query, DA1), and whether ConPTY forwards each one and delivers its reply. S1.
- **[high] §10.2 S1 Fast typed write vs paste** (TERM-74) - Check whether an unbracketed input-box write over 800 characters is detected and marked as a paste. Record the marker in the transcript or `UserPromptSubmit`. S1 (U2), with the fixture in S2.
- **[high] §A.1 / §A.9 `/tui` relaunch** (TERM-51) - Check whether `--plugin-dir`, `--settings`, `--mcp-config` and the `MONOLITH_*` env survive, whether the PID changes, and whether `SessionStart` fires again. If the flags are lost, pin `tui` in `--settings`, as the per-profile opt-in that TERM-49 allows. S1/S2.
- **[high] §3.2 CLI-opened links in fullscreen** (TERM-52) - Fullscreen captures the mouse and opens Ctrl+clicked URLs and file paths itself, unless it detects an xterm.js-based terminal; the detection is undocumented. Test with `TERM_PROGRAM=Monolith`. If the CLI handles clicks, use `CLAUDE_CODE_DISABLE_MOUSE=1` in fullscreen or document the gap. S1.
- **[medium] §10.2 S1 Synchronized output** (TERM-47) - Check whether the DEC 2026 probe and its reply cross ConPTY. If xterm.js renders mode 2026 but the probe goes unanswered, allowlist `CLAUDE_CODE_FORCE_SYNC_OUTPUT=1`. S1.

### Confirmed

- §A.5:
  - Fields: `model` (an object with `id` and `display_name`), `session_id`, `transcript_path` and `version` (TERM-01).
  - `cost.total_cost_usd` is a client-side estimate at list price or managed `modelPricing` rates, and resets on `/clear` since 2.1.211 (TERM-02).
  - Durations and lines added/removed (TERM-03).
  - `context_window` fields; `used_percentage` counts input tokens only and can be null early (TERM-04).
  - `rate_limits` windows, their presence and drop rules, and a re-run at `resets_at` (TERM-05, TERM-06, TERM-07).
  - The subagent note belongs to `prompt_cache` (TERM-08).
  - `prompt_cache` needs v2.1.251+ (TERM-09).
  - `vim.mode` values, present only in vim mode (TERM-10).
  - 300 ms debounce (TERM-12).
  - Goes quiet while idle; `refreshInterval` minimum is 1 s (TERM-14).
  - Runs through Git Bash, else PowerShell with `-ExecutionPolicy Bypass` unless `CLAUDE_CODE_POWERSHELL_RESPECT_EXECUTION_POLICY=1` (TERM-17).
  - No exec form (TERM-18).
- §A.7:
  - v2.1.295+ (TERM-24).
  - Working / waiting on you / done, with nothing to enable on the CLI side (TERM-25).
  - Since 2.1.326: background commands, monitors and MCP tasks (TERM-26), and the trust prompt as waiting (TERM-27).
  - `CLAUDE_CODE_DISABLE_TERMINAL_TITLE=1` disables the check, the reports, title updates and title generation, so Monolith never sets it (TERM-28).
  - No reports without a probe reply; inside tmux the CLI asks tmux (TERM-30).
  - Spec rev 0.4 dated 2026-10-10 (TERM-31).
  - Kinds permission | question | auth, used only with blocked (TERM-33).
- §A.1: `preferredNotifChannel: "terminal_bell"` is valid at Any-file scope and is needed for any BEL (TERM-43).
- §4.2:
  - Ctrl+J inserts a newline in any terminal and in vim mode (TERM-56).
  - Never inject arrow keys: ← backgrounds the session and ↑ pulls queued messages back (TERM-67).
  - The TUI uses bracketed paste (TERM-75).
  - Vim input only in INSERT; Enter still submits in INSERT (TERM-81).
  - Messages queue while Claude works; commands wait for the turn to end (TERM-86).
- §8.7 / §8.1:
  - Ctrl+C is the reserved `app:interrupt` (TERM-60).
  - Ctrl+K/W/Y edit the input (TERM-61).
  - Shift+Tab cycles modes and is an approval key in dialogs, so it is never synthesized (TERM-62).
  - Alt+V pastes an image on Windows (TERM-64).
- §8.5: Ctrl+X Ctrl+K must be pressed twice within 3 s and works while a background subagent's permission prompt is open (TERM-65).
- §10.2 S1:
  - `CLAUDE_CODE_NO_FLICKER` semantics (TERM-48).
  - `CLAUDE_CODE_BS_AS_CTRL_BACKSPACE`; the Windows default (Ctrl+Backspace) applies to `TERM_PROGRAM=Monolith` (TERM-55).
  - Shift+Enter inserts a newline only in listed terminals or ones that answer the kitty keyboard query, so map it to Ctrl+J (TERM-58).
  - Pastes collapse above 800 characters or three lines (TERM-72).
