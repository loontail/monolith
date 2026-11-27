# UI v2: review of the Phase 1 skeleton and the redesign spec

Superseded by the redesign ([redesign/design-system.md](redesign/design-system.md), [redesign/shell.md](redesign/shell.md)). Kept for the review it records.

Date: 2026-11-22. Status: accepted by the lead and in progress (task/p2-ui).

The user asked for these changes:
- a true black theme in the style of Kimi and the user's own launcher;
- a custom title bar that is part of the UI;
- shadcn as the component basis;
- a UX review: what to simplify and what to remove;
- projects in the sidebar, as in Claude or ChatGPT;
- an English-only UI that keeps the i18n plumbing.

This file records the review and the target design. Where it differs from brief §8.2, this file wins. The amendments are listed at the end.

## 1. Review of the Phase 1 skeleton

The findings come from the Phase 1 screenshots of the empty state, the open panes and the settings view.

| # | Finding | Decision |
|---|---|---|
| R1 | The sidebar carries a "Coming next: sessions start once a profile is signed in" hint under New session. The main flow teases features that do not work yet. | Remove. Unwired features are hidden, not teased. A short honest note is allowed only inside Settings or a tooltip. |
| R2 | The Account / Vendor / Status filter chips show with zero sessions. They filter nothing and take a full row. | Move the filters into the search palette as filter tokens. The sidebar has no filter chips. |
| R3 | Inbox 0, Background 0 and Archived 0 are three rows of zero counters. | Inbox moves to the title bar as an icon with a badge. Background and Archived rows appear only when their count is above 0. Archived is also reachable from the palette and the project menu. |
| R4 | Keyboard-shortcut chips sit on New session, Settings and the empty-state buttons, which is visual noise. | Shortcuts show only in tooltips, menus and the palette. |
| R5 | The right dock is always visible. Its six icons open panes that say "Fills in once a session is open". | No right dock without an open session. With a session, one right panel holds tabs (Changes, Files, Plan, Tasks, Usage) and a title-bar button toggles it. The stacked multi-pane layout is gone. |
| R6 | The status bar shows "Profiles signed in: 0", "CLI version: unknown", "Debug build" and "Warnings: 1" in four places. | Remove the status bar. Each item moves (see §2.7). |
| R7 | The empty state shows a big mascot with "Pick a session in the sidebar", but the sidebar is empty, so the text points at nothing. | Replace it with a home screen: a greeting plus a composer. When something is missing, the home screen shows one clear next step (add an account, then choose a folder). |
| R8 | The sidebar header repeats the product name and logo that the window title already shows. | The brand lives in the title bar only. |
| R9 | Settings is a page with its own nine-item nav and an "Esc" close chip, while the main sidebar and right dock stay visible. That is two navigations side by side. | Settings becomes a modal dialog with five sections (§2.6). Sections with no working control are hidden until they work. |
| R10 | Sessions are planned "grouped by project", but no project concept is visible and there is no way to add one. | Add first-class projects: a Projects section, add-folder, nested chats and a per-project menu (§2.3). |
| R11 | The theme is navy-blue with a coral accent, which is not the black the user wants. | True black, monochrome chrome, a white primary action. Colour is used only for state (§3). |
| R12 | The UI ships Russian and has a language selector. | English only. `t()` and the dictionary shape stay; `ru.ts` and the language setting are removed. |
| R13 | Scrollbars are default or absent. | Thin, quiet scrollbars, always usable. Do not hide them as the launcher does: a cockpit has long lists. |

## 2. Layout

```
┌───────────────────────────── title bar (44px, drag region) ─────────────────────────────┐
│ [◧] ✺ MONOLITH DEV │ project / chat            [ Search…  Ctrl K ]     ⓘ ▣ ◨ │ ─ ▢ ✕ │
├───────────────┬─────────────────────────────────────────────────────────────────────────┤
│ + New chat    │                                                                         │
│ ⌕ Search      │                      What should we build?                              │
│               │          ┌──────────────────────────────────────────────┐               │
│ PROJECTS    + │          │ Describe a task…                             │               │
│ ▾ monolith    │          │                                              │               │
│    chat A  •  │          │ [▣ monolith ▾] [● work ▾]               (↑) │               │
│    chat B     │          └──────────────────────────────────────────────┘               │
│ ▸ loontail    │                                                                         │
│               │                                                                         │
│ (Background 2)│                                                                         │
│ [● work    ⋯] │                                                                         │
└───────────────┴─────────────────────────────────────────────────────────────────────────┘
```

