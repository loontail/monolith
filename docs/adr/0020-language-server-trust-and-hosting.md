---
status: accepted
date: 2026-11-24
decision-makers: lead agent (docs/design/ide-program.md W4-10; L16); W4-10 (the client's rules below)
---

# Language-server trust, lifecycle and edits in the editor

> Amended by [ADR 0031](0031-languages-in-settings.md) (AS-4, 2026-11-25): Format on save is one switch for every language and also runs when a file is left; a language's switch off and Stop trusting end its servers.

It completes [ADR 0014](0014-language-servers-download-and-hosting.md), which owns downloads and the process.

## Context and Problem Statement

W4-12 downloads and hosts servers. W4-10 decides when one may start for a folder, what it may cause in the editor, and how it ends. A server runs repository code paths, and its messages are untrusted data.

## Decision Outcome

* **Start.** Only in a folder with the user's Monolith trust, and after the user's Start click on a card that names the program, its arguments, its source and the folder (L16). The confirmation covers that exact launch in that folder. A program or path argument inside the folder is repository code (C10): the card says so, and its own fingerprint needs its own confirmation. Rust enforces the gates; the check for a running server and the spawn are one step under a lock.
* **One server per launch and folder**, shared by its languages. After a webview reload the running server is stopped and started again: `initialize` runs once per process, so a new client cannot take its session over.
* **End.** `shutdown`, `exit`, then `lsp_stop`. One automatic restart after a crash, then Restart (a click). Three minutes after its last file closes. With the app, through the kill-on-close job.
* **Edits.** A server never writes. Rename, code actions and a solicited `workspace/applyEdit` become a preview, and only Apply writes: open files as one undoable change, other files through `fs_write_text` at the version the preview read. One URI outside the folder's roots, a file operation, a read-only or lossy file, a malformed list, or any change since the preview refuses the whole edit. An unsolicited `applyEdit` is answered `applied: false`.
* **Formatting** changes the open buffer on the user's command. Format on save is off by default, per language, and runs for Ctrl+S and Save All only, never for autosave.
* **Server requests** are answered by Monolith, before lsp-client sees them: no action is picked for the user, an external address goes to the link dialog, a file opens only inside the roots.
* **Server text.** Hover is drawn by the safe Markdown renderer. lsp-client writes completion and signature documentation through `innerHTML`, so only escaped text reaches it (`lsp/plain.ts`). `window/logMessage` is not echoed. Diagnostics are data (C11); "Add to chat" makes a draft (C4).
* **The host stays in `monolith-lsp-manager`** (W4-12 built it there). The separate `crates/monolith-lsp` of ide-program is not needed; W6-06 can reuse `host::frame`.

### Consequences

* Good, because nothing a server sends can write a file, open an address or answer a dialog without the user's click.
* Bad, because a reload restarts the server, which indexes again.
* Bad, because documentation loses its formatting in completion and signature help.
* Bad, because `happy-dom` (tests only) brings `@types/node` into the tree and churns the lockfile.

### Confirmation

* `crates/fake-lsp/tests`: each feature over the real host, order under a 10 MB `didOpen`, stderr never logged, an app that is killed leaves no server.
* `lsp_manager::tests`: the gates with a spawn counter, project-local launches, two starts at once.
* `lib/workspace/lsp/*.test.ts`: fake-lsp behind the app's transport, the edit rules, the L16 card, hostile documentation, format on save.
