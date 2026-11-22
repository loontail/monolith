// What a session's state and a refused start look like (docs/design/ui-sessions.md 5).
// Each state carries text and an icon, never hue alone; refusals say exactly why and offer
// at most one action, which is always a user click.

import type { MessageKey } from '$lib/i18n/index.svelte';
import type { CommandError, SessionStatus } from '$lib/runtime/types';

export type SessionPill = 'starting' | 'working' | 'needsYou' | 'idle' | 'error' | 'exited' | 'stopped';

export interface PillFacts {
  /** The live status (statusChanged events), else the stored one. */
  status: SessionStatus;
  /** A process is attached in this run. */
  running: boolean;
  exitCode: number | null;
}

export function sessionPill({ status, running, exitCode }: PillFacts): SessionPill {
  switch (status.state) {
    case 'starting':
      return 'starting';
    case 'working':
    case 'background':
      return running ? 'working' : 'stopped';
    case 'blocked':
      return running ? 'needsYou' : 'stopped';
    case 'failed':
      return 'error';
    case 'exited':
      return exitCode !== null && exitCode !== 0 ? 'error' : 'exited';
    default:
      return running ? 'idle' : 'stopped';
  }
}

export const PILL_LABEL: Readonly<Record<SessionPill, MessageKey>> = {
  starting: 'session.state.starting',
  working: 'session.state.working',
  needsYou: 'session.state.needsYou',
  idle: 'session.state.idle',
  error: 'session.state.error',
  exited: 'session.state.exited',
  stopped: 'session.state.stopped',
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
  | 'other';

export interface Refusal {
  kind: RefusalKind;
  title: MessageKey;
  body: MessageKey;
  /** The runtime's own words (exact reason), shown as selectable detail text. */
  detail: string;
  action: 'signIn' | 'retry' | 'openCli' | null;
}

const KIND_BY_CODE: Readonly<Record<string, RefusalKind>> = {
  runtimeMissing: 'runtimeMissing',
  noInstallation: 'cliMissing',
  installRejected: 'cliMissing',
  belowGate: 'belowGate',
  versionUnreadable: 'belowGate',
  identityMismatch: 'identity',
  identityChanged: 'identity',
  authFailed: 'identity',
  bridgeUnavailable: 'bridge',
  bridge: 'bridge',
  notSignedIn: 'notSignedIn',
  profileRemoved: 'removed',
  profileBusy: 'busy',
  conversationOpen: 'busy',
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
  other: { title: 'refusal.other.title', body: 'refusal.other.body', action: 'retry' },
};

export function refusalOf(error: CommandError): Refusal {
  const kind = (error.code && KIND_BY_CODE[error.code]) || 'other';
  return { kind, ...COPY[kind], detail: error.message };
}
