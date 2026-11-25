# BR-1: browser identities by Git profile (report)

Date: 2026-11-25. Branch `task/br-1`, forked from `main` at 48c382d, `main` merged at 50c3324 (DS-1, AI-4 and PT-1 in it). Spec: [redesign/browser.md](../design/redesign/browser.md) 6.1, 6.2, 3, 8, with plan R10 and R20 (no migration). Decision: ADR 0023, amended.

## Built

- **Core:** `GitProfileId` with `is_valid()` (one rule with `ProfileId`).
- **Identity:** `Git(GitProfileId)`, `Private`, `LocalPages`, `LocalWeb`; folders `git-<id>`, `private`. `IdentityPrefs` is `keepData` only.
- **Host:** `browser/identities.rs`: port `BrowserProfiles::list` (`NoProfiles` until GP-1), `retire`, `tabs_of`, retention. `browser_status` has `stale`.
- **One at a time** (`browser/folders.rs`): what clears or removes a folder has it alone, checks included; a tab that opens, the site answers and the choice wait for it. `stop_identity` ends what is still being opened.
- **What has to go:** a clear is noted before anything is waited for, and finished before the identity opens again, at the exit or at the next start, with or without the database; so is what a start could not delete. The exit looks at every identity folder, opened in this run or not.
- **Until its first page answers** (`Page.address`, `Page.goal`, `Page.draft`): the bar, the title, a pick, Reload and a tab opened again know where the tab is going; a blank page that another page could write on has no address.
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
- Second round, each with a test that fails without the fix: a first page that has not answered (`a page that has not answered yet`; the engine's side in the live test `a_page_that_does_not_answer_yet_loads`), edited words on a blank tab (`sends from a blank tab what its address bar shows, and nothing else`), an engine tab left behind (`opened twice leaves nothing open that nobody shows`), a clear that is cut off (`a_clear_that_is_cut_off_is_done`) or finds a full disk (`clearing_needs_no_database`), leftovers of an earlier run (`no_page_opens_on_what_an_earlier_run_left`), the exit of what was not opened (`the_exit_looks_after_what_was_not_opened`), site answers that cannot be read (`answers_that_cannot_be_read_are_not_lost`).
- Found with it: Stop, and another address while one loads, ended in "The site did not answer" over the page that was there; Reload of a first page that was stopped loaded `about:blank`; "Open in system browser" answered a typed address without a scheme with an error (it is not offered then); an ended or failed page had a mark of its connection.

## Checked

- `scripts\check.ps1 -Fast`: all PASS. `cargo test`: monolith-browser 85 (live tests with the installed runtime, 158.0.4370.33), monolith-core 34, monolith-store 40, monolith-desktop 330. `pnpm -C apps/desktop test`: 1327 + 92.
- Real app with fake-claude on port 1540, home `Monolith-dev\br-1`, three profiles and a driver from a temporary patch (reverted), two runs with a normal exit between: cookies apart; clear while a page opens; two clears at once; an unlisted profile refused; `stale` on and off; Private empty after its last tab; after the restart only the kept profile was signed in, and not after its clear; nothing left running.
- Real app again after the second round (port 1550, two profiles from a temporary patch, reverted): two profiles kept, one switched off, none opened, a normal exit: only the other one's data was left.
- Pictures of every changed state looked at in the black and the light theme (mocks; `browser-silent` is a site that does not answer).

## Deviations

- No new ADR (plan R23). The runtime's profile name of a Git profile is `git`, not `account` (nothing is moved).
- `NoProfiles` answers "not known", not an empty list: an unlisted profile's folder is deleted, and it must not be by a build that knows no profiles. `Retention::Remove` does that deletion.
- Done here although listed for later packages, because the change needed it: `set_choices` and SmartScreen off at run time (6.3; `stale` needs it), the settings' new shape (6.4), the "Search with" strip, `fileGone` in words (9, row 13), tab icons (2.13).
- One notice the spec does not name: "The answer could not be stored. It counts until Monolith closes." (`browserNotStored`); nothing else says that an answer is not kept.
- Without an engine a single word is refused (it was looked up as a host before). `browser_set_prefs` refuses InPrivate identities. Crash-report pruning follows no link.

## Not verified

- SmartScreen really on and then off in a page: it would contact Microsoft. The rule and the read-back of "off" are tested.
- The real Git profile list, labels and marks (GP-1, GP-3), and the callers of `retire` and `tabs_of`.
- The scene `browser-file-entry` does not finish at 1280×820: the file tree draws only the rows on screen (as on `main`).
