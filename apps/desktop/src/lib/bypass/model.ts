// Bypass permissions in a worktree chat (ADR 0011, W3-03; brief 3.7): pure rules for the
// mode menu's Bypass row, the badges and the plan-mode hint. The runtime decides for real
// (the adapter checks the worktree, the opt-in and the policy at every launch); these rules
// only decide what the UI offers, and never offer more than the runtime would take.

import type { MessageKey } from '$lib/i18n/index.svelte';
import { hasEffect } from '$lib/policy/model';
import { BYPASS_MODE, type PolicyView } from '$lib/runtime/types';

/**
 * Why the Bypass row is disabled: not a Dardanus worktree chat, its worktree was removed,
 * policy turns it off (`permissions.disableBypassPermissionsMode`, any scope), or a new chat
 * (the home composer: the opt-in belongs to a chat that exists).
 */
export type BypassBlock = 'notWorktree' | 'worktreeRemoved' | 'policy' | 'newChat';

export interface BypassFacts {
  /** The chat's worktree (`session.worktreeId`); null for a chat in the project's folder. */
  worktreeId: string | null;
  /** The worktree was removed (the chat can only be read). */
  removed: boolean;
  /** Policy views of the chat's account and folder, and of the account alone. */
  views: readonly (PolicyView | null | undefined)[];
}

/** `permissions.disableBypassPermissionsMode` in any view given. */
export const bypassPolicyOff = (views: readonly (PolicyView | null | undefined)[]): boolean =>
  views.some((v) => hasEffect(v, 'bypassUnavailable'));

/** Why a chat cannot use Bypass, or null when the row may be offered. */
export function bypassBlock({ worktreeId, removed, views }: BypassFacts): BypassBlock | null {
  if (!worktreeId) return 'notWorktree';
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
  notWorktree: 'bypass.off.notWorktree',
  worktreeRemoved: 'bypass.off.worktreeRemoved',
  policy: 'bypass.off.policy',
  newChat: 'bypass.off.newChat',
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
 * otherwise the sidebar listing's `bypass` flag (worktree chat, opted in, last pick Bypass).
 */
export function isBypassChat(
  item: { bypass?: boolean } | null | undefined,
  live?: LiveBypass | null,
): boolean {
  if (live?.known) return live.optIn && live.mode === BYPASS_MODE;
  return item?.bypass === true;
}

/**
 * What the opt-in dialog says, in this order (W3-03): no prompts (protected paths, the
 * runtime plugin and `--settings` included), not a container or VM, no Bash sandbox on
 * native Windows, plan mode stops blocking edits, what still asks, the scope; then the
 * restart sentence (L21).
 */
export const DIALOG_POINTS: readonly MessageKey[] = [
  'bypass.dialog.noPrompts',
  'bypass.dialog.notSandbox',
  'bypass.dialog.noBashSandbox',
  'bypass.dialog.plan',
  'bypass.dialog.remain',
  'bypass.dialog.scope',
];
export const DIALOG_RESTART: MessageKey = 'bypass.dialog.restart';

/**
 * Plan mode's hint. With the opt-in on, the CLI runs with bypass available, and then plan
 * mode does not block edits (amendments SET-59): the hint must not claim it does.
 */
export function planHint(optIn: boolean): MessageKey {
  return optIn ? 'bypass.planHint' : 'mode.plan.hint';
}
