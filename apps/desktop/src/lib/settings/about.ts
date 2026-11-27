// The programs Settings, About lists (docs/design/redesign/accounts-settings.md 2.9), in its order:
// the page and Search's index read the same list.

import type { MessageKey } from '$lib/i18n/index.svelte';
import type { ProgramId } from '$lib/ipc/client';

export const ABOUT_PROGRAMS: readonly { readonly id: ProgramId; readonly label: MessageKey }[] = [
  { id: 'claude', label: 'settings.about.program.claude' },
  { id: 'git', label: 'settings.about.program.git' },
  { id: 'gh', label: 'settings.about.program.gh' },
  { id: 'glab', label: 'settings.about.program.glab' },
];
