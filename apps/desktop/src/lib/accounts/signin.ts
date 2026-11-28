// What an account's sign-in is, as Settings says it.
// Pure; from the core's view of the account alone.

import type { MessageKey, Params } from '$lib/i18n/index.svelte';
import type { ProfileView } from '$lib/runtime/types';
import { PROGRAM } from './names';
import { date } from './when';

const DAY = 24 * 60 * 60 * 1000;
/** A login can end up to this long before the date the CLI reports. */
export const EARLY_MS = 3 * DAY;
/** The date is pointed out this long before it. */
export const WARN_MS = 10 * DAY;

/** The account can answer. */
export const signedIn = (view: Pick<ProfileView, 'signIn' | 'removed'>): boolean =>
  !view.removed && view.signIn === 'signedIn';

/** It has no sign-in that answers: it is signed out, or signed in as another person. */
export const signedOut = (view: Pick<ProfileView, 'signIn' | 'removed'>): boolean =>
  !view.removed && view.signIn !== 'signedIn';

/** Until when the sign-in lasts at least; null: no date is known. */
export function signedInUntil(view: Pick<ProfileView, 'signIn' | 'loginExpiresAt'>): number | null {
  const at = view.loginExpiresAt;
  return view.signIn === 'signedIn' && typeof at === 'number' ? at - EARLY_MS : null;
}

export interface SignInRow {
  text: MessageKey;
  params: Params;
  tone: 'fg' | 'attention';
  /** A second line: what the CLI said. */
  detail: string | null;
  /** A second line of a usable sign-in: how it is signed in, by which plan and through which program. */
  how: { text: MessageKey; params: Params } | null;
  until: number | null;
  /** What the row offers first. */
  action: 'signIn' | 'signInAgain' | 'useIt';
}

type View = Pick<ProfileView, 'signIn' | 'loginExpiresAt' | 'message' | 'wrongKind' | 'plan'>;

/** "With the Max subscription, through Claude Code"; "a subscription" while the plan is not known. */
const how = (view: View): SignInRow['how'] =>
  view.plan
    ? { text: 'account.signIn.how', params: { plan: view.plan.label, program: PROGRAM } }
    : { text: 'account.signIn.howUnknown', params: { program: PROGRAM } };

export function signInRow(view: View, now: number): SignInRow {
  const row = (text: MessageKey, over: Partial<SignInRow> = {}): SignInRow => ({
    text,
    params: {},
    tone: 'attention',
    detail: null,
    how: null,
    until: null,
    action: 'signInAgain',
    ...over,
  });
  switch (view.signIn) {
    case 'signedIn': {
      const until = signedInUntil(view);
      if (until === null) return row('account.signIn.in', { tone: 'fg', how: how(view) });
      return row('account.signIn.until', {
        params: { date: date(until, now) },
        how: how(view),
        until,
        tone: now >= until - WARN_MS ? 'attention' : 'fg',
      });
    }
    case 'mismatch':
      return view.wrongKind
        ? row('account.signIn.apiKey')
        : row('account.signIn.unusable', { detail: view.message });
    case 'identityChanged':
      return row('account.signIn.other', { action: 'useIt' });
    default:
      return row('account.signIn.out', { action: 'signIn' });
  }
}
