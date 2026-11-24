// Accounts (profiles) as Settings › Accounts and the add-account dialog show them
// (docs/design/ui-sessions.md 1, brief 5). No e-mail is ever shown: the runtime does not
// send one, and the UI does not ask for it.

import type { Profile } from '$lib/ipc/client';
import type { Profile_Serialize } from '$lib/ipc/bindings';
import type { MessageKey } from '$lib/i18n/index.svelte';
import {
  NO_ACCOUNT_META,
  NO_PROFILE_FEATURES,
  type AccountKind,
  type ProfileView,
  type SignInState,
} from '$lib/runtime/types';

/**
 * Eight swatches for new accounts (colour is identity here, never state). They keep away
 * from the state hues (profiles.md T8: needs-you amber, done green, error red), so an
 * avatar never reads as a state; the account is never shown by colour alone either.
 */
export const ACCOUNT_COLORS: readonly string[] = [
  '#5b8def',
  '#c26fd6',
  '#3fb6b6',
  '#d0679d',
  '#9a7cf0',
  '#7c86e8',
  '#62b0d8',
  '#a3a3a3',
];

/** The plan names `subscriptionType` uses, as people say them. */
const PLAN_LABEL: Readonly<Record<string, string>> = {
  free: 'Free',
  pro: 'Pro',
  max: 'Max',
  team: 'Team',
  enterprise: 'Enterprise',
};

/** A plan as shown ("Max", "Team", "Max 20x"); an unknown one reads as itself, capitalized. */
export function planLabel(plan: string | null | undefined): string | null {
  if (!plan) return null;
  const known = PLAN_LABEL[plan];
  if (known) return known;
  const words = plan.split('_').filter(Boolean).join(' ');
  return words === '' ? null : `${words[0]?.toUpperCase() ?? ''}${words.slice(1)}`;
}

/**
 * The kind a plan suggests (a hint the user confirms, profiles.md 3.6): personal for Free,
 * Pro and Max, organization for Team and Enterprise, nothing for anything else.
 */
export function suggestedKind(plan: string | null | undefined): AccountKind | null {
  // The plan's first word: a size or a seat may follow ("max_20x", "team_premium").
  const base = plan?.split('_')[0];
  if (base === 'free' || base === 'pro' || base === 'max') return 'personal';
  if (base === 'team' || base === 'enterprise') return 'organization';
  return null;
}

/** "Personal" first, then "Work", then "Account N" (skipping labels already used). */
export function defaultLabel(used: readonly string[]): string {
  const taken = new Set(used.map((l) => l.trim().toLocaleLowerCase()));
  for (const label of ['Personal', 'Work']) if (!taken.has(label.toLocaleLowerCase())) return label;
  for (let n = used.length + 1; ; n++) {
    const label = `Account ${n}`;
    if (!taken.has(label.toLocaleLowerCase())) return label;
  }
}

/** The first swatch no account uses yet (or the first one). */
export function defaultColor(used: readonly string[]): string {
  const taken = new Set(used.map((c) => c.toLocaleLowerCase()));
  return ACCOUNT_COLORS.find((c) => !taken.has(c)) ?? (ACCOUNT_COLORS[0] as string);
}

export const MAX_LABEL = 40;

/** A label is 1-40 characters after trimming. */
export function labelProblem(label: string): 'empty' | 'tooLong' | null {
  const text = label.trim();
  if (text === '') return 'empty';
  if ([...text].length > MAX_LABEL) return 'tooLong';
  return null;
}

/** What the accounts list says about a sign-in. */
export type AccountState = 'signedIn' | 'needsSignIn' | 'expired' | 'mismatch' | 'removed';

export function accountState(view: Pick<ProfileView, 'signIn' | 'removed'>): AccountState {
  if (view.removed) return 'removed';
  switch (view.signIn) {
    case 'signedIn':
      return 'signedIn';
    case 'signedOut':
      return 'expired';
    case 'mismatch':
    case 'identityChanged':
      return 'mismatch';
    default:
      return 'needsSignIn';
  }
}

/**
 * What an account row in the footer or the composer says (profiles.md T2-T3), from the live
 * view only: "Signed in", or "Sign in" for every other state (needs sign-in, signed out or
 * expired, a sign-in that cannot be used). Settings › Accounts names the exact state.
 */
export function rowSignIn(view: Pick<ProfileView, 'signIn' | 'removed'>): 'signedIn' | 'signIn' {
  return accountState(view) === 'signedIn' ? 'signedIn' : 'signIn';
}

export const ACCOUNT_STATE_LABEL: Readonly<Record<AccountState, MessageKey>> = {
  signedIn: 'account.state.signedIn',
  needsSignIn: 'account.state.needsSignIn',
  expired: 'account.state.expired',
  mismatch: 'account.state.mismatch',
  removed: 'account.state.removed',
};

/** Warn this long before a login expires (brief 5.2). */
export const EXPIRY_WARNING_MS = 10 * 24 * 60 * 60 * 1000;

export function expiresSoon(view: Pick<ProfileView, 'loginExpiresAt' | 'signIn'>, now: number): boolean {
  return (
    view.signIn === 'signedIn' &&
    view.loginExpiresAt !== null &&
    view.loginExpiresAt - now < EXPIRY_WARNING_MS
  );
}

/**
 * Without the session runtime only the stored profile is known: an identity pin means the
 * sign-in finished through Dardanus once.
 */
export function viewFromProfile(profile: Profile): ProfileView {
  const signIn: SignInState = profile.identityPin ? 'signedIn' : 'needsSignIn';
  return {
    // list_profiles sends the serialized shape; the union type only widens optional fields.
    profile: profile as Profile_Serialize,
    isDefault: profile.id === 'default',
    signIn,
    message: null,
    loginExpiresAt: null,
    checkedAt: null,
    sameAccountAs: [],
    removed: false,
    runningSessions: 0,
    loginTerminal: null,
    pendingIdentity: null,
    reloginReplacesSystemLogin: profile.id === 'default',
    account: NO_ACCOUNT_META,
    features: NO_PROFILE_FEATURES,
  };
}

/** What a finished sign-in check means for the add-account dialog. */
export type SignInOutcome = 'success' | 'mismatch' | 'identityChanged' | 'notYet';

export function signInOutcome(view: Pick<ProfileView, 'signIn'>): SignInOutcome {
  switch (view.signIn) {
    case 'signedIn':
      return 'success';
    case 'mismatch':
      return 'mismatch';
    case 'identityChanged':
      return 'identityChanged';
    default:
      return 'notYet';
  }
}

/** The sign-in method as the user knows it ("claude.ai" is the subscription sign-in). */
export function authMethodKey(method: string | null | undefined): MessageKey | null {
  if (method === 'claude.ai') return 'account.method.subscription';
  if (method === 'console' || method === 'api_key' || method === 'apiKey') return 'account.method.console';
  return null;
}
