---
status: accepted
date: 2026-11-24
decision-makers: the lead agent (roadmap L11 and the W3-14 scope, under the user's standing delegation of 2026-11-22); the user may override them
---

# Autosave, concurrent agent edits, line endings and decoding errors

> Amended by [ADR 0031](0031-languages-in-settings.md) (AS-4, 2026-11-25): Settings, Save automatically turns autosave off; then nothing saves itself and closing an edited tab asks.

## Context and Problem Statement

W3-14 lets the user edit files that Claude edits at the same time. Claude's Edit, Write, MultiEdit and NotebookEdit tools write the disk directly, and so can a build, git or another editor. The editor must never overwrite such a change silently, never lose the user's edits, and never change bytes the user did not touch: not the line breaks of a file that mixes CRLF, LF and CR, and not the bytes of a file that did not decode cleanly. Roadmap L11 set autosave on by default, as in Desktop. This ADR records how saving, autosave, outside changes, line endings and decoding errors work.

## Decision Drivers

* C4: the editor writes only the user's own edits; nothing is sent to a chat, no dialog is answered for the user.
* No silent overwrite: an agent's write wins until the user chooses.
* No silent byte changes: line endings and undecodable bytes stay as they were.
* L11: autosave on by default, after 1 s idle and on focus changes.
* The ADR 0012 write path: every save names the version it was edited from.

## Decision Outcome

### Saving

A save serializes the buffer (each line with its own break) and calls `fs_write_text` with the file's encoding and BOM and the version it was read or last saved at. The core encodes first and refuses a lossy encode, then compares the disk with that version: another size or hash is `conflict`, and nothing is written. Ctrl+S saves the file on screen; Save All is in the tab menu.

### Autosave (L11)

On by default: 1 s after the last edit, and at once when the editor loses focus (the tab hides, the window blurs). It never runs:

* across a conflict (only the user's choice in the banner writes);
* while an agent writes the same file: a write tool started and not finished in a chat whose turn runs, or an open permission card for a write of that path. It checks again every 500 ms and saves once the write is over. If the agent did change the file, the version check turns that save into a conflict instead of an overwrite;
* for a read-only file (view-only, linked, decoding errors, a read-only root; the read-only attribute asks in the banner);
* after a failed save, until the next edit or an explicit save.

The switch to turn it off is Settings, Editor and terminal, Save automatically (`editor.autosave`; ADR 0031).

### Outside changes

The root's watcher (W3-06a) tells the open files a path changed; each looks at the disk (size and exact tag, then the hash).

* **A clean buffer reloads** by `@codemirror/merge`'s `diff()` with `{scanLimit: 500, timeout: 100}`, applied as one transaction (`userEvent: "reload.external"`, not in the undo history), so the cursor, the selection, folds and the scroll stay. When the bounded diff gives up (at most two changes spanning more than half the file), the text is replaced and each range goes back by line and column, with the top line (spike-ide rec 18). The changed lines get a 3 px bar in the gutter. Who made the change is W4-03's (attribution).
* **A dirty buffer keeps its text** and shows a banner: **Keep mine** (a version-checked write over the version the banner saw, only on the click), **Take disk** (one undoable edit, so Ctrl+Z brings the user's text back) and **Compare** (a `MergeView`: the disk on the left, the buffer on the right, arrows that take a chunk from the disk). A file deleted under unsaved edits offers Save again and Close.
* Closing a tab with unsaved edits saves first when it may; otherwise it asks: Save, Don't save, Cancel.

### Line endings: kept per line

CodeMirror stores lines without their breaks. An EOL map, a state field holding each line's break (CRLF, LF or CR), is built from the file's text at load and mapped through every change. Unchanged lines keep their own break; a break the user types or pastes gets the file's majority kind (CRLF in a file without breaks, as VS Code on Windows; W4-02's EditorConfig decides later). A change that starts at the end of a line keeps that line's break, so Enter at a line's end or deleting the lines after it leaves that line's bytes alone. Every transaction that removes breaks leaves their kinds in the history (`invertedEffects`), and such a transaction is an undo step of its own, so undo and redo restore the exact kinds. A reload rebuilds the map from the new text. The final newline stays as it was. The footer shows "Mixed: CRLF 120, LF 3". The only way to convert breaks is W4-02's explicit Change EOL. This replaces ide §4.5's majority-EOL rule for mixed files.

### Decoding errors

A file whose bytes did not all decode (`meta.lossy`) opens read-only with "Reopen with encoding…": saving its replacement characters would change the file. Reopening with an encoding that decodes cleanly makes it editable, and saves use that encoding.

### Reverting an agent's change (W4-03)

The review queue lists a chat's finished edits by turn and file. Each change is a hunk of the CLI's own patch (`structuredPatch`), or the Edit's own strings when the log has no patch. **Keep** marks a change reviewed and touches no file. **Revert** runs only on a click:

* **What it finds.** The hunk's context and added lines must be in the file once, or exactly where the patch put them. With no such match, up to two context lines at each end may differ, if some context is left and the match is the only one; a deletion needs all its context. Anything else is "no longer in the file as Claude left it", and nothing is written. The nearest of several matches is never taken.
* **What it writes.** The old lines in place of the new ones, in the file's encoding and BOM. Context lines keep their own breaks, restored lines take the majority break, the final newline changes only if the hunk changed it. Several changes of a file are one write, all or none.
* **What it may write.** `review_write` takes only a file that one of the chat's own finished Edit, Write, MultiEdit or NotebookEdit calls named, inside the chat's roots, over exactly the version it read. Another chat's edits do not count, nor a branch's parent's. `review_trash` takes only a file the chat's own Write reported creating, while the disk has the version the review read and the text is still the one Claude wrote.
* **Refused before any read or write:** unsaved edits in an open tab, and an agent's write in flight.

The decisions are in the webview's storage (a convenience: losing them only brings changes back into the queue).

### Consequences

* Good, because an agent's write is never overwritten silently, and the user's edits are never dropped without a click.
* Good, because a file edited in Monolith differs from the original only in the lines the user changed.
* Bad, because a page reload (dev only) or a crash within the second before an autosave loses that second's edits until W4-02's drafts.
* Bad, because a run of typed edits that joins or splits lines takes more undo steps than plain typing.
* Neutral: Compare's result enters the buffer as an edit; the conflict stays until Keep mine or Take disk.

### Confirmation

* `lib/workspace/{review,reviewQueue}.test.ts`, `lib/workspace/editor/review.test.ts` and `src-tauri/src/workspace/review.rs` (W4-03): the revert rules above.
* `lib/workspace/eol.test.ts`: byte-identical saves of mixed files, one edited line, typed and pasted breaks, deletions across breaks, multi-cursor edits, undo and redo of each.
* `lib/workspace/reload.test.ts`: the spike's 50k-line scenario keeps the cursor and the selection; the re-indented 5 MB case goes through the fallback within 100 ms.
* `lib/workspace/buffer.test.ts`: save with the file's own breaks and encoding against the read version; a clean reload; a conflict that writes only on Keep mine; Take disk; the close guard; autosave waiting for an agent's Edit and turning into a conflict after it.
* `lib/workspace/autosave.test.ts`: idle and focus saves, the agent wait, no save across a conflict, a read-only file or a failed save.
* `crates/monolith-workspace/tests/write.rs`: encodings round-trip byte for byte, lossy saves refused, conflicts write nothing.
* The live check with fake-claude's `editfile` and `editcard` (docs/reports/w3-14.md).
