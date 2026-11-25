# AS-2: AI accounts: linking, limits, chip and menus (report)

Date: 2026-11-25. Branch `task/as-2` on `main` (b79d66a9), with `task/as-1` and `task/sh-2` merged (not on main yet). Spec: [accounts-settings.md](../design/redesign/accounts-settings.md) 2.5, 2.6, 2.10, 2.13, 2.14, section 3 (account and policy rows), 5.6 (c5 R1-R5), 6.3-6.5. Contract: [accounts.md](../design/accounts.md).

## What is built

- **Core**: `link.rs` (one link at a time; folder marker before anything; the row in one transaction after a usable `auth status`; cancel signs out and deletes; the first `profiles_list` sweeps leftovers; `linkCleanupLater`), `profile_rename`, `profile_logout`/`profile_remove` with `stopChats`, `project.account.<id>` written only by `session_start`, `profile.limits.<id>` with `limits-changed` and `account-changed`, `profiles_limits_refresh` (a view; running chats only, once a minute), `profile_limits_check` (a click; else `usage_probe` in the account's folder). Adapter: `AccountPlan`/`PlanKind`, `usage_probe`, `stop_all`. fake-claude: `FAKE_CLAUDE_AUTH=folder`.
- **UI**: Settings › AI accounts (`AccountsPage`: list in link order, rename, sign out, remove, Program, Sign-in, Limits with Check, Organization rules), `LinkAccountDialog` (every state of 2.6), `SignInDialog`, `AccountDialogs`, `AccountChip` (chat header), `DraftAccountChip` and `AccountMenu`, `AccountSelect` (Tools). `lib/accounts`: `limits.ts` (one state for every place), `resolve.ts` (A9), `signin.ts`, `names.ts`, `when.ts`.
- **Removed** (section 3, no migration): kinds/ZDR/HIPAA, folder rules, project defaults, `ui.defaultProfile`, the contradiction line, `ContinueAccountItem`, adopting the default login (`DefaultLogin` gone; code `sharedLogin`), `profile_create`/`AddAccountDialog`, `ACCOUNT_COLORS`, policy badges, `list_profiles` IPC; the limits section of the Usage tab (Settings has them).

## How it was checked

| What | Result |
|---|---|
| Section 3 `rg` proofs over `apps/desktop/src`, `src-tauri/src`, `crates` | empty for every account and policy row; `list_profiles(` is the store's method and its callers only (the IPC is gone) |
| `ref:sai`, `ref:slink`, `ref:acc`, `ref:new` in both themes beside the reference | the same but for deviations 1-2; sizes pass |
| 88 state scenes (`accounts-*`, `limits-*`, `link-*`, `chip-*`, `draft-*`, both themes) | all reach their state; five again after the merge with main; the same figure in Settings, chip, menu and draft chip (`ref:sai`, `chip-menu-light`, `draft-limit`) |
| c5 R1-R5, `limits`, `resolve` (a signed-out account stays chosen), `signin`, `names`, the `link` store (cancel at each step leaves nothing), the account dialogs (chats stop only with "Yes"), the draft's pick (ends with its project or chat), `i18n/used` | pass |
| `pnpm -C apps/desktop test` after the merges | 2012 vitest tests, 92 of the viewers (one earlier run under load had 4 timing failures in terminal, viewer and settings tests; alone and in the next full run they pass) |
| `cargo test -p monolith-desktop -p monolith-adapter-claude -p runtime-tests -p fake-claude -p monolith-store -p monolith-core` | 1171 passed, 0 failed after the merges; `link/tests.rs`: cancel at each step, a run that ended after the sign-in finished at the next start, a failed check said, one link at a time |
| `check.ps1 -Fast`; `node --test scripts/*.test.mjs` | 8 passed, 0 failed, 0 skipped; 78 passed |

## Deviations

1. Only the Claude tile in the link dialog (Codex postponed, R12).
2. The chat menu's "Continue in" group is AS-3's; `TerminalDialog`/`TerminalItem` stay in the chat menu until CH-4.
3. `get_usage` is a read with a 60 s floor per account when a view asks; a click checks at once.
4. Colours are the first free one of `identity.ts`'s eight; there is no pick.
5. The sweep of leftover links runs at the first `profiles_list`, not in the startup pass.
6. `ProfileError::DefaultProfile` is `SharedLogin`, the refusal `defaultLogin` is `sharedLogin`.
7. The draft chip's row wraps "Worktree" at 1280 px; the composer's layout is CH-3's.

## Not verified

- No dev app with fake-claude was run (the link, cancel, sweep and check paths are covered by `link/tests.rs` and `runtime-tests` against fake-claude).
- Real `auth status` and plan-usage answers of other plans than the fixtures (Team, Enterprise) are unverified.
