# Redesign: design system

Area: tokens (Black and Fog), type, primitives, icons, menus, cards, dialogs, marks, motion, accessibility. Every other area builds on this one.

Date 2026-11-24, branch `rebrand` (tree of 8b2c270 plus the staged rename). Code paths are relative to `apps/desktop/src/` unless they start with `apps/`, `scripts/`, `docs/` or `crates/`. "Reference" is the design folder outside the repository (`index.html`, `tokens.json`, `icons.json`, `mock.css`, `prototype.html`, `screens/`, `html/`). Order of authority: constraints, the reference's text, its pictures, its markup. All sizes below were measured on the static markup in a headless browser (computed styles, 1440 x 900), not read off the stylesheet, because later rules of the mock override earlier ones.

Viewed for this spec: 64 of the 68 screens in Black (`ch1 ctx files git1` are the same markup as `changes limit term git`) and 18 in Fog (`work acc chd file set git dec ctxm sweb sgp term skeys slook gitd cont inbox new sai`).

---

## 1. Current state

### 1.1 Files

| File | LOC | Responsibility | Fate |
|---|---|---|---|
| `app.css` | 599 | Both palettes (`:root` light, `.dark`), Tailwind `@theme inline`, base layer, scrollbars, `.eyebrow`, terminal frame, Markdown, syntax classes, shimmer, checkerboard | Split and rewritten (5.1) |
| `app.html` | 14 | `class="dark" data-theme="dark"` fixed | Changed |
| `routes/+layout.svelte` | 13 | Loads Geist and Geist Mono (variable) | Keep |
| `lib/utils.ts` | 14 | `cn()` = clsx + plain `twMerge` | Rewritten (5.5) |
| `apps/desktop/components.json` | 16 | shadcn-svelte generator config | Remove |
| `lib/components/ui/**` | 857 (45 components in 8 families, 8 `index.ts`) | shadcn copies: alert-dialog, button, dialog, dropdown-menu, kbd, popover, tabs, tooltip | Replaced |
| `lib/components/IconButton.svelte` | 51 | Icon button + tooltip + key caps | Replaced |
| `ProfileAvatar` 26, `sidebar/AccountAvatar` 26 | 52 | Round avatar with initials; 14 px square with a 9 px letter | Replaced |
| `StateIcon` 93, `session/SessionPill` 55, `sidebar/{FailedCount,WaitingCount,WorkingCount}` 66 | 214 | Chat state in five looks | Replaced |
| `Mark.svelte` | 26 | Brand mark | Renamed `BrandMark` |
| `Shortcut` 13, `ui/kbd` 23 | 36 | Key caps, 11 px | Replaced by `Keys` |
| `SidebarItem` 41, `settings/SectionHeading` 9, `chat/panel/PanelEmpty` 13, `extensions/ChoiceSwitch` 46, `layout/PanelTabs` 81, `statusbar/StatusButton` 32 | 222 | One-off controls | Replaced |
| `Notices.svelte` 51, `stores/notices.svelte.ts` 30 | 81 | Toasts, bottom right | Look here (`NoticeCard`), place and store: shell area |
| `stores/settings.svelte.ts` | 156 | `theme`: `dark`, `light`, `system` (`ui.theme`) and others | Extended |
| `components/AppShell.svelte:108-114` | - | Effect that toggles `.dark` and `data-theme` on `<html>` after the settings load | Moved to `lib/theme.svelte.ts` |
| `components/settings/GeneralSection.svelte` | 100 | Theme swatches (hard-coded colours) | Replaced by Settings area with `ChoiceTiles` |
| `terminal/theme.ts` 77, `terminal/controller.ts:43-50` | - | xterm palette and search colours for true black only | Palette moves here, host stays with shell |
| `workspace/ansi.ts:20-37` | - | 16 ANSI colours for a dark ground, used in both themes | Uses `--ansi-*` |
| `workspace/editor/setup.ts` 330, `workspace/editor/review.ts` 343, `components/workspace/CompareView.svelte` 67 | 740 | CodeMirror theme over CSS variables | Restyled |
| `components/git/CommitGraph.svelte:245-279` | - | Eight lane colours per theme | Uses `--lane-*` |
| `components/workspace/viewers/JsonViewer.svelte:152-196` | - | Four dark-only colours | Uses `--syn-*` |
| `apps/desktop/src-viewers/{pdf/viewer,model/style,html/style}.css` | 200 | Own palettes of the viewer frames; `model/viewer.ts:34` `COLORS` | New values (2.3) |
| `chats.ts:124-150` | - | `safeColor`, `inkOn`, `initials` | Moves to `lib/identity.ts` |
| `accounts/model.ts:21-30` | - | `ACCOUNT_COLORS`, eight pastel swatches | New list (2.3) |
| `gate.svelte.ts` | 61 | `Gate` (700 ms), `clicked`, `safeFocus` | Keep; `Dialog` uses it for `settleMs`, the browser for its strips |
| `browser/pane.svelte.ts:17-31` | - | Finds overlays by `data-slot` and `role` selectors | Replaced by the registry (5.7) |
| `eslint.config.js` | 71 | No UI rules | Extended (5.8) |

Versions installed: Svelte 5.59, bits-ui 2.21, Tailwind 4.3.5, tailwind-variants 3.3, tailwind-merge 3.7, `@lucide/svelte` 1.77, tw-animate-css 1.4, eslint-plugin-svelte 3.24. No new package is needed.

### 1.2 State, IPC, tests

State: `settings.theme` (store above), `document.documentElement` `class="dark"` + `data-theme`; `viewers/frames.svelte.ts:225-243` posts `'dark' | 'light'` to every frame when `data-theme` changes (`ViewerFrames.svelte:31`, MutationObserver). IPC: `settings_get`, `settings_set` with key `ui.theme` (`apps/desktop/src-tauri/src/settings.rs`). No events.

Tests that pin looks: `stores/stores.test.ts:30-85` (theme default, parse, effective), `accounts/resolve.test.ts:288-300` (8 swatches, 30 degrees of hue from the state colours), `accounts/accounts.test.ts:83-182` (uses `ACCOUNT_COLORS[n]`), `chats.test.ts:106-124` (`initials`, `safeColor`, `inkOn` return values), `components/sidebar/state.test.ts` (`data-state` of `StateIcon`), `bypass/bypass.test.ts:343` (`lucide-shield-off`), `components/chat/branch/branch.test.ts:107` and `chat/rows/chips.test.ts:113` (`title=`), `cards/approvals.test.ts:86,465` (the word "eyebrow" in names only), `browser/model.test.ts:189` (`isCovered`). `scripts/ui-snapshot.mjs:1335` uses `[data-slot="popover-content"]`. 111 test files in all; no test asserts a colour class.

### 1.3 What the code has today (counted on the tree)

| Thing | Count |
|---|---|
| Svelte components | 328 |
| Raw `<button>` outside `components/ui` | 289 in 132 files, 69 shapes (height + radius + text size); raw form elements of any kind in 154 of 283 files |
| by folder | workspace 93, chat/rows 31, activity 24, git 23, root 21, cards 18, extensions 16, chat 11, composer 10, browser 9, layout 9, accounts 5, markdown 3, settings 3, worktrees 3, permissions 2, statusbar 2, terminal 2, usage 2, policy 1, session 1 |
| `Button` / `IconButton` | 188 in 63 files (72 outline, 49 ghost, 37 default, 13 destructive, 9 secondary, 8 computed) / 60 in 24 files (44 at 24 px, 15 at 28 px, 1 at 32 px) |
| Text sizes in px | 23 kinds, 1,358 uses; **418 uses under 12 px** (8.5, 9, 9.5, 10, 10.5, 11, 11.5) plus `.eyebrow` (11) 30 times and CodeMirror 11.5 |
| Pills (`rounded-full` with padding) | 28 declarations, 19 shapes (1.4) |
| Switches | 7 hand-made in 6 files, two sizes (36 x 20, 28 x 16) |
| Native `<select>` / checkbox / radio | 17 in 12 files / 17 in 13 / 7 in 7, plus 6 `role="radio"` in 5 files without arrow keys |
| `<input>` / `<textarea>` | 72 / 9, with at least 9 border and height recipes |
| Menus / popovers / dialogs / alert dialogs | 34 roots with 109 items / 11 / 23 / 17 |
| Spinners | `LoaderCircle` 64 in 41 files, three CSS rings, four `animate-pulse`, five CSS pulses in four components |
| Native tooltips | 247 `title=` in 132 files, 6 `Tooltip.Root` |
| Radii | 11 kinds; z-index `10 20 30 50 [60] [1] [2]`; hard-coded hex in 15 files |
| Icons | 171 lucide icons, 15 `strokeWidth` overrides |
| Diff renderers | `cards/DiffView`, `chat/rows/cards/PatchView`, `git/GitDiff`, `workspace/ReviewHunk`, plus CodeMirror `CompareView` and `review.ts` |

The reference's "244 buttons, 21 sizes, 10 pills" is confirmed and was low.

### 1.4 Pills that go (file:line)

- Meta labels 10.5-11.5 px: `accounts/AccountKindDialog:120`, `accounts/AccountsSection:151`, `cards/InteractionCard:351`, `chat/rows/SubagentBlock:104,120`, `chat/rows/ToolRow:251`, `chat/rows/cards/GitChips:16`, `chat/TrustDialog:237,258`, `composer/OptionChips:236`, `extensions/library/CatalogTab:92`, `extensions/library/MarketplacesTab:64`, `extensions/library/mcp/PlanView:84`, `permissions/PermissionsView:261`, `policy/AccountPolicyBadge:42`. Become `source` text of a row (12.5 px muted) or nothing.
- Counters: `git/RepoRow:112`, `workspace/SearchPanel:342`, `InboxButton:61`. Only the Inbox count stays (`CountBadge`).
- Composer chips 32 px round: `composer/AccountChip:49`, `composer/HomeAccountChip:44`, `composer/OptionChips:182`, `Composer:118`, `extensions/ExtensionsChip:44`, `usage/ContextRing:50`. Become `Button size="chip"` or go.
- Floating and status: `ChatView:294`, `composer/PromptBox:464`, `chat/lifecycle/GoalChip:19`, `worktrees/BranchBadge:34`, `session/SessionPill:16` (no importer).

### 1.5 Hand-made controls by file (relative to `lib/components/`; a number after a name is its count)

Raw `<button>`, 289 in 132 files:

- root (21): ChatView 3, Composer 3, AccountMenu 2, InboxButton 2, ProjectRow 2, ChatRow, ExternalLink, IconButton, Notices, SettingsDialog, Sidebar, SidebarItem, TitleBar, WindowControls
- accounts (5): AccountKindDialog 2, AccountsSection, ChecklistSwitches, TerminalDialog
- activity (24): RunningList 5, TaskRow 5, ActivityLine 4, ActivityTab 3, KeptNote 3, ChecklistSection, RunningPopover, ScheduledSection, TaskOutput
- browser (9): BrowserSettings 3, BrowserStrips 3, BrowserBar 2, IdentityChip
- cards (18): InteractionCard 9, PermissionBody 3, DiffView 2, PlanBody 2, CodeBlock, WorkflowBody
- chat (11): LineageDivider, PathLink, TodoCard; lifecycle/QueuedActions 2, lifecycle/GoalChip; panel/ChangesTab 3, panel/FoldersTab, panel/UsageTab
- chat/rows (31): SubagentBlock 3, ToolDetails 3, FetchRow 2, TurnFooter 2, UserBubble 2, AssistantText, ThinkingRow, ToolGroup, ToolRow; cards/ImageStrip 3, cards/PatchView 3, cards/PdfCard 3, cards/ReadCard 3, cards/GitChips, cards/OutputText, cards/ResourceLinks
- composer (10): PromptBox 4, OptionChips 3, AccountChip, AttachmentChips, HomeAccountChip
- extensions (16): ExtensionsTab 2, ServerRow 2, ChoiceSwitch, ExtensionsChip, ExtensionsSummary; library/ServersTab 2, library/AccountExtensions; library/mcp/RegistryBrowser 5, library/mcp/AddDialog
- git (23): RepoTab 5, RefList 4, RepoRow 4, ChangeList 3, CommitBox 3, CommitDetails 3, GitPanel
- layout (9): ContextPanel 3, ChatTab 2, TabStrip 2, BottomPanel, PanelTabs
- markdown (3): CodeFence, CodeSpan, Inlines; permissions (2): PermissionsView 2; policy (1): AccountPolicyBadge; session (1): RefusalCard; settings (3): ChatsSection 2, NotificationsSection; statusbar (2): AccountDetails, StatusButton; terminal (2): TerminalPanel 2; usage (2): ContextRing 2; worktrees (3): WorktreeChip 2, CreateWorktreeDialog
- workspace (93): ReviewHunk 8, ReviewTab 8, EditorFooter 4, ProblemsPanel 4, EditorPane 3, PreviewTabView 3, SearchPanel 3, FileTree 2; lsp/LspCard, lsp/LspStatus, lsp/ServerPrompt; viewers: ModelViewer 10, PdfViewer 10, ImageViewer 5, CadViewer 4, EpubViewer 3, ExternalViewer 3, PreviewProblem 3, DocumentViewer 2, HexViewer 2, JsonViewer 2, NotebookViewer 2, ArchiveViewer, DataViewer, DocBlocks, FontViewer, HtmlViewer, LinesViewer, MediaViewer, NotebookOutputs, OfficePages

Switches: accounts/ChecklistSwitches, browser/BrowserSettings, extensions/ChoiceSwitch, extensions/library/mcp/RegistryBrowser, settings/ChatsSection 2, settings/NotificationsSection. `<select>`: accounts/FolderRules, browser/BrowserSettings, extensions/ExtensionsTab 2, extensions/library/{AccountExtensions, OptionsDialog 2, mcp/AddDialog, mcp/EntryInputs 2, mcp/RegistryBrowser}, permissions/PermissionsSection, settings/languages/FeaturesPanel, workspace/viewers/{ModelViewer 3, PdfViewer}. Checkboxes: accounts/FolderRules, cards/SchemaForm, extensions/library/{ActionDialog 2, CatalogTab, mcp/AddDialog, mcp/FieldRows, mcp/RegistryBrowser, mcp/RemoveDialog 3}, git/NewBranchDialog, session/CapRefusal, settings/languages/{FeaturesPanel 2, ServersPanel}, worktrees/RemoveWorktreeDialog. Native radios: accounts/AddAccountDialog, extensions/library/{ActionDialog, mcp/AddDialog, mcp/EntryInputs, mcp/ScopePicker}, settings/{GeneralSection, TerminalSection}.

Hard-coded colours outside `app.css`: terminal/theme.ts 21, workspace/ansi.ts 16, components/git/CommitGraph 15, accounts/model.ts 8, viewers/JsonViewer 5, terminal/ShellView 5, terminal/controller.ts 4, chats.ts 3, stores/projects.svelte.ts 2, settings/GeneralSection 2, WindowControls 2, terminal/TerminalPanel, sidebar/AccountAvatar, layout/TabStrip, ProfileAvatar.

---

## 2. Target

### 2.1 Rules a component must follow

1. One action lives in one place; a menu that picks only picks (2.10 `Menu kind`).
2. No numbers on buttons, headers or tabs. Kept: tokens in Agents and Usage, added and removed lines, the Inbox count, percentages beside a bar.
3. No explaining sentences. A label; a second line only when a control is unclear without it.
4. Panels, pages and settings are cards: a label and a bordered list under it. The side bar, the settings menu and the file tree stay flat. No tables, no strips of chips, no two half-height boxes.
5. Every header in a row is 46 px.
6. A mark means one thing: spinner works, amber dot needs the user, green dot new result or done, red dot failed, ring known but idle.
7. Nothing hides itself: loading, empty and error are shown in place with the reason and one action.
8. Nothing under 12 px. Text keeps 4.5:1 on the ground it stands on, in both themes (2.4).
9. Words: sentence case, no full stop after a label, "…" only when more input follows, `−` (U+2212) for removed lines, `×` for times. Names that do not fit are cut with an ellipsis and have their full text as tooltip.
10. No hover-only actions. Only a tab's close mark appears on hover.
11. Vendor names only as data (account names, plans, program names), never as chrome.

### 2.2 Colour tokens

CSS variable, Tailwind name (`bg-`, `text-`, `border-`, ...), values. C1-C5 mark changes against `tokens.json` (2.4).

| Variable | Tailwind | Black | Fog | Used for |
|---|---|---|---|---|
| `--ground` | `ground` | #000000 | #eef0f2 | Content, title bar, Git columns, settings window |
| `--side` | `side` | #0a0a0a | #e2e6e9 | Side bar, right panels, Git toolbar, terminal |
| `--card` | `card` | #101010 | #f8f9fa | Cards, popovers, dialogs, composer, fields |
| `--selected-base` | - | #1c1c1c | #dde2e6 | Value of `--selected` on ground and card |
| `--selected-side` | - | #1c1c1c | **#d0d7dd** C1 | Value of `--selected` on side |
| `--selected` | `selected` | per surface | per surface | Selected row, active tab, quiet button, user bubble, inline code, bar track |
| `--hover` | `hover` | rgb(255 255 255/6%) | rgb(0 0 0/5%) | Hover, highlighted menu row |
| `--pressed` | `pressed` | rgb(255 255 255/10%) | rgb(0 0 0/9%) | Mouse down on ghost controls |
| `--line` | `line` | #232323 | #d0d6db | Card borders, dividers, header lines |
| `--line-strong` | `line-strong` | #3a3a3a | #adb6bf | Popover, dialog borders; tree lines |
| `--edge` | `edge` | **#6b6b6b** C9 | **#6e7882** C9 | The edge that makes a control: field and text area borders (the composer, the card of a bare text area), a select's button, checkbox box, radio ring, switch off |
| `--fg` | `fg` | #f5f5f5 | #14181c | Text |
| `--fg-nav` | `nav` | #d4d4d4 | #2a3138 | Rows of the side bar, tree, refs, settings menu |
| `--fg-muted` | `muted` | #b0b0b0 | #48515a | Second lines, ghost buttons, icons |
| `--fg-faint` | `faint` | #8c8c8c | **#525c66** C2 | Placeholders, paths in pickers, line numbers, hints |
| `--primary` | `primary` | #f5f5f5 | #14181c | Primary button, switch and checkbox on, focus ring |
| `--primary-hover` | `primary-hover` | #d8d8d8 | #33363a | Hover of the primary button |
| `--on-primary` | `on-primary` | #000000 | #eef0f2 | Text and knob on primary |
| `--attention-text` | `attention` | #f0b03f | #825200 | Needs the user, warnings in text |
| `--attention-fill` | `attention-fill` | #f0b03f | #e8a51f | Amber dot, Inbox count, high bar, decision border |
| `--on-attention` | `on-attention` | #1c1303 | #1c1303 | Text on amber |
| `--ok-text` | `ok` | #4cc38a | #156b39 | Added, connected, approved |
| `--ok-fill` | `ok-fill` | #4cc38a | #2c9a5c | Green dot |
| `--error-text` | `error` | #f2776c | #b02a19 | Failed, removed, danger text |
| `--error-fill` | `error-fill` | #f2776c | #b02a19 | Red dot |
| `--edge-attention` | - | transparent | #b0770e C3 | 1 px inner edge of the amber dot |
| `--edge-ok` | - | transparent | #1f8049 C3 | 1 px inner edge of the green dot |
| `--scrim` | `scrim` | rgb(0 0 0/55%) | rgb(0 0 0/55%) | Behind dialogs and the settings window |
| `--scrim-picture` | `scrim-picture` | rgb(0 0 0/80%) | rgb(0 0 0/80%) | Behind a picture shown over the app (`Lightbox`) |
| `--paper`, `--paper-ink` | `paper`, `paper-ink` | #ffffff, #14181c | same | Documents, PDF pages, SVG previews |
| `--thumb`, `--thumb-hover` | - | rgb(255 255 255/18%), /30% | rgb(0 0 0/20%), /34% | Scroll bars |

