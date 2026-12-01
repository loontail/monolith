// Managed policy in the UI (hard constraint 8): what a PolicyView turns
// off, and the organization's rules as Settings lists them at the account. Read-only: nothing here
// changes a setting, and nothing offers another account (hard constraint 5).

import { PROGRAM } from '$lib/accounts/names';
import type { MessageKey, Params } from '$lib/i18n/index.svelte';
import type {
  PolicyEffect,
  PolicySource,
  PolicySourceKind,
  PolicyView,
  ProfileId,
  ProjectId,
} from '$lib/runtime/types';

/** Where a key was found, named plainly. */
export const SOURCE_TEXT: Readonly<Record<PolicySourceKind, MessageKey>> = {
  machineRegistry: 'policy.source.machineRegistry',
  managedPreferences: 'policy.source.managedPreferences',
  managedFile: 'policy.source.managedFile',
  managedMcp: 'policy.source.managedMcp',
  userRegistry: 'policy.source.userRegistry',
  userSettings: 'policy.source.userSettings',
  projectSettings: 'policy.source.projectSettings',
  localSettings: 'policy.source.localSettings',
};

const MANAGED: ReadonlySet<PolicySourceKind> = new Set([
  'machineRegistry',
  'managedPreferences',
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

/** One rule of the organization, as it is listed. */
export interface OrgRule {
  text: MessageKey;
  params: Params;
  tone: 'fg' | 'error';
  /** Where it was found. */
  sources: PolicySource[];
}

/** Effects that are one rule each, in the order they are listed. */
const RULES: readonly [effect: PolicyEffect, text: MessageKey][] = [
  ['noRememberRules', 'policy.org.noRememberRules'],
  ['noPrompts', 'policy.org.noPrompts'],
  ['noHookRoute', 'policy.org.noHookRoute'],
  ['extensionsReadOnly', 'policy.org.extensionsReadOnly'],
  ['mcpRestricted', 'policy.org.mcpRestricted'],
  ['browserRestricted', 'policy.org.browserRestricted'],
  ['versionRestricted', 'policy.org.versionRestricted'],
  ['versionBlocked', 'policy.org.versionBlocked'],
  ['signInEnforced', 'policy.org.signInEnforced'],
];

/** The organization's rules for an account, from managed sources only. */
export function orgRules(view: PolicyView | null | undefined): OrgRule[] {
  if (!view) return [];
  const managed = view.keys.filter((k) => isManaged(k.source.kind));
  const sources = (...effects: readonly PolicyEffect[]): PolicySource[] => {
    const out: PolicySource[] = [];
    for (const { effect, source } of managed)
      if (
        effects.includes(effect) &&
        !out.some((s) => s.kind === source.kind && s.location === source.location)
      )
        out.push(source);
    return out;
  };
  const rule = (text: MessageKey, from: PolicySource[], tone: OrgRule['tone'] = 'fg'): OrgRule => ({
    text,
    params: { program: PROGRAM },
    tone,
    sources: from,
  });
  const out: OrgRule[] = [];
  const auto = sources('autoUnavailable');
  const bypass = sources('bypassUnavailable');
  if (auto.length > 0 && bypass.length > 0)
    out.push(rule('policy.org.autoAndBypass', sources('autoUnavailable', 'bypassUnavailable')));
  else if (auto.length > 0) out.push(rule('policy.org.auto', auto));
  else if (bypass.length > 0) out.push(rule('policy.org.bypass', bypass));
  for (const [effect, text] of RULES) {
    const from = sources(effect);
    if (from.length > 0) out.push(rule(text, from, effect === 'versionBlocked' ? 'error' : 'fg'));
  }
  const unread = view.notes.map((n) => n.source).filter((s) => isManaged(s.kind));
  const unknown = sources('unknownManaged');
  if (unknown.length > 0 || unread.length > 0 || view.mayApplyUnknown)
    out.push(rule('policy.org.unknown', [...unknown, ...unread]));
  return out;
}
