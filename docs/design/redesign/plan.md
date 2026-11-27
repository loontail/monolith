# Redesign: plan and the lead's rulings

The user's order (2026-11-24, translated): do the full rebrand first (done, b6edab5), then the redesign from the approved reference. Finish every unfinished function (Git named). Functions that are in the code but not in the design go. The design is a reference: fix it, drop what makes no sense, extend it where it only has an entry point (find in files like an editor's). The chat is under-described there, so its depth stays and is restyled. The app's own restrictions may be lifted in favour of functionality. Unlimited time and tokens; make it good.

Reference: a folder outside the repository (`monolith-brand/reference`: `index.html`, `screens/`, `html/`, `mock.css`, `tokens.json`, `icons.json`, `prototype.html`). Specs: one file per area in this folder. **Order of authority:** this file, then the specs' own "differences" tables, then the spec that owns a part (its section 7 says who owns what), then the reference text, its pictures, its markup.

## 1. Rulings

Defaults named in the specs' open questions are accepted unless a row here says otherwise.

| # | Point | Ruling |
|---|---|---|
| R1 | Safety that stays | Never read, copy or parse an AI vendor's credentials or tokens; vendor CLIs run unmodified and are never downloaded by the app; honest identity (`TERM_PROGRAM=Monolith`, honest client info); no automatic account rotation, no other account on limit or error UI; nothing an agent, page, repository or bridge sends can approve, prompt, send or change settings; hostile content stays text or sandboxed; secrets never in the database, logs, argv, IPC results |
| R2 | Restrictions lifted | Git network on a click (and the two drawn exceptions), writing Git profile keys to a repository's local config, `GH_CONFIG_DIR`/`GLAB_CONFIG_DIR` for chats and terminals, settings writer for permissions and tools, usage on account rows, language servers without the first-start card, autostart registry value, `safe.directory` on the command line |
| R3 | Keys | As drawn in `skeys`: Stop is Ctrl+. (Esc never stops a turn and never answers a card), Deny is Ctrl+Backspace, Allow once is Ctrl+Enter, Ctrl+J is the next chat that needs the user, Ctrl+N new chat, Ctrl+K Search, Ctrl+P find a file |
| R4 | Tray | "Keep working in the tray" is on by default and closing always hides the window; only dev instances with `MONOLITH_DEV_PORT` default to off |
| R5 | Unsaved files | Local drafts (hot exit); quitting never asks about them. The quit dialog lists only chats that would lose work and texts that neither save nor draft holds |
| R6 | HTML files | A plain click in Files, the + menu and Search opens the browser, offline; "Open as text" is in the menu; chat links and text results open the source |
| R7 | Git identity | `git-profiles.md` owns it: keys in the repository's local config on the user's pick with exact undo, `ProcessIdentity` for the app's own git, `monolith-hosts` for host APIs, GCM namespaces per profile. No token is stored by the app |
| R7a | Host crate, prompts | One crate, `monolith-hosts` (the name `monolith-forge` in a draft means the same). HTTPS never prompts: a missing or refused sign-in is the typed failure "Sign in". An SSH key passphrase and an unknown host key are asked in Monolith's own Prompt dialog, through a small helper program as `SSH_ASKPASS` with a one-operation token (built by GT-3 on `monolith-relay`, ADR 0028; the draft's crate `monolith-askpass` was not made), only for an operation the user's click started; the answer is never stored or logged. GT-3 builds it, GP-2 may rely on it |
| R8 | Git order | `gt-1a` (GT-1 step 1), then `gp-1`, then `gt-1b` (GT-1 step 2) |
| R9 | Review queue | Deleted by FE-1 (both sides) |
| R10 | Browser | Holes in the engine window first; the still picture is the fallback. Popover shadow over a live page only with the fallback. Identities of the old AI accounts are simply not read any more (R20): no listing, no move, no temporary card |
| R11 | Continue in another account | Ships on. A fork the CLI refuses is detected at launch, undone, and offered as the hand-off. The real-CLI run (S4) needs the user's signed-in accounts and stays on the user's list |
| R12 | **Codex is postponed** (user, 2026-11-25: "do not do Codex for now") | No Codex adapter, fake, tile, row, word or setting, no provider kit or registry. Only Claude accounts are drawn and linked. Where a spec names provider-kit or PC types, the package works on today's Claude adapter. pc-1 was stopped unfinished: its work is kept on the branch `keep/pc-1-codex` (and the stash "pc-1-stopped") for later and is not merged; an agent started for pc-1 (review, fix, merge) does nothing and returns at once; pc-2 to pc-4 are not started. The removal of the terminal chat, which the design asks for anyway, is the package pt-1 |
| R13 | Update check | No feed, no button. With `MONOLITH_UPDATE_FEED` at build time the drawn button appears |
| R14 | Numbers | Functional counts in find and replace bars and destructive dialogs are allowed; nowhere else beyond the reference's list |
| R15 | Design corrections | The DS corrections C1-C8 (contrast), card radius 8, "Show all" without a number are accepted. Settings group labels follow the pictures |
| R16 | Void (R29). Was: archive after 30 days on by default | |
| R17 | Settings, Projects | AS-4 builds the page, GP-4 its two cards |
| R18 | Background command | Opens its own view in the Agents panel with live output and Stop |
| R19 | Terminal | One shell per tab; split, rename, find, clear, kill and the tip go; a close mark on hover |
| R20 | **No migrations, no old data** (user, 2026-11-25: "do not do any migrations, the app is in development, do not worry about data") | No package converts, moves, imports or reads data of an earlier layout, setting, tab set, browser identity, event, card or file format, and none reads data of the old product name. No compatibility reader, no one-time step at start, no temporary card or notice about old data, no fixture or test of an old format. A stored value that is unknown or unreadable falls back to its default, silently. Where a spec or an acceptance list says migration, migrate, `migrateV2`, `settings_migrate`, old store, old identities, legacy, "one-time" or "stored v4 database", that line is **void**, and code already written for it is deleted. Schema changes: edit the tables' SQL freely; numbered SQL files are only the way tables are created. Importing the user's own git identity as the first profile (GP-1) is a function, not a migration, and stays. Adapters that keep two halves of the redesign working until the next package lands are allowed and go with it |
| R21 | General, window rows and quit dialog look | Drawn by AS-1 over AI-4's backend (`WindowRows`, `NotifyRows`, `QuitDialog` with the new primitives) |
| R22 | Reference scenes | Every area adds `ref:<id>` scenes (dev-mock world `ref`, SH-1) for its screens in both themes; `sizes.mjs` checks them. This is the acceptance picture of the whole program |
| R23 | ADR numbers | ds-1 0025, pc-1 0026, ai-4 0027, gt-1a 0028, gp-1 0029, sh-1 0030, ct-3 0032, as-3 0033, ch-4 0034, fe-3 0035, fe-4 amends 0020, br-* amend 0023, ct-2 and ct-1 amend 0009 |
| R24 | Hooks | Accepted at first sight in a trusted project, new or changed ones and config-named programs ask once |
| R25 | Worktree trust | A new worktree whose trust items are byte-identical to its trusted project's inherits trust; anything else asks |
| R26 | Data root and process names | Dev data `%LOCALAPPDATA%\Monolith-dev\<package>`; agents never touch another app's data or processes |
| R27 | **Three separate kinds of profile** (user, 2026-11-25: "better make separate profiles: AI profiles, Git profiles and browser profiles") | AI accounts, Git profiles and browser profiles are independent: each has its own list, settings section, mark and choice per project, and none is derived from or linked to another. The rules are `browser.md` 0.1, which replaces every "identity by Git profile" in all specs. BP-1 builds the core, store, IPC, chip and rows; BR-3 draws the menu from it; BR-4 gives it its own settings section; GP-4 adds the row "Browser profile" to Settings › Projects. GP-1 and GP-3 have nothing to do with the browser: no `impl BrowserProfiles for GitIdentities`, no call of `retire` or `tabs_of`, no `browserTabs` in the remove plan; what is already written of it is deleted |
| R28 | Nested repositories in ignored folders (gt-1a follow-up) | Discovery lists a repository inside a folder its parent ignores (a vendored clone, a `third_party` checkout), like any nested one. It still skips dependency and build folders by name (`node_modules`, `target`, `.venv`, `vendor/bundle`, `dist`, `build`, `out`) and keeps its depth and time caps. GT-2 builds it |
| R29 | **No "Open in terminal", no automatic archive** (user, 2026-11-25: "remove Open in terminal; do not make the auto-archive either") | Wins over `chat.md` H13, 2.3, 2.14, 2.15, 6.4, 6.5, 6.6, 9, 10 and every other spec that names them. (1) A chat is never handed to its CLI in a terminal: no menu item, no "Open in the terminal" bar, no divider "Continued in the terminal", no `chat_terminal.rs`, `session_open_terminal`, `resume_command`, `CommandSpec`, `terminalResume` capability, `chatTerminals`, lock by a terminal. Today's teaser goes too: `components/accounts/{TerminalItem,TerminalDialog}.svelte`, `accounts.terminalCommand`, IPC `session_terminal_command`, `TerminalCommand`, `shell_commands`, `terminal_command`, "Continue in terminal…" and their strings, mocks and tests. (2) Chats are archived only by the user: Archive in the chat menu with its notice and Undo, Unarchive from the bar and the menu, as 2.15 says. No `chat.archiveAfterDays` key, no "Archive after" row in Settings, no `archive.rs` pass, no `sessions-archived` event, no "{n} chats older than 30 days were archived" notice. CH-4 builds what remains (header, menu with four items, manual archive with Undo) and deletes all of the above, also what AS-1 or another package already added (the key, its row, strings, bindings); nothing of it stays in the tree (grep) |

