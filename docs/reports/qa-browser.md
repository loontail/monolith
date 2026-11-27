# QA-browser: the browser pane, its profiles, the link dialog, Settings › Browser (report)

Date: 2026-11-27. Branch `task/qa-browser` from `main` a9426121, with `main` 32c3bb3 (qa-changes) merged in after the review round. Acceptance: [quality.md](../design/redesign/quality.md) 1 and its row qa-browser; design: [browser.md](../design/redesign/browser.md), now with a section 0.2 that says what is true after this round.

## Fixed

| What | Where |
|---|---|
| A dialog or download of a page on a port read "localhost says", "195 KB from localhost": the engine dropped the port (live walk) | `windows/ask.rs` `host_of`, unit test, live tests expect the port |
| On such a page every refusal of its own host read "Pop-up window localhost" in the site popover (live walk) | `SitePopover.svelte` compares hostnames; DOM test fails without the fix |
| Failures said in the corner (an answer, Show in folder, a profile change whose row is gone) were info notices with a check mark (leftover 91); the fix was pinned by nothing (review) | the store's dependency is `failed(code, message)`, an error notice; the DOM test reads the notice's kind, `browser-remove-held` its role |
| Developer tools that did not open and a Cancel of a download that failed said nothing (review) | the store: the page's note strip; the corner's error notice unless the download ended; store tests |
| Copy address / Copy path, a picture's Copy and "Open with" said failures as info notices (review) | `workspace/external.ts` (shared with the files area), `chat/pictures.ts`: error notices; unit test |
| A host longer than the field beside the chat was cut inside a letter without an ellipsis, its path gone without a sign (review) | `AddressField.svelte`: the rest (a file's folder) gives way first, the host (name) ends in an ellipsis when it alone is too long; `browser-long-address` scene |
| In the address list beside the chat a server read "localhost:808…": the label lost a fraction of a pixel while its project shrank (review) | `PickListItem` (design system, API kept): what follows the label has only the room it leaves; `browser-list-narrow` scene, gallery scenes rerun |
| Every Forget of the site popover was "Forget"; each download had "Close", "Cancel", "Show in folder" like the others (review) | named by rule and file ("Forget: Camera, localhost:5173", "Close: trace.zip"), tooltips unchanged; `Strip` (design system) takes an optional `closeLabel`; DOM tests |
| The profile name's three errors ended with a full stop (browser.md 5.4, review) | words, DOM test, scene |
| `0x800700AA` (ERROR_BUSY) at an environment's start, an open right after a stop under load, was an unknown OS error (BR-2, BR-3 follow-up) | `com.rs`: `browserFolderInUse`, with Try again |
| axe (serious): the zoom value button showed "125%" and was named "Reset zoom" | `MenuStepper` (design system, API kept): "125%, Reset zoom" |
| The address field and the Find field showed no focus to the focus check (leftover 63) | the field's edge follows `:focus` in CSS; Find is `Input bare="line"` |
| A browser tab's amber dot stood in the 15 px icon column: its title 3 px right of weba/webd/webx/weby | `shell/Tab.svelte`: a mark has the chat's 12 px column |
| webu drew a focus ring on Open here; webp, webm, webi, webn a hover on their trigger (leftover 62, review) | the scenes reach the state as a mouse user does |
| Mock pages of webi/webl differed by 2-8 px from the pictures | `dev/mocks/browser.ts`: inline breadcrumb, bars 2.1 px a point |
| "Some files are still held…" was not the spec's sentence | words, DOM test and scene |
| `answers_that_cannot_be_read_are_not_lost` failed with OS error 32 when a scanner read the fresh file (leftover 19) | the test waits for the file up to 5 s |

## Checked

| What | Result |
|---|---|
| `ref:` and `ref-light:` web0 webq web webs webi webp webm weba webd webx weby webl webn webe webu sweb slink tabs, `--against` the reference, `--a11y --focus --contrast` | all pass their sizes and checks; each looked at beside its picture with a pixel diff, both themes |
| `browser-*` (46), `beside`, `beside-narrow`, `design:*` (51) with `--a11y --focus` | pass, no axe finding (browser-holes failed axe before the stepper fix; design:diff-400 once had a 17 ms frame under the shared machine's load, then 13.6 ms) |
| 900 x 560 and 1920 x 1080: a page with a question, beside the chat, Settings › Browser and Browser profiles | no overflow, clipping or overlap |
| Dev app with CDP (fake-claude, `Monolith-dev\qa-browser`, Vite 1570, CDP 9307) | `live-browser-profiles`, `live-browser-settings` pass; the guard page lists both reasons; no console message but Vite's, no ERROR line |
| Dev app without CDP, real WebView2 158, a local site of the scratch folder; driven by UI Automation and window-posted keys (no global input) | see below |
| `cargo test -p monolith-browser` (live tests included); `-p monolith-desktop --lib browser::` | 115 pass, 3 ignored; 69 pass, 1 ignored |
| `pnpm -C apps/desktop test`; `node --test scripts/ui-scenes.test.mjs scripts/ui-rules.test.mjs`; `check.ps1 -Fast` on the last code commit | 3099 + 93 pass; 25 pass; all PASS |

Live with the real engine: a blank tab lists `localhost:8765 proj` (a server whose command line names the project) and the server saw nothing before the click; the page opens from the row and from the address; Find counts "1 of 3", wraps both ways, says "No results", Esc closes it; More opens through a hole with clear rounded corners, and Larger from it zooms the page to 110 %; alert, confirm (Cancel reached the page as false), prompt (typed answer reached the page); camera with Remember + Block is listed under Blocked with Forget; file.zip and setup.exe ("It can run a program…") wait and cancel, nothing saved; a popup opened by the user is a tab; a hostile page's scripted popups are refused (blocked mark, "Pop-up window"), its alert storm comes one at a time and Mute ends it; a 300,000-row page leaves the app responsive; an HTML file of the project opens offline with "Wants to load from" its two hosts; tauri's rebuild restarts left no ERROR line.

## Deviations kept

1. Browser profiles are filled circles with one letter and the identity menu ends with "Manage profiles"; "Stay signed in" is the card of Settings › Browser profiles (plan R27, browser.md 0.1).
2. Over a live page a popover or menu has no shadow (browser.md 2.0 rule 3); the pictures draw one.
3. `slink` has no Codex tile (R12); its suggested name is the first free of the spec's list ("Claude 3"), the picture has "Claude Side".
4. Beside the page the composer's chips show icons only (chat.md 2.21), the `webs` picture draws their names.
5. Icon shapes are the design system's lucide set (design-system.md 2.9), not the reference's own paths.
6. The link dialog's address box is 36.6 px, the picture's 37 (within 1 px).

## Not verified

- Menus and popovers over a live page while the window is not in front: they close on the window's blur, as native ones do, so a walk without taking the foreground could not switch profiles by the menu, press Forget, Allow these sites or zoom twice. Covered by the mocks, DOM tests and BR-3's live run; profiles kept apart by `identities_are_apart_and_wiped_at_exit`.
- Focus theft by a hostile page (a script that calls `focus()` on its input and `window.focus()` every 200 ms while the user types in the composer or the address field): it needs real keyboard input into a window in front. On this shared desktop that would take the foreground from the user and type into whatever they have in front; posted keys reach their window whatever has the focus, so they cannot show theft; and the real engine does not start with CDP (the start guard). The engine forwards GotFocus/LostFocus only; the app has no guard of its own against a page taking the focus.
- With the real engine: the title bar and notifications while a page has the keyboard, the chat's keys pressed in a page, LostFocus when the app is deactivated (leftovers 61, 90, 92); the split after a restart (no signed-in fake chat); a screen reader; several monitors; Shift+F10.

## For the merge

`ui/PickListItem.svelte` is also changed on `task/qa-core-b` (`visibleText` on the same lines): the merge keeps both.

## Integration

`main` 9a10c678 (STATUS after qa-changes) merged in without conflicts; no IPC type, migration or ADR number changed.

The first full gate (on b981bd6f, main 32c3bb3) failed only `cargo-test`, with the CPU of the shared machine at 100 %:

- Fixed: `git_profiles::host_tests::publish_makes_the_repository_on_the_profiles_host_and_pushes_there` and `publish_pushes_with_the_profiles_sign_in_at_the_new_address` (`noCredentialManager`). `app_asks_the_fixture` gave the app's own identities the stand-in programs with `Instant::now()`; once a test took longer than `TOOLS_KEPT` (60 s), the app looked again without stand-ins and found this computer's real Credential Manager. With the instant set 61 s back the publish test fails at once; the fixture now keeps them as found an hour from now, and the 20 host tests pass.
- Load flakes, recorded and not changed: `git::tests::undo::every_operation_is_taken_back_to_the_byte_and_done_again` (`git.pushed` ran over its 2 s limit, which counts as pushed: "this commit is already pushed"), `git::tests::writes::a_cancelled_commit_leaves_anothers_lock_and_a_free_checkout` (the hook did not begin within 20 s) and `git::tests::watching::every_checkout_of_a_project_is_heard_of` (no list within 15 s). Each passed alone three times out of three (the undo test takes over 60 s alone on this machine).

The closing gate on fd321bcd (the fixture's fix with `main` 9a10c678) was stopped before it ended; qa-perf (`main` 6b69fcf7) is not in this branch. The merge train (`task/qa-train`) brings both together and runs the gate on the merged tree.
