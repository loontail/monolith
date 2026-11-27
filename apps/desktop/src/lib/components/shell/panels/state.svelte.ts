// The props of the earlier views of a chat that panels show until their own areas draw them (AI-2,
// CT-1).

import type { LiveSession } from '$lib/stores/sessions.svelte';

/** Props of the earlier views of a chat. */
export interface PanelTabProps {
  session: LiveSession | undefined;
  /** The chat's working folder, for relative paths. */
  cwd: string | null;
}