## 2. Packages

Every package: own worktree slot and branch `task/<id>`, implementer, fresh reviewers, fixer, then a serialized merge with the full gate. Reports: `docs/reports/<id>.md`.

| Package | Scope (spec section 8) | After |
|---|---|---|
| ds-1 | DS-1 tokens, themes, codemod | – |
| pt-1 | Removal of the terminal chat transport (in place of pt-1, R12) | – |
| ai-1 | AI-1 agent facts and tokens | – |
| ai-4 | AI-4 notifications, tray, autostart, quit (backend) | – |
| br-1 | BR-1 browser identities by Git profile | – |
| gt-1a | GT-1 step 1 | – |
| gp-1 | GP-1 identity core | gt-1a |
| gt-1b | GT-1 step 2 | gp-1 |
| ds-2 | DS-2 controls, identity, icons | ds-1 |
| ds-3 | DS-3 overlays, cards, rows, states | ds-2 |
| sh-1 | SH-1 layout model, keymap, registries, reference mocks | ds-1 |
| sh-2 | SH-2 title bar, strip, + menu, side bar, panel frame | sh-1, ds-3 |
| as-1 | AS-1 settings window, General, Appearance, Keyboard, About (+ R21) | ds-3, sh-1, ai-4 |
| sh-3 | SH-3 Search, notices, problems, first steps | sh-2, as-1 |
| sh-4 | SH-4 terminal panel and window | sh-2 |
| ct-2 | CT-2 backend half (hook events) | pt-1, ai-1 |
| gp-2 | GP-2 hosts, sign-ins, keys | gp-1 |
| ch-1 | CH-1 transcript | ds-3, sh-2, pt-1, ai-1 |
| ch-4 | CH-4 header, menu, manual archive (R29: no terminal, no automatic archive) | ch-1, sh-4, as-1, pt-1 |
| ch-2 | CH-2 cards, records, plan | ch-1 |
| ch-3 | CH-3 composer, pickers, queue, New chat | ch-1, as-2 |
| ai-2 | AI-2 Agents panel | ai-1, sh-2, ch-1 |
| ai-3 | AI-3 Inbox and marks | ai-2 |
| gt-2 | GT-2 Changes panel and Git tab | gt-1a, sh-2 |
| gt-3 | GT-3 network, clone, pull requests | gt-1b, gp-2, gt-2 |
| gt-4 | GT-4 diff, blame, history, conflicts | gt-1b, gt-2, fe-1 |
| gp-3 | GP-3 Settings, Git profiles and commit picker | gp-1, as-1, gt-2 |
| gp-4 | GP-4 Settings, Projects cards (and the row "Browser profile", R27) | gp-1, as-4, sh-4 |
| fe-1 | FE-1 cleanup, file tab, editor | ds-3, sh-2 |
| fe-2 | FE-2 Files panel and find in files | fe-1 |
| fe-3 | FE-3 saving, drafts, Diff and Blame hosts | fe-1, gt-4, ai-4 |
| fe-4 | FE-4 viewers and language servers | fe-1, as-4 |
| as-2 | AS-2 AI accounts | as-1, sh-2, pt-1 |
| as-3 | AS-3 Continue in another account | as-2, ch-1 |
| as-4 | AS-4 Projects page, Editor and terminal page | as-1 |
| ct-1 | CT-1 Context panel and CT-2 UI half | ds-3, sh-2, ai-1, ct-2, pt-1 |
| ct-3 | CT-3 settings writer and Permissions | as-1, pt-1 |
| ct-4 | CT-4 Settings, Tools and Add | ct-3, as-2, fe-3 |
| bp-1 | BP-1 browser profiles (R27), own run beside the program | br-1 |
| br-2 | BR-2 engine functions | br-1, sh-1 |
| br-3 | BR-3 the pane's face (identity menu of `browser.md` 0.1; merge task/bp-1 first if it has not landed) | ds-3, sh-2, br-2, bp-1 |
| br-4 | BR-4 beside the chat, settings (with the section "Browser profiles"), focus | br-3, as-1, gp-3 |
| ds-4 | DS-4 sweep and lock | all of the above |

After ds-4: quality rounds over the whole app (every reference screen in both themes against its picture, live flows with the fakes, adversarial code review per crate and area, performance, accessibility), fixes, docs, STATUS. The QA packages and their acceptance: [quality.md](quality.md).
