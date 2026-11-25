# BP-1: browser profiles of their own (report)

Date: 2026-11-25. Branch `task/bp-1`, from `main` 315c1a8, `main` merged up to 41dbeb4 (SH-1, CT-2, GT-1a). Spec: [redesign/browser.md](../design/redesign/browser.md) 0.1 (wins), 2.4, 2.11, 2.13, 6.1-6.3; plan R27, R20. Replaces BR-1's identities by Git profile. Decision: ADR 0023, amended (no new ADR, R23).

## Built

- **Core and store:** `BrowserProfileId` (the folder rule), `monolith-core/browser_profile.rs` (name 1-40, trimmed, nothing hidden, unique without case; colours = `RING_COLORS`; "Default"), table `browser_profiles` (`0007_browser_profiles.sql`, the lead renumbers), the project's choice as `browser.projectProfile.<id>`, gone with the project and with the profile in the same transaction; the last one stays.
- **Identity:** `Identity::Profile`, wire `{kind:"profile",id}`, folder `profile-<id>`, runtime profile name `profile`. `IdentityPrefs`, `browser_set_prefs`, the `browser.identity.*` rows, `NoProfiles`, `tabs_of`, `profiles.svelte.ts` and every Git-profile word of the pane are gone (R20: nothing of `git-<id>` is read).
- **Host (`browser/profiles.rs`):** the store is the `BrowserProfiles` port (tests have their own). Commands, each a `BrowserClick`, in the ACL: `browser_profile_create`, `_update` (label, colour, `keepData`), `_reorder`, `_remove` (off the list, every window told, then `retire`: tabs, browser, folder), `browser_set_project_profile`; `browser_project_profiles` reads. `browser_status.profiles` (null: not known, only Private opens, folders left alone). Event `browser-profiles-changed`. An empty list gets "Default" at start; error codes `profileGone`, `profileLast`, `profileLabel`, `profileLabelTaken`.
- **New tab:** asked for (a popup keeps its opener's), the project's choice, last used, first, Private; no host rule. `browser.open(url, { project })`.
- **UI, today's look:** `BrowserProfileMark` (filled circle, first letter, 18/20/24) and `ColorDots` in `components/ui`; identity menu with the profiles, Private, "Manage profiles"; Settings › Browser: the list (handle on hover and arrows, mark, name, "Default", "Stay signed in" with its tooltip, menu Edit / Clear data… / Remove…, edit in place, "Add profile", both questions) and "Allowed to sites" over all profiles. Mocks (`browser-first`, `browser-none`), gallery rows, `sizes.mjs`, scenes `browser-profiles*`, `browser-manage`, `browser-clear`, `ref:webp` (with `ref` the atlas project's pages open as Work).
- **Docs:** ADR 0023, ADR 0003 (T37), brief 9.6, `docs/design/browser.md` (new "Profiles").

## Checked

| What | Result |
|---|---|
| `check.ps1 -Fast` after the last merge | 8 passed, 0 failed |
| `cargo test` core, store, browser (live engine 158), desktop | 36, 48, 87, 426 pass |
| `pnpm -C apps/desktop test`; `node --test scripts/*.test.mjs` | 1793 + 92; 72 pass |
| Two profiles keep separate cookies (live, temporary driver, reverted) | server log: `marker=work` only to Work, `marker=home` only to Home, none to Default and Private |
| Removed with its pages open | tabs closed, folder gone (components too), opening it `profileGone`, others' tabs stay |
| Taken off, then the app aborted | next start: `removed=1`, kept Work signed in, Default wiped; the last one refused |
| Made, renamed, ordered, removed by a command, list open in Settings (real app, CDP 9313) | the list followed each change by the event; refusals as above; project choice set, refused for a gone profile or project, gone with the profile |
| Pictures, Black and Fog | every changed state looked at; no text under 12 px; letters 4.5:1 |

## Deviations

1. Settings: the list stands in Settings › Browser (spec: until BR-4), with "Allowed to sites" of 2.11 instead of the per-identity unfolding; the menu is today's dropdown (BR-3 draws 2.4).
2. The rings' teal (#12877d) carries white letters at 4.39:1: `letterGround` darkens it under the letter (to 4.5) instead of a dark letter.
3. `BrowserProfiles.svelte` uses the old dropdown and alert dialog until DS-3's `Menu` and `ConfirmDialog` land: it is in `ui-debt.json`; `BrowserSettings.svelte` left it.
4. The port also changes, orders and removes (not only lists); a removal in the store is idempotent like the crate's others.
5. Choosing a colour is new (`ColorDots`); accounts and Git profiles are given theirs.
6. The picture's `webp` shows rings; R27 makes browser profiles filled circles.

## Not verified

- A second real window (the app has one): the event was seen by the same window and by two stores in a test.
- Drag in the real app (the scene drags with the mouse in the mocks).
- GP-4's project row, BR-3's menu face, BR-4's own section.
