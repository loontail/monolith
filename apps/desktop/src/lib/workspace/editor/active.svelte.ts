// The editor on screen (W3-11, W3-14): the file tab's pane puts its document here while it
// is the active tab, so the window's one status bar shows its line and column, encoding,
// line breaks, indentation and language (components/statusbar/EditorItems.svelte) instead of
// a second bar inside the tab. Types only from the editor chunk: nothing heavy loads here.

import type { Buffer } from './buffer';
import type { FileDoc } from '../store.svelte';

export interface ActiveEditor {
  doc: FileDoc;
  buffer: Buffer;
  /** "Reopen with encoding…" (the pane's own reopen). */
  reopen(encoding: string): void;
}

class ActiveEditorStore {
  current = $state.raw<ActiveEditor | null>(null);

  /** The pane on screen; returns what clears it again (only if it is still this one). */
  show(editor: ActiveEditor): () => void {
    this.current = editor;
    return () => {
      if (this.current === editor) this.current = null;
    };
  }
}

export const activeEditor = new ActiveEditorStore();
