---
status: accepted
date: 2026-11-26
decision-makers: the lead agent (redesign package FE-3 under the user's order of 2026-11-24 and the rulings R5, R20 of docs/design/redesign/plan.md); the user may override them
---

# Drafts of unsaved text, unsaved new files and the user's own save of guarded files

## Context and Problem Statement

Before the redesign, text that no save held was lost or asked about: an unsaved new file lived in the webview's local storage, a file with autosave blocked (a conflict, a read-only file, a failed save, an agent writing it) was listed in the quit dialog, and a killed process lost all of it. Agents' own configuration files (`.mcp.json`, `.claude/settings.json`, `.claude/settings.local.json`) could not be edited at all. Ruling R5 asks for local drafts ("hot exit"): quitting never asks about text a draft holds, and the quit dialog lists only what neither a save nor a draft holds. files-editor.md 2.13 makes the guarded files editable by the user's own save. This ADR records both.

## Decision Drivers

* Nothing the user typed is lost: not by a quit, not by a crash, not by a conflict that waits for a choice.
* Nothing is written to a file without the user's save or autosave of the user's edits (C4, ADR 0018).
* Agents read the guarded files as they start: no automatic doing (autosave, replace in files, a language server, a file operation) changes them.
* Unsaved text is the user's own: it stays on this computer, out of reach of every file read the UI can ask for, and out of every log.

## Decision Outcome

### Drafts

* **What.** A doc with edits gets a draft when they have no safe place on disk: an unsaved new file with text, autosave off, a conflict, a read-only, managed or guarded file, a failed save, an agent writing the file, or edits that came back from last time. A draft is written 500 ms after the last change and at once at a quit; it is deleted when the text is saved or discarded or its tab closes. A file that saves itself gets none (autosave writes it a second later).
* **Where.** `<MONOLITH_HOME>\drafts` (`Paths::drafts`), one of the protected data folders (current user and SYSTEM, inheritance off). It lies in the data root, which the workspace guard refuses as a root, below a root, by an absolute path from a chat, by the file protocol and for every write (hostile test `the_drafts_folder_is_out_of_reach_of_every_file_read`). One JSON file per draft, `<id>.json`, written to a temp name in the same folder, flushed and renamed over the old one, so a crash leaves the old draft or the new one, never half of one.
* **Commands.** `draft_put` (a new draft, or over a known id), `draft_list` (without text), `draft_read`, `draft_delete`. Ids are 16 hex digits the core makes; an unknown id is `notFound`, a malformed one `invalid`. A draft names its project, the chat whose folders the file was opened from, an unsaved new file's number or a file's root folder and path (a conflict view's text: the checkout's folder and the path in the repository, `merge`), its encoding and BOM, the version the edits were made on, and the text with its own line breaks.
* **Limits.** 20 MiB of text a draft (`tooLarge`), 200 drafts and 256 MiB in all (`full`), 30 days. The drafts of a project go when it is removed (`project_remove`); older drafts, and those of a project that removal missed, go at the next list; a file that does not read as a draft is moved aside (`.bad`) and goes after 30 days; temp files a crash left go too.
* **Coming back.** At the next start every draft's tab is in the strip again (opened in the background when the stored strip had lost it), and its text is read at once so the tab shows its unsaved dot. An unsaved new file's text comes back silently. A file's edits come back over the file as it is, as one undoable edit, with strip 5 ("Unsaved edits from last time are back." Discard, Save); they do not save themselves until the user chooses. When the file changed since the draft was made, the edits come back as a conflict (strip 1); when it was deleted, as a deleted file to save again (strip 2). A draft whose text is the file's is dropped.
* **Conflict views.** What is typed into a conflict view (git.md 2.10) and not marked resolved is a draft too, written 500 ms after the last change and at a quit, over the version of the file the view read. It opens no tab at the next start: it comes back when the view of that file opens again over the same version. It goes when the file changed meanwhile, when the text is the file's again, or when the file is marked resolved. A checkout that no project lists keeps it for the run only.
* **Quitting.** `flushForQuit` saves what saves itself, writes the drafts of the rest and of the conflict views, and returns only what neither holds (a draft over its limit, a full folder, a core that did not answer). `files.unsafe`, which the core's quit and tray read, counts only those, so a quit with drafts asks nothing and does not bring the window forward.
* **Closing a tab** with edits that would not save themselves asks ("Save your changes?"); an unsaved new file with text asks too.
* **Nothing of a draft is logged**: not its text, its name or its place.

### Unsaved new files

An unsaved new file (`file:untitled:<n>`) is a file tab with the editor, without a root: no folder, no chips, and a popover without path rows. It never saves itself. The user's save (Ctrl+S, Save) calls `ws_save_as`: the system's save dialog, modal to the window, opens in the project's folder (the chat's worktree when it runs in one of the project's) with the suggested name, asks before it names an existing file, and only file-system places are offered. The place must lie in a writable folder root of the project (`outside` otherwise: a notice "Choose a place in the project." and the text stays); then the normal write path writes it, refusing a guarded or protected name and a link on the way. The tab becomes the file's tab with its text, history and caret; its draft goes. Non-Windows builds answer the dialog with a typed `unsupported`.

### Guarded files

`.mcp.json` and `.claude/settings.json`, `.claude/settings.local.json` at any depth are `FileAccess::Guarded`: they open in Edit, and `fs_write_text` writes one only with `guardedOk`, which the editor passes for the user's own save (Ctrl+S, a Save the user clicked in a strip or a dialog) and never for autosave, a quit, replace in files or a language server's edit. Even then only over the version that was read: a guarded name is never created, and create, rename, move, copy to and delete stay refused for it. Strip 7 says "Agents read this file when they start. Saved only with Ctrl+S." Edits that wait for that save are held by a draft. Language servers neither format nor edit a guarded file. The managed settings (by name, in a `managed-settings.d` folder, in the machine's managed folder) stay view-only. What an edit adds that the project's trust covers (hooks, servers, helpers) is checked by the trust gate at a chat's next start, as any other change of those files is (session-runtime.md "Launch").

### Consequences

* Good: no quit question about files in the normal case; a crash loses at most the last half second of text without a safe place; agents' configuration can be edited in Monolith; the old untitled pane and its local storage are gone.
* Bad: text the user has not saved sits on disk until it is saved, discarded or 30 days old; it is in the protected data folder, which Settings › About lists as "Chats and settings".
* Neutral: autosave's own switch (Settings › Editor and terminal, AS-4) only decides whether a file saves itself; drafts hold whatever does not.

## More Information

files-editor.md 2.7 (strips 5 and 7), 2.13, 6.2; ADR 0012 "Writes" (amended), ADR 0018 (amended), ADR 0027 (the quit). Tests: `crates/monolith-workspace/tests/write.rs` (guarded writes, save as), `src-tauri/src/workspace/drafts.rs` (limits, ids, age, corrupt files, a removed project, the hostile test), `lib/workspace/drafts.dom.test.ts` (a kill and a restart with an unsaved new file, a conflict and a file that does not save itself; quits; closing; guarded files; save as; a conflict view's text), `lib/components/git/views.dom.test.ts` (what a conflict view keeps until it is resolved).