### 2.1 Title bar (custom, frameless window)
- The window is undecorated (`decorations: false`) and keeps the native shadow and rounded corners on Windows 11. The bar is a drag region: double-click toggles maximize. Window controls are Monolith's own buttons, 46×44 each, in this order: minimize, maximize/restore (the icon swaps with the state), close (red `#c42b1c` on hover, white glyph). The glyphs are thin, Windows-style lines.
- The left zone matches the sidebar width and the sidebar background, so the sidebar reads as one column from top to bottom. It holds:
  - the sidebar toggle (Ctrl+B);
  - the small brand mark;
  - the `MONOLITH` eyebrow (letter-spaced caps, muted);
  - a `DEV` tag in debug builds. The tag replaces the status bar's "Debug build"; its tooltip shows the version.
- The main zone holds:
  - a breadcrumb of the current view (project / chat title), or nothing on the home screen;
  - a centred search pill ("Search…" with `Ctrl K` inside), which opens the palette;
  - Inbox (icon, badge with the count of waiting interactions; opens a popover list whose rows open the card, brief §8.4);
  - Warnings (amber triangle, only when there are warnings; opens a popover with each warning and its action);
  - Right panel toggle (only while a chat is open).
- When the window loses focus, the brand and breadcrumb dim to 50%, as in the launcher.

