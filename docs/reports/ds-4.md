# DS-4: design system, sweep and lock (report)

Date: 2026-11-27. Branch `task/ds-4` from `main` 3cd361d8 (CT-1 landed), `main` 2f789431 merged. Spec: [redesign/design-system.md](../design/redesign/design-system.md) 3, 5.8, 5.9, 8 (DS-4), and the lead's three follow-ups.

## What is built

- **Deleted** (67 files): the shadcn folders `components/ui/{alert-dialog,button,dialog,dropdown-menu,kbd,popover,tabs,tooltip}` (55 files, the old dropdown `RadioGroup`/`RadioItem` among them) with `old-close.ts` and its fixture; the wrappers `IconButton`, `Mark`, `ProfileAvatar`, `ExternalLink`, `PanelEmpty` (no importer left); `components.json`; `ui-debt.json` and its test; the codemod and its test; the colour helpers' re-export in `chats.ts`; the `LoaderCircle` export; two close strings. `Tooltip.Provider` is the page's one tooltip layer only.
- **Locked:** rule B holds for every component but `components/ui` and the dev gallery. `theme.css` clears Tailwind's colours (`--color-*: initial`); `monolith/ui-tokens` asks Tailwind's design system, loaded from `app.css` (`eslint-rules/tailwind.js`), whether a colour class in a class string or `class:` directive builds CSS (R4). `rules.test.ts`: no lucide or bits-ui import outside `ui`, no system tooltip but a frame's name, no turning loader.
- **Tooltips:** the last 14 `title=` (chat steps, resource links, Inbox questions, the quit dialog, the usage answer, a font's code points, a remote image) are `Tip`s or `use:fullText`.
- **Accessibility:** `ui-snapshot.mjs --a11y` runs axe-core 4.14.0 (pinned devDependency, MPL-2.0) with all its rules (colour contrast not under forced colours) and fails a scene on serious or critical findings. Fixed for it: `TabClose`, a tab's close mark that is no control in a control (Delete closes, `aria-keyshortcuts`); Git file lists are grids whose rows hold their buttons in cells (`FileRow grid`); `scrollStop` makes every region that scrolls a tab stop while it overflows (dialog body, `DiffRows`, `CodeBlock`, `DecisionBox`, the chat's read card and step output); `Menu.Failed`'s reason is a menu item; a select's placeholder and a field toggle's sign are no longer outside their names; diff numbers are muted on the tints (2.3; faint was 4.42:1 on a card); a blank diff line, the editor's text box and both sides of Compare have names.
- **Lead's follow-ups:** (1) `AccountAvatar` takes `letterGround`: the rings' teal carries its letter at 4.5:1. (2) The old dropdown parts went with the shadcn folders; BrowserProfiles left the debt list before. (3) Settings > General had no Git group: Pull (Merge, Rebase) and Fetch in the background are drawn over `git.pull` and `git.backgroundFetch` (GT-3 built their effects), found by Search; the Pull tool's tooltip follows the setting at once. Settings has Git profiles. A chat tab showed no green dot: a new result now stays while its chat is open and goes when the user leaves it, as `plus`, `changes`, `files` and `ctx` draw it.
- **Docs:** design-system.md (submenu and loading parts of menus, the primitives the areas added, the state after DS-4, section 3 done), ADR 0025, ui-v2.md.

## How it was checked

| What | Result |
|---|---|
| `check.ps1 -Fast` | 8 passed, 0 failed, 0 skipped |
| `pnpm -C apps/desktop test` | 254 files, 3086 tests, and the viewers' 93, pass |
| `node --test scripts/*.test.mjs` | 73 pass |
| `svelte-check`, `eslint .` | 0 problems |
| All 68 reference screens in Black and Fog (136 scenes, `--launch=build --a11y`) | pass: axe, sizes, nothing under 12 px |
| The gallery, `design:*` (51 scenes, `--a11y`) | pass, after the fixes above |
| My screenshots beside the reference (`set`, `plus`, `changes`, `work`, `tabs`, both themes) | same but for what the specs changed (no Archive after, Browser profiles listed) |
| Every preview kind in Fog (30 `viewer-*-light` scenes, `--contrast`) | nothing under 4.5:1 or 12 px; looked at |
| Frames in Fog in the running debug app (fake CLI, `MONOLITH_HOME=…\Monolith-dev\ds-4`, CDP 9301) | HTML and EPUB frames, image, document, CAD; PDF and 3D show their error states in Fog |
| Bundle (`vite build`, all files) | 6,437,366 B; `main` 6,441,354 B (CSS 117,632 against 122,774) |
| `git grep` for the deleted names, `bits-ui` and lucide outside `ui` | empty |

## Deviations

1. **Bundle against before DS-1:** 6.44 MB against 4.95 MB (+30 %); the growth is the forty area packages' functions. DS-4 itself makes it 4 KB smaller (Tailwind's palettes are gone from the CSS).
2. **The green dot** stays on the open chat until the user leaves it (agents-inbox.md 2.0 said "finished and not opened"); a result that arrives while the user looks at the chat is not marked, as before.
3. **Git file lists are grids**, not list boxes (git.md 2.13): an option cannot hold the Stage button. Rows keep the full name and `aria-selected`; the keys did not change.
4. **The tab close mark** is not a button and not in the accessibility tree; Delete closes a tab in both strips.
5. **Pictures in previews** lost their system tooltip; their `alt` stays their name.
6. The colour check reads strings that go into a class (lists, class attributes and directives, `cn`, `tv`, `clsx`), not every string with a dash.
7. The usage answer in a transcript keeps its tables: it is chat content, not a panel.

## Not verified

The PDF and 3D pages over real files in Fog (the dev mocks' files are not on disk; DS-1 checked them in both themes); a real screen reader; Windows high contrast and 200 % scaling in the running app.
