// Services that follow an open file's buffer (W4-10): told when a buffer is ready and when it
// goes, and asked before a save the user made (Ctrl+S, Save All; never autosave). A later work
// package adds one line here, as EDITOR_EXTENSIONS does for extensions.

import { lspClients } from '../lsp/clients.svelte';
import type { Buffer } from './buffer';

export interface BufferService {
  readonly id: string;
  /** The buffer was read (its text, band and access are known). */
  attach(buffer: Buffer): void;
  /** Its tab closed, or it was read again (a new buffer follows). */
  detach(buffer: Buffer): void;
  /** Before a save the user asked for; may change the buffer (format on save). A failure is logged. */
  beforeSave?(buffer: Buffer): Promise<void>;
}

export const BUFFER_SERVICES: readonly BufferService[] = [
  // W4-10: language servers (the first-open prompt, L16, the client), format on save.
  {
    id: 'lsp',
    attach: (b) => void lspClients.attach(b),
    detach: (b) => lspClients.detach(b),
    beforeSave: (b) => lspClients.beforeSave(b),
  },
];
