import { describe, expect, it, vi } from 'vitest';
import { render } from 'svelte/server';
import PolicyDetails from '$lib/components/policy/PolicyDetails.svelte';
import AccountPolicyBadge from '$lib/components/policy/AccountPolicyBadge.svelte';
import SlotHarness from '$lib/slots/SlotHarness.svelte';
import { viewFromProfile } from '$lib/accounts/model';
import { notConnected } from '$lib/runtime';
import type { Runtime } from '$lib/runtime/ports';
import type { PolicyKey, PolicyView } from '$lib/runtime/types';
import { policy } from '$lib/stores';
import { PolicyStore } from '$lib/stores/policy.svelte';
import { profile } from '$lib/testing';
import { autoOff, groups, keyNames, rulesOff, shown, tone, viewKey } from './model';

const MANAGED = 'C:\\Program Files\\ClaudeCode\\managed-settings.json';
const USER = 'C:\\Users\\<user>\\AppData\\Local\\Dardanus\\profiles\\work1234\\claude\\settings.json';

const key = (
  k: string,
  kind: PolicyKey['source']['kind'],
  location: string,
  effect: PolicyKey['effect'],
) => ({
  key: k,
  source: { kind, location },
  effect,
});

function view(extra: Partial<PolicyView> = {}): PolicyView {
  return {
    profileId: 'work1234',
    projectId: 'p1',
    keys: [
      key('disableAutoMode', 'managedFile', MANAGED, 'autoUnavailable'),
      key('allowManagedPermissionRulesOnly', 'managedFile', MANAGED, 'noRememberRules'),
      key('permissions.disableBypassPermissionsMode', 'userSettings', USER, 'bypassUnavailable'),
    ],
    notes: [],
    mayApplyUnknown: false,
    ...extra,
  };
}

const empty = (profileId = 'work1234', projectId: string | null = null): PolicyView => ({
  profileId,
  projectId,
  keys: [],
  notes: [],
  mayApplyUnknown: false,
});

describe('policy model', () => {
  it('says what is off and how the badge looks', () => {
    const v = view();
    expect(autoOff(v)).toBe(true);
    expect(rulesOff(v)).toBe(true);
    expect(autoOff(empty())).toBe(false);
    expect(autoOff(null)).toBe(false);
    expect(shown(v)).toBe(true);
    expect(shown(empty())).toBe(false);
    expect(shown({ ...empty(), mayApplyUnknown: true })).toBe(true);
    expect(tone(v)).toBe('limited');
    expect(tone({ ...empty(), mayApplyUnknown: true })).toBe('unknown');
    expect(
      tone({ ...v, keys: [key('requiredMaximumVersion', 'machineRegistry', 'HKLM', 'versionBlocked')] }),
    ).toBe('blocked');
    expect(keyNames(v)).toEqual([
      'disableAutoMode',
      'allowManagedPermissionRulesOnly',
      'permissions.disableBypassPermissionsMode',
    ]);
    expect(viewKey('a', null)).not.toBe(viewKey('a', 'p'));
  });

  it('groups keys by their source, managed ones marked', () => {
    const g = groups(view());
    expect(g.map((x) => [x.source.kind, x.managed, x.keys.length])).toEqual([
      ['managedFile', true, 2],
      ['userSettings', false, 1],
    ]);
  });
});

describe('PolicyStore', () => {
  function fakeRuntime(reply: (profileId: string, projectId: string | null) => PolicyView | null) {
    let handler: ((v: PolicyView) => void) | null = null;
    const viewFn = vi.fn(async (profileId: string, projectId: string | null) => {
      const v = reply(profileId, projectId);
      return v
        ? ({ status: 'ok', data: v } as const)
        : ({ status: 'error', error: { kind: 'notFound', code: null, message: 'no' } } as const);
    });
    const rt: Runtime = {
      ...notConnected,
      available: true,
      policy: {
        view: viewFn,
        onChanged: (h) => {
          handler = h;
          return () => (handler = null);
        },
      },
    };
    return { rt, viewFn, push: (v: PolicyView) => handler?.(v) };
  }

  it('reads a view once and then follows the change events', async () => {
    const { rt, viewFn, push } = fakeRuntime((profileId, projectId) => view({ profileId, projectId }));
    const store = new PolicyStore(() => rt);
    expect(store.view('work1234', 'p1')).toBeNull();
    await store.ensure('work1234', 'p1');
    await store.ensure('work1234', 'p1');
    expect(viewFn).toHaveBeenCalledTimes(1);
    expect(store.autoOff('work1234', 'p1')).toBe(true);
    expect(store.rulesOff('work1234', 'p1')).toBe(true);
    push(empty('work1234', 'p1'));
    expect(store.autoOff('work1234', 'p1')).toBe(false);
    // The account's own view also counts for its folders.
    push(view({ projectId: null }));
    expect(store.autoOff('work1234', 'p1')).toBe(true);
    expect(store.autoOff(null)).toBe(false);
  });

  it('asks again after a failed read', async () => {
    const { rt, viewFn } = fakeRuntime(() => null);
    const store = new PolicyStore(() => rt);
    await store.ensure('gone1234');
    await store.ensure('gone1234');
    expect(viewFn).toHaveBeenCalledTimes(2);
    expect(store.view('gone1234')).toBeNull();
  });
});

describe('the Policy badge', () => {
  const html = (v: PolicyView, intro = 'intro') =>
    render(PolicyDetails, { props: { view: v, intro } }).body.replace(/<!--[^>]*-->/g, '');

  it('names each key and where it was found', () => {
    const out = html(view());
    for (const text of [
      'disableAutoMode',
      'allowManagedPermissionRulesOnly',
      'permissions.disableBypassPermissionsMode',
      'Managed settings file',
      'Managed by your organization',
      'This account’s settings',
      'Your settings',
      'Auto mode is turned off',
      'Cards offer no options that save rules',
    ])
      expect(out).toContain(text);
    expect(out).toContain(MANAGED.replaceAll('\\', '\\'));
    expect(out.indexOf('Managed settings file')).toBeLessThan(out.indexOf('This account’s settings'));
    expect(out).not.toContain('data-policy-unknown');
  });

  it('says when policy may apply and which source could not be read', () => {
    const out = html({
      ...empty(),
      keys: [key('policyHelper', 'managedFile', MANAGED, 'unknownManaged')],
      notes: [{ source: { kind: 'machineRegistry', location: 'HKLM\\x' }, problem: 'tooLarge' }],
      mayApplyUnknown: true,
    });
    expect(out).toContain('Policy may apply');
    expect(out).toContain('data-policy-unknown');
    expect(out).toContain('Could not be read');
    expect(out).toContain('too large to read');
  });

  it('offers nothing, and never another account (C5)', () => {
    const out = html(view(), 'Settings for Work turn these features off. Dardanus follows them.');
    expect(out).not.toMatch(/<button|<a /);
    expect(out).not.toMatch(/another account|switch account|other account|Personal/i);
  });

  it('shows on an account row with its keys in the label', async () => {
    const work = viewFromProfile(profile('work1234', 'Work'));
    expect(
      render(SlotHarness, { props: { component: AccountPolicyBadge, props: { view: work } } }).body,
    ).not.toContain('data-policy-badge');
    policy.apply(view({ projectId: null }));
    const out = render(SlotHarness, { props: { component: AccountPolicyBadge, props: { view: work } } }).body;
    expect(out).toContain('data-policy-badge="limited"');
    expect(out).toContain('Limited by policy: disableAutoMode, allowManagedPermissionRulesOnly');
    expect(out).not.toContain('Personal');
  });
});
