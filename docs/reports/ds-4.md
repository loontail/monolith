# DS-4: design system, sweep and lock (report)

Date: 2026-11-27. Branch `task/ds-4` from `main` 3cd361d8 (CT-1 landed), `main` 2f789431 merged. Spec: [redesign/design-system.md](../design/redesign/design-system.md) 3, 5.8, 5.9, 8 (DS-4), and the lead's three follow-ups. A review round followed (below).

## What is built

- **Deleted** (67 files): the shadcn folders `components/ui/{alert-dialog,button,dialog,dropdown-menu,kbd,popover,tabs,tooltip}` (55 files, the old dropdown `RadioGroup`/`RadioItem` among them) with `old-close.ts` and its fixture; the wrappers `IconButton`, `Mark`, `ProfileAvatar`, `ExternalLink`, `PanelEmpty` (no importer left); `components.json`; `ui-debt.json` and its test; the codemod and its test; the colour helpers' re-export in `chats.ts`; the `LoaderCircle` export; two close strings. `Tooltip.Provider` is the page's one tooltip layer only.
- **Locked:** rule B holds for every component but `components/ui` and the dev gallery. `theme.css` clears Tailwind's colours (`--color-*: initial`); `monolith/ui-tokens` asks Tailwind's design system, loaded from `app.css` (`eslint-rules/tailwind.js`), whether a word of a colour class's form builds CSS, wherever it stands: a class string or directive, a constant, a map of tones, a key of `class={{…}}` or `cn({…})` (R4). The two words of that form in the app that are no class (tailwind-merge's group `bg-color`, the Settings row `text-size`) are named in `NOT_CLASSES`. `rules.test.ts`: no lucide or bits-ui import outside `ui`, no system tooltip but a frame's name, no turning loader.
- **Tooltips:** the last 14 `title=` (chat steps, resource links, Inbox questions, the quit dialog, the usage answer, a font's code points, a remote image) are `Tip`s or `use:fullText`. Where the words say more than the element shows (a step's file link: its whole path; the live line: the whole path or command), they are a `Tip`, shown cut or not; `fullText` is for an element that holds the same words, and gives none to an element with a `Tip`.
- **Accessibility:** `ui-snapshot.mjs --a11y` runs axe-core 4.14.0 (pinned devDependency, MPL-2.0) with all its rules (colour contrast not under forced colours) and fails a scene on serious or critical findings. Fixed for it: `TabClose`, a tab's close mark that is no control in a control (Delete closes, `aria-keyshortcuts`); Git file lists are grids whose rows hold their buttons in cells (`FileRow grid`); `scrollStop` makes every region that scrolls a tab stop while it overflows (dialog body, `DiffRows`, `CodeBlock`, `DecisionBox`, the chat's read card and step output, the previews' `DataGrid`, line viewer, Markdown body and a document's wide table); `Menu.Failed`'s and `PickList.Failed`'s reason is an item or option that cannot be chosen and describes Try again; the history's loading, failed and "No commits yet" rows and the refs' "Nothing matches" stand under their list boxes; the JSON and archive trees hold their items only (a filter that matches nothing, the archive while it is read, the JSON tree's "Show more"); a document's list items stand in a list; a select's placeholder and a field toggle's sign are no longer outside their names; diff numbers are muted on the tints (2.3; faint was 4.42:1 on a card); a blank diff line, the editor's text box and both sides of Compare have names, and the read-only side shows the focus ring. `--focus` checks the text of an editor that cannot be edited too.
- **Bundle:** KaTeX's fonts ship as woff2 alone (`scripts/lib/woff2-only.mjs`, a Vite plugin before Vite reads KaTeX's sheet): the webview never loads the woff and ttf copies, which were 816 KB of the build.
- **Lead's follow-ups:** (1) `AccountAvatar` takes `letterGround`: the rings' teal carries its letter at 4.5:1. (2) The old dropdown parts went with the shadcn folders; BrowserProfiles left the debt list before. (3) Settings > General had no Git group: Pull (Merge, Rebase) and Fetch in the background are drawn over `git.pull` and `git.backgroundFetch` (GT-3 built their effects), found by Search by their own words; the Pull tool's tooltip follows the setting at once. Settings has Git profiles. A chat tab showed no green dot: a new result now stays while its chat is open and goes when the user leaves it, as `plus`, `changes`, `files` and `ctx` draw it (shell.md 2.5 and agents-inbox.md 2.0 say so now).
- **Dev mocks:** the reference world's billing-api has its own repository (fix/rounding ahead of main, round.ts changed, the Work profile), so `ref:tabs` draws its Git view as the picture does.
- **Docs:** design-system.md (submenu and loading parts of menus, the primitives the areas added, the state after DS-4 with the bundle's numbers and limit, R4's rule, section 3 done), ADR 0025, ui-v2.md, shell.md 2.5, agents-inbox.md 2.0, git.md 5.5.

