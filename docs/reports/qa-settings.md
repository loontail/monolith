# QA: Settings window and AI accounts (report)

Date: 2026-11-27. Branch `task/qa-settings` on `main` a9426121 (all 43 packages). Acceptance: [quality.md](../design/redesign/quality.md) section 1 and the row qa-settings; design: [accounts-settings.md](../design/redesign/accounts-settings.md).

## How it was checked

| What | Result |
|---|---|
| `ref:` `set slook skeys sai slink sproj sedit sdata`, both themes, `--against` the reference, rows and colours measured in the pictures | differences fixed or kept below; menu, Keyboard and the lists now land on the drawn pixels |
| Every scene of the area (`settings-*`, `accounts-*`, `limits-*`, `link-*`, the `ref:` sixteen; 212) with `--a11y` over a build | all pass after the fixes (one axe failure found, fixed) |
| `--contrast --focus` on the `ref:` scenes and eight state scenes in Fog; six pages at 1920 x 1080 | nothing under 4.5:1, no hidden focus, no overflow |
| Live: dev app with fake-claude (`FAKE_CLAUDE_AUTH=folder`, ports 1580/9308, data root `Monolith-dev\qa-settings`), a scratch repository | link two accounts, a taken name (any case) refused in link and rename, Check of limits (probe), sign out, sign in again from the card, remove; every switch, select and segment of General, Appearance, Editor and terminal and a rebound key changed, applied at once (theme, size, font, Plan in New chat, the new key works and the old one does not), all back after a kill and restart of the app; conflict, Replace, Reset, Undo; Esc order, outside click, focus back to the opener, Tab order menu, list, page, X; Search into rows; project rename (F2, menu), About's programs and licences. No console error, no ERROR in the log |
| `check.ps1 -Fast` (before and after the last commits) | 8 passed, 0 failed, 0 skipped |
| `pnpm -C apps/desktop test`; `node --test scripts/*.test.mjs` | 3096 vitest tests and 93 of the viewers pass; 76 pass. No Rust was changed |
| The changed scenes again over a build (`ref:` set, skeys, slook, sai in both themes, continue-in, loading, licences, shells, rows, `terminal-none-settings`) with `--a11y` | 22 of 22 |

## What was fixed

- **Menu and pages as drawn**: groups 15 px apart (14 plus the 1 px between rows, measured), Keyboard's title row 26 high (the page started 6 px low), only Black's theme picture has the strip edge, the side bar's Settings is not lit under the window.
- **Search finds every row**: each key of Keyboard, a row per language of the catalog (by its name, "Languages" beside it), About's programs and licences. Tests: every row such a page draws is indexed; the catalog's languages are. The dev mocks gained the catalog's missing languages (YAML, Lua, Typst, Zig).
- **Two rows had one id**: the terminal's Shell and the Shell language were both `shell`; Search's "powershell" and the terminal panel's link lit the language. The terminal's row is `terminal-shell`.
- **Dates**: a sign-in that lasts a year read "Signed in until Nov 24" on Nov 27; dates in another year say it ("Nov 24, 2027").
- **Licences after a restart**: the tab restored with the layout said the file was gone, and About's Open kept it so. It opens anew.
- **"Chats may continue in"**: one busy mark and one failure stood for all switches; each has its own (DOM test).
- **a11y**: a list's loading bars were inside its tablist (axe, `accounts-loading`).
- Needless exports of `accounts/*` dropped; the page-import test warms the stores first (it ran out of 30 s once in a full run); spec lines made true (menu gap, dates, index, the old worktree dialog).

## Deviations kept

1. No Codex tile, row or program (plan R12). Browser profiles in the menu and the project's Browser card (R27). No "Archive after" (R29). "Third-party licenses" (U3).
2. "Resets on Dec 4" in `ref:sai`: the scene ran on a Friday, so the mock's next Friday is seven days out; the rule of 2.5 gives the date.
3. Link: the suggested name is "Claude 3" and the field has the focus (spec 2.6); the picture shows a typed name.
4. Reset is disabled without changes (2.4); the picture draws it in `textMuted`.
5. Avatar letters 18 px at 44 (DS C7), Run's command in mono (GP-4, git-profiles.md), "Monolith 0.1.0" without the picture's tracking (AS-1), the dots icon drawn whole (the picture's are 1 px stubs).

## Leftovers

The one of this area (accounts-settings.md still named the old worktree dialog as staying) is fixed. Not this area's: the hand-off row with a limit and the chat's account chip (qa-chat), "Connect a host" (qa-changes), ProfileRing letters (DS C7, deliberate).

## Not verified

- "Open when Windows starts" live (it writes the registry's Run value; the rules ask first), "Open" of the data and log folders in Explorer, an update feed (none exists), a real CLI's `auth status` of other plans and the S4 run (the user's), an organization account live (fake-claude signs in as Max; the gate is covered by its tests).
