// What an AI account is called: the name the user
// gave it, shown whole wherever there is room, a short one where there is none, and the plan the CLI
// named. Its e-mail stands beside them only where the core knows it (its view's `email`, from the
// CLI's own `auth status` in this run).

import { hasHidden } from '@monolith/design-system/visibleText';
import type { ProfileView } from '$lib/runtime/types';

/** The agent in prose and in account names. */
export const AGENT = 'Claude';
/** The program that answers for it. */
export const PROGRAM = 'Claude Code';
/** Where the vendor looks after an account: its plan, billing and the rest. */
export const ACCOUNT_SITE = { url: 'https://claude.ai/settings', host: 'claude.ai' } as const;

/** The vendor's word that new labels start with. */
const VENDOR = /^claude\s+(?=\S)/iu;

const withoutVendor = (label: string): string => label.trim().replace(VENDOR, '');

/** The letter of an account's avatar: the first one of its label, the vendor's word aside. */
export function accountLetter(label: string): string {
  const name = withoutVendor(label);
  const letter = [...name].find((c) => /[\p{L}\p{N}]/u.test(c)) ?? [...name][0];
  return letter ? letter.toLocaleUpperCase() : '?';
}

type Named = { readonly profile: Pick<ProfileView['profile'], 'id' | 'label'> };

/** Where there is little room: the label without the vendor's word, while that names one account. */
export function shortName(view: Named, all: readonly Named[]): string {
  const name = withoutVendor(view.profile.label);
  const same = (other: Named) =>
    other.profile.id !== view.profile.id &&
    withoutVendor(other.profile.label).toLowerCase() === name.toLowerCase();
  return all.some(same) ? view.profile.label : name;
}

type Planned = Pick<ProfileView, 'plan'>;

/** "Claude Max", or the agent alone while the plan is not known. */
export const planText = (view: Planned): string => (view.plan ? `${AGENT} ${view.plan.label}` : AGENT);

/** Whose plan it is, as the core maps the CLI's word. */
export const planKind = (view: Planned): 'personal' | 'organization' | 'unknown' =>
  view.plan?.kind ?? 'unknown';

/** The first free name for a new account: "Claude Personal", "Claude Work", "Claude 3", … */
export function defaultLabel(used: readonly string[]): string {
  const taken = new Set(used.map((label) => label.trim().toLowerCase()));
  for (let n = 1; ; n++) {
    const label = `${AGENT} ${n === 1 ? 'Personal' : n === 2 ? 'Work' : String(n)}`;
    if (!taken.has(label.toLowerCase())) return label;
  }
}

export const MAX_LABEL = 40;

export type LabelProblem = 'empty' | 'tooLong' | 'unprintable' | 'taken';

/**
 * What is wrong with a name: 1 to 40 printable characters without the spaces around it, and no
 * other account's, whatever the case. The core's `check_label` is the same rule (both are tested
 * with fixtures/accounts/labels.json).
 */
export function labelProblem(label: string, used: readonly string[]): LabelProblem | null {
  const text = label.trim();
  if (text === '') return 'empty';
  if ([...text].length > MAX_LABEL) return 'tooLong';
  if (/\p{Cc}/u.test(text) || hasHidden(text)) return 'unprintable';
  return used.some((l) => l.trim().toLowerCase() === text.toLowerCase()) ? 'taken' : null;
}
