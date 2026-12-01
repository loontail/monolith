// What the app's update comes to on screen: the notice at the foot of the side bar and the line in
// Settings › About, from the core's state (updates.rs). Pure functions.

import type { MessageKey } from '$lib/i18n/index.svelte';
import type { UpdateState } from './port';

/** The notice: what it says and what it offers. */
export type UpdateNotice =
  | { kind: 'available'; version: string }
  | { kind: 'downloading'; version: string; percent: number | null; received: number }
  | { kind: 'ready'; version: string }
  | { kind: 'restarting'; version: string }
  | { kind: 'failed'; version: string; code: string; message: string };

/** What the user closed: a notice of one kind of one version, until the update changes. */
export const shownKey = (state: UpdateState): string =>
  state.kind === 'none' ? 'none' : `${state.kind}:${state.version}`;

/** How much of the package came, 0 to 100; null while its size is not known. */
export function percentOf(received: number, total: number | null): number | null {
  if (total === null || !(total > 0)) return null;
  return Math.min(100, Math.max(0, (100 * received) / total));
}

/** The notice of `state`; none when nothing newer is known or the user closed this one. */
export function noticeOf(state: UpdateState, closed: string | null): UpdateNotice | null {
  if (state.kind === 'none' || shownKey(state) === closed) return null;
  if (state.kind === 'downloading')
    return {
      kind: 'downloading',
      version: state.version,
      percent: percentOf(state.received, state.total),
      received: state.received,
    };
  return state;
}

/** The failures whose words say what to do; the others say why, and Try again. */
const FAILURES: Readonly<Record<string, MessageKey>> = {
  offline: 'update.failed.offline',
  badFeed: 'update.failed.badFeed',
  badSignature: 'update.failed.badSignature',
  readOnly: 'update.failed.readOnly',
  translocated: 'update.failed.translocated',
  notAllowed: 'update.failed.notAllowed',
  previousKept: 'update.failed.previousKept',
};

/** Where the app runs from keeps it from being replaced: trying again there changes nothing. */
const STUCK = new Set(['readOnly', 'translocated']);

/** The words of a failure, by its code; an unknown one says the core's reason. */
export const failureKey = (code: string): MessageKey => FAILURES[code] ?? 'update.failed.other';

/** Try again can help. */
export const canRetry = (code: string): boolean => !STUCK.has(code);
