---
status: accepted
date: 2026-11-25
decision-makers: the user (the redesign's reference, 2026-11-24); the lead agent (docs/design/redesign/plan.md R3, R20, R22, R23); SH-1
---

# One tab strip per window, one layout record, a keymap the user can change

## Context and Problem Statement

Before the redesign every project had its own tab set, with the chat pinned in it, chats as further tabs, a context panel of two stacked sections and a bottom panel, all kept under five kinds of storage keys. The project in view was worked out in five places, and they disagreed while nothing was picked. Keys were a fixed table. The approved picture has one strip for the window, four panels beside it, and keys that the user can change. The shapes are in [redesign/shell.md](../design/redesign/shell.md) 2.1 to 2.14 and 5.1 to 5.5; this says why they are what they are.

## Decision Drivers

* Several projects at a time: a Git tab of one, a file of another and a page beside the chat of a third.
* About forty packages add tabs, panels, commands, dialogs and scenes, many of them at once.
* A key pressed in a page or a terminal must never send, stop or answer anything in a chat.
* Nothing of earlier layouts has to be read (R20).

## Considered Options

* A. One strip of plain records with pure functions over it, one storage record, registries that are complete records, a keymap over one table of actions (chosen).
* B. Keep a tab set per project and draw them one after another.
* C. A docking library (split views, several strips).

## Decision Outcome

Chosen option: **A**.

* **The strip is data** (`layout/strip.ts`): the chat that is open on the left, the tabs the user opened, each with its project, and at most one temporary tab (New chat, Inbox) that goes as soon as another tab shows and knows where to return. A chat is never a closable tab: without an open chat the strip starts with New chat. Everything is a pure function, so the model is tested without a window; the store (`stores/layout.svelte.ts`) adds the close guard and storage.
* **A tab is named by what it shows.** A file's id is its folder and path through `pathKey()`, the one place that folds case; so `docs/X.html` and `docs/x.html` are one tab on Windows, and a port changes one function. Git has one tab per project.
* **Tabs never close by themselves while something would be lost.** Past 60 the least recent clean file or preview goes, through the same guard as a close, whether a tab was opened, reopened or stored; unsaved edits, Git, pages and the tab that was just opened stay.
* **The project in view is derived once**: the active tab's, else the last one that had one. Find a file, Git, the + menu, the Changes and Files panels and new terminals read it.
* **One record, `monolith.layout`**, written 200 ms after the last change: the strip, the side bar, the panel and its width, the terminal's height, the split and the Context panel's state. Web pages and temporary tabs are never in it. What it holds is read field by field; anything unknown is its default. There is no version and no conversion. Nothing loads before its tab shows. The tabs are restored, dropped and stored only against chats and projects that were really read (`AppStore.lists`): a start that could not read them keeps the record as it is, and the retry brings the tabs back.
* **Registries are complete.** `TABS` is a record over every kind, `PANELS` the four views in the order of their buttons, `COMMANDS`, `APP_DIALOGS`. An area replaces its own line; a missing one does not compile. The views of before stand in them as adapters until their areas land.
* **Keys are actions.** `keys/actions.ts` lists every action with its default; the 14 of the Keyboard page can be bound to other chords (`ui.keymap`, checked key by key in the core), the rest are fixed. Chords are physical keys; AltGr types. `KeymapStore.match` knows where a key was pressed: a terminal keeps everything but Ctrl+Shift chords and the tab switchers, nothing acts behind a modal dialog, and the chat's five actions (Send, New line, Allow once, Deny, Stop) act only inside the chat's column.
* **The engine hands over what it is told** (`browser_set_chords`), never the chat's: the UI does not send them, and the core refuses a list with Enter, Backspace, Escape, Delete, Space or Period, or a chord without Ctrl, Alt or an F key, whole. So no page, and no bug in the UI, can make a key in a page answer a card beside it (R1).
* **The picture is the acceptance.** The dev mocks have the reference's world (`ref`), and the snapshot runner a scene for each of its 68 screens in both themes, at 1440 x 900 and its time of day, with measured sizes and a page that puts the reference, the app and their difference side by side. An area adds its data in a `reference` hook of its own mock file and its scenes in its own `scripts/ui/<area>.mjs`; parts of one screen are joined.

### Consequences

* Good, because opening something in another project is one call, and five computations of "the project" became one.
* Good, because a panel, a tab kind, a command or a scene is added without touching a shared list.
* Bad, because two areas that draw one screen must agree on what they measure (a contradiction fails the load of the scenes).
* Bad, because until SH-2 the old chrome draws the new model: the strip, the panel and the Inbox look as before.
* Neutral: several chats beside each other are not possible; Inbox and the side bar switch the one chat, whose view stays mounted.

### Confirmation

* `layout/strip.test.ts`, `stores/{layout,keymap,stores}.test.ts`, `keys/chord.test.ts`, `components/shell/registry.test.ts`, `attention/{marks,inbox}.test.ts`, `browser/split.test.ts`, `dev/mocks/{reference,scenes}.test.ts`, `scripts/ui-scenes.test.mjs`; `settings.rs` (`ui.keymap`), `browser/tests.rs` and `monolith-browser` (chords replaced while a tab runs, refused lists).
* The window with the fakes: [reports/sh-1.md](../reports/sh-1.md).

## Pros and Cons of the Options

### B. A tab set per project

* Good, because a project's tabs stay together.
* Bad, because two projects are never on screen at a time, a page of no project has no place, and the set that shows depends on the chat.

### C. A docking library

* Good, because any layout is possible.
* Bad, because the picture has one, and it would be a large dependency for it.
