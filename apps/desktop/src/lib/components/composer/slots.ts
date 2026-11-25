// Composer chip slots (W2-00b): chips after the model, mode and effort chips. A WP adds its
// chip component and one line in the list (e.g. the account chip, a context ring).

import type { ProfileId, ProjectId } from '$lib/runtime/types';
import type { Slot } from '$lib/slots';
import type { LiveSession } from '$lib/stores/sessions.svelte';
import WorktreeChip from '../worktrees/WorktreeChip.svelte';
import GoalChip from '../chat/lifecycle/GoalChip.svelte';
import AccountChip from './AccountChip.svelte';

/** An open chat's composer (components/chat/ChatComposer.svelte). */
export interface ChatChipProps {
  session: LiveSession;
  /** The narrow layout (labels hidden). */
  compact: boolean;
}

/** The home screen's composer (components/Composer.svelte): no chat exists yet. */
export interface HomeChipProps {
  /** The project and account the chat would start in, when chosen. */
  projectId: ProjectId | null;
  profileId: ProfileId | null;
}

/**
 * The chat's own account, read-only (W2-07a; W3-04 adds "Continue in another account…"). What
 * the chat loaded and how full its context is are the Context panel's (context-tools.md 2.1, 2.5).
 */
export const CHAT_COMPOSER_CHIPS: Slot<ChatChipProps> = [
  { id: 'account', component: AccountChip },
  // W3-08: the goal a typed `/goal` set, with Clear.
  { id: 'goal', component: GoalChip },
];

export const HOME_COMPOSER_CHIPS: Slot<HomeChipProps> = [
  // W2-11: new chat in a worktree, with its base branch (brief 8.3).
  { id: 'worktree', component: WorktreeChip },
];