**Surfaces.** A container that paints a surface uses a utility, never `bg-*` alone, because `--selected` depends on it:

| Utility | Sets |
|---|---|
| `surface-ground` | background `--ground`, `--selected: var(--selected-base)` |
| `surface-side` | background `--side`, `--selected: var(--selected-side)` |
| `surface-card` | background `--card`, `--selected: var(--selected-base)` |
| `surface-detail` | background `--selected-base`, `--selected: var(--ground)` (the unfolded part of a row, where a quiet button is `ground`: `ctxm`) |
| `surface-paper` | background `--paper`, colour and `--fg` `--paper-ink` (documents, PDF pages, SVG previews; keeps the text selection visible) |

Portalled overlays start from `:root` (`--selected-base`), which is right for `card`.

### 2.3 Derived colours

**Syntax** (chat code blocks, read cards, editor, file view). As drawn: keywords, `self` and primitive types violet, comments `faint` and upright, names of functions, types and fields plain. Strings and numbers are not drawn; they get a quiet colour each, nothing else does. "min" is the worst contrast over every ground such text stands on, the editor selection included.

| Token (`--syn-*`) | CodeMirror tags / `syn-*` classes of `chat/highlight` | Black | min | Fog | min |
|---|---|---|---|---|---|
| keyword | keyword, modifier, controlKeyword, operatorKeyword, self, standard(typeName), tagName / keyword, tag | #c4a7ff | 7.3 | #6d35c9 | 4.8 |
| string | string, special(string), regexp, character, attributeValue / string | #8fd9b0 | 9.0 | #036a34 | 4.6 |
| number | number, bool, null, atom / number, literal | #f0c27a | 9.0 | #805202 | 4.6 |
| comment | comment, docComment / comment | #8c8c8c | 4.6 | #525c66 | 4.7 |
| none: `--fg` | everything else; headings weight 600 / title, type, builtin, attr, variable, meta, operator, punctuation | | | | |

In `chat/highlight.ts` `TOKEN`, `type` (primitive types) and `variable.language` (`this`, `self`) become keyword, TypeScript's primitive names in `built_in` too, additions and deletions `ok` and `error`; `tokenOf` looks up the joined scope first (B17). The other six `--syn-*` variables of today go; `JsonViewer` uses the same four. CodeMirror colours primitive types where its grammar tells them apart.

**Diff**

| Token | Value | Text contrast Black / Fog |
|---|---|---|
| `--diff-add`, `--diff-del` | `ok-text` / `error-text` 15 % | 13.7 / 12.3 |
| `--diff-add-strong`, `--diff-del-strong` (changed words) | 30 % | 11.4 / 9.5 |
| `--diff-hunk` | `--hover` | - |

Diffs show plain `fg`, not syntax colours (as drawn); context rows too. Line numbers in tinted rows are `--fg-muted` (6.9 / 5.6). Counts: `+42` `ok`, `−7` `error`.

**Editor**

| Token | Black | Fog |
|---|---|---|
| `--editor-selection` | rgb(255 255 255/14%) | rgb(0 0 0/11%) |
| `--editor-find` (also matches in result lists; the text in it is `--fg`) | `attention-fill` 26 % | same |
| `--editor-find-current` | `attention-fill` 52 % | same |
| `--editor-flash` (changed or revealed lines, 700 ms) | `attention-fill` 18 % | same |

Caret `--fg` 1.5 px, matching bracket ground `--selected`, other places of the selected word `--hover`. Contrast: syntax on the selection at least 4.6, text in a match 10.8 / 12.3, in the current match 5.3 / 10.7. No active-line tint, indent guides or change bars (files-editor.md 2.8; FE-1 removes the extensions; until then the line is `--hover`, the guides are `--line` and `--line-strong`).

**Terminal** (ground `side`, text `fg`, cursor `fg`, cursor accent `side`, selection rgb(255 255 255/20%) and rgb(0 0 0/12%), `minimumContrastRatio: 4.5`, code font). The only table of terminal colours; shell.md 2.8 takes it from here.

| | 0 | 1 red | 2 green | 3 yellow | 4 blue | 5 magenta | 6 cyan | 7 white |
|---|---|---|---|---|---|---|---|---|
| Black | #3a3a3a | #f2776c | #4cc38a | #f0b03f | #5b9dff | #c58bff | #3fb5ac | #d4d4d4 |
| Black bright | #8c8c8c | #ff9c92 | #7fdcae | #f7cb7c | #93bfff | #dab5ff | #7bd3cb | #f5f5f5 |
| Fog | #14181c | #b02a19 | #156b39 | #825200 | #1f5fa8 | #6d35c9 | #0f6b64 | #48515a |
| Fog bright | #525c66 | #bc2e27 | #037439 | #8d5901 | #0c5fd1 | #8441c7 | #01716b | #14181c |

Every one but Black 0 is at least 4.5:1 on `side`, `ground` and `card`. Search: match #4a3a14 / #f0dcae, current #c98f22 (text #000) / #e3bd62, overview ruler `attention-fill` (xterm wants #rrggbb). The log viewer (`workspace/ansi.ts`) uses `var(--ansi-n)`; 256-colour and true-colour foregrounds go through `readable(rgb, ground)` (mix towards `--fg` until 4.5:1, cached).

**Graph lanes** (`--lane-0` to `--lane-5`)

| | blue | amber | green | violet | red | teal |
|---|---|---|---|---|---|---|
| Black | #5b9dff | #e8a33d | #4cc38a | #c58bff | #f2776c | #3fb5ac |
| Fog C4 | #0c5fd1 | #8d5901 | #037439 | #8441c7 | #bc2e27 | #01716b |

On ground, hover row and selected row: Black at least 6.1, Fog at least 4.5. Lines 2 px, dots r 5.5 with a 1.5 px `ground` stroke, the uncommitted node r 5 hollow, dash 3 2. Ref pills, both themes: head #2a5ea8, local #7a5310, worktree #1d6a45, text #ffffff (6.4, 6.8, 6.6).

**Identity colours** (data, not themed; white letters at least 4.5:1). AI accounts, in this order: violet #8457c9, blue #2f6fd0, teal #108178 C5, slate #3d4450, magenta #b03f8e, indigo #5a5fd0, steel #4a7193, plum #9c3f6f. Codex accounts take slate first. Git profile rings: violet #8457c9, blue #2f6fd0, teal #12877d, then magenta, indigo, steel, rust #b4552d, olive #6b7230. Authors who are not one of the user's profiles, by hash of the e-mail (`AUTHOR_RINGS`): #b4552d #2f7d6b #6b7230 #5a6bd0 #b03f8e #3f7f3a #6b5bb0 #4a7193. All rings are at least 3:1 on every surface (git.md 2.0 also names #8a5a1f, #a1437a and #9a4a4a, which are 2.8-2.9:1 on a selected row in Black; this list replaces it). Stored account colours of the old list map one to one: #5b8def blue, #c26fd6 magenta, #3fb6b6 teal, #d0679d plum, #9a7cf0 violet, #7c86e8 indigo, #62b0d8 steel, #a3a3a3 slate.

**Viewer frames** (`src-viewers`, own CSS, no token import): Black `--bg` #000000, `--panel` #101010, `--line` #232323, `--text` #b0b0b0, `--strong`/`--accent` #f5f5f5; Fog #eef0f2, #f8f9fa, #d0d6db, #48515a, #14181c. `model/viewer.ts` `COLORS`: dark back 0x000000, grid 0x232323, main 0x3a3a3a; light back 0xeef0f2, grid 0xd0d6db, main 0xadb6bf. The wire protocol keeps `'dark' | 'light'`.

### 2.4 Contrast and corrections

Lowest contrast of each text token over all its surfaces (ground, side, card, selected, selected-side, their hover composites, diff tints). Black: text 13.7, nav 10.1, muted 6.9, faint 4.94 (4.4 only on an added row in a card, where muted is used), attention 7.8, ok 6.7, error 5.4, keyword 7.3. Fog: text 12.3, nav 9.1, muted 5.6, faint 4.69, attention 4.58, ok 4.52, error 4.53, keyword 4.81. A selected row has no hover tint, so the composite "hover on selected" does not occur.

