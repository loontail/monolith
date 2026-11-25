// Cards above the notices (components/shell/Notices.svelte): prompts that wait for the user's answer
// instead of fading.

import type { Slot } from '$lib/slots';
import ServerPromptHost from '../workspace/lsp/ServerPromptHost.svelte';

export const NOTICE_CARDS: Slot = [
  // W4-12: the first-open language-server prompt.
  { id: 'lspPrompt', component: ServerPromptHost },
];
