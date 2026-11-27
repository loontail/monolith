# QA-CONTEXT Context panel, Tools, Permissions

Branch `task/qa-context` from main a9426121 (main did not move). Acceptance: [quality.md](../design/redesign/quality.md) section 1 and the row qa-context; design: [context-tools.md](../design/redesign/context-tools.md).

## What was checked

- **Reference.** `ref:ctx ctxm ctxe ctxu ctxl stools sperm` in both themes over Vite (`--against`, `--a11y`, `--contrast`), each looked at beside its picture and its difference image; sizes pass. The window at 900 x 560 and 1920 x 1080 (`ref:ctx`, `ref:stools`, `ref:sperm`, `ref:ctxl`, Add and the sign-in console): no overflow, clipping or overlap.
- **States.** The area's 126 other scenes (`ctx-*`, `stools-*`, `sperm-*`, `settings-tools`, `settings-narrow-permissions`) with `--a11y --contrast --focus`: no text under 12 px, no low contrast, no hidden focus; the one axe finding is fixed (below). Three scenes failed only for `ERR_INSUFFICIENT_RESOURCES` of the dev server under load and passed when run again.
- **Live.** Dev app with fake-claude (`FAKE_CLAUDE_SETTINGS_LAYERS`, `_SETTINGS_RULES`, `_MCP=mixed`, `_EXTENSIONS=rich`; ports 1560, 9306; data root `qa-context`; a throwaway Git project under the scratch folder): account linked, project trusted, chat started; Loaded, Usage, Log; a skill, a hook, an account server and a plugin switched off and on (each wrote exactly its key: `skillOverrides` in `settings.local.json`, the hook parked and put back byte for byte, `deniedMcpServers`, `enabledPlugins` through the CLI); the next message restarted the chat with one notice and the server off; a rule removed (one line) and undone (byte for byte); a hook added from Add and removed from its menu; a skill created and opened in the editor; Compact sent `/compact the resize fix`; `hookrun` filled Hooks and Log (blocked run attributed to `check-path.ps1`, its Why masked). The app was killed and started again: switches, parked hook, choices and the Log were as before, no trust question after Monolith's own changes. No ERROR or WARN line beyond the dev notes in the app's log, no console error.
- **Code.** The area's frontend and the writer, tools and rules paths of the adapter and the desktop read for dead code, half-wired controls and wrong writes; an unused-export scan over the area.
- **Review round.** The findings of the fresh review were checked against the code and the pictures, all fixed (below). The area's 129 scenes again with `--a11y --focus --contrast --against`, the 80 design gallery and link-dialog scenes (the steady dialog; not the timing scene `design:diff-400`), and `stools-add-steady`: all pass; ctxe and stools measured against the reference html.
- **Gate.** `check.ps1 -Fast` 8 PASS; `cargo test -p monolith-adapter-claude -p monolith-desktop` all passed (419 and 686 in the libraries); `pnpm -C apps/desktop test` 3,094 and the viewers' 93 passed.

## Fixed

| What | Commit |
|---|---|
| Add, Hook wrote a compact one-line handler with sorted keys into a pretty file; an edited command rewrote the whole handler that way. Now the file's own manner, `type` first; an edit changes the differing values only (adapter, desktop, tests) | 505704b3 |
| Add, Plugin's plan: a scrolling command line the keys could not reach (axe `scrollable-region-focusable`): a code block's line grows inside an inline `<code>`. `CodeBlock` takes `textScrollStop`, which follows its text once a frame; `scrollStop` of long lists is as before (shared primitive, API unchanged; the 51 design gallery scenes run: 50 pass, `design:diff-400` is over 16 ms on the loaded dev server with main's code too, 15.8 to 18.1 ms, and 14.8 to 15.6 ms alone with this branch) | d943197b, c913ec56, 0f75dcda |
| Permissions stood its groups 6 px lower than drawn: every settings page with actions kept a 32 px title row. `SettingsPage actionsSize` (default 26 px, Tools 32 px); Keyboard now matches `skeys` too. In the merge train qa-ds's same fix (`actionSize`, `data-page-head`) stands for it | 705a716e |
| `ref:ctx`, `ctxm`, `ctxe`, `ctxl` captured before the settings files were read over a dev server (hooks named after their runs, no "deploy") | e1ce01d0 |
| Dead code: `serverTone`, `statusKey`, `skillKey`, `pluginKey`, `missingInputs`, 16 `extensions.*` words; the dictionary usage test now covers Tools, Permissions and the source words | eba450e2 |
| The Log repeated the restarts the conversation shows (`toolsRestart`, `bypassRestart`) as notice rows (spec 2.6) | 9fd45bc6 |
| The spec says what CT-1 to CT-4 built differently (context-tools.md 7.2) | 294bc8f5 |
| Review: Context never read the settings files again after Tools or Permissions wrote them (Settings stands over the window, which keeps the focus). It listens to `tools-changed` for the shown chat's account and project; a read asked for during a read follows it; the false 7.2 clause is gone | 0b96f23d |
| Review: Add was centred again at each change of its height (segments jumped 60 to 90 px). Add is `steady`; the DS steady dialog now rises only as far as content that no longer fits needs, never goes down (shared primitive, API unchanged; `stools-add-steady` checks it) | ca96dc07, f99a4f74 |
| Review: a detail near the panel's bottom opened out of sight; "Show all" (skills, a server's tools) dropped the focus on the page | 5904b6b3 |
| Review: the once-a-frame test of `textScrollStop` could not fail; a server's "none" was sans; the account select's name was 500 and 7 px apart (AS's `AccountSelect`, used by Tools and Permissions only; in the merge train it is qa-ds's `Select` with a `mark`, which draws the same 400 and 8 px) | 24f2405a, b0b708a2, 160e1880, 06f153e9 |

## Deviations kept

- Skills by name inside a source (picture: `pdf` before `code-review`), rules by scope then file order (picture: atlas first): spec 2.1, 2.9.
- Mock paths use `<user>` where the picture says `me` (CLAUDE.md placeholder rule); the mock clock reads 18:21 where the picture says 19:40 (CT-1).
- The row menu's ellipsis is Lucide's (2.5 px dots, picture 1.5 px): a DS icon, for QA-DS.
- Settings lists "Browser profiles" (R27); the Log shows init's plugin errors (spec 2.6), which the `ctxl` picture leaves out.
- The Compact dialog puts the focus in its "Focus on" field (a form), not on Cancel: written into 7.2.

## Leftovers

- Compact now, Session details, Copy session id without an entry point (CT-1 not landed): done, they are the Usage tab's "Compact now" and the Session group.
- No live run with fake-claude, `stools-*` not captured after FE-3's merge: done in this round.
- Spikes S3 to S5 (hot reload of overrides, command folders, `plugin --scope local`): rejected here, they need the real CLI, which a QA agent may not run; still on the user's list.

## Not verified

- The real CLI (S1 to S5); a managed policy on a real machine.
- Live: "In a console" of a failed sign-in (DOM tests only), Check of an account without known servers, Remove of a skill (it goes to the user's Recycle Bin), plugin versions (the fake's plugins have no folder). The fake's structured chat runs no tool hooks from the settings files: hook rows came from its `hookrun` scenario.
