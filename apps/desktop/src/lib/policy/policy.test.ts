import { describe, expect, it, vi } from 'vitest';
import { translate } from '$lib/i18n/index.svelte';
import { notConnected } from '$lib/runtime';
import type { Runtime } from '$lib/runtime/ports';
import type { PolicyKey, PolicyView } from '$lib/runtime/types';
import { PolicyStore } from '$lib/stores/policy.svelte';
import { autoOff, orgRules, rulesOff, viewKey } from './model';

const MANAGED = 'C:\\Program Files\\ClaudeCode\\managed-settings.json';
const USER = 'C:\\Users\\<user>\\AppData\\Local\\Monolith\\profiles\\work1234\\claude\\settings.json';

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
  it('says what is off', () => {
    const v = view();
    expect(autoOff(v)).toBe(true);
    expect(rulesOff(v)).toBe(true);
    expect(autoOff(empty())).toBe(false);
    expect(autoOff(null)).toBe(false);
    expect(viewKey('a', null)).not.toBe(viewKey('a', 'p'));
  });
});

describe("the organization's rules at an account (accounts-settings.md 6.5)", () => {
  const rules = (v: PolicyView | null) => orgRules(v).map((r) => translate('en', r.text, r.params));

  it('are the managed keys only, one line each, in the drawn words', () => {
    // The account's own setting is no rule of an organization.
    expect(rules(view())).toEqual(['Auto mode is off', 'Approvals cannot be remembered']);
    const both = view({
      keys: [
        key('disableAutoMode', 'managedFile', MANAGED, 'autoUnavailable'),
        key('permissions.disableBypassPermissionsMode', 'machineRegistry', 'HKLM', 'bypassUnavailable'),
      ],
    });
    expect(rules(both)).toEqual(['Auto mode and bypass are off']);
    expect(orgRules(both)[0]?.sources.map((s) => s.kind)).toEqual(['managedFile', 'machineRegistry']);
    const every = view({
      keys: [
        key('permissions.disableBypassPermissionsMode', 'managedFile', MANAGED, 'bypassUnavailable'),
        key('a', 'managedFile', MANAGED, 'noPrompts'),
        key('b', 'managedFile', MANAGED, 'noHookRoute'),
        key('c', 'managedFile', MANAGED, 'extensionsReadOnly'),
        key('d', 'managedMcp', MANAGED, 'mcpRestricted'),
        key('e', 'managedFile', MANAGED, 'mcpRestricted'),
        key('f', 'managedFile', MANAGED, 'browserRestricted'),
        key('g', 'managedFile', MANAGED, 'versionRestricted'),
        key('h', 'userRegistry', 'HKCU', 'versionBlocked'),
        key('i', 'machineRegistry', 'HKLM', 'signInEnforced'),
      ],
    });
    expect(rules(every)).toEqual([
      'Bypass is off',
      'Claude Code denies instead of asking',
      'Only the organization’s hooks run',
      'Plugins are set by the organization',
      'MCP servers are limited',
      'The browser stays off external pages',
      'Claude Code versions are limited',
      'This Claude Code version is not allowed',
      'The sign-in is set by the organization',
    ]);
    expect(orgRules(every).find((r) => r.text === 'policy.org.versionBlocked')?.tone).toBe('error');
    expect(orgRules(every).find((r) => r.text === 'policy.org.mcpRestricted')?.sources).toHaveLength(2);
  });

  it('say so where something could not be read; nothing without a managed source', () => {
    expect(rules(empty())).toEqual([]);
    expect(rules(null)).toEqual([]);
    expect(rules({ ...empty(), mayApplyUnknown: true })).toEqual([
      'Rules may apply that Monolith cannot read',
    ]);
    const unread = {
      ...empty(),
      notes: [
        { source: { kind: 'machineRegistry' as const, location: 'HKLM' }, problem: 'tooLarge' as const },
      ],
    };
    expect(rules(unread)).toEqual(['Rules may apply that Monolith cannot read']);
    const own = {
      ...empty(),
      notes: [{ source: { kind: 'userSettings' as const, location: USER }, problem: 'invalid' as const }],
    };
    expect(rules(own)).toEqual([]);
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
