# BR-1: browser identities by Git profile (report)

Date: 2026-11-25. Branch `task/br-1`, forked from `main` at 48c382d, `main` merged at cf29ba1 (docs only). Spec: [redesign/browser.md](../design/redesign/browser.md) 6.1, 6.2, 3, 8. Decision: ADR 0023, amended.

## Built

- **Core, store:** `GitProfileId` with `is_valid()` (one rule with `ProfileId`); `Store::setting_keys(prefix)`.
- **Identity:** `Git(GitProfileId)`, `Private`, `LocalPages`, `LocalWeb`; folders `git-<id>`, `private`. The runtime's profile name of a Git profile stays `account`, so moved cookies stay readable. `IdentityPrefs` is `keepData` only.
- **Host:** `browser/identities.rs`: port `BrowserProfiles::list`, `NoProfiles` until GP-1, `retire`, `tabs_of`, retention, legacy identities with `browser_legacy_move` and `browser_legacy_delete` (each a `BrowserClick`). `browser_status` has `legacy` and `stale`.
- **The start's clean-up**, before any tab: `clean` and what was not kept of an account go with their rows; a kept `acct-` folder stays, opens nothing, is listed, until a click moves it (one rename, all or nothing) or deletes it; `browser.settings` is rewritten in its new form; without the database all but `clean` is left alone.
- **Search** by engine name (`ask`, `duckduckgo`, `google`, `bing`); addresses are constants and cross no IPC; with `ask` the UI asks first ("Search with") and the core refuses words. `input_kind` and its TS twin run `fixtures/browser/input-kinds.json`.
- **Removed on both sides**, with grep proof over `crates`, `apps/desktop`, `scripts`: Do Not Track, the SmartScreen and cookie questions, favicons (and the `base64` dependency), custom search, delete identity, AI-account and clean identities, "Web links of a chat", `browser.open`, `browser.download.size`. The old names remain only in tests that read old rows.
- **TS, today's look:** `profiles.svelte.ts`, the identity rule of 2.4 (`defaultIdentity(host)`, `open(url, {identity})`), chip, marks, tab icons of 2.13, Settings › Browser with "Stay signed in" and "From an AI account", mocks, `ui-snapshot` scenes `browser-search`, `browser-private`, `browser-legacy`.
- **Docs:** ADR 0023 (amended), ADR 0003 (T35, T37, T42), brief 9.6, design/browser.md, ide-layout.md.

## Acceptance

| Line | Evidence |
|---|---|
| Two Git profiles have separate cookies (live) | `identities_are_apart_and_wiped_at_exit`; real app: the server log has `/work cookie=old_marker=…`, `/personal` and `/private` without a cookie |
| Unkept folder and `clean` gone after a start | `what_earlier_versions_left_is_cleared_up_at_the_start`, `old_identities_go_unless_their_account_was_kept`; real app with seeded old data |
| A kept one is listed and moves with its cookies | live `kept_sign_ins_move_to_a_profile` (the profile's page is open when it moves; opened again in the same run it has the old cookie and storage, not its own); a folder written by the code before this branch (temporary test); real app: "Move to Work" through Settings, the server got the old cookie, `sites.json` moved |
| `acct-` never opens | `old_identities_are_not_identities`, `only_private_and_listed_profiles_open`; real app: the old wire forms are refused |
| Removing a profile removes its folder | `a_removed_profile_takes_its_folder_along`, `what_a_removed_profile_leaves_goes_with_the_next_start` |
| Source scans | `every_environment_goes_through_the_guard`, `clicks_are_made_by_their_own_commands`, `logs_carry_no_addresses`, C5 scans in `store.test.ts` |

## Checked

- `scripts\check.ps1 -Fast`: 8 passed, 0 failed, 0 skipped.
- `cargo test`: monolith-browser 84 passed (live tests with the installed runtime included; 76 before the branch), monolith-core 30, monolith-store 43, monolith-desktop 270.
- `pnpm -C apps/desktop test`: 1096 + 92 passed. `node --test scripts/*.test.mjs`: 41 passed. `git grep -i` for the old product name: empty.
- Real app with fake-claude on port 1540, home `Monolith-dev\br-1`. The engine itself, the move and the cookies: with two profiles from a temporary patch (reverted). The last code, with CDP, so that the start guard refuses the engine: only Private offered, `git-` folders left alone at start and exit, words ask, the guard's refusal in words.
- Pictures of every changed state looked at in the black and the light theme (mocks).

## Deviations

- No new ADR (plan R23).
- `NoProfiles` answers "not known", not an empty list: an unlisted profile's folder is deleted, so an older build on newer data would delete them. New `Retention::Remove` does that deletion.
- `identityHasData` looks at browsing data (`holds_data`), not at the engine folder: a cleared profile keeps the runtime's components there.
- Done here although listed for later packages, because the change needed it: `set_choices` and SmartScreen off at run time (6.3; `stale` needs it), the settings' new shape without `linksInPane` (6.4), the "Search with" strip, `fileGone` in words (9, row 13), tab icons (2.13).
- Without an engine a single word is refused (it was looked up as a host before). `browser_set_prefs` refuses InPrivate identities. A typed address waits for the settings and the profiles. Crash-report pruning follows no link.

## Not verified

- SmartScreen really on and then off in a page: it would contact Microsoft. The rule and the read-back of "off" are tested.
- The real Git profile list, labels and marks (GP-1, GP-3), and the callers of `retire` and `tabs_of`.
