// Cards in the notices column, bottom right, above the toasts (a slot, W2-00b): prompts that
// wait for the user's answer instead of fading. A WP adds its card with one line.

import type { Slot } from '$lib/slots';
import ServerPromptHost from '../workspace/lsp/ServerPromptHost.svelte';

export const NOTICE_CARDS: Slot = [
  // W4-12: the first-open language-server prompt.
  { id: 'lspPrompt', component: ServerPromptHost },
];
