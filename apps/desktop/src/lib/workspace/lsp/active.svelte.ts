// The editor chunk's language-server clients, for the footer under the editor in the main
// chunk: the clients put themselves here when the editor chunk loads. Types only, so nothing
// heavy (CodeMirror, lsp-client) joins the startup bundle.

import type { LspClients } from './clients.svelte';

class ActiveLsp {
  clients = $state.raw<LspClients | null>(null);
}

export const activeLsp = new ActiveLsp();
