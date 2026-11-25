// Which of the earlier views a panel shows while several of them share it, until the panel's own
// area draws it (AI-2, GT-2, FE-2, CT-1). It lasts for this run.

import type { SessionListItem } from '$lib/ipc/client';
import type { ProjectId } from '$lib/ipc/bindings';
import type { LiveSession } from '$lib/stores/sessions.svelte';

/** Props of the earlier views of a chat. */
export interface PanelTabProps {
  session: LiveSession | undefined;
  /** The chat's working folder, for relative paths. */
  cwd: string | null;
}

/** Props of the earlier views of a project. */
export interface ProjectViewProps {
  projectId: ProjectId;
  /** The chat in view, if any (its worktree is the default folder, its files are marked). */
  chat: SessionListItem | undefined;
}

class PanelViews {
  changes = $state<'chat' | 'git'>('git');
  files = $state<'tree' | 'search' | 'problems'>('tree');
}

export const panelViews = new PanelViews();
