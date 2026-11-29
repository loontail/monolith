// Bypass permissions in a chat, in any folder (hard constraint 7 as amended
// by the user on 2026-11-24): pure rules for the mode menu's Bypass row, the badges and the
// plan-mode hint. The runtime decides for real (the adapter checks the opt-in, a removed
// worktree and the policy at every launch); these rules only decide what the UI offers, and
// never offer more than the runtime would take.

import type { MessageKey } from '$lib/i18n/index.svelte';
import { hasEffect } from '$lib/policy/model';
import { BYPASS_MODE, type PolicyView } from '$lib/runtime/types';

/**
 * Why the Bypass row is disabled: the chat's worktree was removed, or policy turns it off
 * (`permissions.disableBypassPermissionsMode`, any scope). Any folder may use it otherwise, a new
 * chat too: its dialog is the draft's, for the chat its Send starts.
 */
export type BypassBlock = 'worktreeRemoved' | 'policy';

export interface BypassFacts {
  /** The chat's worktree was removed (the chat can only be read). */
  removed: boolean;
  /** Policy views of the chat's account and folder, and of the account alone. */
  views: readonly (PolicyView | null | undefined)[];
}

/** `permissions.disableBypassPermissionsMode` in any view given. */
export const bypassPolicyOff = (views: readonly (PolicyView | null | undefined)[]): boolean =>
  views.some((v) => hasEffect(v, 'bypassUnavailable'));

/** Why a chat cannot use Bypass, or null when the row may be offered. */
export function bypassBlock({ removed, views }: BypassFacts): BypassBlock | null {
  if (removed) return 'worktreeRemoved';
  if (bypassPolicyOff(views)) return 'policy';
  return null;
}

/** What the mode menu's Bypass row offers. */
export type BypassRow =
  /**
   * Disabled, with its reason. An opted-in chat that policy now blocks can still turn its
   * opt-in off (`canTurnOff`).
   */
  | { kind: 'off'; reason: BypassBlock; canTurnOff?: boolean }
  /** Available, not opted in: "Set up…" opens the dialog (each time). */
  | { kind: 'setup' }
  /** Opted in: Bypass is a mode to pick, and the opt-in can be turned off. */
  | { kind: 'on' };

export function bypassRow(block: BypassBlock | null, optIn: boolean): BypassRow {
  if (block) return { kind: 'off', reason: block, canTurnOff: optIn && block === 'policy' };
  return optIn ? { kind: 'on' } : { kind: 'setup' };
}

/**
 * The mode the chip shows: Bypass only while the row is `on` (the runtime launches such a
 * chat in Manual otherwise, and says so); Auto under policy runs as Manual too.
 */
export function shownMode(chosen: string, row: BypassRow, autoPolicy: boolean): string {
  if (chosen === BYPASS_MODE && row.kind !== 'on') return 'default';
  if (chosen === 'auto' && autoPolicy) return 'default';
  return chosen;
}

export const BLOCK_TEXT: Readonly<Record<BypassBlock, MessageKey>> = {
  worktreeRemoved: 'bypass.off.worktreeRemoved',
  policy: 'bypass.off.policy',
};

/** The chat's mode as the chips show it: the pick, else what the CLI reported. */
export function chosenMode(picked: string | null | undefined, reported: string | null | undefined): string {
  return picked ?? reported ?? 'default';
}

/** What the UI knows live about a chat's bypass (its sub-store part), if it knows. */
export interface LiveBypass {
  /** The runtime told this chat's opt-in in this run (a replay or a change). */
  known: boolean;
  optIn: boolean;
  /** The chat's mode (`chosenMode`). */
  mode: string;
}

/**
 * A bypass chat (the badges): opted in and in Bypass. What this run saw of the chat wins;
 * otherwise the sidebar listing's `bypass` flag (opted in, last pick Bypass).
 */
export function isBypassChat(
  item: { bypass?: boolean } | null | undefined,
  live?: LiveBypass | null,
): boolean {
  if (live?.known) return live.optIn && live.mode === BYPASS_MODE;
  return item?.bypass === true;
}

/**
 * What the opt-in dialog says, in short lines: commands run and files change without asking, the
 * user's own ask rules still ask, this chat only; then when it applies (`dialogWhen`).
 */
export const DIALOG_POINTS: readonly MessageKey[] = [
  'bypass.dialog.runs',
  'bypass.dialog.asks',
  'bypass.dialog.scope',
];

/**
 * The dialog's last line, when Bypass applies, by where the chat stands (null: New chat's draft,
 * which starts in it): a chat without a process takes it from its next message; a quiet one
 * restarts on "Turn on"; one at work (a turn, a card) after its answer, at the restart of the next
 * message; one that is starting at that restart too. The runtime decides for real: the plate says
 * what it did.
 */
export function dialogWhen(chat: { running: boolean; state: string | null } | null): MessageKey {
  if (chat === null) return 'bypass.dialog.start';
  if (!chat.running) return 'bypass.dialog.next';
  if (chat.state === 'idle') return 'bypass.dialog.restart';
  if (chat.state === 'working' || chat.state === 'needsYou') return 'bypass.dialog.later';
  return 'bypass.dialog.restartNext';
}

/**
 * Plan mode's hint. With the opt-in on, the CLI runs with bypass available, and then plan
 * mode does not block edits: the hint must not claim it does.
 */
export function planHint(optIn: boolean): MessageKey {
  return optIn ? 'bypass.planHint' : 'mode.plan.hint';
}