### 2.2 Sidebar (264px, collapsible)
- **New chat**: opens the home composer with the current project preselected (brief §8.3 options live in the composer's chips).
- **Search**: opens the palette in search mode.
- **Projects** header with a `+` button (Add project, which opens the native folder picker).
- Each project is a row: folder icon (a chevron on hover), name, and on hover a `+` (new chat in this project) and a `⋯` menu with these items:
  - Open in Explorer;
  - Rename;
  - Show archived chats;
  - Remove from Monolith. This removes only Monolith's record and never touches the folder; it is refused while the project has chats, and the menu says why.
- An expanded project lists its chats:
  - each chat row shows its title, a state dot and the account colour dot;
  - at most 5 chats show, then "Show all (N)";
  - an empty project shows a muted "No chats yet".
- The rows Background (N) and Archived (N) appear only when N > 0.
- **Account footer**, labelled "Default for new chats": avatar (initials on the profile colour), profile name and login state. With no profiles it shows an "Add account" button. Clicking opens a menu with these items:
  - the profiles with their login state; the selected one is the default for new chats. Removed accounts are not listed and never the default; the state comes from the live view ("Signed in", or "Sign in" for any other state; W2-07b). Hard constraint 5: this is an identity choice, never a capacity switch, so the menu has no limit-driven suggestions;
  - Add account…;
  - Settings (`Ctrl+,`);
  - About Monolith.
- Row metrics: 32px high, 8px radius, hover white/5%, selected white/8% with full-brightness text.
- Chat rows (wave 1, bugs-reported.md item 3): the chats of a project hang from a 1 px tree line under the centre of the folder icon, 30 px rows, with the state icon first, a 12.5 px muted title (selected: foreground and a 2 px bar on the line), and the account dot last. Project rows show the chevron (always), the folder icon and the name (13 px, weight 500); a collapsed project shows how many of its chats work or need the user. W2-07b: the state icon reads working, needs you, failed, interrupted (an app exit cut its turn), a new result not opened yet (a solid dot) or idle (an exited chat is idle, never done); a collapsed project also counts failed chats; a project whose chat starts waiting expands once per waiting episode, and a collapse during it stays.

### 2.3 Projects (data)
- A project is a folder Monolith knows. It is added by the user through the folder picker or implicitly when a chat starts in a folder. Its name defaults to the folder name and can be renamed. Paths are canonicalized and deduplicated (`find_project_by_path`).
- IPC:
  - `projects_list`;
  - `project_add(path)`;
  - `project_rename(id, name)`;
  - `project_remove(id)`, which returns a typed error when chats reference the project;
  - `project_reveal(id)`, which opens Explorer on a verified existing directory, never through ShellExecute "open" on an arbitrary path;
  - `pick_folder()`, a native folder dialog in Rust (IFileOpenDialog with FOS_PICKFOLDERS) owned by the main window.
- No dialog/fs plugin is added; the webview permission surface stays as in brief §9.2.

### 2.4 Home (no chat selected)
- The column is centred, max 720px. The heading is "What should we build?". Below it is the composer:
  - an autosizing textarea;
  - a bottom row of chips: project (folder icon, name ▾; "Choose folder…" when there is none) and account (avatar, name ▾);
  - a round white send button.
- Missing prerequisites show as one card above the composer, one step at a time:
  - no account: "Add an account to start" with an [Add account] button;
  - then no project: "Choose a project folder" with a [Choose folder] button.
- Until the session runtime lands, Send stays disabled with a tooltip.
- There is no mascot, no suggestion chips and no fake content.

### 2.5 Chat view (skeleton only in this task)
- The header holds the title, project, branch, account and state pill.
- A segmented control switches Terminal | Chat | Split.
- The right panel has tabs. Session internals come with the Phase 2 runtime; this task only makes the frame look right with an empty placeholder.

### 2.6 Settings (modal dialog, about 880×600)

Superseded by [redesign/accounts-settings.md](redesign/accounts-settings.md) 2 (AS-1): one window with eleven sections.
- The dialog has a left nav and these sections:
  - **General**: theme (Black, Fog, System);
  - **Accounts**: list, add, sign-in state; Add stays disabled with a one-line note until in-app sign-in lands;
  - **Projects**: folder list (rename, reveal, remove) and the project → account rules (brief §5);
  - **Command line**: the claude install found, its absolute path, version and gate status;
  - **About**: version, non-affiliation notice, licences, "Open logs folder".
- Notifications, Performance, Integrations and Experimental return when they have working controls.
- Esc or the close button dismisses the dialog.

### 2.7 Where the status bar items went
| Item | New place |
|---|---|
| Profiles signed in, latest limits | Account footer and its menu (limits as a small meter later) |
| Running subagents/workflows app-wide | Title bar chip "N running", shown only when N > 0 (later) |
| CLI version | Settings › About; tooltip of the `DEV` tag |
| Warnings | Title bar warning icon with popover (only when > 0) |
| Debug build | `DEV` tag in the title bar |

### 2.8 Palette
- Ctrl+K opens the palette (Ctrl+Shift+P also works). Its groups:
  - Actions (New chat, Add project, Settings, Toggle sidebar, Theme);
  - Projects;
  - Chats (title search now, FTS later);
  - filter tokens for account, vendor and state (R2).
- Each item shows its shortcut right-aligned. The palette has the shadcn Command look.

## 3. Visual system

> **Superseded** by [redesign/design-system.md](redesign/design-system.md) and [ADR 0025](../adr/0025-design-tokens-and-themes.md) (DS-1, 2026-11-25): Black and Fog, the tokens of `apps/desktop/src/styles/`, one text scale with nothing under 12 px, no `.dark` class, no eyebrows. Kept for the record.

- **Theme.** Black is the default; Light and System stay. The tokens follow the shadcn `:root` / `.dark` convention and are exposed through Tailwind 4 `@theme inline`.
- **Black palette:**
  - surfaces:
    - background `#000000`;
    - sidebar and title-bar left zone `#0a0a0a`;
    - card and composer `#0f0f0f`;
    - popover and input `#141414`;
    - muted and hover surface `#1c1c1c`;
  - borders: hairline white/8%, strong white/14%;
  - text: high `#fafafa`, body `#d4d4d4`, muted `#a3a3a3`, faint `#737373`;
  - primary action: `#fafafa` with `#0a0a0a` text;
  - focus ring: white/40%, 2px, 2px offset.
- **Colour only means state:** working (soft white pulse), needs you (amber `#f5a524`), error (`#f04438`), done (`#3fb950`), idle (grey). The coral brand colour appears only in the mark. Each state also carries an icon or text, never hue alone.
- **Type:**
  - Geist Sans and Geist Mono (variable, bundled locally because the CSP has `font-src 'self'`). Non-Latin text falls back to Segoe UI.
  - Sizes: chrome 13px, content 14px; headings 28/20/16 at weight 600.
  - Eyebrows: 11px caps, 0.16em tracking.
- **Shape:**
  - radii 6/8/12px; the composer is 16px;
  - elevation comes from lighter surfaces plus hairlines;
  - popovers get one soft shadow `0 16px 48px rgb(0 0 0 / .6)`.
- **Motion:**
  - 150–200ms with a standard ease; popovers fade and scale from 98%;
  - a reduced-motion backstop applies, and forced-colors focus outlines stay.
- **Scrollbars:** 8px, transparent track, thumb white/10% (20% on hover).
- **Selection:** the chrome is not selectable; content, paths and errors are.
- **Icon-only buttons:** each has a tooltip (300ms delay) and an `aria-label`.

## 4. Implementation notes

> **Superseded** for the stack: the shadcn-svelte copies were replaced by the design system's primitives (`apps/desktop/src/lib/components/ui`, [redesign/design-system.md](redesign/design-system.md) 2.10) and deleted with `components.json` (DS-4, 2026-11-27); icons come from `components/ui/icons`. Kept for the record.

- **Stack:**
  - Tailwind CSS 4 (`@tailwindcss/vite`);
  - shadcn-svelte components copied into `src/lib/components/ui/` (bits-ui, tailwind-variants, clsx, tailwind-merge);
  - `@lucide/svelte` icons, replacing `icons.ts`. `Mark.svelte` stays for the brand.
- **CSP:** no inline scripts in production; that means no mode-watcher head script. Theme handling stays in the settings store. Verify with the UI snapshot console log.
- **Window permissions:** add the narrow `core:window:allow-*` permissions the controls and drag region need (start-dragging, minimize, toggle-maximize, internal-toggle-maximize, close, is-maximized) to `capabilities/default.json`, and nothing broader.
- **i18n:** keep `t()`, the typed key set and `en.ts`. Delete `ru.ts`, the language setting and its UI, and the OS-locale selection. Tests cover key completeness of `en`.
- **Store:** add `delete_project` (refusing projects that sessions still reference) and any project fields the sidebar needs.

## 5. Brief amendments (§8.2)
- The status bar is removed; its items move as in §2.7.
- The right dock becomes one tabbed right panel that exists only with an open chat.
- The sidebar filters move into the palette.
- Inbox moves to the title bar.
- UI language: English only for now; the i18n plumbing stays (user decision 2026-11-22).

## 6. Deviations (implementation, task/p2-ui)

Where the build differs from the sections above, and why:

- **Command line (§2.6)** shows "Not checked yet" with a one-line note. Install detection (path, version, gate) belongs to the adapter work and has no IPC command yet, so the section has no facts to show.
- **Accounts (§2.2, §2.6):** the login state comes from the profile's identity pin (signed in through Monolith), not from a live `claude auth status`, which needs the session runtime. Superseded for the footer and the composer by W2-07b: they read the runtime's live view (`profiles_list`) and show nothing until it answers. "Add account" in the footer, the account menu and the home card opens Settings › AI accounts, where Add stays disabled with its note.
- **Default account:** the account chosen in the footer menu or the composer chip is saved as the new whitelisted setting `ui.defaultProfile` (a valid profile id), so the choice survives a restart.
- **Project → account rules (§2.6)** have no working control yet, so Settings › Projects shows a one-line note instead of an empty editor.
- **Rename** is inline in the sidebar row (Enter saves, Esc cancels). Rename in Settings › Projects closes the dialog and starts that inline rename.
- **Remove from Monolith** asks for confirmation first. While a project has chats the menu item is disabled and says so ("Has N chats; only empty projects can go"); archived chats count.
- **Projects:** the core `Project` gained a `name` (serde default, so older rows read with an empty name and show the folder name). `project_add` also refuses Monolith's own data folders (the data root and its data subfolders; a scratch folder inside the dev root stays allowed). The store reports a refused delete as the new `StoreError::InUse`; `delete_profile` keeps its `Invalid` error (store contract) and could be aligned later.
- **Chat view (§2.5):** the header shows project, account and state (icon and text); the branch is left out until projects carry repo data. The view opens only for a chat that exists; the dev-only demo data (`crates/monolith-store/examples/seed_ui_demo.rs`, data roots named `ui-demo*`) makes it visible before sessions exist. In a narrow chat column the Terminal | Chat | Split control shows icons only.
- **Title bar:** the `DEV` tag tooltip shows the app version only; the CLI version joins it with install detection. The "N running" chip (§2.7) waits for the Tasks data. Windows 11 snap layouts do not appear on hover over the custom maximize button: that needs native caption-button hit testing, which a webview button cannot provide (snapping by dragging the bar works).
- **Shortcuts:** Ctrl+Shift+N (new chat, brief 8.7) is added. Ctrl+K, Ctrl+B and Ctrl+, are not taken while a terminal has focus (brief 8.7); the reserved Ctrl+Shift chords always work.
- **Theme at startup:** the window background is black and the page starts dark; with Fog saved, the first frame is black until the settings load (no inline script is allowed to apply it earlier; the shell area's SH-4 ends this).
- **Fonts:** Geist Sans and Geist Mono are SIL OFL 1.1, which is not on the brief 12.4 license list. They ship as devDependencies bundled by Vite, so `scripts/check-npm-licenses.mjs` (production dependencies) does not see them; the About section credits the license. This needs the lead's decision on a reviewed exception.
