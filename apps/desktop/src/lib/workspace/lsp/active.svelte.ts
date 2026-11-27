// The editor chunk's language-server clients, for the file's strip and popover in the main chunk: the
// clients put themselves here when the editor chunk loads. Types only, so nothing heavy (CodeMirror,
// lsp-client) joins the startup bundle.

import type { LspClients } from './clients.svelte';

class ActiveLsp {
  clients = $state.raw<LspClients | null>(null);
  /** The folder entry whose program in the folder the user is reviewing (strip 14). */
  reviewing = $state<string | null>(null);
}

export const activeLsp = new ActiveLsp();
