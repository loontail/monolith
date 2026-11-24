// Composer chip slots (W2-00b): chips after the model, mode and effort chips. A WP adds its
// chip component and one line in the list (e.g. the account chip, a context ring).

import type { ProfileId, ProjectId } from '$lib/runtime/types';
import type { Slot } from '$lib/slots';
import type { LiveSession } from '$lib/stores/sessions.svelte';
import ExtensionsChip from '../extensions/ExtensionsChip.svelte';
import ContextRing from '../usage/ContextRing.svelte';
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
 * The context ring right after the option chips (W3-05: the last turn's usage, no request);
 * the Extensions chip (W3-02a: a problem count from what the chat received, no request);
 * the chat's own account, read-only (W2-07a; W3-04 adds "Continue in another account…").
 */
export const CHAT_COMPOSER_CHIPS: Slot<ChatChipProps> = [
  { id: 'context', component: ContextRing },
  // W3-02a: only when an extension failed or needs sign-in; it sends nothing.
  { id: 'extensions', component: ExtensionsChip },
  { id: 'account', component: AccountChip },
  // W3-08: the goal a typed `/goal` set, with Clear.
  { id: 'goal', component: GoalChip },
];

export const HOME_COMPOSER_CHIPS: Slot<HomeChipProps> = [
  // W2-11: new chat in a worktree, with its base branch (brief 8.3).
  { id: 'worktree', component: WorktreeChip },
];
