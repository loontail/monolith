# BR-1: browser identities by Git profile (report)

Date: 2026-11-25. Branch `task/br-1`, forked from `main` at 48c382d, `main` merged at dcfe656. Spec: [redesign/browser.md](../design/redesign/browser.md) 6.1, 6.2, 3, 8, with plan R10 and R20 (no migration). Decision: ADR 0023, amended.

## Built

- **Core:** `GitProfileId` with `is_valid()` (one rule with `ProfileId`).
- **Identity:** `Git(GitProfileId)`, `Private`, `LocalPages`, `LocalWeb`; folders `git-<id>`, `private`. `IdentityPrefs` is `keepData` only.
- **Host:** `browser/identities.rs`: port `BrowserProfiles::list` (`NoProfiles` until GP-1), `retire`, `tabs_of`, retention. `browser_status` has `stale`.
- **One at a time** (`browser/folders.rs`): what clears or removes a folder has it alone, checks included; a tab that opens, the site answers and the choice wait for it. A clear that could not delete everything is noted and finished before the identity opens again, at the exit or at the next start. `stop_identity` ends what is still being opened.
- **Search** by engine name (`ask`, `duckduckgo`, `google`, `bing`); addresses are constants and cross no IPC; with `ask` the UI asks first ("Search with") and the core refuses words. `input_kind` and its TS twin run `fixtures/browser/input-kinds.json`.
- **Removed on both sides**, with grep proof over `crates`, `apps/desktop`, `scripts`: Do Not Track, the SmartScreen and cookie questions, favicons (and `base64` in this crate), custom search, delete identity, AI-account and clean identities, "Web links of a chat", `browser.open`, `browser.download.size`. Of the AI-account identities nothing is listed, read, moved, migrated or swept; no code, IPC, word, mock or test of them is left.
- **TS, today's look:** `profiles.svelte.ts`, the identity rule of 2.4 (`defaultIdentity(host)`, `open(url, {identity})`), chip, marks, tab icons of 2.13, Settings › Browser, mocks, `ui-snapshot` scenes `browser-search`, `browser-pending`, `browser-private`, `browser-clear`.
- **Docs:** ADR 0023 (amended), ADR 0003 (T35, T37, T42), brief 9.6, design/browser.md, ide-layout.md.

## Acceptance

| Line | Evidence |
|---|---|
| Two Git profiles have separate cookies (live) | `identities_are_apart_and_wiped_at_exit`; real app: the server log has `marker=work`, `marker=personal` and none, each only where it was set |
| Old folders, their list and their move | void (R20); real app: an `acct-` folder is neither listed nor touched |
| `acct-` never opens | the wire form does not parse (real app: refused); `only_private_and_listed_profiles_open` |
| Removing a profile removes its folder | `a_removed_profile_takes_its_folder_along`, `what_a_removed_profile_leaves_goes_with_the_next_start` |
| Source scans | `every_environment_goes_through_the_guard`, `clicks_are_made_by_their_own_commands`, `logs_carry_no_addresses`, C5 scans in `store.test.ts` |

## Review findings

- Void with the removed code: every one about the move, its select, its targets and legacy folders.
- Fixed, each with a test (the select: in the mocks, with a store that refuses): folder operations at once (`two_that_delete_a_folder_never_meet`, `pages_and_answers_wait_for_a_folder_that_goes`, `quitting_waits_for_nobody_and_decides_last`; live `a_clear_has_the_folder_alone`), a stop while opening (live `stopping_an_identity_ends_what_is_being_opened`), changed choices while opening (live `choices_reach_what_is_being_opened`), Private's answers (live `private_ends_with_its_last_tab`), an unfinished clear (`what_was_cleared_goes_whatever_is_kept`), waiting words, a pick for a page that failed or ended, what is entered while the profiles are read, the "Search with" select, the long run of spaces.
- Found while finishing: a pick in the identity menu did nothing while a page was opening. It counts now (`are the last that was picked while the page opens`).

## Checked

- `scripts\check.ps1 -Fast`: all PASS. `cargo test`: monolith-browser 84 (live tests with the installed runtime, 158.0.4370.33), monolith-core 30, monolith-store 43, monolith-desktop 270. `pnpm -C apps/desktop test`: 1171 + 92.
- Real app with fake-claude on port 1540, home `Monolith-dev\br-1`, three profiles and a driver from a temporary patch (reverted), two runs with a normal exit between: cookies apart; clear while a page opens; two clears at once; an unlisted profile refused; `stale` on and off; Private empty after its last tab; after the restart only the kept profile was signed in, and not after its clear; nothing left running.
- Pictures of every changed state looked at in the black and the light theme (mocks).

## Deviations

- No new ADR (plan R23). The runtime's profile name of a Git profile is `git`, not `account` (nothing is moved).
- `NoProfiles` answers "not known", not an empty list: an unlisted profile's folder is deleted, and it must not be by a build that knows no profiles. `Retention::Remove` does that deletion.
- Done here although listed for later packages, because the change needed it: `set_choices` and SmartScreen off at run time (6.3; `stale` needs it), the settings' new shape (6.4), the "Search with" strip, `fileGone` in words (9, row 13), tab icons (2.13).
- Without an engine a single word is refused (it was looked up as a host before). `browser_set_prefs` refuses InPrivate identities. Crash-report pruning follows no link.

## Not verified

- SmartScreen really on and then off in a page: it would contact Microsoft. The rule and the read-back of "off" are tested.
- The real Git profile list, labels and marks (GP-1, GP-3), and the callers of `retire` and `tabs_of`.
- The scene `browser-file-entry` does not finish at 1280×820: the file tree draws only the rows on screen (as on `main`).
