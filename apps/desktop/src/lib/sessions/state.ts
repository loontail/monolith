// Why a start or a send was refused (docs/design/redesign/chat.md 2.7): one sentence and at most one
// action, which runs only on the user's click. None names or offers another account (hard
// constraint 5): the cap stops only idle chats of the same account, a changed sign-in names the
// chat's own account and offers nothing.

import type { MessageKey } from '$lib/i18n/index.svelte';
import type { CommandError } from '$lib/runtime/types';

export type RefusalKind =
  | 'runtimeMissing'
  | 'cliMissing'
  | 'belowGate'
  | 'identity'
  | 'chatIdentity'
  | 'bridge'
  | 'notSignedIn'
  | 'removed'
  | 'busy'
  | 'cap'
  | 'profileBusy'
  | 'apiKey'
  | 'policy'
  | 'backgroundWork'
  | 'worktreeRemoved'
  | 'other';

/** The one thing a refusal offers. */
export type RefusalAction = 'signIn' | 'retry' | 'install' | 'update' | 'stopIdle' | 'stop' | 'newChat';

export interface Refusal {
  kind: RefusalKind;
  /** The sentence; `{account}`, `{agent}`, `{program}` and `{message}` are filled in. */
  text: MessageKey;
  action: RefusalAction | null;
  /** The runtime's own words. */
  detail: string;
}

const KIND_BY_CODE: Readonly<Record<string, RefusalKind>> = {
  runtimeMissing: 'runtimeMissing',
  noInstallation: 'cliMissing',
  installRejected: 'cliMissing',
  belowGate: 'belowGate',
  versionUnreadable: 'belowGate',
  identityMismatch: 'identity',
  identityChanged: 'identity',
  identityFingerprintMismatch: 'identity',
  authFailed: 'identity',
  // The chat started under another sign-in of its account (T10).
  chatIdentityChanged: 'chatIdentity',
  bridgeUnavailable: 'bridge',
  bridge: 'bridge',
  notSignedIn: 'notSignedIn',
  profileRemoved: 'removed',
  // The profile cap (BT-10): with idle chats of that account to stop, or with none.
  profileCap: 'cap',
  profileBusy: 'profileBusy',
  conversationOpen: 'busy',
  busy: 'busy',
  apiKeySource: 'apiKey',
  apiKeyInUse: 'apiKey',
  policyVersionBlocked: 'policy',
  // The chat's process outlives its input, finishing background work (BT-14).
  backgroundWork: 'backgroundWork',
  worktreeRemoved: 'worktreeRemoved',
};

const COPY: Readonly<Record<RefusalKind, { text: MessageKey; action: RefusalAction | null }>> = {
  runtimeMissing: { text: 'refusal.runtimeMissing', action: null },
  cliMissing: { text: 'refusal.cliMissing', action: 'install' },
  belowGate: { text: 'refusal.belowGate', action: 'update' },
  identity: { text: 'refusal.identity', action: null },
  chatIdentity: { text: 'refusal.chatIdentity', action: null },
  bridge: { text: 'refusal.bridge', action: 'retry' },
  notSignedIn: { text: 'refusal.notSignedIn', action: 'signIn' },
  removed: { text: 'refusal.removed', action: 'newChat' },
  busy: { text: 'refusal.busy', action: 'retry' },
  cap: { text: 'refusal.cap', action: 'stopIdle' },
  profileBusy: { text: 'refusal.profileBusy', action: 'retry' },
  apiKey: { text: 'refusal.apiKey', action: null },
  policy: { text: 'refusal.policy', action: null },
  backgroundWork: { text: 'refusal.backgroundWork', action: 'stop' },
  worktreeRemoved: { text: 'refusal.worktreeRemoved', action: null },
  other: { text: 'refusal.other', action: 'retry' },
};

/** Every refusal code the runtime words (the C5 guard renders each one). */
export const REFUSAL_CODES: readonly string[] = Object.keys(KIND_BY_CODE);

export function refusalOf(error: CommandError): Refusal {
  const kind = (error.code && KIND_BY_CODE[error.code]) || 'other';
  return { kind, ...COPY[kind], detail: error.message };
}

/** A start, send or resume the folder's trust gate refused (chat-structured.md 1). */
export function needsTrust(error: CommandError | null): boolean {
  // A folder that refuses chats (a project apiKeyHelper) shows the same list, with why.
  return (
    error?.code === 'trustRequired' || error?.code === 'trustChanged' || error?.code === 'projectApiKeyHelper'
  );
}
