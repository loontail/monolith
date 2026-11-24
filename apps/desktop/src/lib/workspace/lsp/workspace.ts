// lsp-client's pluggable `Workspace` over Dardanus's open files (W4-10; ide-program W4-10 point
// 4). A file is open on the server while its buffer lives, not while a view shows it: the tab
// strip unmounts hidden tabs, and closing the file on every tab switch would drop its
// diagnostics. So:
//
// - a buffer joins (`add`) when its language server is attached, and leaves (`remove`) when its
//   tab closes; lsp-client's per-view `openFile` and `closeFile` only link and unlink views;
// - a view that comes back after the buffer changed without one (a reload from disk) sends the
//   whole text again (`didChange`), so the server never works on a stale document;
// - URIs are compared by `uriKey`, since servers spell them their own way;
// - `displayFile` opens a tab (go to definition in another file) through the host.

import { LSPPlugin, type LSPClient, Workspace, type WorkspaceFile } from '@codemirror/lsp-client';
import { ChangeSet, type EditorState, type Text, type TransactionSpec } from '@codemirror/state';
import type { EditorView } from '@codemirror/view';
import { uriKey } from './uri';

/** What the workspace needs from a buffer (editor/buffer.ts implements it). */
export interface LspBuffer {
  readonly state: EditorState;
  readonly view: EditorView | null;
  apply(spec: TransactionSpec): void;
}

export interface WorkspaceHost {
  /** Opens (or shows) the file's tab and resolves with its view once it is on screen. */
  displayFile(uri: string): Promise<EditorView | null>;
}

class LspFile implements WorkspaceFile {
  constructor(
    readonly uri: string,
    readonly languageId: string,
    public version: number,
    public doc: Text,
    readonly buffer: LspBuffer,
  ) {}

  getView(): EditorView | null {
    return this.buffer.view;
  }
}

interface FileUpdate {
  file: WorkspaceFile;
  prevDoc: Text;
  changes: ChangeSet;
}

export class DardanusWorkspace extends Workspace {
  files: LspFile[] = [];
  readonly #host: WorkspaceHost;
  #version = 0;

  constructor(client: LSPClient, host: WorkspaceHost) {
    super(client);
    this.#host = host;
  }

  override getFile(uri: string): LspFile | null {
    const key = uriKey(uri);
    return this.files.find((f) => f.uri === uri) ?? this.files.find((f) => uriKey(f.uri) === key) ?? null;
  }

  fileOf(buffer: LspBuffer): LspFile | null {
    return this.files.find((f) => f.buffer === buffer) ?? null;
  }

  /** The version the server last got for a URI (null when it is not open). */
  versionOf(uri: string): number | null {
    return this.getFile(uri)?.version ?? null;
  }

  /** A buffer's file opens on the server (`didOpen`), with or without a view. */
  add(uri: string, languageId: string, buffer: LspBuffer): void {
    if (this.fileOf(buffer) || this.getFile(uri)) return;
    const file = new LspFile(uri, languageId, ++this.#version, buffer.state.doc, buffer);
    this.files.push(file);
    if (this.client.connected) this.client.didOpen(file);
  }

  /** The buffer's tab closed: `didClose`. */
  remove(buffer: LspBuffer): void {
    const file = this.fileOf(buffer);
    if (!file) return;
    this.files = this.files.filter((f) => f !== file);
    this.client.didClose(file.uri);
  }

  syncFiles(): readonly FileUpdate[] {
    const out: FileUpdate[] = [];
    for (const file of this.files) {
      const view = file.buffer.view;
      const plugin = view ? LSPPlugin.get(view) : null;
      if (plugin && view && plugin.syncedDoc.eq(file.doc)) {
        const changes = plugin.unsyncedChanges;
        if (changes.empty) continue;
        out.push({ file, prevDoc: file.doc, changes });
        file.doc = view.state.doc;
        file.version = ++this.#version;
        plugin.clear();
        continue;
      }
      // No view, or a view that started on another text: send the buffer's text whole.
      const current = view ? view.state.doc : file.buffer.state.doc;
      if (current.eq(file.doc)) continue;
      out.push({
        file,
        prevDoc: file.doc,
        changes: ChangeSet.of([{ from: 0, to: file.doc.length, insert: current }], file.doc.length),
      });
      file.doc = current;
      file.version = ++this.#version;
      plugin?.clear();
    }
    return out;
  }

  /** A view (re)appeared for a file: link it, and catch the server up if the text moved on. */
  openFile(uri: string, _languageId: string, view: EditorView): void {
    const file = this.getFile(uri);
    if (!file || file.doc.eq(view.state.doc)) return;
    // The plugin starts from the view's text; the server still has `file.doc`.
    file.doc = view.state.doc;
    file.version = ++this.#version;
    this.client.notification('textDocument/didChange', {
      textDocument: { uri: file.uri, version: file.version },
      contentChanges: [{ text: file.doc.toString() }],
    });
  }

  /** A view went (its tab hid): the file stays open while its buffer lives. */
  closeFile(): void {}

  /** (Re)connected, after a start or a restart: every file opens again, as it is now. */
  override connected(): void {
    for (const file of this.files) {
      const view = file.buffer.view;
      file.doc = view ? view.state.doc : file.buffer.state.doc;
      file.version = ++this.#version;
      if (view) LSPPlugin.get(view)?.clear();
      this.client.didOpen(file);
    }
  }

  override updateFile(uri: string, update: TransactionSpec): void {
    this.getFile(uri)?.buffer.apply(update);
  }

  override displayFile(uri: string): Promise<EditorView | null> {
    const file = this.getFile(uri);
    const view = file?.getView();
    if (view) return Promise.resolve(view);
    return this.#host.displayFile(uri);
  }
}