## How it was checked

| What | Result |
|---|---|
| `check.ps1 -Fast` | 8 passed, 0 failed, 0 skipped |
| `pnpm -C apps/desktop test` | 255 files, 3090 tests pass |
| `node --test scripts/*.test.mjs` | 76 pass |
| `svelte-check`, `eslint .` | 0 problems |
| All 68 reference screens in Black and Fog (136 scenes), the gallery (`design:*`, 51), and `search-failed` (both themes), `git-graph-loading`, `git-graph-failed`, `git-unborn`, `git-filter`, `git-filter-nothing`, `chat-work-open`, `file-conflict` with `--a11y` | pass, with every `viewer-*` scene: 262 scenes after the last change, in two runs (a dev server stalled after 163; `ref:ctxm`, which did not get there once in that run, passes alone; the other 97 on `--launch=build`) |
| Every `viewer-*` scene (66, both themes, with the new `viewer-tree-nothing` and `viewer-archive-nothing`) with `--a11y` | pass. Before the review round the log, Markdown, CSV, sheet, SQLite, Parquet, document and slides scenes failed (`scrollable-region-focusable`, `aria-required-parent`); the two new ones fail without their fix (`aria-required-children`) |
| `file-conflict` with `--focus` | no hidden focus; without the ring the check reports `nothing changes div.cm-content "On disk"` |
| My screenshots beside the reference (`set`, `plus`, `changes`, `work`, `tabs`, both themes) | same but for what the specs changed (no Archive after, Browser profiles listed); in `tabs` the graph keeps a linear history in one lane (git.md 2.15, item 1), and Pull and Pop are off (no upstream, no stash), where the picture draws every tool on |
| Every preview kind in Fog (30 `viewer-*-light` scenes, `--contrast`) | nothing under 4.5:1 or 12 px; looked at |
| Frames in Fog in the running debug app (fake CLI, `MONOLITH_HOME=…\Monolith-dev\ds-4`, CDP 9301) | HTML and EPUB frames, image, document, CAD; PDF and 3D show their error states in Fog |
| Bundle: all files of `vite build` | 5,619,739 B; before DS-1 6,162,949 B (1d5b1e63, the DS-1 merge's first parent, built the same way with its own lockfile): 8.8 % smaller. Without the KaTeX change it was 6,438,823 B (+4.5 %) |
| What loads at start (static imports of the entry, the app, the root layout and the first page) | JS 2,473,543 B and CSS 93,003 B; before DS-1 2,394,569 B and 99,972 B (+2.9 % together) |
| `git grep` for the deleted names, `bits-ui` and lucide outside `ui` | empty |

## Deviations

1. **The green dot** stays on the open chat until the user leaves it, as the reference draws it; shell.md 2.5 and agents-inbox.md 2.0 were changed to say so. A result that arrives while the user looks at the chat is not marked, as before.
2. **Git file lists are grids**, not list boxes (git.md 2.13): an option cannot hold the Stage button. Rows keep the full name and `aria-selected`; the keys did not change.
3. **The tab close mark** is not a button and not in the accessibility tree; Delete closes a tab in both strips.
4. **Pictures in previews** lost their system tooltip; their `alt` stays their name.
5. The usage answer in a transcript keeps its tables: it is chat content, not a panel.
6. **The history's states** (loading, failed, "No commits yet") stand under the Commits list box, not in it: until the first commits are read the list is as high as its rows, so they are still under the first row (git.md 2.5). A failure to read more stays in view under the rows instead of after the last one.
7. **The bundle's measure:** the first report's "4.95 MB before DS-1" could not be reproduced: the same `vite build` of the commit before DS-1 gives 6.16 MB. The numbers above are of that build and of this branch, both production builds. What loads at start grew 2.9 % with the areas' functions (the design system's CSS is 7 KB smaller); the spec now records both numbers and the limit from here.

