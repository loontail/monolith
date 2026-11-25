// The mode a new chat starts in (docs/design/redesign/chat.md 2.1, accounts-settings.md A21): the
// draft's own pick, else the one of Settings, General. Where Auto is not to be had, by the account's
// policy or by the model, the chat asks first.

import { BYPASS_MODE, type ChatMode, type ModelInfo, type PermissionMode } from '$lib/runtime/types';
import type { StartMode } from '$lib/stores/settings.svelte';
import { autoAvailable } from './models';

export function startMode(
  pick: ChatMode | null,
  setting: StartMode,
  auto: {
    /** The account's policy turns it off for this project. */
    policyOff: boolean;
    /** The model, when its account's catalog is known. */
    model: ModelInfo | null | undefined;
  },
): PermissionMode {
  // Bypass is asked for in a chat, never started with.
  const mode = pick === null || pick === BYPASS_MODE ? setting : pick;
  if (mode !== 'auto') return mode;
  const without = auto.policyOff || (auto.model ? !autoAvailable(auto.model) : false);
  return without ? 'default' : mode;
}
