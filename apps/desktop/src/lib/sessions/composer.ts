// The composer under the terminal (docs/design/ui-sessions.md 3, brief 4.2, 8.7): what a
// send result means for the draft and the view, and what a key does in the box. Nothing
// here sends on its own: every send is the user's Enter or click.

import type { MessageKey } from '$lib/i18n/index.svelte';
import type { SendResult, SessionStatus } from '$lib/runtime/types';

export type OutcomeKind =
  /** Written and submitted. */
  | 'sent'
  /** Written while a turn runs: Claude Code queued it and sends it after the turn. */
  | 'queuedByCli'
  /** Not written: the session is working; the draft stays for the user to send later. */
  | 'kept'
  /** Not written: the gate held it (a dialog, a card, the terminal has the user's input). */
  | 'held'
  /** Written without Enter: the text sits in the terminal prompt; finish there. */
  | 'heldWritten';

export interface ComposerOutcome {
  kind: OutcomeKind;
  text: MessageKey;
  /** The hold reason as text, for `held`. */
  reason: MessageKey | null;
  clearDraft: boolean;
  /** Switch to the terminal view: the user has to look at the TUI (brief 4.2). */
  showTerminal: boolean;
  /** Offer [Send now] while the gate allows it again (only when the draft was kept). */
  offerSendNow: boolean;
  tone: 'ok' | 'info' | 'warn';
  /** Notes the runtime returned about the text (shell mode, a trailing backslash). */
  warnings: MessageKey[];
}

const SEND_WARNINGS: Readonly<Record<string, MessageKey>> = {
  shellMode: 'composer.warning.shellMode',
  trailingBackslash: 'composer.warning.trailingBackslash',
};

export function sendWarnings(result: Pick<SendResult, 'warnings'>): MessageKey[] {
  const keys = (result.warnings ?? []).map((code) => SEND_WARNINGS[code] ?? 'composer.warning.other');
  return [...new Set(keys)];
}

const HOLD_REASONS: Readonly<Record<string, MessageKey>> = {
  notStarted: 'composer.hold.notStarted',
  decisionOpen: 'composer.hold.decisionOpen',
  answeredInTerminal: 'composer.hold.answeredInTerminal',
  dialog: 'composer.hold.dialog',
  notification: 'composer.hold.dialog',
  terminalBlocked: 'composer.hold.dialog',
  usageLimit: 'composer.hold.usageLimit',
  vimMode: 'composer.hold.vimMode',
  terminalInput: 'composer.hold.terminalInput',
  bridgeSilent: 'composer.hold.bridgeSilent',
  customKeybindings: 'composer.hold.customKeybindings',
  working: 'composer.hold.working',
  notRunning: 'composer.hold.notRunning',
};

export function holdReason(reason: string | null): MessageKey {
  return (reason && HOLD_REASONS[reason]) || 'composer.hold.other';
}

export function composerOutcome(result: SendResult): ComposerOutcome {
  return { ...baseOutcome(result), warnings: sendWarnings(result) };
}

function baseOutcome(result: SendResult): Omit<ComposerOutcome, 'warnings'> {
  if (result.outcome === 'sent') {
    return {
      kind: 'sent',
      text: 'composer.sent',
      reason: null,
      clearDraft: true,
      showTerminal: false,
      offerSendNow: false,
      tone: 'ok',
    };
  }
  if (result.outcome === 'queued') {
    return result.written
      ? {
          kind: 'queuedByCli',
          text: 'composer.queuedByCli',
          reason: null,
          clearDraft: true,
          showTerminal: false,
          offerSendNow: false,
          tone: 'info',
        }
      : {
          kind: 'kept',
          text: 'composer.kept',
          reason: null,
          clearDraft: false,
          showTerminal: false,
          offerSendNow: true,
          tone: 'info',
        };
  }
  if (result.written) {
    return {
      kind: 'heldWritten',
      text: 'composer.heldWritten',
      reason: holdReason(result.reason),
      clearDraft: true,
      showTerminal: true,
      offerSendNow: false,
      tone: 'warn',
    };
  }
  return {
    kind: 'held',
    text: 'composer.held',
    reason: holdReason(result.reason),
    clearDraft: false,
    showTerminal: true,
    offerSendNow: false,
    tone: 'warn',
  };
}

/** The gate may let a kept draft through now: the session is at its prompt. */
export function gateLooksOpen(status: SessionStatus | null): boolean {
  return status?.state === 'idle';
}

/** Interrupt is offered only while a turn runs (brief 4.2: one Esc, only while Working). */
export function canInterrupt(status: SessionStatus | null): boolean {
  return status?.state === 'working';
}

export type ComposerKey = 'send' | 'newline' | 'interrupt' | null;

export type ComposerKeyLike = Pick<
  KeyboardEvent,
  'key' | 'code' | 'ctrlKey' | 'shiftKey' | 'altKey' | 'metaKey' | 'isComposing'
>;

/**
 * Enter sends; Shift+Enter and Ctrl+J add a newline; Esc interrupts only while Working
 * (brief 8.7). Keys during IME composition belong to the IME.
 */
export function composerKey(e: ComposerKeyLike, status: SessionStatus | null): ComposerKey {
  if (e.isComposing || e.altKey || e.metaKey) return null;
  if (e.key === 'Enter') {
    if (e.shiftKey) return 'newline';
    if (e.ctrlKey) return null;
    return 'send';
  }
  if (e.ctrlKey && !e.shiftKey && e.code === 'KeyJ') return 'newline';
  if (e.key === 'Escape' && !e.ctrlKey && !e.shiftKey && canInterrupt(status)) return 'interrupt';
  return null;
}

/** The composer grows from one line up to six, then scrolls. */
export const COMPOSER_MAX_LINES = 6;