## Review round

Reviewers' findings and what became of them:

| Finding | Outcome |
|---|---|
| `PickList.Failed` is an alert inside a list box (axe critical) | fixed as `Menu.Failed` was: an option that cannot be chosen, the keys and pointer pass it, Try again `aria-describedby` it; DOM test |
| Previews' scrollers not reached by the keys (DataGrid, LinesViewer, MarkdownViewer) | fixed with `scrollStop` and `focus-inset`, also a document's wide table; every `viewer-*` scene passes `--a11y` |
| A document's list items without a list (axe critical) | fixed: each run of items is one `role="list"`, items carry `aria-level`; DOM test |
| Commits list box holds its states (axe critical) | fixed in GraphView (deviation 6) |
| R4 skipped constants, maps and object keys | fixed: every word of a colour class's form is checked, two named exceptions; rules test |
| Bundle item not met | the build is 8.8 % under before DS-1 (KaTeX's woff and ttf copies gone); numbers and limit in the spec |
| Read-only Compare side shows no focus | fixed: the ring of `focus-inset`; `--focus` now checks such editors and finds it without the fix |
| Step file link and live line lost their tooltips | fixed: a `Tip` where the words say more; tests |
| Git search words on both rows | fixed: each row its own words; test that "rebase" finds only Pull |
| shell.md 2.5 contradicts the green dot | fixed in shell.md and agents-inbox.md |
| `ref:tabs` shows no repository | fixed: billing-api has its repository in the mocks; test |
| (found on the way) The refs' "Nothing matches", the JSON tree's and the archive's states inside their trees (axe critical) | fixed; new scenes `git-filter-nothing`, `viewer-tree-nothing`, `viewer-archive-nothing` fail without the fixes |

## Follow-ups

- The Git tab's `DiffView` (38 KB) and `BlameView` (12 KB) load at start with the Git tab; loading them on their first use is the Git area's (GT) and would bring the start within 2 % of before DS-1.

## Not verified

The PDF and 3D pages over real files in Fog (the dev mocks' files are not on disk; DS-1 checked them in both themes); a real screen reader; Windows high contrast and 200 % scaling in the running app.

## Landing gate on main 2f789431

The review round's commits stood on a detached HEAD ahead of `task/ds-4` (`f5a24b9d`); the branch was moved forward to them (`d74b0a75`), nothing was rewritten. `main` 2f789431 was already merged (`git merge main`: already up to date): no conflicts, nothing uncommitted, no Rust or IPC change on the branch (`bindings.ts` as main has it), store migrations `0001` and `0003` to `0008` and the ADR numbers without a double, the old product name nowhere in the tree.

- Full `check.ps1` on `d74b0a75`: 12 passed, 0 failed, 0 skipped in 844 s (cargo-test 615 s, 2,420 Rust tests; js-test 3,090 in 255 files and the viewers' 93; script-test 76; npm-licenses with axe-core 4.14.0 (MPL-2.0); plugin-validate with claude 2.1.331). No flaky test this round.
