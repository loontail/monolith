// The mode a new chat starts in (docs/design/redesign/chat.md 2.1, accounts-settings.md A21): the
// draft's own pick, else the one of Settings, General. Where Auto is not to be had, by the account's
// policy or by the model, the chat asks first.

import { BYPASS_MODE, type ChatMode, type ModelInfo, type PermissionMode } from '$lib/runtime/types';
import type { StartMode } from '$lib/stores/settings.svelte';
import { autoAvailable } from './models';

interface AutoHere {
  /** The account's policy turns it off for this project. */
  policyOff: boolean;
  /** The model, when its account's catalog is known. */
  model: ModelInfo | null | undefined;
}

export function startMode(pick: ChatMode | null, setting: StartMode, auto: AutoHere): PermissionMode {
  const mode = wanted(pick, setting);
  return mode === 'auto' && autoOff(auto) !== null ? 'default' : mode;
}

/**
 * Why the chat asks first though Auto was wanted (its chip's tooltip): the account's policy, or a
 * model without Auto; null when it starts in the mode that was wanted.
 */
export function startModeOff(
  pick: ChatMode | null,
  setting: StartMode,
  auto: AutoHere,
): 'policy' | 'model' | null {
  return wanted(pick, setting) === 'auto' ? autoOff(auto) : null;
}

/** The draft's pick, else the setting. Bypass is asked for in a chat, never started with. */
function wanted(pick: ChatMode | null, setting: StartMode): PermissionMode {
  return pick === null || pick === BYPASS_MODE ? setting : pick;
}

function autoOff(auto: AutoHere): 'policy' | 'model' | null {
  if (auto.policyOff) return 'policy';
  return auto.model && !autoAvailable(auto.model) ? 'model' : null;
}
