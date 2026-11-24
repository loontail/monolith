// Managed policy in the UI (docs/design/policy.md; brief A.10, constraint 8): what a
// PolicyView turns off and how the badge names each key and its source. Read-only: nothing
// here changes a setting, and nothing offers another account (C5).

import type { MessageKey } from '$lib/i18n/index.svelte';
import type {
  PolicyEffect,
  PolicyKey,
  PolicyProblem,
  PolicySource,
  PolicySourceKind,
  PolicyView,
  ProfileId,
  ProjectId,
} from '$lib/runtime/types';

/** What each effect turns off, as the badge says it. */
export const EFFECT_TEXT: Readonly<Record<PolicyEffect, MessageKey>> = {
  bypassUnavailable: 'policy.effect.bypassUnavailable',
  autoUnavailable: 'policy.effect.autoUnavailable',
  noRememberRules: 'policy.effect.noRememberRules',
  noPrompts: 'policy.effect.noPrompts',
  noHookRoute: 'policy.effect.noHookRoute',
  extensionsReadOnly: 'policy.effect.extensionsReadOnly',
  mcpRestricted: 'policy.effect.mcpRestricted',
  browserRestricted: 'policy.effect.browserRestricted',
  versionRestricted: 'policy.effect.versionRestricted',
  versionBlocked: 'policy.effect.versionBlocked',
  signInEnforced: 'policy.effect.signInEnforced',
  unknownManaged: 'policy.effect.unknownManaged',
};

/** Where a key was found, named plainly. */
export const SOURCE_TEXT: Readonly<Record<PolicySourceKind, MessageKey>> = {
  machineRegistry: 'policy.source.machineRegistry',
  managedFile: 'policy.source.managedFile',
  managedMcp: 'policy.source.managedMcp',
  userRegistry: 'policy.source.userRegistry',
  userSettings: 'policy.source.userSettings',
  projectSettings: 'policy.source.projectSettings',
  localSettings: 'policy.source.localSettings',
};

export const PROBLEM_TEXT: Readonly<Record<PolicyProblem, MessageKey>> = {
  tooLarge: 'policy.problem.tooLarge',
  invalid: 'policy.problem.invalid',
  notAnObject: 'policy.problem.notAnObject',
  unreadable: 'policy.problem.unreadable',
  tooMany: 'policy.problem.tooMany',
};

const MANAGED: ReadonlySet<PolicySourceKind> = new Set([
  'machineRegistry',
  'managedFile',
  'managedMcp',
  'userRegistry',
]);

/** An organization's managed settings, as opposed to the user's or the project's own. */
export function isManaged(kind: PolicySourceKind): boolean {
  return MANAGED.has(kind);
}

/** The store key of a view. */
export function viewKey(profileId: ProfileId, projectId: ProjectId | null): string {
  return `${profileId}|${projectId ?? ''}`;
}

export function hasEffect(view: PolicyView | null | undefined, effect: PolicyEffect): boolean {
  return !!view && view.keys.some((k) => k.effect === effect);
}

/** `disableAutoMode`: Auto is turned off by policy. */
export const autoOff = (view: PolicyView | null | undefined): boolean => hasEffect(view, 'autoUnavailable');

/** `allowManagedPermissionRulesOnly`: no rule-saving ("remember") options on cards. */
export const rulesOff = (view: PolicyView | null | undefined): boolean => hasEffect(view, 'noRememberRules');

/**
 * Why a permission mode is not offered: policy turns Auto off (`disableAutoMode`, the reason
 * shown first), or the model lacks it; null when it is offered.
 */
export function modeOff(
  mode: string,
  { autoPolicy, autoSupported }: { autoPolicy: boolean; autoSupported: boolean },
): 'policy' | 'model' | null {
  if (mode !== 'auto') return null;
  if (autoPolicy) return 'policy';
  return autoSupported ? null : 'model';
}

/** The badge shows: a key, an unreadable source, or managed settings that may apply. */
export function shown(view: PolicyView | null | undefined): boolean {
  return !!view && (view.keys.length > 0 || view.notes.length > 0 || view.mayApplyUnknown);
}

/** How the badge looks: blocked (no chats), limited (keys in force) or unknown only. */
export type PolicyTone = 'blocked' | 'limited' | 'unknown';

export function tone(view: PolicyView): PolicyTone {
  if (hasEffect(view, 'versionBlocked')) return 'blocked';
  return view.keys.some((k) => k.effect !== 'unknownManaged') ? 'limited' : 'unknown';
}

/** The keys of one source, in the view's order (highest-ranked source first). */
export interface PolicyGroup {
  source: PolicySource;
  managed: boolean;
  keys: PolicyKey[];
}

export function groups(view: PolicyView): PolicyGroup[] {
  const out: PolicyGroup[] = [];
  for (const key of view.keys) {
    const last = out.at(-1);
    if (last && last.source.kind === key.source.kind && last.source.location === key.source.location)
      last.keys.push(key);
    else out.push({ source: key.source, managed: isManaged(key.source.kind), keys: [key] });
  }
  return out;
}

/** The distinct key names of a view (the badge's label lists them). */
export function keyNames(view: PolicyView): string[] {
  return [...new Set(view.keys.map((k) => k.key))];
}