| # | Reference value | Problem | Correction |
|---|---|---|---|
| C1 | Fog `selected` #dde2e6 on `side` #e2e6e9 | 1.04:1, less than hover (1.12): the selected chat, settings item, open panel button, Push and the terminal tab are invisible in Fog (`light/work`, `light/set`, `light/term`); the same fault as the audit's invisible tab | `--selected-side` #d0d7dd in Fog (1.16:1, as Black has). Agrees with shell.md 2.18 |
| C2 | Fog `textFaint` #58626c | 4.44 on a hovered side row, 4.29-4.39 on diff tints | #525c66 |
| C3 | Amber and green dots in Fog: 1.7:1 and 2.8:1 on `side` | under 3:1 for a mark that carries meaning | 1 px inner edge (3.05 and 3.9). Not visible in Black |
| C4 | Lanes drawn with the Black colours in Fog | 1.9-2.4:1 | Fog set above |
| C5 | Account teal #12877d with white | 4.39:1 | #108178 for avatars; the Git ring keeps #12877d |
| C6 | Settings cards, theme tiles and refs tiles measure 10 px | the text says 8 px for cards | 8 px |
| C7 | Letters in a 44 px avatar or ring are 12 px | a copy of the small size | `max(12, round(size * .42))` (44 → 18), radius 6 up to 28 px, 8 above |
| C8 | Checkbox border and switch-off track 1.7-1.9:1 | as drawn | Replaced by C9 |
| C9 | Field borders, the checkbox's box, the radio's ring and the switch-off track are `line-strong`: 1.5-1.9:1 on every surface | under the 3:1 of a control's edge (quality.md 1.2, WCAG 1.4.11) | Their own token `--edge` (3.1-3.9:1 on every surface a control stands on, the switch's `ground` knob on it 3.9:1), and so do the other fields: the composer, the card that is a bare text area's box (the commit message) and a select's button (`Button select`, also where an area builds a select on `Menu`), which stands among fields in a form or a row. Popover, dialog and card borders keep `line-strong`, and so do buttons, `outline` and `danger` (their words make them controls), the chips of New chat (chips, as the composer's ghost ones) and the composer's state bar (`ComposerBar`: nothing to type there). The gallery checks it (`design:gallery`) |

### 2.5 Type

Families: Geist Variable, fallback Segoe UI Variable Text, Segoe UI, system-ui (Geist covers Latin and Cyrillic). Code: `--code-font`, default Geist Mono Variable, fallback Cascadia Mono, Consolas. Weights 400, 500 (buttons), 600 (labels, titles), 700 (avatar and status letters). Ligatures off in code. Numbers that line up use `tabular-nums`.

| Utility | Size / line | Weight, tracking | Used for |
|---|---|---|---|
| `text-caption` | 12 / 1.5 | 400; 600 in counts; 700 letters | Key hints, tool captions, ref pills, chips, status letters |
| `text-label` | 12.5 / 1.5 | 400, buttons 500 | Small buttons, sources, paths in rows, graph head, log, menu headings |
| `text-row` | 13 / 1.5 | 400; 600 refs headings | Tree, refs, graph rows, key-value rows, second lines |
| `text-base` | 13.5 / 1.5 | 400; 600 labels | Everything else; the body default |
| `text-title` | 17 / 1.3 | 600, -0.01em | Settings title, agent and commit title, About name, Markdown h1 |
| `text-dialog` | 19 / 1.2 | 600 | Dialog title |
| `text-page` | 21 / 1.2 | 600, -0.015em | Settings section, Inbox, full-page state (1.5 there) |
| `text-hero` | 29 / 1.2 | 600, -0.02em | New chat |
| `text-code` | 12.5 / 21 px | 400 mono | Code, diffs, editor, terminal |

Mono inside text: `.92em` (paths, commands, hashes), inline code `.9em`. Markdown only: h2 15 px.

Settings, Appearance, Size (`data-text-size` on `<html>`); geometry stays, only text changes, never under 12:

| | caption | label | row | base | title | dialog | page | hero | code / line |
|---|---|---|---|---|---|---|---|---|---|
| Small | 12 | 12 | 12.5 | 13 | 16 | 18 | 20 | 27 | 12 / 20 |
| Normal | 12 | 12.5 | 13 | 13.5 | 17 | 19 | 21 | 29 | 12.5 / 21 |
| Large | 13 | 13.5 | 14 | 14.5 | 18 | 20 | 22 | 31 | 13.5 / 22 |

Code font picker: Geist Mono, Cascadia Mono, Cascadia Code, JetBrains Mono, Fira Code, Consolas; only installed ones are listed (5.4). Applies to code, diffs, editor and terminal.

### 2.6 Sizes

| Kind | px |
|---|---|
| Radius | `xs` 4 (inline code, ref pill, key cap), `sm` 6 (rows, icon buttons, tabs, segments), `md` 8 (controls, cards, composer, notices), `lg` 12 (popovers, menus), `xl` 14 (dialogs, settings window, user bubble, decision card), `full` |
| Control height | 20 tab close, 22 chip, 26 small, 30 icon button, chip button, field in a panel, segmented, nav row; 32 button, field, composer buttons; 34 field in a popover |
| Row height | 28 tree and refs, 30 nav, graph; 34 sub-agent; 36 menu, key-value; 38 one line, file, compact; 40 menu row with a 24 px mark; 42 setting; 48 setting with a small button, list entity; 52 setting with an icon button; 56 two lines; 61-62 setting with a second line |
| Bars | title bar 44, header 46 (lines included), Git toolbar 56, graph head 32, hunk bar 39, question strip 48, terminal head 42, underline tabs 41 |
| Columns | side bar 272, right panel 392, refs 228, commit column 364, graph refs 126 + lanes 84, settings 1040 x 720 (menu 216, list 224, top strip 48, content padding 0 34 10), transcript and composer 700, New chat 760, Inbox 720, code gutter 24 |
| Panel body | padding 14 14 18, gap between groups 18, label row 26 (padding-left 2), label to card 7 |
| Settings body | gap between groups 22, label row 20 (no padding), label to card 8 |
| Gaps | 2 between icon buttons, 6 chips, 7 button icon, 8 header and footer buttons, 9 nav row, 11 compact row, 12 key-value and menu, 13 card row |
| Icons | 11 ref pill; 12 chevron in a chip or picker; 13 disclosure, tab close, small back; 14 fields, chevron "next step", small leading icon; 15 tab, row mark, composer chip, icon in a row button; 16 side bar, menu "add", check; 17 icon buttons, tools, + menu, strips; 18 panel buttons, repository rows; 19 settings list, brand; 20 tiles, dialog arrow |

### 2.7 Depth and motion

Shadows: `shadow-pop` 0 18px 50px rgb(0 0 0/45%) (menus, popovers), `shadow-window` 0 24px 70px rgb(0 0 0/45%) (settings window, search). Dialogs have none, the scrim is enough. Cards have none. Over the live browser page overlays drop the shadow (5.7).

Layers (`z-*` utilities): `sticky` 10, `bar` 20, `resize` 25, `float` 30 (right panel under 1100 px), `window` 40, `dialog` 50, `pop` 60, `notice` 70, `tip` 80.

Motion: colours 120 ms, overlays in 120 ms (fade and scale from .98) and out 80 ms, ease `cubic-bezier(.2,0,0,1)`. Panels, the side bar and the settings window appear without motion. Spinner: one turn in 1.1 s, linear. Streaming caret and verb shimmer stay. `prefers-reduced-motion: reduce`: every transition and animation ends at once; the spinner stands still with its quarter lit, skeletons do not pulse.

### 2.8 Focus, scroll, selection, contrast modes

- Focus: `:focus-visible` outline 2 px `--primary`, offset 1 px. Inside clipped containers (card rows, menu rows, tabs, tree) class `focus-inset` (offset -2 px). Text fields show focus as border `--fg` and no outline. Nothing draws focus on mouse click.
- Scroll bars: 8 px, transparent track, thumb `--thumb` (hover `--thumb-hover`) with a 2 px transparent border, radius 8. Never hidden. No `scrollbar-width` on elements (it switches the styling off).
- `::selection`: ground `--fg` 22 %, text `--fg`. Chrome is not selectable, content opts in with `select-text`.
- Cursor: default on controls, `text` in fields, `pointer` only on links inside text.
- Targets: at least 24 x 24; the 20 px tab close has a 24 px hit area (`::after` inset -2 px).
- `prefers-contrast: more`: `--line` #4d4d4d / #8d98a3, `--line-strong` and `--edge` #8a8a8a / #5f6a75, `--fg-muted` and `--fg-faint` one step up (#c8c8c8, #a8a8a8 / #343c44, #404a54).
- `forced-colors: active`: marks, avatars, rings, bars and the pictures of a theme (`data-picture`, Appearance) get `forced-color-adjust: none`; the graph's lanes are drawn in `CanvasText`, where their places tell them apart; selected rows get a 1 px `Highlight` outline; focus outline `CanvasText`; the browser's address shows the field's own text in place of its drawing of it.
- Every control has a name; a mark has `role="img"` and a name; colour is never the only carrier (dot + position + name; status letter; `+`/`−`).
- Esc layers, top first: menu or popover, dialog, settings window, panel, composer list. Below that Esc does nothing: Stop is a button and Ctrl+. (chat.md H10). Overlays, pick lists and decision cards carry `data-own-esc`, so Esc in them never reaches the chat.

### 2.9 Icons

All icons come from `components/ui/icons/index.ts` (5.6), stroke 1.6 in a 24 box, round ends, `currentColor`, `aria-hidden`. "lucide" is the import name of `@lucide/svelte/icons/<name>`; "raw" is our own component with the path of `icons.json`, used where lucide has no equal.

| `icons.json` | Drawn at (px) | Source |
|---|---|---|
| `panels.agents` = `ia0` | panel button 18, "Started agents" 16 | raw `PanelAgents` (`brand/panel-agents.svg`) |
| `panels.changes` = `ic0` | panel button 18 | raw `PanelChanges` |
| `panels.files` = `if0` | panel button 18 | raw `PanelFiles` |
| `panels.context` = `ix0` | panel button 18 | raw `PanelContext` |
| `git` | tab 15, menus 17-18, picker 14 | raw `Git` (three nodes; lucide `git-branch` lacks the top one) |
| `branch` | ref pill 11, picker 14, settings 15, tool 17 | raw `Branch` |
| `gear` | side bar 16, settings 15 | raw `Sliders` (lucide `settings-2` is the mirror image) |
| `left`, `bottom`, `split`, (`right` never) | 17 | raw `SideBar`, `BottomPanel`, `SplitView` (16 x 14 frame; lucide `panel-*` and `columns-2` are square) |
| `stop` | 14 | raw `Stop` (10 x 10 box) |
| `pop` | 17 | raw `Pop` |
| `min`, `max` | 14, 13 | raw, in the shell's `WindowControls` |
| `plus` `minus` `x` `check` | 13-17 | lucide `plus` `minus` `x` `check` |
| `chev` `down` | 12-15 | lucide `chevron-right` `chevron-down` |
| `search` `folder` `file` `inbox` `shield` `clock` `sun` `gauge` `tag` `cloud` `book` `server` `globe` `lock` `ban` `plug` | 14-17 | lucide, same names |
| `term` | 15 | lucide `terminal` |
| `send` | 16 | lucide `arrow-up` |
| `clip` | 17 | lucide `paperclip` |
| `dots` | 15-17 | lucide `ellipsis` (the mock's 1.7 px dots are too faint) |
| `spark` | 15, 20 | lucide `sparkle` |
| `help` | 17 | lucide `circle-question-mark` |
| `list` | 15 | lucide `menu` |
| `undo` `redo` | 17 | lucide `undo-2` `redo-2` |
| `pull` = `save` | 17 | lucide `arrow-down-to-line` |
| `push` | 17 | lucide `arrow-up-from-line` |
| `fetch` | 17 | lucide `rotate-cw` |
| `stash` | 14, 17 | lucide `archive` |
| `pr` | 14 | lucide `git-pull-request-arrow` |
| `arrow` = `bfwd`, `bback` | 17, 20 | lucide `arrow-right`, `arrow-left` |
| `laptop` | 15, 16 | lucide `laptop-minimal` |
| `eyeoff` | 22 | lucide `eye-off` |
| `cam` | 17 | lucide `video` |
| `wifi`, `nowifi` | 14 | lucide `wifi`, `wifi-off` |
| `agent` | 14 (Context, Agents group unfolded) | lucide `bot` |
| not drawn: `layers` `moon` `diff` `ring` `plan` `tree` `expand` | - | lucide `layers` `moon` `file-diff` `circle-dashed` `list` `list-tree` `maximize-2` if an area needs them |
| `ia1-4` `ic1-4` `if1-4` `ix1-4` | - | rejected variants, unused |

Raw paths (24 box, stroke 1.6, no fill):

| Component | Path |
|---|---|
| `PanelAgents` | `M12 3.5a2.3 2.3 0 1 0 0 4.6 2.3 2.3 0 0 0 0-4.6ZM6 15.9a2.3 2.3 0 1 0 0 4.6 2.3 2.3 0 0 0 0-4.6ZM18 15.9a2.3 2.3 0 1 0 0 4.6 2.3 2.3 0 0 0 0-4.6ZM12 8.1V12M6 15.9V14a2 2 0 0 1 2-2h8a2 2 0 0 1 2 2v1.9` |
| `PanelChanges` | `M7 4h10a3 3 0 0 1 3 3v10a3 3 0 0 1-3 3H7a3 3 0 0 1-3-3V7a3 3 0 0 1 3-3ZM12 7.5v5M9.5 10h5M9.5 16h5` |
| `PanelFiles` | `M10 3h5.5L20 7.5V16H10zM15.5 3v4.5H20M7 7.5H4.5V21H14v-2.5` |
| `PanelContext` | `m12 3.5 8.5 4.5-8.5 4.5L3.5 8zM3.5 12l8.5 4.5 8.5-4.5M3.5 16l8.5 4.5 8.5-4.5` |
| `Git` | `M6 8v8M6 4a2 2 0 1 0 0 4 2 2 0 0 0 0-4ZM6 16a2 2 0 1 0 0 4 2 2 0 0 0 0-4ZM18 4a2 2 0 1 0 0 4 2 2 0 0 0 0-4ZM18 8c0 5-5 4.5-10.5 8.5` |
| `Branch` | `M6 4v16M6 14c6 0 12-1 12-6M18 4a2 2 0 1 0 0 4 2 2 0 0 0 0-4Z` |
| `Sliders` | `M4 7h9M19 7h1M4 17h1M11 17h9M16 4.5a2.5 2.5 0 1 0 0 5 2.5 2.5 0 0 0 0-5ZM8 14.5a2.5 2.5 0 1 0 0 5 2.5 2.5 0 0 0 0-5Z` |
| `SideBar` / `BottomPanel` / `SplitView` | `M4 5h16v14H4zM9 5v14` / `M4 5h16v14H4zM4 14h16` / `M4 5h16v14H4zM12 5v14` |
| `Stop` / `Pop` | `M7 7h10v10H7z` / `M4 15h16v4H4zM12 4v8M8 8l4-4 4 4` |
| window `min` / `max` | `M6 12h12` / `M6 6h12v12H6z` |

Product mark: `BrandMark.svelte` (three faces, opacity 1 / .75 / .42), 19 px in the title bar, 46 px in About. Icons of areas the reference does not draw (previews, editor, chat rows) stay lucide at stroke 1.6, sizes from 2.6; 15 `strokeWidth` overrides go.

### 2.10 Primitives

All in `lib/components/ui/`, exported from `ui/index.ts`. Common types:

```ts
export type IconComponent = Component<{ size?: number; class?: string }>;
export type Tone = 'fg' | 'muted' | 'attention' | 'ok' | 'error';
export type MarkState =
  | 'working' | 'needsYou' | 'result' | 'done' | 'failed' | 'stopped' | 'available' | 'off' | 'none';
```

Every component takes `class` (layout only: margin, flex, width; the lint rule rejects colours and sizes there), `...rest` goes to the root element, `ref` is bindable where focus is needed. Slots are Svelte 5 snippets; a slot named `leading` stands before the text, `trailing` after it, `actions` in a footer or a label row. The tables give looks and behaviour, the listing at the end of 2.10 the exact types.

Example (Settings, General, and the profile picker at the commit button):

```svelte
<CardList label={t('settings.window')} labelTone="plain" density="settings">
  <SettingRow label={t('settings.autostart')}><Switch checked={auto} onchange={setAuto} /></SettingRow>
  <SettingRow label={t('settings.permissions')}><Select bind:value={mode} items={modes} label={t('settings.permissions')} /></SettingRow>
</CardList>

<Menu.Root kind="pick">
  <Menu.Trigger>{#snippet child({ props })}<Button {...props} variant="ghost" size="sm" chevron>{profile.name}</Button>{/snippet}</Menu.Trigger>
  <Menu.Content width={322} side="top">
    <Menu.Label>{t('git.commitAs')}</Menu.Label>
    <Menu.Picks bind:value={profileId}>
      {#each profiles as p (p.id)}<Menu.Pick value={p.id} detail={p.email} tone="faint">{#snippet leading()}<ProfileRing {...ring(p)} size={28} />{/snippet}{p.name}</Menu.Pick>{/each}
    </Menu.Picks>
    <Menu.Add onselect={addProfile}>{t('git.addProfile')}</Menu.Add>
  </Menu.Content>
</Menu.Root>
```

#### Buttons

`Pressable { why?; busy?; pressed?; inset?; children }`: an unstyled `<button type="button">` with the focus ring, `why`, `busy` and disabled behaviour of `Button`. Areas build shapes of their own from it (window tab, graph row, Git tool); nothing else outside `components/ui` renders a `<button>`. `Spinner { size = 12 }` (9, 12, 16, 22): the working ring without a name.

```ts
interface ButtonProps extends HTMLButtonAttributes {
  variant?: 'primary' | 'quiet' | 'ghost' | 'outline' | 'select' | 'danger' | 'link';  // quiet
  size?: 'md' | 'sm' | 'strip' | 'chip';                                    // md
  icon?: IconComponent; leading?: Snippet;   // before the label
  chevron?: boolean;                         // opens a menu
  hint?: string;                             // "Ctrl Enter" after the label, 12/500, opacity .65
  full?: boolean; busy?: boolean; pressed?: boolean;
  steady?: boolean;                          // ghost: keeps its look at rest while its menu is open
  why?: string;                              // disabled with a reason: aria-disabled, tooltip, click does nothing
}
```

| Size | Height, padding | Text | Gap, icon, chevron |
|---|---|---|---|
| `md` | 32, 0 12 | base 500, line-height 1 | 7, 16, 13 |
| `sm` | 26, 0 9 | label 500 | 7, 14, 12 (13 in the account chip) |
| `strip` | 30, 0 9 | label 500 | 7, 14, 12 |
| `chip` | 30, 0 7 | base 400 | 6, 15, 12 |

| Variant | Rest | Hover | Drawn in |
|---|---|---|---|
| `primary` | `primary`, `on-primary` | `primary-hover` | Commit, Send, Allow once, Continue |
| `quiet` | `selected`, `fg` | + 6 % of `fg` | account chip, Always allow…, Push when there is something to push |
| `ghost` | transparent, `muted` | `hover`, `fg`; also while its menu is open, unless `steady` (the browser's identity chip, `webp`) | Stop all, Cancel, branch picker, composer chips |
| `outline` | inset 1 px `line-strong`, `fg` | `hover` | Stop, project and account in New chat |
| `select` | inset 1 px `edge` (C9), `fg`, weight 400 | `hover` | the button of `Select`, and of the selects built on `Menu` (a repository's Git profile, a project's browser profile) |
| `danger` | inset 1 px `line-strong`, `error` | `error` 10 % | Deny, Stop this agent, Disconnect |
| `link` | `fg`, no padding | underline, offset 3 | links inside cards |

Radius 8. Pressed: `pressed` over the hover. Disabled: opacity .45. Busy: a 12 px spinner takes the icon's place, `aria-busy`, no click. `pressed` sets `aria-pressed`. In a `surface-detail` a quiet button is `ground`.

```ts
interface IconButtonProps extends Omit<HTMLButtonAttributes, 'title'> {
  label: string; keys?: readonly string[];   // name, tooltip, key caps in the tooltip
  icon: IconComponent; iconSize?: number;    // 17 md, 15 sm, 13 xs, 16 lg
  size?: 'xs' | 'sm' | 'md' | 'lg';          // 20, 26, 30, 32
  variant?: 'ghost' | 'outline' | 'primary'; active?: boolean; steady?: boolean; busy?: boolean; why?: string;
  tip?: 'top' | 'bottom' | 'left' | 'right' | false;
}
```

Radius 6 (`lg` 8). Ghost: `muted`, hover `hover` + `fg`, `active` `fg`; while its menu is open `hover` + `fg`, a `steady` one only `fg` (the browser's More, `webm`). Disabled opacity .38. `lg outline` is the composer's Stop, `lg primary` its Send. Row buttons are `md` with `iconSize={15}`; buttons in a label row are `sm`.

`PanelButton { label; icon; on; mark?: 'working' | 'needsYou'; onclick }`: 34 x 30, radius 6, icon 18, `aria-pressed`; on: `selected` + `fg`. Mark at top 3, right 3: spinner 9 (border 1.5) or dot 7. The shell's `PanelButtons` places four of them, gap 2.

Git toolbar (built in `components/git` from `Pressable`, git.md 5.2): tool min-width 50, padding 6 9, radius 6, icon 17 over a 12 px label (line-height 1.2), gap 3, `muted`; hover `hover` + `fg`; hot: label `fg`, icon `ok`; no number; separators `Divider vertical`. Selector: caption 12 `faint` over the value base 600 with chevron 12, padding 5 9, radius 6, value cut.

#### Choices

| Component | Props | Looks and keys |
|---|---|---|
| `Switch` | `checked` (bindable), `label` or `labelledby`, `describedby?`, `disabled?`, `busy?`, `onchange(checked)` | 34 x 20, radius 10; off `edge` with a 16 px `ground` knob at 2; on `primary`, knob `on-primary` at 16. bits-ui `Switch`; Space, Enter |
| `Checkbox` | `checked` (bindable, `'mixed'` allowed), `size?: 'md' \| 'sm'`, `disabled?`, children = label | 17 (radius 4) / 15 (radius 3), border 1.5 `edge`; on: `primary` with a check 12 / 10, stroke 2.4, `on-primary`; label gap 10, `sm` label 12.5. The whole label is the target |
| `RadioGroup`, `Radio` | `value` (bindable), `label`; `Radio { value, disabled?, detail?, children }` | 16 px ring 1.5 `edge`; on: 5 px `primary` ring. Used in question cards and dialogs; rows may be `ItemRow as="radio"` |
| `ChoiceTiles` | `value` (bindable), `items: { value, label, icon?, leading?, preview?: Snippet }[]`, `columns = 2`, `label` | radiogroup; tile padding 10 12, gap 12, radius 8, 1 px `line`, hover `line-strong`, on `fg`; `preview` form: padding 8 8 10, picture 92 high radius 6, on adds a 1 px ring (`slook`). Grid gap 8 (previews 12) |
| `Segmented` | `value` (bindable), `items: { value, label }[]`, `label` | track `selected` radius 6 padding 2, height 30; item padding 3 11, 12.5/20, radius 5, `muted`; on: `ground`, 1 px `line-strong` ring, `fg` |
| `Chips` | `value` (bindable), `items`, `role: 'tabs' \| 'radio'`, `label` | pills 22 high, padding 2 9, 12/18, radius full, inset 1 px `line`, `muted`; on: `selected`, inset `line-strong`, `fg`; gap 6. Edit / Diff / Blame, Unified / Split, All / Problems, search scopes |
| `Select` | `value` (bindable), `items: { value, label, leading?: Snippet, detail?, disabled?, why? }[]`, `label`, `width?`, `placeholder?`, `mark?: Snippet<[value, size]>` | trigger `Button select sm` (edge `edge`, weight 400), gap 8, chevron 12; menu of picks, right aligned, min width of the trigger, at most 8 rows then scroll. `mark`: a choice's avatar at the size of its place, 18 on the button and in a row of one line, 26 in a row of two (`AccountSelect`) |
| `Slider` | `value`, `min`, `max`, `step`, `label` | track 4 `selected`, fill `muted`, thumb 14 `primary` (previews only) |

All radio-like controls use bits-ui roving focus (arrows, Home, End). Choosing applies at once; there are no Apply buttons in Settings.

#### Fields

| Component | Props | Looks |
|---|---|---|
| `Field` | `label`, `error?`, `hint?`, `for?`, children | stacked form: label base, gap 6, error 12.5 `error` with `role="alert"` |
| `Input` | `value` (bindable), `size?: 'md' \| 'sm' \| 'xs' \| 'page'` (`page`: a page's title, with `bare="line"` renamed in place), `mono?`, `bare?` (without a box: a strip that is the field), `invalid?`, `readonly?`, `leading?`, `trailing?` + input attributes | 32 (30; `xs` 26, radius 6, padding 0 8, `text-row`: find bar, name box), padding 0 11, gap 9, radius 8, 1 px `edge`, `card` (`ground` inside popovers), placeholder `faint`; focus border `fg`; invalid border `error`; `autocomplete="off" spellcheck="false"` by default |
| `SearchField` | `value` (bindable), `placeholder`, `size?: 'md' \| 'pop'` (30 / 34), `toggles?: Snippet`, `onclear?`, `onkeydown?` | `Input` with `search` 14; a clear button (`xs`) when not empty; `FieldToggle { label; pressed; text }` 24 x 22, radius 6, mono 12.5, `muted`, on `selected` + `fg` (Aa, ab, .*) |
| `Textarea` | `value` (bindable), `rows?`, `bare?`, `maxHeight?`, `ref` | 1 px `edge`, radius 8, padding 11 13, min 84, `ground` in dialogs; `bare`: no border or ground (commit message, composer), the box around it draws the edge; grows with its content |
| `FilePick` | `accept`, `multiple`, `onpick(files)`, children (trigger) | hidden file input |

#### Menus and popovers

```ts
Menu.Root    { open (bindable), kind: 'pick' | 'action' }
Menu.Trigger { child snippet with props }               // Button chevron, IconButton, Pressable, Select
Menu.Content { width?: number; side?; align?; offset = 4 }
Menu.Label   { children }                               // "Continue in", 12.5 faint, padding 8 10 4
Menu.Item    { icon?; leading?; detail?; tone?; keys?: string; more?: boolean; danger?; disabled?; why?; onselect }
Menu.Picks   { value (bindable) } > Menu.Pick { value; icon?; leading?; detail?; tone?; mark?: MarkState; disabled?; why? }
Menu.Toggle  { checked (bindable) }                     // action menus only
Menu.Stepper { label; value: string; onless; onmore }   // Zoom
Menu.Add     { children; onselect }                     // last row: "Link an AI account"
Menu.Divider
Menu.Sub     { open (bindable) } > Menu.SubTrigger { icon? } + Menu.SubContent { label? }   // action menus only (GT-2)
Menu.Loading, Menu.Failed { text; onretry }, Menu.Empty { text? }                       // rows that load (2.12)
```

A submenu's row is an item with the chevron of a next step; the pointer and the arrow away from the menu's edge open it, the arrow back and Esc close it; its menu is the same panel, its first row level with the row that opened it, and a choice in it closes both. A menu row is lit under the pointer or with the keys' focus (`:focus-visible`), never only because it is the current pick.

Panel: `surface-card`, 1 px `line-strong`, radius 12, padding 6, `shadow-pop`, min 200. Row: min 36, padding 6 10, gap 12 (11 with an icon in the + menu), radius 6, base; icon 17 (16 files, 18 repositories) `muted`; highlighted `hover`. Two lines (account, profile, repository with an error): padding 8 10, gap 2, second line 12.5 (`muted`, `faint` for e-mail, `attention` for a limit, `error` for a sign-in): 57 high with a 26-28 px mark, 40 with a 24 px mark. Text after the name ("Team", a branch, a folder) is `muted` in pickers of things, `faint` for paths. Right side: dot, then check 16 of the current pick, or a key hint (12.5 `faint`), or a chevron 14 `faint` (next step). Divider: 1 px `line`, margin 6 10. `Add`: border-top 1 px `line`, margin-top 6, padding-top 11, plus 16, `muted`, 40 high. Stepper: 38 high, `−` value (46 wide, centred, tabular) `+`.

`kind="pick"` may hold Label, Picks, Pick, Divider, Add, Loading, Failed and Empty only; in development the content checks this and throws (rule 1). Widths drawn: + menu 200 / 250 (Git) / 330 (File), account 344, repository 340, Git profile 322, browser profile 230, browser more 250.

Keys: arrows, Home, End, type-ahead, Enter, Esc, Left and Right in the stepper; a second click on the trigger closes; focus returns to the trigger.

`ContextMenu.Root/Trigger/Content` shares every item (bits-ui uses the same menu parts) and is always `kind="action"`. Not drawn; one size for every area, as git.md 2.0: width 230, rows 32, padding 5 10, 13 px, no icons, key hints at the right; items that do not apply are left out, not greyed; dangerous rows `error`, last, after a divider. Opens by right click, Shift+F10 and the menu key.

`Popover.Root { open }`, `Popover.Trigger`, `Popover.Content { width; pad: 'list' | 'info'; side; align; offset }`: same panel, padding 6 or 14 (site popover 330). `Popover.Head { title; onback?; right?: Snippet }`: 32 high, padding 0 2, margin-bottom 4; back button 30, padding 0 10 0 6, chevron 14, title 600.

`PickList` (bits-ui `Command`, `shouldFilter={false}`): `Root { value; highlight?: 'first' | 'none' }` (`none`: the address list, where Enter must go to what was typed), `Field { value; placeholder }` (34, `ground`, margin 0 2 6, focused on open), `List`, `Group { label }`, `Item { value; icon?; leading?; label; hint?; detail?; path?; right?: Snippet; onselect }` (36; hint and path `faint`, detail `muted`), `Empty`, `Loading`. Never closes because nothing matches: it says "Nothing matches" and keeps Esc (audit: Esc in an empty / menu stopped the agent). Used by the + menu, branch and project pickers, Search, slash and @ lists, the address list. `match` ranges are shown with weight 600.

`Tip { text; keys?; side = 'bottom'; children }` and `Tooltip.Provider` (300 ms, then instant): `surface-card`, 1 px `line-strong`, radius 6, padding 4 8, 12/16, max 320, key caps after the text, `pointer-events: none`, not shown on focus that a closing menu hands back. A disabled control with `why` shows the reason. `use:fullText` gives a truncated element its native `title` only while it is cut.

#### Dialogs and the window

```ts
interface DialogProps {
  open: boolean; title: string; size?: 'sm' | 'md' | 'lg' | 'xl' | 'terminal';   // 440, 500, 520, 640, 820
  kind?: 'dialog' | 'alert';        // alert: role alertdialog, a click outside does nothing
  placement?: 'centre' | 'top';     // top 96: Search
  initialFocus?: 'first' | 'safe' | 'primary'; busy?: boolean; settleMs?: number;
  children: Snippet; actions: Snippet<[Gate]>; aside?: Snippet;     // aside: left of the footer (webu: Cancel)
  onclose: (reason: 'esc' | 'outside' | 'button') => void;
  focusBack?: () => boolean;        // asked as it closes; false: the caller focuses what it opened (Search)
}
```

Scrim `--scrim`, grid-centred with padding 24 (no translate, so text stays sharp). Panel `surface-card`, 1 px `line-strong`, radius 14, padding 22, gap 16, max-height `100vh - 48px`, the body scrolls, title and footer stay. Title `text-dialog`. Footer: right aligned, gap 8, Cancel `ghost` then the action `primary` (destructive: `danger`, and focus starts on Cancel). No close cross. Esc and a click outside cancel unless `busy`. Form rows inside are a `CardList` of `SettingRow`s with inputs (200 or 250 wide). A dialog over the settings window has its own scrim; Esc closes the dialog first. `settleMs` (500 browser, 700 for anything that runs something) keeps the action disabled until it was on screen that long and takes single, trusted clicks only: `Gate` (`gate.svelte.ts`, gains `ms = 700`) is handed to `actions` (`gate.armed`, `gate.takes(event)`).

`ConfirmDialog { open; title; text?; confirm: { label; danger?; busy? }; cancelLabel?; onconfirm; oncancel; settleMs? }`.

`Window { open; title; label; closeLabel?; nav: Snippet; children; onclose }` (Settings; `closeLabel` names the X, "Close" without it): `min(1040px, 100vw - 48px)` x `min(720px, 100vh - 48px)`, `surface-ground`, 1 px `line-strong`, radius 14, `shadow-window`; left 216 `surface-side` with right line, padding 18 10, title `text-title` padding 2 10 16; right: top strip 48 with the close button (30, icon 17, padding 0 12), then the content. X, Esc and a click outside close.

#### Cards and rows

`CardList`: group label + bordered list.

```ts
interface CardListProps {
  label?: string; labelTone?: 'strong' | 'plain';   // strong 600 (panels, Inbox), plain 400 (settings, as drawn)
  action?: Snippet; hint?: string;                  // right: ghost sm button, or 12.5 muted text ("tokens", padding-right 13)
  fold?: boolean; open?: boolean; mark?: MarkState; // Context: chevron 13, label, dot
  density?: 'panel' | 'page' | 'settings'; children: Snippet;   // label row 26 / 30 / 20
}
```

Card: `surface-card`, 1 px `line`, radius 8, overflow hidden, rows split by 1 px `line`. `section` with `aria-labelledby`; folded: only the label row (26). An empty group shows its word as a row (`EmptyState row`); an area whose spec says so leaves it out (Git).

| Row | Props | Looks |
|---|---|---|
| `SettingRow` | `label`, `detail?`, `icon?`, `leading?`, `value?`, `mono?`, `onclick?`, children (controls) | padding 11 14, gap 13; icon 16 `fg`; second line 12.5 `muted` (12.69 in the mock, .94em); value `muted`; heights 2.6. The label names the control (`aria-labelledby`) |
| `ItemRow` | `mark?`, `icon?`, `leading?`, `title`, `mono?`, `source?`, `detail?`, `value?`, `status?: { text, tone }`, `trailing?`, `chevron?`, `selected?`, `hasKids?`, `size?: 'two' \| 'one' \| 'compact' \| 'popover'`, `onclick?` | `two`/`one`: padding 9 13, gap 13, mark column 16, title base (line-height 1.45), detail 13 `muted`, value 13 `muted` tabular right: 56 / 38. `compact`: 38, padding 0 13, gap 11, source 12.5 `muted` (margin-left 7), status 12.5. `popover` (a list in a popover, `webi` `webn`): as `compact`, padding 0 12, 13 px, icon column 15. Hover `hover`, selected `selected`. A `<button>` when `onclick` is set |
| `KidRow` + `TreeLines { level, bars, last }` | `mark`, `title`, `value`, `level = 1`, `bars`, `last`, `onclick` | 34, padding 0 13 0 46 (+33 per level), gap 11, 13 `nav`; list padding-bottom 6. One unbroken 2 px `line-strong` line from the parent's mark (left 20, starts 11 under its middle) to the last child, elbow radius 8, 17 wide. Drawn with spans, no SVG |
| `DetailRow` | children | `surface-detail`, padding 11 13 12 40, gap 11, 12.5; `kv` grid 72 + 1fr (gap 5 / 10); tool list rows 28 split by `line-strong` |
| `KeyValueRow` | `name`, `value?`, `mono?`, children | 36, padding 0 13, gap 12, 13; name `muted`, value right, cut |
| `BarRow` | `name`, `percent`, `value`, `tone?` | `KeyValueRow` with `ProgressBar` 110 and a 44 px value |
| `FileRow` | `status`, `name`, `path?`, `added?`, `removed?`, `binary?`, `selected?`, `action?: { label, icon, onclick }`, `onclick` | 38, padding 0 4 0 13, gap 4; `StatusLetter`, name base, path 12.5 `muted`, counts 12.5 tabular, icon button 30 |
| `LogRow` | `time`, `kind`, `text`, `tone?` | grid 58 / 52 / 1fr, gap 8, padding 7 13, 12.5/1.45; only the text takes the tone |
| `AddRow` | `label`, `onclick` | padding 11 14, gap 13, plus 17, `muted`, hover `hover` + `fg` |
| `NavRow` | `icon?`, `mark?`, `leading?`, `label`, `trailing?`, `keys?`, `count?`, `selected?`, `indent?`, `onclick` | 30, padding 0 10, gap 9, radius 6, `nav`, icon 16 (15 in settings) `muted`; hover `hover` + `fg`; selected `selected` + `fg`, `aria-current` |
| `MasterRow` | as `NavRow` | 48 (add row 40), gap 11, mark 28 (folder 19); the settings lists |
| `TreeRow` | `depth`, `kind`, `open?`, `name`, `status?`, `selected`, `focused`, `ignored?`, `edit?: Snippet` | 28, padding-left 8 + 15 per level, gap 9, 13; chevron 13, icon 15; name in the status colour; right: letter 13/600 for a file, dot 8 for a folder. `role="treeitem"` |

`StatusLetter`: 14 wide, 12/700, centred (as git.md 2.0): M and T `attention`, A and untracked (shown as A) `ok`, D `error`, R and C `attention` with the tooltip "old -> new", `!` (conflict) `error`.

`StickyFoot` (the commit block): `position: sticky; bottom: 0; margin-top: auto`, the surface's own ground, gap 10, padding-bottom 14. `PanelBody`: the paddings of 2.6, scrolls. `PageBody { width }`: padding 26 34, centred column, gap 22.

#### Bars, tabs, dividers

`Bar { inset: 'chat' | 'file' | 'panel' | 'browser'; top?: boolean; gap? }`: 46 high with 1 px `line` above and below (`top={false}` under another bar); padding 0 12 0 22 / 0 18 / 0 8 0 16 / 0 10; gap 8 (file 10, browser 2). Title base 600 cut, subtitle `muted`. The shell's `HeaderBar` and `RightPanel`, the Git diff header and the browser bar are made of it.

`Tabs { value (bindable); items: { value, label }[]; label }` (Loaded, Usage, Log): row with bottom `line`, padding 0 8, gap 2, sticky, the surface's ground; tab padding 9 10, base, `muted`; on `fg` with a 2 px bottom line in `fg`; 41 high. `role="tablist"`, arrows move and activate.

`Divider { vertical? | label? }`: 1 px `line`; vertical 1 x 20, margin 0 6; with a label: 12.5 `muted` between two lines, gap 14 ("Continued in Claude Personal, 19:42").

`TabClose { onclose }`: a closable tab's close mark (window tabs, terminal tabs): 20 x 20, radius 5, icon `x` 13, in the tab's own colour, hover `hover` + `fg`, pressed within a 24 px hit area. It is no button and is `aria-hidden`: a tab is one control (a button inside `role="tab"` is a control in a control, axe `nested-interactive`), and the keyboard and screen readers close it with Delete, which the tab announces (`aria-keyshortcuts`). It never takes the focus, and its press does not reach the tab.

`ResizeHandle { axis; value; min; max; default; onchange }`: 6 px hit area on the edge, 1 px `line-strong` while hovered or dragged, 2 px `primary` (the focus ring's colour) while the keys have it; arrows move by 16, Home and End go to the ends, double click restores.

#### Identity and marks

`StateMark { state: MarkState; size?: 'md' | 'badge' | 'lg'; label?: string }`, a centred 16 px box in rows (12 px column in the side bar):

| State | Looks | Name |
|---|---|---|
| `working` | ring 12, border 2 `line-strong`, top `primary`, 1.1 s; `badge` 9 / 1.5; `lg` 22 / 2 | Working |
| `needsYou` | dot 8 `attention-fill`, inner edge `--edge-attention`; `badge` 7 | Needs you |
| `result`, `done` | dot 8 `ok-fill`, inner edge `--edge-ok` | New result, Finished |
| `failed` | dot 8 `error-fill` | Failed |
| `stopped`, `available` | ring 8, inset 1.5 `muted` | Stopped, Available |
| `off` | dot 8 `selected` | Off |
| `none` | empty 8 | none (`aria-hidden`) |

`role="img"`, `aria-label`, tooltip with the name, `data-mark`.

`AccountAvatar { letter; color; size?: 16 | 18 | 20 | 22 | 26 | 28 | 34 | 44; label }`: square, radius 6 (8 from 34), white letter 700 (12 up to 22; 26-28: 12; 34: 14; 44: 18). Only `#rrggbb` reaches the style; ink by the better contrast.

`ProfileRing { initials; color; size?: 18 | 20 | 22 | 24 | 28 | 44; label }`: circle, inset 2 px ring, two letters 600 -0.02em in `fg` (12 up to 28, 18 at 44). This is the browser spec's `GitProfileMark` and the base of git.md's `AuthorRing` (which looks the profile up by e-mail).

`HostBadge { letter; size?: 26 | 32; label }`: `selected`, radius 7 / 8, 12 / 14 700. Letters: G GitHub, L GitLab, B Bitbucket, F Gitea or Forgejo, A Azure DevOps, S other over SSH. No host logos.

`CountBadge { value }`: min 20 x 18, radius 9, padding 0 6, 12/600, `attention-fill` + `on-attention`; only the Inbox.

`RefPill { kind: 'head' | 'local' | 'remote' | 'tag' | 'worktree'; name }`: 20, padding 0 7, gap 4, 12, radius 4 (tag 10), icon 11, max 124 cut; remote and tag: inset 1 px `line-strong`.

`Keys { keys; look?: 'caps' | 'plain' }`: caps 20 high, min 22, padding 0 7, radius 4, `selected`, inset 0 -1px `line-strong`, base 400, gap 4; `plain` ("Ctrl K"): 12 `faint`.

`ProgressBar { value; tone?: 'muted' | 'attention'; width?: 46 | 110 | 120; label }`: 5 high, radius 3, track `selected`, fill `muted`, from 80 % `attention-fill`; `role="meter"`.

#### States and messages

`EmptyState`, `ErrorState`, `LoadingState` share `{ scale?: 'page' | 'panel' | 'row'; title?; text?; actions?: { label; onclick; busy? }[]; live? }`.

| Scale | Looks |
|---|---|
| `page` | centred column, gap 14, padding-bottom 60 (browser 120); title `text-page` (line-height 1.5); text `muted`, max 440, centred; buttons `md`: first `primary`, second `quiet` (a lone Reload is `quiet`); loading: spinner 22, then the text ("Looking for a repository in …") |
| `panel` | padding 16, left; title base 600; text `muted`, margin 4 0 12; buttons `sm`: first `quiet`, second `ghost`; loading: spinner 12 + text `muted` |
| `row` | one 38 px row `muted`, padding 0 13 in a card ("Nothing is running"); a plain line elsewhere ("No changes"); error: the reason `error`, "Try again" ghost `sm`; loading: spinner 12 + "Loading…" |

The title says what is the case, the text why, the button does the one thing. `ErrorState` text is plain, red only in rows and marks; its raw message may be unfolded ("Details") and copied. Loading appears at once, with words; a list that keeps its old rows while it reloads shows a 12 px spinner in its label row instead. `role="status"` / `alert`; `live: false` drops the role of a state that repeats one beside it (the Inbox's second group), so it is told once.

`Skeleton { lines }`: bars `selected`, radius 4, 12 high, opacity .5-1 in 1.6 s. Only where the shape is known and the wait is under a second (transcript, tree); never as decoration.

`Notice { icon; tone?; action?; onclose? }` (inside a column: "Limit reached until 21:00"): `card`, 1 px `line`, radius 8, padding 10 10 10 14, gap 11, icon 17. `NoticeCard` (shell's outcome messages): padding 9 6 9 12, 13, icon 15, up to four lines, ghost `sm` action ("Undo"), close 26; errors border `line-strong` and stay until closed.

`Strip { icon; tone?; children; actions?: Snippet; onclose?; role?: 'status' | 'alert' | 'alertdialog' }` (under a header, over its content): min 48, padding 8 12 8 18, gap 12, `card`, bottom `line`, icon 17 in its tone, text base (line-height 1.45, wraps, gap 1 10), buttons `strip`, `Checkbox sm` `muted` before them. No focus trap. Base of the shell's `ProblemStrip`, Git's `OpStrip` and the strips under a file's header; inside a panel the same content is a `Notice`.

`QuestionStrip` = `Strip` with the role `alertdialog`, an optional "Remember" (`Checkbox sm`) before the buttons, `settleMs = 500` (its `actions` get the `Gate`; a "yes" counts only when armed, a "no" at once) and `progress` 0-1 (a 1 px `fg` line at the bottom). Base of the browser's `AskStrip`, `DownloadStrip`, `NoteStrip`. Esc and Enter outside a button do nothing.

`DecisionFrame { title; context?; tone: 'attention' | 'plain'; children; actions }`: `card`, 1 px `attention-fill` (plain: `line-strong`), radius 14, padding 16, gap 12; title 600, context `muted` right; boxes inside: `ground`, 1 px `line`, radius 8, padding 10 13, mono; actions gap 8, danger at the right. `data-own-esc`. Keys belong to the chat area.

#### Text and code

`CodeText`: `selected`, radius 4, padding 1 5, mono .9em, `select-text`. `MonoText { path? }`: mono .92em; `path` cuts from the left. `CodeBlock { language?; code; runs?; oncopy }`: `card`, 1 px `line`, radius 8; head 30: language 12.5 `muted`, copy button `sm`; code `text-code`, padding 10 13. `DiffRow { row; gutter?; selected?; text }` and `DiffRows { rows; gutter?; text; cap?; label }`: rows 21 (text size 2.5), padding 0 18, gap 10, gutters 24 right aligned `faint`, `white-space: pre`, tints of 2.3; `fold` 28 high with a line above and below (12.5 `faint`, a button), `note` 28 `muted`; `text` renders a line (areas pass `VisibleText`). `DiffRows` is the plain list (permission cards, transcript: chat's `DiffBlock`); long diffs are windowed by Git's `DiffView` (GT-4; the file tab mounts it), which draws `DiffRow`s.

#### Type listing

```ts
// ui/types.ts. "bindable" props are marked with $; V extends string.
interface Choice<V> { value: V; label: string; detail?: string; icon?: IconComponent; leading?: Snippet; disabled?: boolean; why?: string }
interface PressableProps extends HTMLButtonAttributes { why?: string; busy?: boolean; pressed?: boolean; inset?: boolean; children: Snippet }
interface PanelButtonProps { label: string; icon: IconComponent; on: boolean; mark?: 'working' | 'needsYou' | null; onclick: () => void }

interface SwitchProps { $checked: boolean; label?: string; labelledby?: string; describedby?: string; disabled?: boolean; why?: string; busy?: boolean; onchange?: (on: boolean) => void }
interface CheckboxProps { $checked: boolean | 'mixed'; size?: 'sm' | 'md'; label?: string; children?: Snippet; disabled?: boolean; why?: string; onchange?: (on: boolean) => void }
interface RadioGroupProps<V> { $value: V | null; label: string; items?: Choice<V>[]; children?: Snippet; onchange?: (v: V) => void }
interface ChoiceTilesProps<V> { $value: V | null; label: string; items: (Choice<V> & { preview?: Snippet })[]; columns?: 1 | 2 | 3; onchange?: (v: V) => void }
interface SegmentedProps<V> { $value: V; label: string; items: Choice<V>[]; disabled?: boolean; onchange?: (v: V) => void }
interface ChipsProps<V> { $value: V; label: string; items: Choice<V>[]; role?: 'tabs' | 'radio'; controls?: string; onchange?: (v: V) => void }
interface SelectProps<V> { $value: V | null; label: string; items?: Choice<V>[]; groups?: { label: string; items: Choice<V>[] }[]; placeholder?: string; width?: number; mark?: Snippet<[value: V, size: 18 | 26]>; disabled?: boolean; why?: string; busy?: boolean; add?: { label: string; onselect: () => void }; onchange?: (v: V) => void }
interface SliderProps { $value: number; min: number; max: number; step?: number; label: string; format?: (n: number) => string }

interface FieldProps { label: string; error?: string | null; hint?: string; children: Snippet<[{ id: string; describedby?: string; invalid: boolean }]> }
interface InputProps extends Omit<HTMLInputAttributes, 'size'> { $value: string; size?: 'md' | 'sm' | 'xs'; mono?: boolean; bare?: boolean; invalid?: boolean; leading?: Snippet; trailing?: Snippet; $ref?: HTMLInputElement }
interface SearchFieldProps { $value: string; placeholder: string; size?: 'md' | 'pop'; toggles?: Snippet; busy?: boolean; onclear?: () => void; onkeydown?: KeyboardEventHandler; $ref?: HTMLInputElement }
interface TextareaProps extends HTMLTextareaAttributes { $value: string; bare?: boolean; maxHeight?: number; invalid?: boolean; $ref?: HTMLTextAreaElement }
interface FilePickProps { accept?: string; multiple?: boolean; onpick: (files: File[]) => void; children: Snippet<[{ open: () => void }]> }

interface MenuRootProps { $open?: boolean; kind: 'pick' | 'action'; children: Snippet }
interface MenuContentProps { width?: number; side?: Side; align?: Align; offset?: number; label?: string; children: Snippet }
interface MenuItemProps { icon?: IconComponent; leading?: Snippet; children: Snippet; detail?: string; tone?: Tone | 'faint'; keys?: string; more?: boolean; danger?: boolean; disabled?: boolean; why?: string; busy?: boolean; onselect: (e: Event) => void }
interface MenuPickProps extends Omit<MenuItemProps, 'keys' | 'more' | 'danger' | 'onselect'> { value: string; mark?: MarkState; onselect?: () => void }
interface PopoverContentProps { width?: number; pad?: 'list' | 'info'; side?: Side; align?: Align; offset?: number; label: string; initialFocus?: 'first' | 'none'; anchor?: HTMLElement | null; keep?: HTMLElement | null; children: Snippet }   // `keep`: what a press does not close it from (default: the anchor with `initialFocus: 'none'`, the field its rows belong to); a press in an anchor that only places it closes it and the focus goes where it pressed
interface PickItemProps { value: string; label: string; match?: [number, number][]; hint?: string; detail?: string; path?: string; icon?: IconComponent; leading?: Snippet; right?: Snippet; disabled?: boolean; onselect: () => void }
interface TipProps { text: string; keys?: readonly string[]; side?: Side; off?: boolean; children: Snippet<[{ props: Record<string, unknown> }]> }
interface ConfirmDialogProps { $open: boolean; title: string; text?: string; confirm: { label: string; danger?: boolean; busy?: boolean }; cancelLabel?: string; settleMs?: number; onconfirm: (e: UserEvent) => void; oncancel: () => void; children?: Snippet }
interface WindowProps { $open: boolean; title: string; label: string; nav: Snippet; children: Snippet; onclose: (reason: 'esc' | 'outside' | 'button') => void }

interface SettingRowProps { label: string; detail?: string | Snippet; detailTone?: Tone; icon?: IconComponent; leading?: Snippet; value?: string; mono?: boolean; disabled?: boolean; onclick?: () => void; children?: Snippet }
interface ItemRowProps { size?: 'two' | 'one' | 'compact' | 'popover'; mark?: MarkState; icon?: IconComponent; leading?: Snippet; title: string | Snippet; mono?: boolean; source?: string; detail?: string | Snippet; value?: string; status?: { text: string; tone: Tone }; trailing?: Snippet; chevron?: 'right' | 'down'; selected?: boolean; hasKids?: boolean; as?: 'button' | 'radio' | 'div'; disabled?: boolean; onclick?: (e: MouseEvent) => void; oncontextmenu?: (e: MouseEvent) => void }
interface KidRowProps { mark?: MarkState; title: string | Snippet; value?: string; level?: number; bars?: boolean[]; last?: boolean; onclick?: () => void }
interface KeyValueRowProps { name: string; value?: string; mono?: boolean; tone?: Tone; children?: Snippet }
interface BarRowProps { name: string; percent: number | null; value: string; tone?: 'muted' | 'attention'; title?: string }
interface FileRowProps { status: 'M' | 'T' | 'A' | 'D' | 'R' | 'C' | '?' | '!'; from?: string; name: string; path?: string; added?: number | null; removed?: number | null; binary?: boolean; selected?: boolean; action?: { label: string; icon: IconComponent; busy?: boolean; onclick: () => void }; onclick: (e: MouseEvent) => void; oncontextmenu?: (e: MouseEvent) => void }
interface LogRowProps { time: string; kind: string; text: string | Snippet; tone?: Tone }
interface AddRowProps { label: string; busy?: boolean; onclick: () => void }
interface NavRowProps { icon?: IconComponent; mark?: MarkState; leading?: Snippet; label: string; trailing?: Snippet; keys?: string; count?: number; selected?: boolean; indent?: number; tone?: 'nav' | 'muted' | 'faint' | 'error'; onclick: (e: MouseEvent) => void }
interface TreeRowProps { depth: number; kind: 'folder' | 'file'; open?: boolean; name: string; status?: 'M' | 'A' | 'D' | 'R' | '!' | null; selected?: boolean; focused?: boolean; ignored?: boolean; dirty?: boolean; edit?: Snippet; trailing?: Snippet; onclick: (e: MouseEvent) => void; oncontextmenu?: (e: MouseEvent) => void }
interface TreeLinesProps { level: number; bars: boolean[]; last: boolean }

interface BarProps { inset: 'chat' | 'file' | 'panel' | 'browser'; top?: boolean; gap?: number; title?: string; subtitle?: string; children?: Snippet }
interface TabsProps<V> { $value: V; label: string; items: Choice<V>[]; controls?: string; onchange?: (v: V) => void }
interface DividerProps { vertical?: boolean; label?: string }
interface ResizeHandleProps { axis: 'x' | 'y'; $value: number; min: number; max: number; default: number; label: string; onend?: (v: number) => void }
interface StateMarkProps { state: MarkState; size?: 'md' | 'badge' | 'lg'; label?: string }
interface AccountAvatarProps { letter: string; color: string; size?: 16 | 18 | 20 | 22 | 26 | 28 | 34 | 44; label?: string }   // no label: aria-hidden
interface ProfileRingProps { initials: string; color: string; size?: 18 | 20 | 22 | 24 | 28 | 44; label?: string }
interface HostBadgeProps { letter: string; size?: 26 | 32; label?: string }
interface CountBadgeProps { value: number; label: string }
interface RefPillProps { kind: 'head' | 'local' | 'remote' | 'tag' | 'worktree'; name: string }
interface KeysProps { keys: readonly string[]; look?: 'caps' | 'plain' }
interface ProgressBarProps { value: number; tone?: 'muted' | 'attention'; width?: 46 | 110 | 120 | 'full'; label: string }
interface StateViewProps { scale?: 'page' | 'panel' | 'row'; title?: string; text?: string | Snippet; details?: string; actions?: { label: string; busy?: boolean; onclick: () => void }[]; live?: boolean }
interface NoticeProps { icon: IconComponent; tone?: Tone; action?: { label: string; onclick: () => void }; onclose?: () => void; children: Snippet }
interface StripProps { icon: IconComponent; tone?: Tone; role?: 'status' | 'alert' | 'alertdialog'; actions?: Snippet; onclose?: () => void; children: Snippet }
interface QuestionStripProps extends Omit<StripProps, 'role' | 'actions'> { $remember?: boolean; settleMs?: number; progress?: number | null; actions: Snippet<[Gate]> }
interface DecisionFrameProps { title: string; context?: string; tone?: 'attention' | 'plain'; children: Snippet; actions: Snippet }
interface CodeBlockProps { code: string; language?: string; runs?: { text: string; cls: string | null }[][]; oncopy?: () => void }
type DiffLine = { kind: 'context' | 'add' | 'del'; old: number | null; new: number | null; text: string }
  | { kind: 'hunk' | 'note'; text: string } | { kind: 'fold'; from: number; count: number; text?: string };
interface DiffRowProps { row: DiffLine; gutter?: 'both' | 'none'; selected?: boolean; text?: Snippet<[string]>; onunfold?: () => void }
interface DiffRowsProps { rows: DiffLine[]; label: string; gutter?: 'both' | 'none'; cap?: number; text?: Snippet<[string]>; onunfold?: (row: number) => void }

interface SpinnerProps { size?: 9 | 12 | 16 | 22 }
interface RadioProps<V> { value: V; detail?: string; disabled?: boolean; children: Snippet }
interface FieldToggleProps { $pressed: boolean; label: string; text: string; keys?: readonly string[] }
interface PickListProps { $value: string; label: string; highlight?: 'first' | 'none'; children: Snippet }
interface MasterRowProps extends Omit<NavRowProps, 'indent' | 'keys' | 'count'> { detail?: string }
interface DetailRowProps { children: Snippet }
interface PanelBodyProps { children: Snippet; $ref?: HTMLElement }
interface PageBodyProps extends PanelBodyProps { width: number }
interface StickyFootProps { children: Snippet }
interface StatusLetterProps { status: FileRowProps['status']; from?: string }
interface NoticeCardProps extends NoticeProps { onclose: () => void }                 // kind `notice` in the registry
interface SkeletonProps { lines: number; label: string }
interface CodeTextProps { children: Snippet }
interface MonoTextProps { text: string; path?: boolean }
interface BrandMarkProps { size?: number }
```

Added by the areas after this listing, in `ui/` beside the others (DS-4 recorded them; `ui/types.ts` has the exact types):

| Primitive | What it is | Asked by |
|---|---|---|
| `BrowserProfileMark { label; color; size?: 18 \| 20 \| 24; alone? }` | A browser profile: the first letter of its name on its colour, in a circle (a square is an AI account, a ring a Git profile); `letterGround` darkens a colour that no letter reads on | BP-1 |
| `Tag { text; tone?: 'muted' \| 'attention' \| 'error' }` | A word that says what a thing does beside its name, 22 high, radius 4 ("runs a program" in the trust dialog); not a control | CH-2 |
| `StepDots { done; current; label }` | Where one is in a few steps: a 6 px dot each, filled once done; no numbers | CH-2 |
| `ChipToggle { pressed; label; keys? }` | One pill that switches something, with the look of `Chips` and `aria-pressed` (Replace, Filter in find in files) | FE-2 |
| `ColorDots { value; label; items }` | One of a few named colours in a row; arrows, Home and End choose | BP-1 |
| `DecisionBox { mono?; max? }` | What a decision is about in full, inside `DecisionFrame`; scrolls from `max` | DS-3 |
| `KidList` | The rows that hang off the row above (`KidRow`s), no line between them and it | DS-3 |
| `Lightbox { open; label; src; failed?; onprev?; onnext?; onclose; actions? }` | A picture over the dimmed app, at most 92 % of the window; arrows step, Esc and a click outside close | CH-1 |
| `PickList.Add`, `PickList.Failed` | The add row and the failed state of a pick list | DS-3 |
| `TabClose { onclose }` | A closable tab's close mark, for the pointer only: no button, `aria-hidden` (Bars, tabs, dividers) | DS-4 |
| `Tooltip.Provider` | The page's one tooltip layer (`TipLayer`) around the app | DS-2 |

Every `AccountAvatar` takes `letterGround` too, so a stored colour of the rings (teal #12877d, 4.39:1 under white) carries its letter at 4.5:1.

Options the areas added to the primitives of the listing (`ui/types.ts` has their exact types): `Input bare="line"` (no box among other controls, the focus a line under the text: a card's reason, a choice's own words; CH-2); `SearchField size="bar"` (48 px over the whole width: Search) and `invalid`; `Textarea mono`, `minHeight`, `maxRows`; `Select width="full"` (a field's width and height in a form row), `menuWidth`, `empty`, `tone="attention"` (the chosen one is gone), `mark`; `Dialog settleOn` (the action settles again when what it asks about changes; CH-2) and `steady` (keeps its top while its content changes); `Popover.Content width="anchor"` and `boundary`; `Menu.Content maxPicks`; `SettingRow why`, `tone`, `struck`; `ItemRow busy`, `why`, `detailTone`; `FileRow grid` (a row of a grid that holds its buttons in cells, DS-4).

### 2.11 What each screen is made of

Only what differs from the defaults above.

| Screen | Primitives and values |
|---|---|
| `work` | side bar `NavRow`s (chat rows `indent` 30, `StateMark`, `AccountAvatar` 16; project rows the shell's own, on `Pressable`: 600 `nav`, chevron 13 `muted`, gap 9), `Bar chat`, `Button quiet sm` account chip (avatar 18, "9% left" `attention` tabular, chevron 13), `IconButton` dots, `PanelButton`s, `CardList` Working / Background / Finished with `ItemRow`, `KidRow`, hint "tokens" |
| `bare` | as `work`, divider before the panel buttons (margin-left 4, padding-left 10, margin-right -8) |
| `plus` `plusg` `plusf` | `Popover list` 200 / 250 / 330, `Popover.Head`, `PickList`, `Menu.Add` "New file" |
| `tabs` | window tabs (shell): 30, padding 0 11 (29 with the close mark), radius 6 |
| `inbox` | `PageBody` 720, `CardList` (label row 30), `ItemRow` with avatar 20 right, `KidRow`, ghost "Stop all" |
| `term` | `Button quiet sm` tab on `surface-side`, icon buttons 15, ANSI colours |
| `new` | hero, composer 760 x 120, `Button outline chip` project and account, `Divider vertical`, ghost chips, `IconButton lg primary` |
| `dec` | `DecisionFrame`, hint "Ctrl Enter", quiet "Always allow…", danger "Deny"; the field for a reason between them is chat.md 2.13 |
| `limit` | `Notice` with clock, `CodeText`, quiet `sm` "Changed files" |
| `acc` | `Menu pick` 344, two labels, rows 57, avatar 26, limit lines `attention` 12.5, check 16, Add |
| `cont` | `Dialog lg`, move card (padding 13 16, gap 13, line-height 1.35, avatars 34, arrow 20), list with one `attention` line |
| `moved` | `Divider label` |
| `one` | ghost `sm` back (margin-left -8), `text-title`, `KeyValueRow`s, task row, step rows (34 + 36 + mono), `Button danger full` |
| `changes` `ch1` `chr` | picker row 34 (padding 8 14 0 5): ghost `sm` pickers, Pull / Push (quiet when there is something), `CardList`s of `FileRow`, `StickyFoot` with bare `Textarea` (min 92), profile button, `Checkbox sm` Amend, full primary Commit; `chr`: `Menu pick` 340 with dots and an `error` second line |
| `ch0` | `EmptyState panel` |
| `chd` | `Bar file`, `Chips` tabs, Git's `DiffView` |
| `files` `file` | `SearchField` 30, `TreeRow`s; `Bar file`, code gutter 24, 21 px lines |
| `ctx` `ctxm` `ctxe` | `Tabs`, folding `CardList`s with marks, `ItemRow compact`, `DetailRow` (quiet `sm` + ghost `sm`; skills, hooks and plugins unfold too) |
| `ctxu` `ctxl` | `BarRow`s, ghost "Compact now"; `Chips radio`, `LogRow`s, ghost "Copy" |
| `git` `git1` `gitst` `gite0` | toolbar 56 `surface-side`: selectors and tools (built in `components/git` from `Pressable`), separators; refs: `SearchField` "Filter", headings 13/600 (padding 12 4 6, icon 14), tiles = cards with padding 4 and rows 28; graph head 32, rows 30; commit column as `changes` |
| `gitr` `gits` | two selectors, `Menu pick` 340 |
| `gitc` | `text-title`, `KeyValueRow`s, `FileRow`s, quiet + two ghost `sm` |
| `gitd` | `Bar file top={false}` with a close button, `Chips`, ghost buttons, hunk bar 39 (`card`, padding 6 14), `DiffView` |
| `gitm` | `Menu pick` 322, rings 28, Add |
| `gitl` | "Publish" tool, `NavRow` "Add a remote" (plus 13) in the Remote tile, no Fetch or Pull |
| `git0` `gite` `gitw` | `EmptyState` / `ErrorState` / `LoadingState page` |
| `web` `webl` | `Bar browser`: icon buttons 17 (disabled .38), address field 32 (`card`, 1 px `line`, padding 0 5 0 4, gap 9, margin 0 8), site button 26 x 24 (icon 15), host 600 + path `faint`, state chip 24 (12.5, padding 0 7, gap 6, icon 14; `attention` when "Web"), ghost `strip` profile button (ring 20, max 170) |
| `web0` `webq` | field border `fg` while editing; `PickList highlight="none"` in a list popover under it (top 38, full width), rows 36, group label "Search with" |
| `webs` | chat column 42 % with `Bar chat`, right 1 px `line`; split button `active` |
| `webi` `webn` | `Popover info` 330: head (icon 17, gap 12, name 600, state `muted`), label 13/600 (padding 14 0 6), `CardList` rows 38 (13, icon 15, `sm` remove button), full primary or quiet button (margin-top 12) |
| `webp` `webm` | `Menu pick` 230 rows 40 with rings 24, divider, Private (`eye-off` 22); `Menu action` 250 with key hints, `Stepper`, dividers |
| `weba` `webd` `webx` `weby` | `QuestionStrip` 48: `Checkbox sm` Remember, quiet / primary `strip` buttons, ghost for the third action; `attention` icon and words where the page could harm |
| `webe` | `ErrorState page`, a lone quiet Reload, padding-bottom 120 |
| `webu` | `Dialog md` 500: mono address in a field (min 36, padding 8 11, wraps), Cancel as `aside`, quiet "System browser", primary "Open here" |
| `set` `sedit` | `Window`, `NavRow` groups (gap 14), `CardList plain`, `SettingRow` + `Switch` / `Select` / `Segmented` / quiet `sm` |
| `slook` | `ChoiceTiles` previews, `Segmented`, `Select` |
| `skeys` | `SettingRow` + `Keys`, ghost "Reset" |
| `sai` `sgp` `sproj` | `MasterRow` list 224 with right line, head (mark 44, `text-page`, `muted` line, dots), cards; `HostBadge` rows with chevron 15 that unfold, `AddRow` |
| `slink` `shost` | `Dialog` 440 / 520, `ChoiceTiles`, `SettingRow` + `Input` 200 / 250 |
| `stools` `sperm` `sweb` | `SettingRow`s with value, `Switch`, icon button; primary "Add", `Select` with an avatar |
| `sdata` | `BrandMark` 46, `text-title`, quiet `md`, `SettingRow`s |

### 2.12 States that are not drawn, in the same language

- Selected and focused differ: selection is a fill, focus is the ring.
- A menu whose data loads: the rows it knows, then a row with a spinner and "Loading…"; failed: the reason in `error` 12.5 and a row "Try again".
- A row whose action runs: its control is `busy`; the row stays.
- A control blocked by a managed policy: `why` with the policy's words ("Set by your organization"); the control keeps its place.
- A switch that could not be saved returns to its old place and the row's second line says why in `error`, with "Try again".
- Drag over a drop target: its 1 px border dashed (the composer's `edge`), `hover`.
- Long menus: max height 60 % of the window, scroll inside.
- Windows under 1100 px: `shell.md` 2.13; dialogs and the settings window clamp to window − 48 px, the settings menu stays 216.
- Offline fonts: the fallbacks keep every row height.

---

## 3. Remove

Done: DS-1 to DS-4 and the areas removed everything in this table; none of the files, folders, classes or variables is left (DS-4, 2026-11-27). `.monolith-terminal` stays as the terminal host's class, without its black rules; the one `breathe` keyframe left is `Skeleton`'s.

| What | Why, proof, what must change |
|---|---|
| `components/ui/{alert-dialog,button,dialog,dropdown-menu,kbd,popover,tabs,tooltip}/` (53 files) | Importers outside `ui`: button 68, dropdown-menu 37, dialog 22, alert-dialog 15, popover 11, tooltip 9, tabs 1 (`extensions/library/AccountExtensions`), kbd 1 (`Shortcut`). Deleted when the last importer moved (DS-4) |
| `components/session/SessionPill.svelte` | No importer (checked by path and tag). `PILL_LABEL`, `sessionPill` in `sessions/state.ts` stay (QuitDialog) |
| `IconButton`, `Shortcut`, `SidebarItem`, `StateIcon`, `ProfileAvatar`, `sidebar/AccountAvatar`, `chat/panel/PanelEmpty`, `extensions/ChoiceSwitch`, `settings/SectionHeading`, `layout/PanelTabs` | Replaced 1:1 (4); the first four areas that rewrite their importers delete them, DS-4 the rest |
| `apps/desktop/components.json` | Nothing reads it but the shadcn generator |
| `.eyebrow` utility (30 uses), `.monolith-terminal` black rules, `.shimmer` stays, `--sidebar-w`, `--titlebar-h`, `--statusbar-h`, `--state-*`, `--bubble`, `--code`, `--code-head`, `--inline-code`, `--composer`, `--popover*`, `--secondary*`, `--accent*`, `--muted`, `--destructive`, `--input`, `--ring`, `--backdrop`, `--shadow-color`, `--sidebar*`, `--border*`, `--foreground`, `--background`, `--body`, `--faint` (old names) | The codemod (5.9) renames every use; `grep -rE "var\(--(foreground\|background\|body\|border\|state-)" src` must be empty after DS-1 |
| `.dark` class and the `dark` variant | `grep -rn "dark:" src` finds only two object keys; `CommitGraph:255` uses `:global(.dark)`. `data-theme` is the only switch |
| `strokeWidth=` overrides (15), `LoaderCircle` (64), `animate-pulse` (4), four `pulse`/`breathe` keyframes | Replaced by `StateMark`, icon stroke 1.6 |
| Settings keys | none of this area. `ui.defaultProfile`, `notifications.*` etc. belong to others |
| IPC commands | none |
| i18n keys | `settings.themeHint` (no explaining sentences); `settings.theme.light` becomes "Fog"; new area `ui.` (5.10) |
| Tests | none go. Changed: `resolve.test.ts:288-300` (new swatches, distance 20 degrees from the new state hues), `chats.test.ts:106-124` (moves to `identity.test.ts`), `stores.test.ts` (two new keys), `state.test.ts` (`data-mark`) |

---

## 4. Keep and restyle

Kept as they are: bits-ui behaviour, `cn()` by name, `Gate`/`clicked`/`safeFocus`, `notices` store API, Tooltip delay 300 ms and `ignoreNonKeyboardFocus`, Markdown rendering (no `@html`), `VisibleText`, forced-colours and reduced-motion backstops, `user-select` rules, `assetsInlineLimit` for fonts, OFL exception (ADR 0007).

| Old | New |
|---|---|
| `Button` default / outline / secondary / ghost / destructive / link | `primary` / `quiet` (actions) or `outline` (pickers) / `quiet` / `ghost` / `danger` / `link` |
| `size="sm"` 28, default 32, icon 32/28/24 | `sm` 26, `md` 32, `IconButton` lg/md/sm |
| Raw `<button>`: menu trigger, list row, tree row, tab, icon, chip, inline action, disclosure | `Button chevron`, `ItemRow`/`NavRow`, `TreeRow`, `Tabs`/`Chips`, `IconButton`, `Button chip`, `Button link` or ghost `sm`, `CardList fold` or `ItemRow chevron` |
| `DropdownMenu.*` with checks drawn by hand | `Menu kind="pick"` with `Picks` (check drawn by the component) or `kind="action"` |
| `AlertDialog.*` | `ConfirmDialog` or `Dialog kind="alert"` |
| `CommandPalette`, `QuickOpen`, `SlashMenu`, `AtPicker` lists | `PickList` |
| Seven switches, 17 checkboxes, 13 radios, 17 selects | `Switch`, `Checkbox`, `RadioGroup`/`ChoiceTiles`/`Segmented`, `Select` |
| `eyebrow` headings | `CardList` label or `Menu.Label` |
| Pills (1.4) | see there |
| `title=` on controls | `Tip` through the component; on cut text `use:fullText` |
| `DiffView`, `PatchView`, `GitDiff` rows | `DiffRows` or `DiffRow` (2.10); each keeps its own data, caps and worker. `ReviewHunk` goes with the review queue (FE-1) |
| Terminal on black in both themes | `side`, ANSI table 2.3 |

Text and class mapping for the codemod: 5.9.

---

## 5. Build, frontend

### 5.1 Files

```
src/app.css                     imports only: tailwindcss, tw-animate-css, styles/*.css
src/styles/tokens.css           both themes (5.2)
src/styles/theme.css            @theme, utilities, base layer (5.3)
src/styles/prose.css            .md rules, syntax classes, caret, shimmer, checkerboard
src/styles/editor.css           CodeMirror leftovers that cannot live in EditorView.theme
src/lib/theme.svelte.ts         applyTheme, themeNow (reactive), installedFonts (5.4)
src/lib/palette.ts              JS copy of the tokens xterm and tests need; contrast helpers
src/lib/identity.ts             ACCOUNT_COLORS, RING_COLORS, identityColor, ringColor, inkOn, safeColor, initials, hostLetter
src/lib/overlays.svelte.ts      overlay registry (5.7)
src/lib/utils.ts                cn (5.5)
src/lib/components/ui/*.svelte  primitives; ui/menu/, ui/icons/; ui/index.ts
src/lib/dev/gallery/*           dev-only gallery (5.11)
apps/desktop/eslint-rules/ui-classes.js, apps/desktop/ui-debt.json
```

Component files: `Pressable Button IconButton PanelButton Switch Checkbox RadioGroup Radio ChoiceTiles Segmented Chips Select Slider Field Input SearchField FieldToggle Textarea FilePick Popover* PickList* Tip Dialog ConfirmDialog Window CardList SettingRow ItemRow KidRow TreeLines DetailRow KeyValueRow BarRow FileRow LogRow AddRow NavRow MasterRow TreeRow StickyFoot PanelBody PageBody Bar Tabs Divider ResizeHandle Spinner StateMark AccountAvatar ProfileRing HostBadge CountBadge RefPill StatusLetter Keys ProgressBar BrandMark EmptyState ErrorState LoadingState Skeleton Notice NoticeCard Strip QuestionStrip DecisionFrame CodeText MonoText CodeBlock DiffRow DiffRows`, folders `menu/` (Menu, ContextMenu), `icons/`, and `types.ts`, `tv.ts`, `index.ts`. Old shadcn folders stay beside them until DS-4 (`ui/button/` and `ui/Button.svelte` do not collide). Each file states its sizes in one `tv()` recipe or one scoped `<style>`; arbitrary px values are allowed only here.

### 5.2 `styles/tokens.css`

```css
:root, [data-theme='dark'] {
  color-scheme: dark;
  --ground: #000000; --side: #0a0a0a; --card: #101010;
  --selected-base: #1c1c1c; --selected-side: #1c1c1c;
  --hover: rgb(255 255 255 / 6%); --pressed: rgb(255 255 255 / 10%);
  --line: #232323; --line-strong: #3a3a3a; --edge: #6b6b6b;
  --fg: #f5f5f5; --fg-nav: #d4d4d4; --fg-muted: #b0b0b0; --fg-faint: #8c8c8c;
  --primary: #f5f5f5; --primary-hover: #d8d8d8; --on-primary: #000000;
  --attention-text: #f0b03f; --attention-fill: #f0b03f; --edge-attention: transparent;
  --ok-text: #4cc38a; --ok-fill: #4cc38a; --edge-ok: transparent;
  --error-text: #f2776c; --error-fill: #f2776c;
  --thumb: rgb(255 255 255 / 18%); --thumb-hover: rgb(255 255 255 / 30%);
  --syn-keyword: #c4a7ff; --syn-string: #8fd9b0; --syn-number: #f0c27a; --syn-comment: #8c8c8c;
  --editor-selection: rgb(255 255 255 / 14%);
  --lane-0: #5b9dff; --lane-1: #e8a33d; --lane-2: #4cc38a; --lane-3: #c58bff; --lane-4: #f2776c; --lane-5: #3fb5ac;
  --ansi-0: #3a3a3a; --ansi-1: #f2776c; --ansi-2: #4cc38a; --ansi-3: #f0b03f; --ansi-4: #5b9dff; --ansi-5: #c58bff; --ansi-6: #3fb5ac; --ansi-7: #d4d4d4;
  --ansi-8: #8c8c8c; --ansi-9: #ff9c92; --ansi-10: #7fdcae; --ansi-11: #f7cb7c; --ansi-12: #93bfff; --ansi-13: #dab5ff; --ansi-14: #7bd3cb; --ansi-15: #f5f5f5;
  --checker-a: #1b1b1b; --checker-b: #262626;
}
[data-theme='light'] {
  color-scheme: light;
  --ground: #eef0f2; --side: #e2e6e9; --card: #f8f9fa;
  --selected-base: #dde2e6; --selected-side: #d0d7dd;
  --hover: rgb(0 0 0 / 5%); --pressed: rgb(0 0 0 / 9%);
  --line: #d0d6db; --line-strong: #adb6bf; --edge: #6e7882;
  --fg: #14181c; --fg-nav: #2a3138; --fg-muted: #48515a; --fg-faint: #525c66;
  --primary: #14181c; --primary-hover: #33363a; --on-primary: #eef0f2;
  --attention-text: #825200; --attention-fill: #e8a51f; --edge-attention: #b0770e;
  --ok-text: #156b39; --ok-fill: #2c9a5c; --edge-ok: #1f8049;
  --error-text: #b02a19; --error-fill: #b02a19;
  --thumb: rgb(0 0 0 / 20%); --thumb-hover: rgb(0 0 0 / 34%);
  --syn-keyword: #6d35c9; --syn-string: #036a34; --syn-number: #805202; --syn-comment: #525c66;
  --editor-selection: rgb(0 0 0 / 11%);
  --lane-0: #0c5fd1; --lane-1: #8d5901; --lane-2: #037439; --lane-3: #8441c7; --lane-4: #bc2e27; --lane-5: #01716b;
  --ansi-0: #14181c; --ansi-1: #b02a19; --ansi-2: #156b39; --ansi-3: #825200; --ansi-4: #1f5fa8; --ansi-5: #6d35c9; --ansi-6: #0f6b64; --ansi-7: #48515a;
  --ansi-8: #525c66; --ansi-9: #bc2e27; --ansi-10: #037439; --ansi-11: #8d5901; --ansi-12: #0c5fd1; --ansi-13: #8441c7; --ansi-14: #01716b; --ansi-15: #14181c;
  --checker-a: #ffffff; --checker-b: #e6e6e6;
}
/* Derived values stand on every element that carries a theme, so a themed subtree (gallery) is right. */
:root, [data-theme] {
  --selected: var(--selected-base);
  --on-attention: #1c1303; --scrim: rgb(0 0 0 / 55%); --paper: #ffffff; --paper-ink: #14181c;
  --diff-add: color-mix(in srgb, var(--ok-text) 15%, transparent);
  --diff-del: color-mix(in srgb, var(--error-text) 15%, transparent);
  --diff-add-strong: color-mix(in srgb, var(--ok-text) 30%, transparent);
  --diff-del-strong: color-mix(in srgb, var(--error-text) 30%, transparent);
  --editor-find: color-mix(in srgb, var(--attention-fill) 26%, transparent);
  --editor-find-current: color-mix(in srgb, var(--attention-fill) 52%, transparent);
  --editor-flash: color-mix(in srgb, var(--attention-fill) 18%, transparent);
  --ref-head: #2a5ea8; --ref-local: #7a5310; --ref-worktree: #1d6a45; --on-ref: #ffffff;
  --depth-pop: 0 18px 50px rgb(0 0 0 / 45%); --depth-window: 0 24px 70px rgb(0 0 0 / 45%);
}
:root {
  --code-font: 'Geist Mono Variable', 'Cascadia Mono', Consolas, ui-monospace, monospace;
  --ease: cubic-bezier(0.2, 0, 0, 1);
  --fs-caption: 12px; --fs-label: 12.5px; --fs-row: 13px; --fs-base: 13.5px; --fs-title: 17px;
  --fs-dialog: 19px; --fs-page: 21px; --fs-hero: 29px; --fs-code: 12.5px; --lh-code: 21px;
}
/* + [data-text-size='small'|'large'] (2.5), prefers-contrast: more (2.8) */
```

### 5.3 `styles/theme.css`

```css
@theme inline {
  --font-sans: 'Geist Variable', 'Segoe UI Variable Text', 'Segoe UI', system-ui, sans-serif;
  --font-mono: var(--code-font);
  --color-*: initial;            /* DS-4; until then Tailwind's white/black stay for old code */
  --color-ground: var(--ground); --color-side: var(--side); --color-card: var(--card);
  --color-selected: var(--selected); --color-hover: var(--hover); --color-pressed: var(--pressed);
  --color-line: var(--line); --color-line-strong: var(--line-strong); --color-edge: var(--edge);
  --color-fg: var(--fg); --color-nav: var(--fg-nav); --color-muted: var(--fg-muted); --color-faint: var(--fg-faint);
  --color-primary: var(--primary); --color-primary-hover: var(--primary-hover); --color-on-primary: var(--on-primary);
  --color-attention: var(--attention-text); --color-attention-fill: var(--attention-fill); --color-on-attention: var(--on-attention);
  --color-ok: var(--ok-text); --color-ok-fill: var(--ok-fill);
  --color-error: var(--error-text); --color-error-fill: var(--error-fill);
  --color-scrim: var(--scrim); --color-paper: var(--paper); --color-paper-ink: var(--paper-ink);
  --text-*: initial;
  --text-caption: var(--fs-caption); --text-caption--line-height: 1.5;
  --text-label: var(--fs-label); --text-label--line-height: 1.5;
  --text-row: var(--fs-row); --text-row--line-height: 1.5;
  --text-base: var(--fs-base); --text-base--line-height: 1.5;
  --text-title: var(--fs-title); --text-title--line-height: 1.3; --text-title--font-weight: 600; --text-title--letter-spacing: -0.01em;
  --text-dialog: var(--fs-dialog); --text-dialog--line-height: 1.2; --text-dialog--font-weight: 600;
  --text-page: var(--fs-page); --text-page--line-height: 1.2; --text-page--font-weight: 600; --text-page--letter-spacing: -0.015em;
  --text-hero: var(--fs-hero); --text-hero--line-height: 1.2; --text-hero--font-weight: 600; --text-hero--letter-spacing: -0.02em;
  --text-code: var(--fs-code); --text-code--line-height: var(--lh-code);
  --radius-*: initial; --radius-xs: 4px; --radius-sm: 6px; --radius-md: 8px; --radius-lg: 12px; --radius-xl: 14px;
  --shadow-*: initial; --shadow-pop: var(--depth-pop); --shadow-window: var(--depth-window);
  --ease-standard: var(--ease);
  --default-transition-duration: 120ms; --default-transition-timing-function: var(--ease);
}
@utility surface-ground { background-color: var(--ground); --selected: var(--selected-base); }
@utility surface-side { background-color: var(--side); --selected: var(--selected-side); }
@utility surface-card { background-color: var(--card); --selected: var(--selected-base); }
@utility surface-detail { background-color: var(--selected-base); --selected: var(--ground); }
@utility surface-paper { background-color: var(--paper); color: var(--paper-ink); --fg: var(--paper-ink); }
@utility focus-inset { &:focus-visible { outline-offset: -2px; } }
@utility z-sticky { z-index: 10; } @utility z-bar { z-index: 20; } @utility z-resize { z-index: 25; }
@utility z-float { z-index: 30; } @utility z-window { z-index: 40; } @utility z-dialog { z-index: 50; }
@utility z-pop { z-index: 60; } @utility z-notice { z-index: 70; } @utility z-tip { z-index: 80; }

@layer base {
  *, ::before, ::after { border-color: var(--line); }
  html, body { height: 100%; margin: 0; }
  body { background: var(--ground); color: var(--fg); font: 400 var(--fs-base)/1.5 var(--font-sans);
         -webkit-font-smoothing: antialiased; overflow: hidden; user-select: none; }
  button { cursor: default; }
  input, textarea, [contenteditable='true'] { user-select: text; }
  code, pre, kbd, .font-mono { font-variant-ligatures: none; }
  :focus { outline: none; }
  :focus-visible { outline: 2px solid var(--primary); outline-offset: 1px; }
  ::selection { background: color-mix(in srgb, var(--fg) 22%, transparent); color: var(--fg); }
  .lucide-icon, .ui-icon { stroke-width: 1.6; }
  /* scroll bars, reduced motion and forced colours: 2.8 */
}
html[data-pane-live] [data-overlay='menu'], html[data-pane-live] [data-overlay='popover'] { animation: none; box-shadow: none; }
```

Do not write `surface-detail` with `background: var(--selected)`: the property it sets itself would be read.

### 5.4 `lib/theme.svelte.ts`

```ts
export type ThemeSetting = 'dark' | 'light' | 'system';      // stored values stay; shown as Black, Fog, System
export type Theme = 'dark' | 'light';
export type TextSize = 'small' | 'normal' | 'large';
export type CodeFont = 'geistMono' | 'cascadiaMono' | 'cascadiaCode' | 'jetBrainsMono' | 'firaCode' | 'consolas';
export class Look { theme = $state<Theme>('dark'); textSize = $state<TextSize>('normal'); codeFont = $state<CodeFont>('geistMono'); }
export const look: Look;                                      // what is applied; xterm, CodeMirror and frames read it
export function applyLook(root: HTMLElement, s: { theme: ThemeSetting; textSize: TextSize; codeFont: CodeFont }, prefersDark: boolean): void;
export function installedFonts(): CodeFont[];                 // canvas width against two generic fallbacks; Geist Mono always
export function codeFamily(font: CodeFont): string;
```

`applyLook` sets `data-theme`, `data-text-size`, `--code-font` and updates `look`. AppShell calls it from one effect; `effectiveTheme` moves here. `palette.ts` exports `terminalTheme(theme): ITheme`, `terminalSearch(theme)`, `codeMetrics(textSize)` and the contrast helpers. Consumers: `terminal/controller.ts` sets `term.options.theme`, `fontFamily`, `fontSize` (12 / 12.5 / 13.5), `lineHeight` 1.2 and refits when `look` changes; `workspace/editor/setup.ts` takes font size and line height from CSS variables, gets a `Compartment` with `EditorView.darkTheme.of(look.theme === 'dark')`, guide colours `var(--line)` and `var(--line-strong)`, and `.cm-searchMatch *` in `--fg`; `CompareView` the same; `viewers/frames.svelte.ts` keeps its protocol. No flash at start: shell.md 6.3 (SH-4) sets `data-theme`, `data-text-size` and `--code-font` before the first paint (see R10).

### 5.5 `lib/utils.ts`

Plain `twMerge` treats `text-caption` as a colour and drops it: `cn('text-caption text-muted')` returns `text-muted` (verified with 3.7.1). Therefore:

```ts
const merge = extendTailwindMerge({
  extend: {
    theme: { text: ['caption', 'label', 'row', 'title', 'dialog', 'page', 'hero', 'code'], shadow: ['pop', 'window'] },
    classGroups: {
      'bg-color': ['surface-ground', 'surface-side', 'surface-card', 'surface-detail', 'surface-paper'],
      z: ['z-sticky', 'z-bar', 'z-resize', 'z-float', 'z-window', 'z-dialog', 'z-pop', 'z-notice', 'z-tip'],
    },
  },
});
export const cn = (...inputs: ClassValue[]) => merge(clsx(inputs));
```

`tv()` from tailwind-variants gets the same config through one helper `ui/tv.ts` (`createTV({ twMergeConfig })`), else it uses the plain merge.

### 5.6 Icons

`ui/icons/RawIcon.svelte { d: string; size = 16; strokes? }` renders `<svg class="ui-icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">`. One file per raw icon. `ui/icons/index.ts` re-exports lucide icons by their lucide name (`export { default as Plus } from '@lucide/svelte/icons/plus'`) and the raw ones; tree-shaking keeps the bundle as it is. Nothing else imports `@lucide/svelte`.

### 5.7 Overlays

`lib/overlays.svelte.ts`, the contract of browser.md 2.0:

```ts
export type OverlayKind = 'menu' | 'popover' | 'notice' | 'dialog' | 'sheet' | 'tooltip';
export const overlays: {
  readonly list: readonly { el: HTMLElement; kind: OverlayKind; radius: number }[];
  add(el: HTMLElement, o: { kind: OverlayKind; radius: number; close?: () => void }): () => void;
  onchange(f: () => void): () => void;     // add, remove, ResizeObserver of the element
  closeFloating(): void;                   // menus and popovers
};
export const overlay: (kind: OverlayKind, radius: number, close?: () => void) => Attachment;
```

`Menu.Content`, `ContextMenu.Content`, `Popover.Content`, `PickList` drop-downs (`popover`, 12), `Dialog` and `Search` (`dialog`, 14), `Window` (`sheet`, 14), `Tip` (`tooltip`) and `NoticeCard` (`notice`) attach it and set `data-overlay="<kind>"` and (all but the last two) `data-own-esc`. `close` comes from the root wrapper through context (it sets the root's `open`), never from a synthetic Esc. Strips are never in the registry. Until BR-3 moves the pane over, `pane.svelte.ts` `OVERLAYS` gains `[data-overlay="menu"], [data-overlay="popover"], [data-overlay="dialog"], [data-overlay="sheet"]` and `CUTS` `[data-overlay="notice"]`; `data-notices` stays. A vitest scans `components/ui` for the attachment in every file that renders a portal.

### 5.8 Lint

```js
// eslint.config.js (imports: readFileSync, uiRules from './eslint-rules/ui.js')
const debt = JSON.parse(readFileSync(new URL('./ui-debt.json', import.meta.url), 'utf8')).files;
// A, from DS-1: tokens only, no exceptions but the dev mocks and the generated bindings
{ files: ['src/**/*.{svelte,ts}'], ignores: ['src/lib/dev/mocks/**', 'src/lib/ipc/bindings.ts'],
  plugins: { monolith: uiRules }, rules: { 'monolith/ui-tokens': 'error' } },
// B, from DS-2: primitives only; files in the debt list are exempt until their area rewrites them
{ files: ['src/**/*.svelte'], ignores: ['src/lib/components/ui/**', 'src/lib/dev/**', ...debt], rules: {
  'svelte/no-restricted-html-elements': ['error', { message: 'Use a primitive from $lib/components/ui.',
    elements: ['button', 'select', 'input', 'textarea', 'kbd', 'dialog', 'progress', 'meter', 'details'] }],
  'no-restricted-imports': ['error', { paths: [ /* the existing invoke rule, repeated: flat config replaces it */ ], patterns: [
    { group: ['bits-ui', '@lucide/svelte', '@lucide/svelte/*', 'tailwind-variants'], message: 'Only components/ui imports this.' },
    { group: ['$lib/components/ui/*/*'], message: 'Import from $lib/components/ui.' }] }],
  'monolith/ui-classes': 'error' } },
```

Both rules look at class strings: `SvelteLiteral`, `Literal` and `TemplateElement` nodes in `.svelte` and `.ts`.

| Rule | Rejects |
|---|---|
| `ui-tokens` (A) | `text-[<size>]`; any `*-[#…]`, `*-[rgb…]`, `*-[hsl…]`, `*-[color…]`; `white`, `black` and Tailwind palette names; `rounded-[`, `z-<n>`, `z-[`, `duration-`, `ease-[`, `shadow-(sm\|md\|lg\|xl\|[)`; the old token names of section 3; a `#rrggbb` string in a component; `font-size` under 12 px; a word of a colour class's form (`bg-`, `text-`, `border-`, `ring-` and the others of colour) that Tailwind builds no CSS for, wherever it stands: a class string, a `class:` directive, a constant, a map of tones, a key of `class={{…}}` or `cn({…})` (`eslint-rules/tailwind.js` asks the design system loaded from `app.css`; the few words of that form that are no class are named in `NOT_CLASSES`; DS-4, risk R4) |
| `ui-classes` (B) | `rounded-full`, `animate-(spin\|pulse)`, `leading-[`, `tracking-`, `font-(bold\|light\|thin\|black)`, `bg-(ground\|side\|card)` (use `surface-*`), `outline-none` without `focus-inset`, `scrollbar-width`, `strokeWidth=`, and a `title=` attribute on a primitive or a native control |

`components/ui` may use arbitrary px values, `rounded-full` and `bg-*`, never hex, palette names or text under 12 px. `src-viewers` has its own package and is exempt.

`ui-debt.json` `{ "max": 243, "files": [...] }`: every component that still breaks B (today 243 of 283 outside `ui`: 154 with raw form elements, 183 with a lucide import, 115 with an old `ui` import, 132 with `title=`, 66 with `rounded-full`, 45 with a spin or pulse). `scripts/ui-debt.test.mjs` (gate step `script-test`) fails when a listed file no longer breaks B, when the list is longer than `max`, or when `max` is above the list; an area's package is done when none of its files is listed. DS-4 deletes the file.

**State after DS-4:** `ui-debt.json` and its test are gone; B holds for every component but `components/ui/**` and the dev gallery (`lib/dev/**`), without exceptions. `theme.css` clears Tailwind's colours (`--color-*: initial`). `rules.test.ts` also holds: no lucide import outside `ui/icons`, no `bits-ui` import outside `components/ui`, no system tooltip (`title=`) on any element but a frame's name, no `LoaderCircle` or `animate-spin`. `ui-snapshot.mjs --a11y` runs axe-core (pinned devDependency) with all its rules over a scene and fails on serious or critical findings; the 68 reference screens, the gallery (`design:*`), every `viewer-*` scene and the error and loading states of the primitives and lists (`search-failed`, `git-graph-loading`, `git-graph-failed`, `git-unborn`, `git-filter-nothing`, `viewer-tree-nothing`, `viewer-archive-nothing`) pass in both themes. `--focus` also checks the text of an editor that cannot be edited (only a caret is focus of its own). `--media=forced-colors[-light|-dark],reduced-motion,contrast-more` and `--scale=<n>` put any scene, not only the gallery, under Windows high contrast, less motion, more contrast or a scaled display (also in a running app, where its window keeps its size; the capture is in the display's pixels, and a scene fails where the browser does not take the scaling); under reduced motion a scene fails while anything still moves, looked at before the capture, which ends finite animations (QA-DS). **Bundle:** all files of `vite build`; before DS-1 (1d5b1e63, the DS-1 merge's first parent, built with its own lockfile) 6,162,949 B, after DS-4 5,619,739 B (KaTeX's fonts ship as woff2 alone, `scripts/lib/woff2-only.mjs`). What loads at start (the static imports of the entry, the app, the root layout and the first page) is 2,566,546 B of JS and CSS against 2,494,541 B before DS-1 (+2.9 %, the areas' functions; the design system's CSS is 7 KB smaller). The limit from here: the build within 2 % of 5.62 MB and the start within 2 % of 2.57 MB, unless a package's spec names its growth. qa-perf took the terminal panel (xterm.js) and the Git tab's Diff and Blame out of the start: 2,139,218 B (docs/perf/qa-perf-2026-11-27.md; `lib/startLoad.test.ts` keeps them out).

### 5.9 Codemod (`scripts/codemods/ui-tokens.mjs`, run once in DS-1, deleted in DS-4)

| Old | New |
|---|---|
| `text-[8.5 … 12px]`, `eyebrow` | `text-caption`; `eyebrow` → `text-label` |
| `text-[12.5px]`, `[12.75px]` | `text-label` (`text-code` with `font-mono`) |
| `text-[13px]`, `[13.5px]`, `[14px]`, `[14.5px]` | `text-base` |
| `text-[15 … 17px]` | `text-title` |
| `text-[18 … 22px]` | `text-page` |
| `text-[24px]`, `[28px]` | `text-hero` |
| `rounded-xl`, `rounded-lg` | `rounded-md` (dialogs are replaced anyway) |
| `rounded-md` | `rounded-sm` |
| `rounded`, `rounded-[4px]`, `[5px]` | `rounded-xs` |
| `*-background` / `*-foreground` / `text-body` / `*-muted-foreground` / `*-faint` | `*-ground` / `*-fg` / `text-nav` / `*-muted` / `*-faint` |
| `bg-sidebar` / `bg-card`, `bg-popover`, `bg-composer`, `bg-code`, `bg-code-head`, `bg-input` | `surface-side` / `bg-card` |
| `bg-secondary`, `bg-muted`, `bg-accent`, `bg-bubble` | `bg-selected` |
| `border-border` / `border-border-strong` (also `divide-`, `ring-`, `bg-`) | `*-line` / `*-line-strong` |
| `*-ring` | `*-primary` |
| `text-state-attention` / `bg-` / `border-` | `text-attention` / `bg-attention-fill` / `border-attention-fill` |
| `*-state-error`, `*-destructive` | `text-error`, `bg-error-fill`, `border-error` |
| `*-state-done` / `*-state-working` / `*-state-idle` | `text-ok`, `bg-ok-fill` / `*-fg` / `*-faint` |
| `text-primary-foreground` | `text-on-primary` |
| `shadow-popover`, `shadow-lg`, `shadow-sm` | `shadow-pop`, none, none |
| `duration-*`, `ease-standard` | removed (default) |
| `z-10` / `z-20` / `z-30` / `z-50` / `z-[60]` / `z-[1]`, `z-[2]` | `z-sticky` / `z-bar` / `z-float` / `z-pop` / `z-notice` / `z-sticky` |
| `var(--background)` … in `<style>`, `style:` and TS | the new variable |

Run `prettier --write` after it. It touches 281 files (270 components), so it lands before any area starts. One pass over each class string (never rule after rule: `rounded-md` becomes `rounded-sm`, `rounded-xl` becomes `rounded-md`). The 37 uses of white and black are replaced by hand in the same package: `paper` where a document is shown, tokens elsewhere.

### 5.10 Strings

New i18n area `ui` (`i18n/en/ui.ts`, prefix `ui.`; no key uses it today): `ui.close` Close, `ui.clear` Clear, `ui.back` Back, `ui.more` More, `ui.loading` Loading…, `ui.tryAgain` Try again, `ui.details` Details, `ui.copy` Copy, `ui.copied` Copied, `ui.nothingMatches` Nothing matches, `ui.remember` Remember, `ui.cancel` Cancel, `ui.mark.working` Working, `.needsYou` Needs you, `.result` New result, `.done` Finished, `.failed` Failed, `.stopped` Stopped, `.available` Available, `.off` Off. Components take every other word as a prop.

### 5.11 Gallery and checks

`lib/dev/gallery/Gallery.svelte`, opened with `?gallery` in debug builds only (dynamic import behind `import.meta.env.DEV`, marker string added to `scripts/check-dev-mocks.mjs` `MARKERS`): every primitive in every variant and state, Black and Fog side by side through `data-theme` on two halves, `data-measure="<name>"` on each. Scenes `design:gallery`, `design:gallery-small`, `design:gallery-large`, `design:gallery-motion-off` in `scripts/ui/design.mjs` (the shell area's split of the snapshot runner); their sizes are compared with the table in `scripts/ui/sizes.mjs` (1 px tolerance): button 32, small 26, icon 30/26/20, panel button 34 x 30, switch 34 x 20, checkbox 15/17, segmented 30, chip 22, field 30/32/34, menu row 36/40/57, menu widths, popover radius 12, dialog 520 padding 22, card radius 8, rows 28 to 62, key cap 20, bar 5, marks 12/8/9/7/22, avatar 16 to 44, header 46, tabs 41, strip 48.

### 5.12 Tests

- `palette.test.ts`: parses `tokens.css`, compares with `palette.ts`, and asserts 4.5:1 for every text, syntax and ANSI token on its surfaces (list in 2.4), 4.5:1 for lanes, 4.5:1 for white on refs and avatars, 3:1 for rings and for marks with their edge, 3:1 for `--edge` on every surface a control stands on and for the switch's knob on it, `selected-side` at least 1.15 against `side`, hover weaker than selected.
- `utils.test.ts`: the twMerge cases of 5.5.
- `theme.test.ts`: `applyLook` (system, sizes, fonts), no size under 12 px in any text size.
- `identity.test.ts`: colour mapping, ink, initials, hostile colours, host letters.
- `overlays.test.ts`: add, remove, resize, closeFloating; scan of `components/ui`.
- SSR tests per primitive (`svelte/server` `render`, as today): roles, names, `aria-*`, `why`, busy, `data-mark`; happy-dom: menu kind check throws, roving in `Segmented`/`Chips`/`Tabs`, `PickList` with no match keeps Esc, `Dialog` settle takes one trusted click.
- `rules.test.ts`: no hex in `components/**/*.svelte` outside `ui/icons`, no `font-size` under 12 px in any CSS or `EditorView.theme`, every lucide import inside `ui/icons`.

---

## 6. Build, backend

Only two settings keys; no command, event, table or migration.

`apps/desktop/src-tauri/src/settings.rs`:

```rust
/// "small", "normal" (the default) or "large": Settings, Appearance, Size.
#[serde(rename = "ui.textSize")] UiTextSize,
/// The code font by id: "geistMono" (the default), "cascadiaMono", "cascadiaCode",
/// "jetBrainsMono", "firaCode" or "consolas". Never a family name from outside.
#[serde(rename = "ui.codeFont")] UiCodeFont,
```

`as_str`, `validate` (the two lists; anything else is refused; a stored value outside the list reads as unset through `settings_get`), doc comment of `UiTheme`: "dark" is shown as Black, "light" as Fog. Tests next to `values_are_whitelisted`: good values, `"Large"`, `"Comic Sans"`, `""`, `null`, numbers. Regenerate bindings: `MONOLITH_UPDATE_BINDINGS=1 cargo test -p monolith-desktop --lib bindings_are_up_to_date`. Store side: `SettingsStore.textSize`, `codeFont`, `setTextSize`, `setCodeFont`, parse functions beside `parseTheme`, dev mock `dev/mocks/settings.ts` unchanged (a Map).

`tauri.conf.json` `backgroundColor` and the start without a flash: shell area (SH-4). Viewer frames: CSS and `COLORS` only; `scripts/frame-probe.mjs` is not affected.

---

## 7. Shared files, interfaces, order

| Hot spot | With | Agreement |
|---|---|---|
| `app.css`, `styles/*`, `lib/utils.ts`, `eslint.config.js`, `eslint-rules/` | all | Only this area edits them |
| `ui-debt.json` | all | Areas only remove their files and lower `max` |
| `components/ui/**` | all | Names and props of 2.10. An area that needs a new look asks here first; a need of one area only is built there from `Pressable`, `Bar`, rows |
| `lib/overlays.svelte.ts`, `browser/pane.svelte.ts` selectors | browser | Written and attached here (DS-3); BR-3 moves the pane to it, drops the selectors and sets `html[data-pane-live]` |
| `AppShell.svelte` (theme effect, `Tooltip.Provider`), `app.html`, `window.rs` | shell | DS-1 moves the theme effect to `lib/theme.svelte.ts`; SH-4 adds the start script |
| `stores/settings.svelte.ts`, `settings.rs`, `lib/ipc/bindings.ts` | settings, shell, agents, accounts | Append keys in own blocks; bindings regenerated by the integrator |
| `terminal/{theme,controller}.ts` | shell (SH-4) | Colours and metrics from `palette.ts`; the host stays theirs |
| `workspace/editor/{setup,review}.ts`, `CompareView`, `ansi.ts`, viewers | files, git | DS-1 changes colours only; FE-1 rewrites the editor theme on the same tokens and removes `review.ts` |
| `gate.svelte.ts` | chat, browser | `Gate(ms)` (DS-3), default 700 |
| `git/graph.ts`, `CommitGraph` | git | DS-1 gives `--lane-n`; geometry is the Git area's. git.md 2.0 keeps the same lane colours in both themes: C4 replaces that in Fog |
| `chats.ts`, `accounts/model.ts` | accounts, shell | Colour and initials helpers move to `identity.ts`; re-exported until DS-4. AS-2 removes the colour pick and assigns colours in Rust (`link.rs`) from the list of 2.3, in that order; `ACCOUNT_COLORS` goes with the pick |
| `scripts/ui-snapshot.mjs`, `scripts/ui/*` | shell (SH-1 splits it) | `[data-slot="popover-content"]` (line 1335) becomes `[data-overlay="popover"]`; scenes `design:*` in `scripts/ui/design.mjs` |
| `i18n/en/index.ts`, `i18n/areas.test.ts` | all | one new area `ui` |

Names in the sibling specs and what they are here:

| There | Here |
|---|---|
| shell: `HeaderBar`, `RightPanel`, `PanelButtons`, `Notices`, `ProblemStrip`, `SideRow`, `SearchDialog` | built from `Bar`, `PanelButton`, `NoticeCard`, `Strip`, `NavRow`, `Dialog placement="top"` + `PickList` |
| agents: `AgentRow { level, bars, last }`, card group | `ItemRow` / `KidRow` with `TreeLines`, `CardList` (`density="page"` in the Inbox) |
| git: `ToolButton`, selectors | built there from `Pressable` (`reason` = `why`, `running` = `busy`) |
| git: `FileRow`, `RefChip`, `AuthorRing`, `DiffView`, "Pills", "Strip", "Spinner" | wraps `FileRow` (menu, windowing); `RefPill`; over `ProfileRing`; windowed, draws `DiffRow`s; `Chips`; `Strip`; `Spinner` |
| browser: `GitProfileMark`, `AskStrip`, `DownloadStrip`, `NoteStrip`, `PageState` | `ProfileRing`; over `QuestionStrip`; the three states at scale `page` |
| files: names as here | the tree wraps `TreeRow` (drag, windowing, name box = `Input xs`); floating bars use `IconButton sm`; the editor theme uses `--syn-*`, `--editor-*`, `--diff-*` and adds no colour |
| chat: `DiffBlock`, `StepRow`, chips, cards | around `DiffRows`; built there from `Pressable` and `Spinner`; `Button chip`; `DecisionFrame` |
| files, accounts: spinners of 13 and 14 px; providers: the sign-in code 22/600 | `Spinner` 12; `text-page` in mono |
| accounts, settings: `MasterDetail`, `DetailHead`, `AccountSelect`, `AccountChip`; Git profiles: `CardRow`, `GitProfileSelect` | built there from `MasterRow`, `AddRow`; `Select` with avatars; `Button quiet sm` with an avatar; `SettingRow` |
| context: `BarRow`, `LogRow`, tabs, chips, `KeyValues` | `BarRow`, `LogRow` (the component there maps its model to it), `Tabs`, `Chips`; built there inside `DetailRow` |

Done for an area means: its files are out of `ui-debt.json`; it uses `t()` for every word; every list has its loading, empty and error state from 2.10; a keyboard walk reaches and operates every control; the `ref:` scenes of its screens match in Black and Fog; nothing in its scenes computes under 12 px.

Order: **DS-1** (one commit with the codemod, nothing else in flight) → **DS-2** → **DS-3** (may start after the first DS-2 commit: `Button`, `IconButton`, icons, `StateMark`, `Tip`) → all areas in parallel, each removing its files from `ui-debt.json` → **DS-4**. Areas may start on registries and models (SH-1, AI-1, BR-1) right after DS-1.

---

## 8. Work packages

### DS-1 Tokens, themes, codemod (L; Rust: settings keys)
- Scope: 2.2-2.8, 5.1-5.5, 5.9, 6; `identity.ts`, `palette.ts`; editor, highlighter (B17), terminal, ANSI, graph, JSON viewer, compare view and viewer-frame colours; lint rule A on; docs: `ui-v2.md` §3 marked superseded, CLAUDE.md lint line.
- Files: `app.css`, `styles/*`, `app.html`, `lib/{theme.svelte,palette,identity,utils}.ts`, `components/AppShell.svelte`, `stores/settings.svelte.ts`, `terminal/{theme,controller}.ts`, `workspace/{ansi,editor/setup,editor/review}.ts`, `chat/highlight.ts`, `components/workspace/{CompareView,viewers/JsonViewer,viewers/LinesViewer}.svelte`, `components/git/CommitGraph.svelte`, `src-viewers/**/*.css`, `src-viewers/model/viewer.ts`, `settings.rs`, `bindings.ts`, every component through the codemod, `eslint-rules/`, `eslint.config.js`.
- Accept: gate green; `palette.test.ts` green; no old variable or class left (grep in 3); the app runs in Black, Fog and System, switching live (chat, editor, terminal, viewer frames); Small and Large change text only; nothing under 12 px in the DOM of every existing snapshot scene (script counts computed sizes); Fog: active tab, selected row and settings item visible; Black: indentation guides and the lint and merge gutters readable.
- Depends on: nothing. Lands alone.

### DS-2 Controls, identity, icons (L)
- Scope: `Pressable`, buttons, `PanelButton`, choices, fields, `Tip`, icons, `Spinner`, `StateMark`, `AccountAvatar`, `ProfileRing`, `HostBadge`, `CountBadge`, `RefPill`, `StatusLetter`, `Keys`, `ProgressBar`, `Divider`, `BrandMark`, `CodeText`, `MonoText`, `Skeleton`, strings `ui.`, gallery part 1, lint rule B, `ui-debt.json` and its test.
- Files: `components/ui/*`, `components/ui/icons/*`, `lib/dev/gallery/*`, `i18n/en/ui.ts`, `scripts/ui-debt.test.mjs`.
- Accept: sizes table of 5.11 within 1 px in both themes; keyboard walk of every control; names for screen readers in the accessibility tree; forced colours and reduced motion by snapshot; no area code touched except `IconButton`, `Shortcut`, `StateIcon`, `ProfileAvatar` becoming thin wrappers over the new ones.
- Depends on: DS-1.

### DS-3 Overlays, cards, rows, states (L)
- Scope: `Menu`, `ContextMenu`, `Popover`, `PickList`, `Dialog`, `ConfirmDialog`, `Window`, overlay registry, `CardList`, all rows, `TreeLines`, `Bar`, `Tabs`, `StickyFoot`, `PanelBody`, `PageBody`, `ResizeHandle`, states, `Notice`, `NoticeCard`, `Strip`, `QuestionStrip`, `Gate(ms)`, `DecisionFrame`, `CodeBlock`, `DiffRow`, `DiffRows`; gallery part 2 with the reference compositions of `acc`, `cont`, `ctxm`, `changes`, `set`, `gite`, `weba`.
- Files: `components/ui/*`, `lib/overlays.svelte.ts`, `gate.svelte.ts`, `browser/pane.svelte.ts` (selectors), `lib/dev/gallery/*`.
- Accept: compositions match the pictures side by side in both themes; a pick menu with an action row throws in development; Esc order of 2.8 proven in happy-dom; a dialog over the settings window closes alone; focus returns to the trigger; the browser pane freezes under every overlay; `DiffRows` with 400 rows opens and scrolls without a frame over 16 ms.
- Depends on: DS-2 (first commit).

### DS-4 Sweep and lock (L)
- Scope: files no area owns (previews, editor panes, extension library leftovers, markdown, worktree and trust dialogs), delete `components/ui/<shadcn>`, wrappers, `components.json`, codemod, `ui-debt.json`; `--color-*: initial`; re-exports in `chats.ts`; docs.
- Files: `components/workspace/**`, `components/markdown/**`, leftovers of `components/{extensions,worktrees,chat}`, `eslint.config.js`, `styles/theme.css`.
- Accept: `ui-debt.json` is gone and lint is green; no `title=` on a control, no `LoaderCircle`, no `eyebrow`; every diff is drawn by `DiffRow`; every preview kind seen in Fog; bundle size not larger than before DS-1 by more than 2 %; accessibility pass (axe through the snapshot runner) without serious findings on the main scenes.
- Depends on: every area's last package.

---

## 9. Bugs and risks

### 9.1 Audit items of this area, checked again

| Audit item | Result |
|---|---|
| The active tab is invisible in the light theme (`TabStrip.svelte:189`) | Confirmed, now `layout/TabStrip.svelte:204` and `layout/ChatTab.svelte:135` (`bg-white/[0.065]`). The reference repeats the fault on `side` (C1). Fixed by `selected` and `selected-side` |
| 244 hand-made buttons, 21 text sizes, 10 kinds of pill | Confirmed and higher: 289, 23, 19 (1.3) |
| Esc in an empty / menu stops the agent (`PromptBox.svelte:220`) | Primitive side: `PickList` stays open with "Nothing matches" and owns Esc |
| Esc on a card stops the turn | Primitive side: `DecisionFrame` has `data-own-esc`; `ChatView.svelte:207` already honours it |

### 9.2 Found here

| # | Where | Problem |
|---|---|---|
| B1 | `app.css:20,95` (`--faint`) | Faint text, 555 uses: Black #737373 is 4.43 on black, 3.89-4.04 on popovers and cards, 3.59 on secondary; light #a3a3a3 is 2.5:1 |
| B2 | `app.css:36,62,75,135` | Light: attention #b76e00 4.0:1, comment #8a8a8a 3.45:1; Black comment #6e6e6e 4.1:1; light focus ring 2.85:1 |
| B3 | `workspace/editor/setup.ts:247-255` | `EditorView.darkTheme` is never set, so CodeMirror always applies its light base theme: the indentation guides are black 8 % on black (invisible), and snippet fields, lint panels and merge gutters use light defaults in Black |
| B4 | `components/workspace/viewers/JsonViewer.svelte:152-196` | Dark-only colours: 1.5-2.95:1 in the light theme |
| B5 | `components/workspace/viewers/LinesViewer.svelte:155` | The marked line is white 6 %: invisible in light |
| B6 | `workspace/ansi.ts:20-37` | Log colours for a dark ground in both themes (yellow 1.2:1, white 1:1 on light) |
| B7 | `components/terminal/{ShellView:90-126,TerminalPanel:267-283}`, `accounts/AddAccountDialog:306`, `Terminal:56`, `app.css:301-317` | Terminals are black in the light theme |
| B8 | `accounts/AccountKindDialog:73`, `accounts/AccountsSection:326`, `accounts/TerminalDialog:134`, `browser/BrowserSettings:152`, `cards/PlanBody:80` | `role="radio"` buttons without arrow keys or roving focus |
| B9 | `git/CommitGraph.svelte:217`, `sidebar/AccountAvatar.svelte:17`, `TitleBar.svelte:63` | 8.5, 9 and 9.5 px text |
| B10 | 247 `title=` in 132 files | Operating-system tooltips beside styled ones; on buttons they double the name for screen readers |
| B11 | `lib/utils.ts:9` | `twMerge` without our scale would drop named text sizes as soon as they exist (5.5) |
| B12 | `components/ui/dialog/dialog-content.svelte:31` and five copies | Centring by `translate(-50%)` blurs text at odd sizes |
| B13 | `browser/pane.svelte.ts:114-124` | A `MutationObserver` on `body` for `data-state` and `data-slot` runs on every chat update (browser.md row 5) |
| B14 | `activity/RunningList:230`, `activity/TaskRow:247`, `chat/TodoCard:68` | White on `--destructive`, black on done: fixed colours that ignore the theme |
| B15 | `app.html`, `tauri.conf.json` | First frame is black for light users (shell SH-4) |
| B16 | `components/session/SessionPill.svelte` | Dead code |
| B17 | `lib/chat/highlight.ts:104-105,122-131` | lowlight writes `title.class` as two classes (`hljs-title`, `class_`) and `tokenOf` looks at them one by one, so the dotted entries never match and type names get the colour of functions |

### 9.3 Risks

- R1 The codemod touches 281 files: it must land when nothing else is in flight, else every branch conflicts. It is not idempotent (radii shift down), so it skips files that hold none of the old colour or size names; a branch that missed it runs it on its own files before it merges.
- R2 Corrections C1-C5 change values the user chose by a few units. They are listed in 2.4 and cost one line each to undo.
- R3 `--selected` depends on the container: a panel painted with `bg-side` instead of `surface-side` gets the faint selection in Fog. Lint rule B rejects `bg-ground`, `bg-side` and `bg-card`; `PanelBody`, `CardList`, `Window`, `Dialog` and the shell's frames carry the surface themselves.
- R4 Tailwind's `--color-*: initial` silently drops classes of old names; it is switched on only in DS-4, with a check that no unknown colour class remains in the build (compare class names in the source with the generated CSS).
- R5 Named text sizes and `text-<colour>` share a prefix; a new colour named like a size would break `cn`. `utils.test.ts` fails on a clash.
- R6 xterm's `minimumContrastRatio` recolours programs that rely on low contrast (dim hints become readable). Wanted.
- R7 Over a live page without the cut-out technique every overlay freezes the page (browser.md 2.0); primitives must not animate their size there.
- R8 Geist Mono lacks some box-drawing glyphs; the fallback Cascadia Mono draws them, xterm aligns cells itself. Check `btop`-like programs once by hand.
- R9 Windows high contrast and 200 % scaling were not tried on the running app for this spec; DS-2 and DS-4 have checks for both.
- R10 WebView2 runs an initialization script before the HTML is parsed, when `document.documentElement` can still be null. If SH-4 finds that, the script stores the look and a render-blocking same-origin `static/boot.js` in `<head>` (allowed by `script-src 'self'`) sets the attributes.
- R11 `tailwind-variants` and bits-ui are updated together with Svelte; the wrappers are the only importers, so an upgrade touches `components/ui` only.
