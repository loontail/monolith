// What a chat's state and a refused start look like (docs/design/chat-structured.md 5,
// docs/design/ui-sessions.md 5). Each state carries text and an icon, never hue alone;
// refusals say exactly why and offer at most one action, which is always a user click.

import { chatStateOf, type ChatState } from '$lib/chat/events';
import type { MessageKey } from '$lib/i18n/index.svelte';
import type { CommandError } from '$lib/runtime/types';

export type SessionPill = 'starting' | 'working' | 'needsYou' | 'idle' | 'error' | 'exited';

/**
 * The pill of a chat: its live state while a process runs; without one it is "not
 * running" (the next message resumes it), unless it failed.
 */
export function pillOf(state: ChatState | null, running: boolean): SessionPill {
  if (state === 'error') return 'error';
  if (state === 'starting') return 'starting';
  if (!running) return 'exited';
  switch (state) {
    case 'working':
      return 'working';
    case 'needsYou':
      return 'needsYou';
    case 'exited':
      return 'exited';
    default:
      return 'idle';
  }
}

export interface PillFacts {
  /** A stored or reported status (`{ state }`), in either vocabulary. */
  status: { state: string };
  running: boolean;
  exitCode: number | null;
}

/** The pill from stored facts (the quit dialog, the sidebar). */
export function sessionPill({ status, running, exitCode }: PillFacts): SessionPill {
  const state = chatStateOf(status.state);
  if (state === 'exited' && exitCode !== null && exitCode !== 0) return 'error';
  return pillOf(state, running);
}

export const PILL_LABEL: Readonly<Record<SessionPill, MessageKey>> = {
  starting: 'session.state.startingShort',
  working: 'session.state.working',
  needsYou: 'session.state.needsYou',
  idle: 'session.state.idle',
  error: 'session.state.error',
  exited: 'session.state.stopped',
};

export type RefusalKind =
  | 'runtimeMissing'
  | 'cliMissing'
  | 'belowGate'
  | 'identity'
  | 'bridge'
  | 'notSignedIn'
  | 'removed'
  | 'busy'
  | 'cap'
  | 'profileBusy'
  | 'chatIdentity'
  | 'apiKey'
  | 'terminalSession'
  | 'policy'
  | 'backgroundWork'
  | 'sourceBusy'
  | 'noTranscript'
  | 'forkFailed'
  | 'branchPoint'
  | 'other';

export interface Refusal {
  kind: RefusalKind;
  title: MessageKey;
  body: MessageKey;
  /** The runtime's own words (exact reason), shown as selectable detail text. */
  detail: string;
  action: 'signIn' | 'retry' | 'openCli' | 'stop' | null;
}

const KIND_BY_CODE: Readonly<Record<string, RefusalKind>> = {
  runtimeMissing: 'runtimeMissing',
  transportPending: 'runtimeMissing',
  noInstallation: 'cliMissing',
  installRejected: 'cliMissing',
  belowGate: 'belowGate',
  versionUnreadable: 'belowGate',
  identityMismatch: 'identity',
  identityChanged: 'identity',
  identityFingerprintMismatch: 'identity',
  authFailed: 'identity',
  bridgeUnavailable: 'bridge',
  bridge: 'bridge',
  notSignedIn: 'notSignedIn',
  profileRemoved: 'removed',
  // The profile cap (BT-10): with idle chats of that account to stop, or with none.
  profileCap: 'cap',
  profileBusy: 'profileBusy',
  conversationOpen: 'busy',
  // The chat started under another sign-in of its account (T10).
  chatIdentityChanged: 'chatIdentity',
  apiKeySource: 'apiKey',
  apiKeyInUse: 'apiKey',
  terminalSession: 'terminalSession',
  policyVersionBlocked: 'policy',
  // The chat's process outlives its input, finishing background work (BT-14).
  backgroundWork: 'backgroundWork',
  // W3-12, Branch chat: the source is busy, has no saved history, the CLI did not fork, or
  // the branch point is not the latest message. None offers an account (C5).
  sourceBusy: 'sourceBusy',
  noTranscript: 'noTranscript',
  forkFailed: 'forkFailed',
  branchPointUnavailable: 'branchPoint',
};

const COPY: Readonly<
  Record<RefusalKind, { title: MessageKey; body: MessageKey; action: Refusal['action'] }>
> = {
  runtimeMissing: {
    title: 'refusal.runtimeMissing.title',
    body: 'refusal.runtimeMissing.body',
    action: null,
  },
  cliMissing: { title: 'refusal.cliMissing.title', body: 'refusal.cliMissing.body', action: 'openCli' },
  belowGate: { title: 'refusal.belowGate.title', body: 'refusal.belowGate.body', action: 'openCli' },
  identity: { title: 'refusal.identity.title', body: 'refusal.identity.body', action: 'signIn' },
  bridge: { title: 'refusal.bridge.title', body: 'refusal.bridge.body', action: 'retry' },
  notSignedIn: { title: 'refusal.notSignedIn.title', body: 'refusal.notSignedIn.body', action: 'signIn' },
  removed: { title: 'refusal.removed.title', body: 'refusal.removed.body', action: null },
  busy: { title: 'refusal.busy.title', body: 'refusal.busy.body', action: null },
  // Its one action, "Stop idle chats of <account>", lives in the refusal card (CapRefusal).
  cap: { title: 'refusal.cap.title', body: 'refusal.cap.body', action: null },
  profileBusy: { title: 'refusal.profileBusy.title', body: 'refusal.profileBusy.body', action: null },
  // No other account and no sign-in: the chat stays readable (W4-09 adds a linked copy).
  chatIdentity: { title: 'refusal.chatIdentity.title', body: 'refusal.chatIdentity.body', action: null },
  apiKey: { title: 'refusal.apiKey.title', body: 'refusal.apiKey.body', action: null },
  terminalSession: {
    title: 'refusal.terminalSession.title',
    body: 'refusal.terminalSession.body',
    action: null,
  },
  policy: { title: 'policy.refusal.title', body: 'policy.refusal.body', action: null },
  // Its Stop confirms what ends first (W2-10), then ends the process.
  backgroundWork: {
    title: 'refusal.backgroundWork.title',
    body: 'refusal.backgroundWork.body',
    action: 'stop',
  },
  sourceBusy: {
    title: 'branch.refusal.sourceBusy.title',
    body: 'branch.refusal.sourceBusy.body',
    action: null,
  },
  noTranscript: {
    title: 'branch.refusal.noTranscript.title',
    body: 'branch.refusal.noTranscript.body',
    action: null,
  },
  forkFailed: {
    title: 'branch.refusal.forkFailed.title',
    body: 'branch.refusal.forkFailed.body',
    action: null,
  },
  branchPoint: {
    title: 'branch.refusal.branchPoint.title',
    body: 'branch.refusal.branchPoint.body',
    action: null,
  },
  other: { title: 'refusal.other.title', body: 'refusal.other.body', action: 'retry' },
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
